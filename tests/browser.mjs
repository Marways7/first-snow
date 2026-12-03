// Run against the local server. The optional Y4M file is injected into a synthetic
// camera in an isolated Chrome profile. This check never uses a physical camera.
import assert from 'node:assert/strict';
import { measureLatency } from './writing-latency.mjs';
import { measurePoses } from './pose-check.mjs';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const url = process.env.SNOW_URL || 'http://127.0.0.1:4176/';
const singleFile = url.startsWith('file:');
const out = process.env.SNOW_TEST_OUTPUT || (await mkdtemp(path.join(tmpdir(), 'snow-check-')));
await mkdir(out, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'snow-browser-'));
const chrome =
  process.env.CHROME_PATH ||
  path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe');
const fake = process.env.SNOW_VIDEO;
const args = [
  '--headless=new',
  '--no-first-run',
  '--disable-default-apps',
  '--disable-extensions',
  '--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--disable-sync',
  '--disable-component-update',
  '--remote-debugging-pipe',
  '--window-size=1280,720',
  '--user-data-dir=' + profile,
  '--use-fake-device-for-media-stream',
  ...(singleFile && fake ? ['--use-fake-ui-for-media-stream'] : []),
  ...(fake ? ['--use-file-for-fake-video-capture=' + fake] : []),
  'about:blank',
];
const child = spawn(chrome, args, {
  windowsHide: true,
  stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
});
let seq = 0,
  partial = '',
  session;
const pending = new Map(),
  errors = [],
  external = [];
child.stdio[4].on('data', (buf) => {
  const parts = (partial + buf.toString()).split('\0');
  partial = parts.pop();
  for (const part of parts) {
    const msg = JSON.parse(part),
      handler = pending.get(msg.id);
    if (handler) {
      pending.delete(msg.id);
      msg.error ? handler.reject(Error(msg.error.message)) : handler.resolve(msg.result);
    }
    if (msg.method === 'Runtime.exceptionThrown')
      errors.push(
        msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text,
      );
    if (msg.method === 'Network.requestWillBeSent') {
      const resource = msg.params.request.url;
      if (/^(https?|file):/.test(resource) && !resource.startsWith(url)) external.push(resource);
    }
    if (
      msg.method === 'Log.entryAdded' &&
      msg.params.entry.level === 'error' &&
      msg.params.entry.text !== 'INFO: Created TensorFlow Lite XNNPACK delegate for CPU.'
    )
      errors.push(msg.params.entry.text);
  }
});
function call(method, params = {}, target = session) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    child.stdio[3].write(JSON.stringify({ id, method, params, sessionId: target ?? undefined }) + '\0');
  });
}
async function evaluate(expression) {
  const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails)
    throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function cameraPermission(setting) {
  if (singleFile) {
    if (setting === 'denied')
      await evaluate(
        "navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('', 'NotAllowedError'))",
      );
    return;
  }
  await call(
    'Browser.setPermission',
    { permission: { name: 'camera' }, setting, origin: new URL(url).origin },
    null,
  );
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(expression, max = 10000) {
  const end = Date.now() + max;
  while (Date.now() < end) {
    if (await evaluate(expression)) return;
    await sleep(120);
  }
  throw Error(
    'Timed out: ' +
      expression +
      '; ' +
      (await evaluate('document.querySelector("#guidance")?.textContent')) +
      '; ' +
      JSON.stringify(await evaluate('window.handTrace?.slice(-22)')) +
      '; ' +
      JSON.stringify(errors),
  );
}
async function click(selector) {
  const [x, y] = await evaluate(
    '(()=>{const r=document.querySelector(' +
      JSON.stringify(selector) +
      ').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()',
  );
  for (const type of ['mousePressed', 'mouseReleased'])
    await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
}
async function photo(file) {
  const { data } = await call('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
  await writeFile(path.join(out, file), Buffer.from(data, 'base64'));
}
async function stroke(points) {
  const [x, y] = points[0];
  await call('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  await sleep(30);
  let a = points[0];
  for (const b of points.slice(1)) {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 8);
    for (let i = 1; i <= n; i++) {
      await call('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: a[0] + ((b[0] - a[0]) * i) / n,
        y: a[1] + ((b[1] - a[1]) * i) / n,
        buttons: 1,
      });
      await sleep(17);
    }
    a = b;
  }
  await call('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: a[0],
    y: a[1],
    button: 'left',
    clickCount: 1,
  });
  await sleep(35);
}
const timer = setTimeout(() => {
  child.kill();
  process.exit(2);
}, 180000);
try {
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
  ({ sessionId: session } = await call('Target.attachToTarget', { targetId, flatten: true }));
  for (const domain of ['Page', 'Runtime', 'Network', 'Log']) await call(domain + '.enable');
  if (singleFile) {
    await call('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    });
  }
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call('Page.navigate', { url: url + '?measure' });
  await until('window.snowLab?.snow?.kind==="thin"');
  if (singleFile) assert.equal(await evaluate('navigator.onLine'), false);
  await evaluate(
    `window.readSnow=(x,y,w,h)=>{const s=snowLab.scene;if(!s.gpu.ready)return s.ctx.getImageData(x,y,w,h);const c=new OffscreenCanvas(w,h),ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(s.gpu.canvas,x,y,w,h,0,0,w,h);return ctx.getImageData(0,0,w,h);}`,
  );
  if (process.env.SNOW_POSE_TRACE) console.log(await measurePoses(evaluate));
  else if (process.env.SNOW_LATENCY_ONLY)
    await measureLatency({ call, click, evaluate, until, sleep, url, out, fake });
  else if (process.env.SNOW_COMPATIBLE_CAMERA_ONLY) await checkCompatibleCamera();
  else {
    if (!process.env.SNOW_SCENES_ONLY) await checkWriting();
    await checkWeather();
    if (singleFile && fake) await checkCompatibleCamera();
  }
} finally {
  clearTimeout(timer);
  await call('Browser.close', {}, null).catch(() => child.kill());
}

async function checkCompatibleCamera() {
  assert.ok(fake, 'Set SNOW_VIDEO to a hand camera replay');
  await call('Page.navigate', { url: url + '?measure' });
  await until('window.snowLab?.snow?.kind==="thin"');
  await cameraPermission('granted');
  await evaluate(`(()=>{
    const acquire=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.cameraRequests=0;
    navigator.mediaDevices.getUserMedia=(...args)=>{cameraRequests++;return acquire(...args);};
    const script=snowLab.camera.trackerAssets().script;
    window.Worker=new Proxy(Worker,{construct(Target,args){
      const worker=new Target(...args);
      if(args[0]===script) worker.postMessage=()=>queueMicrotask(()=>worker.dispatchEvent(
        new MessageEvent('message',{data:{type:'error',phase:'initializing',message:'Test: worker WebGL unavailable'}})));
      return worker;
    }});
  })()`);
  const before = await evaluate('snowLab.snow.revision');
  await click('#camera');
  await until(
    'snowLab.mode==="camera" && !!snowLab.camera.compatibleTracker && snowLab.cameraFrames>0',
    30000,
  );
  await until('snowLab.snow.revision>' + before, 30000);
  assert.equal(await evaluate('cameraRequests'), 1);
  assert.equal(await evaluate('snowLab.camera.delegate'), 'CPU');
  await evaluate('window.testTrack=document.querySelector("video").srcObject.getVideoTracks()[0]');
  await click('#inputSwitch');
  assert.equal(
    await evaluate('testTrack.readyState==="ended" && !snowLab.camera.compatibleTracker'),
    true,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    'Camera stayed open during worker failure, the compatible tracker wrote a stroke and released the camera.',
  );
}

async function checkWriting() {
  await photo('写字入口.jpg');
  await click('#pointer');
  await until('snowLab.mode==="pointer" && !!snowLab.audio.source');
  const revision = () => evaluate('snowLab.snow.revision');
  const mouse = (type, x, y, button = 'none', buttons = 0) =>
    call('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button,
      buttons,
      clickCount: button === 'none' ? 0 : 1,
    });
  await evaluate(
    `(()=>{window.frameIntervals={pointer:[],camera:[]};let last=performance.now();function tick(t){const a=frameIntervals[snowLab.mode];if(a&&t>last)a.push(t-last);last=t;requestAnimationFrame(tick);}requestAnimationFrame(tick);})()`,
  );
  const initial = await revision();
  for (let i = 0; i < 20; i++) await mouse('mouseMoved', 300 + i * 12, 280);
  await mouse('mousePressed', 650, 320, 'right', 2);
  await mouse('mouseMoved', 680, 330, 'none', 2);
  await mouse('mouseReleased', 680, 330, 'right');
  assert.equal(await revision(), initial);
  await evaluate(
    `(()=>{const a=snowLab.audio,an=a.ctx.createAnalyser();a.gain.connect(an);an.fftSize=512;const s=new Float32Array(an.fftSize);window.peaks=[];window.meter=setInterval(()=>{an.getFloatTimeDomainData(s);peaks.push(Math.max(...s.map(Math.abs)));},8);})()`,
  );
  const chars = [
    [
      [
        [14, 15],
        [14, 40],
        [13, 64],
      ],
      [
        [15, 16],
        [42, 14],
        [72, 12],
        [70, 36],
        [70, 59],
      ],
      [
        [43, 29],
        [42, 48],
        [38, 64],
        [30, 78],
        [16, 90],
        [6, 95],
      ],
      [
        [47, 53],
        [46, 75],
        [46, 85],
        [50, 90],
        [65, 90],
        [83, 87],
        [86, 76],
      ],
    ],
    [
      [
        [40, 3],
        [46, 10],
        [48, 14],
      ],
      [
        [11, 22],
        [10, 30],
        [7, 36],
      ],
      [
        [13, 24],
        [49, 20],
        [82, 19],
        [78, 28],
      ],
      [
        [27, 40],
        [44, 38],
        [63, 36],
        [56, 44],
        [45, 52],
      ],
      [
        [42, 50],
        [48, 57],
        [50, 70],
        [50, 83],
        [47, 91],
        [35, 83],
      ],
      [
        [9, 66],
        [32, 63],
        [62, 60],
        [85, 59],
      ],
    ],
    [
      [
        [22, 12],
        [20, 28],
        [14, 46],
        [9, 59],
        [22, 65],
        [35, 75],
        [42, 83],
      ],
      [
        [34, 35],
        [32, 49],
        [29, 61],
        [23, 74],
        [14, 85],
        [5, 91],
      ],
      [
        [2, 47],
        [19, 44],
        [45, 39],
      ],
      [
        [49, 34],
        [50, 52],
        [50, 74],
      ],
      [
        [50, 34],
        [64, 32],
        [84, 30],
        [81, 51],
        [80, 70],
      ],
      [
        [51, 70],
        [65, 69],
        [80, 67],
      ],
    ],
    [
      [
        [3, 20],
        [25, 18],
        [56, 15],
        [85, 14],
      ],
      [
        [47, 18],
        [41, 27],
        [32, 36],
      ],
      [
        [11, 37],
        [12, 60],
        [11, 89],
      ],
      [
        [12, 37],
        [36, 34],
        [64, 32],
        [80, 32],
        [79, 57],
        [79, 85],
      ],
      [
        [31, 37],
        [31, 59],
        [31, 82],
      ],
      [
        [57, 35],
        [57, 58],
        [56, 81],
      ],
      [
        [32, 52],
        [44, 51],
        [56, 50],
      ],
      [
        [32, 68],
        [44, 67],
        [56, 65],
      ],
      [
        [13, 85],
        [37, 84],
        [58, 82],
        [79, 82],
      ],
    ],
  ];
  for (const [index, glyph] of chars.entries()) {
    for (const [j, path] of glyph.entries()) {
      const prev = await revision();
      await stroke(
        path.map(([x, y]) => [348 + index * 148 + x * 1.18, 259 + y * 1.17 + Math.sin(index * 2) * 4]),
      );
      assert.ok((await revision()) > prev, 'missing stroke ' + index + '-' + j);
      if (index === 0 && j === 0) {
        await sleep(100);
        const samples =
          await evaluate(`Array.from({length:21},(_,i)=>{const y=284+i*2,p=snowLab.view.pick(365/1280,y/720);
          return {y,height:snowLab.snow.at(p.x,p.z),red:readSnow(365,y,1,1).data[0]};})`);
        assert.ok(
          samples.filter((p) => p.height < 0.09 && p.red < 150).length >= 17,
          JSON.stringify(samples),
        );
      }
    }
  }
  await sleep(250);
  const partialMatchesFull =
    await evaluate(`(()=>{const sc=snowLab.scene,before=readSnow(260,220,780,290).data;
    sc.invalid=true;sc.draw();const after=readSnow(260,220,780,290).data;
    return before.every((value,i)=>value===after[i]);})()`);
  assert.ok(partialMatchesFull, '局部更新必须与整幅绘制逐像素一致');
  const firstRevision = await revision();
  const sound = await evaluate(
    `(()=>{clearInterval(window.meter);return {peak:Math.max(...peaks),afterRelease:Math.max(...peaks.slice(-8)),rate:snowLab.audio.source.playbackRate.value,loops:snowLab.audio.source.loop,seconds:snowLab.audio.source.buffer.duration};})()`,
  );
  assert.ok(sound.peak > 0.001 && sound.peak < 0.18, JSON.stringify(sound));
  assert.equal(sound.afterRelease, 0);
  await photo('薄雪写字-见字如面.jpg');
  const thinHeight = await evaluate('snowLab.snow.at(60,48)');
  await click('#deep');
  await until('snowLab.snow.kind==="deep"');
  await evaluate(
    'window.peaks.length=0;const a=snowLab.audio,an=a.ctx.createAnalyser();a.gain.connect(an);const s=new Float32Array(512);an.fftSize=512;window.meter=setInterval(()=>{an.getFloatTimeDomainData(s);peaks.push(Math.max(...s.map(Math.abs)));},8)',
  );
  await mouse('mousePressed', 600, 345, 'left', 1);
  await sleep(200);
  sound.tapAndHold = await evaluate('Math.max(...peaks)');
  assert.equal(sound.tapAndHold, 0);
  await mouse('mouseMoved', 625, 356, 'none', 1);
  await sleep(255);
  sound.stillWhilePressed = await evaluate('Math.max(...peaks.slice(-8))');
  assert.equal(sound.stillWhilePressed, 0);
  await mouse('mouseReleased', 625, 356, 'left');
  await evaluate('clearInterval(window.meter)');
  await stroke([
    [600, 345],
    [660, 370],
    [620, 406],
  ]);
  await sleep(100);
  assert.ok((await revision()) > 0);
  await photo('林间积雪-沟痕.jpg');
  await click('#thin');
  await until('snowLab.snow.kind==="thin"');
  assert.equal(await revision(), firstRevision);
  assert.equal(await evaluate('snowLab.snow.at(60,48)'), thinHeight);
  await call('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: 590,
    y: 350,
    deltaX: 0,
    deltaY: -260,
  });
  await until('snowLab.view.zoom>1.35');
  const zoomed = await evaluate('snowLab.view.zoom');
  await evaluate(
    "document.querySelector('#zoom').value='220';document.querySelector('#zoom').dispatchEvent(new Event('input'))",
  );
  await sleep(160);
  await photo('薄雪写字-220近看.jpg');
  const detail = await evaluate(
    `(()=>{const c=snowLab.scene.ctx;const {data}=readSnow(800,95,200,150);let sum=0,n=0;for(let y=1;y<149;y++)for(let x=1;x<199;x++){const i=(y*200+x)*4;sum+=Math.abs(4*data[i]-data[i-4]-data[i+4]-data[i-800]-data[i+800]);n++;}return {zoom:snowLab.view.zoom,localContrast:sum/n};})()`,
  );

  await evaluate(
    "document.querySelector('#zoom').value='72';document.querySelector('#zoom').dispatchEvent(new Event('input'))",
  );
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await until('document.querySelector("#snow").width===2560');
  await evaluate(
    "document.querySelector('#zoom').value='220';document.querySelector('#zoom').dispatchEvent(new Event('input'))",
  );
  await sleep(120);
  detail.retina = await evaluate(
    `(()=>{const sc=snowLab.scene,ctx=sc.ctx;const before=readSnow(850,320,500,300).data;const t=performance.now();sc.invalid=true;sc.draw();const redrawMs=performance.now()-t,after=readSnow(850,320,500,300).data;return {width:sc.canvas.width,height:sc.canvas.height,identical:before.every((v,i)=>v===after[i]),redrawMs:Math.round(redrawMs),readbackMs:Math.round(performance.now()-t),accelerated:sc.gpu.ready};})()`,
  );
  assert.equal(detail.retina.identical, true);
  assert.equal(detail.retina.height, 1440);
  if (detail.retina.accelerated) {
    await evaluate(
      `(()=>{const sc=snowLab.scene;window.lost=sc.gpu.gl.getExtension('WEBGL_lose_context');window.gpuSample=Array.from(readSnow(1050,410,64,64).data);lost.loseContext();})()`,
    );
    await until('!snowLab.scene.gpu.ready && !snowLab.scene.invalid');
    detail.contextLoss = await evaluate(
      `(()=>{const c=snowLab.scene;const cpu=readSnow(1050,410,64,64).data;return {difference:cpu.reduce((s,v,i)=>s+Math.abs(v-gpuSample[i]),0)/cpu.length,inkUnchanged:c.active.snow.revision===` +
        firstRevision +
        `};})()`,
    );
    assert.ok(
      detail.contextLoss.difference < 12 && detail.contextLoss.inkUnchanged,
      JSON.stringify(detail.contextLoss),
    );
    await evaluate('lost.restoreContext()');
    await until('snowLab.scene.gpu.ready && !snowLab.scene.invalid');
  }

  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await until('document.querySelector("#snow").width===1280');
  await evaluate(
    "document.querySelector('#zoom').value='72';document.querySelector('#zoom').dispatchEvent(new Event('input'))",
  );
  assert.equal(await evaluate('snowLab.view.zoom'), 0.72);
  await evaluate(
    "document.querySelector('#width').value='3';document.querySelector('#width').dispatchEvent(new Event('input'))",
  );
  assert.equal(await evaluate("document.querySelector('#widthRead').textContent"), '3 毫米');
  assert.equal(await revision(), firstRevision);
  await click('#sound');
  assert.equal(await evaluate('snowLab.audio.muted'), true);
  await click('#sound');
  await click('#help');
  assert.ok(await evaluate("document.querySelector('dialog').open"));
  await click('.close');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  const beforeTouch = await revision();
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 130, y: 310 }] });
  await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 142, y: 335 }] });
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.ok((await revision()) > beforeTouch);
  assert.ok(
    await evaluate(
      "Array.from(document.querySelectorAll('#controls button,#controls input')).filter(x=>!x.hidden).every(x=>{let r=x.getBoundingClientRect();return r.x>=0&&r.right<=innerWidth&&r.y>innerHeight*.64&&r.bottom<=innerHeight})",
    ),
  );
  await photo('手机写字控件.jpg');
  await call('Emulation.setTouchEmulationEnabled', { enabled: false });
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  let replay = null;
  if (fake) {
    await evaluate(`(()=>{
      const cam=snowLab.camera,orig=cam.onFrame,c=document.createElement('canvas');c.width=c.height=1;const px=c.getContext('2d',{willReadFrequently:true});window.handTrace=[];
      cam.onFrame=f=>{
        const video=document.querySelector('video');px.drawImage(video,4,4,8,8,0,0,1,1);const gray=px.getImageData(0,0,1,1).data[0];
        const tag=[40,90,140,190,230].sort((a,b)=>Math.abs(a-gray)-Math.abs(b-gray))[0];
        const prev=snowLab.snow.revision;orig(f);const pen=snowLab.hands.pen;
        handTrace.push({tag,time:f.time,age:Number.isFinite(f.captured)?Math.round(performance.now()-f.captured):null,inference:f.ms,read:cam.readMs,hands:f.landmarks.length,down:!!pen?.down,written:snowLab.snow.revision>prev});
      };
    })()`);
    await cameraPermission('granted');
    await click('#inputSwitch');
    await until('snowLab.cameraFrames>0', 30000);
    await until(
      'snowLab.hands.pen?.down && snowLab.camera.portrait?.owner===snowLab.hands.pen.id',
      30000,
    );
    await photo('食指落笔-手势回放.jpg');
    await until(
      'handTrace.some(f=>f.tag===230) && handTrace.at(-1).time-handTrace[0].time>25500',
      45000,
    );
    replay = await evaluate(
      `(()=>{let tag,start;let groups={};for(const f of handTrace){if(tag!==f.tag){tag=f.tag;start=f.time;}if(f.time-start<400)continue;const a=groups[tag]??={frames:0,tracked:0,twoHands:0,down:0,changed:0};a.frames++;if(f.hands)a.tracked++;if(f.hands===2)a.twoHands++;if(f.down)a.down++;if(f.written)a.changed++;}return {groups,frames:handTrace.length,delegate:snowLab.camera.delegate};})()`,
    );
    await click('#inputSwitch');
    assert.ok(await evaluate("!snowLab.camera.stream && !document.querySelector('video').srcObject"));
    await evaluate('window.measuredReplay=handTrace.slice()');
    // Exercise the video-element capture path in the same isolated Chrome profile.
    await evaluate(
      'window.savedTrackProcessor=window.MediaStreamTrackProcessor;window.MediaStreamTrackProcessor=undefined',
    );
    try {
      const oldRevision = await revision();
      await click('#inputSwitch');
      await until('snowLab.hands.pen?.down && !snowLab.camera.reader', 30000);
      await until('snowLab.snow.revision>' + oldRevision);
      await click('#inputSwitch');
      replay.videoElementWrites = true;
    } finally {
      await evaluate('window.MediaStreamTrackProcessor=window.savedTrackProcessor');
    }
    if (!replay.groups[90]?.changed)
      console.log('ranges', await evaluate('handTrace.filter((f,i)=>i%9===0).slice(0,44)'));
  }
  // Clear the fake camera grant in this isolated test profile and exercise the denial path.
  await cameraPermission('denied');
  await click('#inputSwitch');
  await until(
    "snowLab.mode==='pointer' && document.querySelector('#guidance').textContent.includes('授权')",
  );
  const timing = await evaluate(
    `(()=>{const summary=a=>{if(!a.length)return null;const b=[...a].sort((x,y)=>x-y);const at=q=>Math.round(b[Math.min(b.length-1,Math.floor(q*b.length))]*10)/10;return {samples:a.length,medianMs:at(.5),p95Ms:at(.95)};};return {displayPointer:summary(frameIntervals.pointer),displayCamera:summary(frameIntervals.camera),replayFrameAge:summary((window.measuredReplay||[]).map(f=>f.age).filter(Number.isFinite)),replayInference:summary((window.measuredReplay||[]).map(f=>f.inference)),replayRead:summary((window.measuredReplay||[]).map(f=>f.read))};})()`,
  );
  // Compare the same newly written close-up before and after a complete high-DPI repaint.
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await until('snowLab.scene.canvas.width===2560');
  await evaluate(
    "document.querySelector('#zoom').value='220';document.querySelector('#zoom').dispatchEvent(new Event('input'))",
  );
  await until('!snowLab.scene.invalid');
  const center = 'readSnow(1200,780,280,100).data';
  await evaluate('window.closeupBefore=' + center);
  await stroke([
    [632, 410],
    [714, 426],
  ]);
  detail.partialCloseup = await evaluate(
    `(()=>{const sc=snowLab.scene,partial=` +
      center +
      `;sc.invalid=true;sc.draw();
    const full=` +
      center +
      `;return {changed:partial.some((v,i)=>v!==closeupBefore[i]),identical:partial.every((v,i)=>v===full[i])};})()`,
  );
  assert.ok(detail.partialCloseup.changed && detail.partialCloseup.identical);
  const poses = await measurePoses(evaluate);
  const report = {
    poses,
    timing,
    detail,
    viewport: [1280, 720],
    partialMatchesFull,
    actualPointerCharacters: '见字如面',
    hoverWithoutMark: 20,
    rightButtonWithoutMark: true,
    thinRevision: firstRevision,
    zoomByWheel: zoomed,
    zoomSliderMinimum: 0.72,
    minimumWidthMM: 3,
    touchStroke: true,
    sound,
    replay,
    cameraDeniedFallback: true,
    external,
    errors,
  };
  await writeFile(path.join(out, '写字浏览器实测.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.ok(
    poses.pointing >= 23 && poses.wrongOtherFinger === 0 && poses.wrongOpen === 0,
    JSON.stringify(poses),
  );
  assert.ok(detail.localContrast > 3, JSON.stringify(detail));
  assert.ok(poses.stationaryP95Pixels !== null && poses.stationaryP95Pixels < 3, JSON.stringify(poses));
  if (fake) {
    assert.ok(replay.groups[40].tracked > 5);
    assert.equal(replay.groups[40].changed, 0);
    assert.ok(replay.groups[90].changed > 3);
    assert.equal(replay.groups[140].changed, 0);
    assert.equal(replay.groups[190].changed, 0);
    assert.ok(replay.groups[230].twoHands > 3);
    assert.equal(replay.groups[230].changed, 0);
  }
}

async function checkWeather() {
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call('Page.navigate', { url: url + '?measure' });
  await until('window.snowLab?.snow?.kind==="thin"');
  await click('#pointer');
  const select = async (id) => {
    await click('#' + id);
    await until(
      'snowLab.snow.kind===' + JSON.stringify(id) + ' && !document.querySelector("#fresh").disabled',
    );
  };
  const testPoint = async (u, v) =>
    evaluate('(()=>{const p=snowLab.view.project(' + u + '*144,' + v + '*96);return [p.x,p.y]})()');
  const at = async (u, v) => evaluate('snowLab.snow.at(' + u + '*144,' + v + '*96)');
  await stroke([
    [370, 310],
    [500, 313],
  ]);
  const thin = await evaluate('snowLab.snow.revision');
  await select('deep');
  await stroke([
    [430, 280],
    [540, 291],
  ]);
  const deep = await evaluate('snowLab.snow.revision');
  await select('glass');
  await photo('车窗-新雪.jpg');
  const targets = [
      [0.49, 0.3],
      [0.67, 0.455],
    ],
    blank = await at(...targets[0]);
  await evaluate(`window.samplePane=(u,v)=>{const layer=snowLab.scene.active,s=snowLab.scene,p=snowLab.view.project(u*144,v*96),c=document.createElement('canvas');c.width=c.height=5;
    const ctx=c.getContext('2d',{willReadFrequently:true}),avg=()=>{const a=ctx.getImageData(0,0,5,5).data;return [0,1,2].map(n=>{let sum=0;for(let i=n;i<a.length;i+=4)sum+=a[i];return sum/25;});};
    ctx.drawImage(s.gpu.ready?s.gpu.canvas:s.canvas,Math.round(p.x)-2,Math.round(p.y)-2,5,5,0,0,5,5);const pixel=avg();
    ctx.drawImage(layer.glass,u*layer.glass.width-2,v*layer.glass.height-2,5,5,0,0,5,5);return {pixel,glass:avg()};}`);
  const sample = (u, v) => evaluate('samplePane(' + u + ',' + v + ')');
  const pristine = await Promise.all(targets.map((p) => sample(...p)));
  await evaluate(
    "document.querySelector('#width').value='10';document.querySelector('#width').dispatchEvent(new Event('input'))",
  );
  // Write the character 冬 and a small heart on the glass via actual pointer events.
  for (const points of [
    [
      [538, 211],
      [524, 231],
      [501, 251],
      [478, 264],
    ],
    [
      [528, 228],
      [554, 225],
      [587, 219],
      [567, 240],
      [542, 261],
      [514, 282],
      [478, 300],
      [452, 307],
    ],
    [
      [507, 246],
      [529, 261],
      [564, 280],
      [602, 293],
      [636, 296],
    ],
    [
      [510, 306],
      [535, 318],
      [553, 330],
    ],
    [
      [497, 341],
      [522, 352],
      [545, 365],
      [559, 374],
    ],
    [
      [700, 278],
      [687, 261],
      [670, 260],
      [658, 272],
      [659, 288],
      [675, 307],
      [702, 328],
      [729, 301],
      [742, 280],
      [740, 265],
      [727, 256],
      [712, 260],
      [700, 278],
    ],
  ])
    await stroke(points);
  await photo('车窗-指尖写冬.jpg');
  // Repeat overlapping sweeps in a real steering-wheel region. Do this before adding sampling marks.
  const [cx, cy] = await testPoint(0.735, 0.535);
  await evaluate(
    "document.querySelector('#width').value='12';document.querySelector('#width').dispatchEvent(new Event('input'))",
  );
  const sweep = [];
  for (let i = 0; i <= 220; i++) {
    const t = i / 220,
      angle = 2 * Math.PI * 13 * t;
    sweep.push([cx + Math.cos(angle) * t * 89, cy + Math.sin(angle) * t * 53]);
  }
  await stroke(sweep);
  await photo('车窗-透过玻璃.jpg');
  for (const [u, v] of targets) {
    const [x, y] = await testPoint(u, v);
    for (const dy of [-5, 5, 0])
      await stroke([
        [x - 36, y + dy],
        [x + 34, y + dy],
      ]);
  }
  const cleared = await Promise.all(targets.map((p) => sample(...p)));
  const distance = (a, b) => a.reduce((d, n, i) => d + Math.abs(n - b[i]), 0) / 3;
  for (let i = 0; i < targets.length; i++)
    assert.ok(
      distance(cleared[i].pixel, cleared[i].glass) <
        0.4 * distance(pristine[i].pixel, pristine[i].glass),
      JSON.stringify({ pristine, cleared }),
    );
  const groove = await at(...targets[0]);
  assert.ok(groove < blank * 0.4, JSON.stringify({ groove, blank }));
  const rev = await evaluate('snowLab.snow.revision');
  const outside = await testPoint(0.12, 0.84);
  assert.ok(
    await evaluate(
      'document.elementFromPoint(' +
        outside.join(',') +
        ').id==="snow" && !snowLab.snow.writable(.12*144,.84*96)',
    ),
  );
  await stroke([
    [outside[0] - 18, outside[1]],
    [outside[0] + 18, outside[1]],
  ]);
  assert.equal(await evaluate('snowLab.snow.revision'), rev);
  if (await evaluate('snowLab.scene.gpu.ready')) {
    await evaluate(
      "window.weatherLoss=snowLab.scene.gpu.gl.getExtension('WEBGL_lose_context');weatherLoss.loseContext()",
    );
    await until('!snowLab.scene.gpu.ready && !snowLab.scene.invalid');
    const cpu = await sample(...targets[0]);
    assert.ok(distance(cpu.pixel, cleared[0].pixel) < 15, JSON.stringify({ cpu, gpu: cleared[0] }));
    await evaluate('weatherLoss.restoreContext()');
    await until('snowLab.scene.gpu.ready && !snowLab.scene.invalid');
  }
  await click('#fresh');
  await until('!!snowLab.scene.active.fall');
  await sleep(880);
  const filling = await at(...targets[0]);
  assert.ok(filling > groove && filling < blank);
  await photo('车窗-新雪回填.jpg');
  await until('!snowLab.scene.active.fall && !document.querySelector("#fresh").disabled');
  const restored = await at(...targets[0]);
  const covered = await Promise.all(targets.map((p) => sample(...p)));
  assert.ok(Math.abs(restored - blank - 0.038) < 1e-6);
  for (let i = 0; i < targets.length; i++) assert.ok(distance(pristine[i].pixel, covered[i].pixel) < 1);
  const reset = await evaluate(
    'snowLab.snow.amount.every((v,i)=>v===snowLab.snow.initial[i] && snowLab.snow.pack[i]===0)',
  );
  assert.equal(reset, true);
  const [x, y] = await testPoint(...targets[0]);
  await stroke([
    [x - 30, y],
    [x + 32, y],
  ]);
  assert.ok((await at(...targets[0])) < blank * 0.4);
  await select('thin');
  assert.equal(await evaluate('snowLab.snow.revision'), thin);
  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  await click('#fresh');
  await until('!snowLab.scene.active.fall');
  assert.ok(
    await evaluate('document.querySelector("#falling").hidden && snowLab.snow.pack.every(v=>v===0)'),
  );
  await select('deep');
  assert.equal(await evaluate('snowLab.snow.revision'), deep);
  await click('#fresh');
  await click('#glass');
  await until('snowLab.snow.kind==="glass"');
  await sleep(470);
  assert.ok((await at(...targets[0])) < blank * 0.4);
  await select('deep');
  await until('!snowLab.scene.active.fall');
  assert.ok(
    await evaluate(
      'snowLab.snow.amount.every((v,i)=>v===snowLab.snow.initial[i] && snowLab.snow.pack[i]===0)',
    ),
  );
  let cameraRewrite = null;
  if (fake) {
    await select('glass');
    await cameraPermission('granted');
    await click('#inputSwitch');
    await until('snowLab.mode==="camera" && snowLab.hands.pen?.down', 30000);
    await click('#fresh');
    await until('!snowLab.scene.active.fall');
    const coveredRevision = await evaluate('snowLab.snow.revision');
    await until('snowLab.hands.pen && !snowLab.hands.pen.down');
    await sleep(220);
    assert.equal(await evaluate('snowLab.snow.revision'), coveredRevision);
    await until('snowLab.hands.pen?.down && snowLab.snow.revision>' + coveredRevision, 30000);
    await click('#inputSwitch');
    cameraRewrite = true;
  }
  await call('Emulation.setEmulatedMedia', { features: [] });
  const weatherChecks = [];
  for (const id of ['thin', 'deep', 'glass']) {
    await select(id);
    assert.equal(
      await evaluate('document.querySelector("#weather").getAttribute("aria-pressed")'),
      'false',
    );
    const [x, y] = await testPoint(0.53, 0.49);
    const tick = await evaluate('snowLab.snow.revision');
    await click('#weather');
    await until('!document.querySelector("#falling").hidden && snowLab.snow.revision>' + tick);
    await until(
      '(()=>{const c=document.querySelector("#falling"),a=c.getContext("2d").getImageData(0,0,c.width,c.height).data;for(let i=3;i<a.length;i+=4)if(a[i]>30)return true;return false;})()',
    );
    await stroke([
      [x - 36, y],
      [x + 36, y],
    ]);
    const written = await at(0.53, 0.49);
    assert.ok(id === 'deep' ? written < 3.7 : written < 0.09);
    if (id === 'glass') await photo('车窗-持续降雪.jpg');
    await click('#weather');
    await until('document.querySelector("#falling").hidden');
    const stopped = await evaluate('snowLab.snow.revision');
    await sleep(240);
    assert.equal(await evaluate('snowLab.snow.revision'), stopped);
    weatherChecks.push({ scene: id, flightsVisible: true, strokeDepth: written, stopped: true });
  }
  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  await click('#weather');
  const quietStart = await evaluate('snowLab.snow.revision');
  await until('snowLab.snow.revision>' + quietStart + ' && document.querySelector("#falling").hidden');
  await click('#leave');
  await click('#pointer');
  await until('document.querySelector("#weather").getAttribute("aria-pressed")==="false"');
  const result = {
    weatherChecks,
    pristine,
    cleared,
    covered,
    blank,
    groove,
    filling,
    restored,
    allCellsRestored: reset,
    cameraRewrite,
    scenesKept: true,
    unwritableTrim: true,
    rewrite: true,
    errors,
    external,
  };
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  await writeFile(path.join(out, '新雪与车窗实测.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}
