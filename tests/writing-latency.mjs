import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

function probe() {
  const lab = window.snowLab,
    field = lab.snow,
    scene = lab.scene,
    cam = lab.camera;
  const write = field.write.bind(field),
    draw = scene.draw.bind(scene),
    onFrame = cam.onFrame.bind(cam);
  const data = { camera: [], pointer: [] },
    path = [],
    capture = [];
  let calibrated,
    pending = null,
    stroke = 0,
    lastDown = false;
  field.write = (p) => {
    const begin = performance.now(),
      result = write(p),
      ms = performance.now() - begin;
    if (result?.swept > 0) {
      if (!pending) pending = { mode: lab.mode, latest: p.time, ready: begin, cpu: 0, stroke };
      pending.latest = lab.mode === 'camera' ? calibrated : p.time;
      pending.cpu += ms;
    }
    return result;
  };
  scene.draw = () => {
    const changed = !!field.dirty,
      begin = performance.now();
    draw();
    if (changed && pending) {
      const t = performance.now(),
        p = pending;
      pending = null;
      data[p.mode]?.push({
        t,
        stroke: p.stroke,
        age: t - p.latest,
        physics: p.cpu,
        draw: t - begin,
        queue: begin - p.ready,
      });
    }
  };
  cam.onFrame = (f) => {
    const begin = performance.now();
    calibrated = f.captured;
    const result = onFrame(f),
      p = lab.hands.pen;
    if (p?.down) {
      path.push([f.time, p.u, p.v, stroke]);
      capture.push({ age: begin - calibrated, inference: f.ms });
    }
    if (lastDown && !p?.down) stroke++;
    lastDown = !!p?.down;
    return result;
  };
  window.latencyRun = { data, path, capture };
}
function quantiles(values) {
  const a = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!a.length) return null;
  const at = (p) => +a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(2);
  return { p50: at(0.5), p95: at(0.95), samples: a.length };
}
function summarize(rows) {
  const gaps = [];
  for (let i = 1; i < rows.length; i++)
    if (rows[i].stroke === rows[i - 1].stroke && rows[i].t - rows[i - 1].t < 230)
      gaps.push(rows[i].t - rows[i - 1].t);
  return {
    inputToSubmit: quantiles(rows.map((r) => r.age)),
    queue: quantiles(rows.map((r) => r.queue)),
    physics: quantiles(rows.map((r) => r.physics)),
    drawing: quantiles(rows.map((r) => r.draw)),
    updates: quantiles(gaps),
  };
}
export async function measureLatency({ call, click, evaluate, until, sleep, url, out, fake }) {
  assert.ok(fake, 'Set SNOW_VIDEO to the 30 fps local replay');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await until("document.querySelector('#snow').width===2560");
  await evaluate(
    "document.querySelector('#zoom').value='180';document.querySelector('#zoom').dispatchEvent(new Event('input'))",
  );
  await evaluate('(' + String(probe) + ')()');
  await call(
    'Browser.setPermission',
    { permission: { name: 'camera' }, setting: 'granted', origin: new URL(url).origin },
    null,
  );
  await click('#camera');
  const snowing = process.env.SNOW_LATENCY_WEATHER === '1';
  if (snowing) await click('#weather');
  await until('snowLab.cameraFrames>0', 30000);
  await until('latencyRun.path.length>=85 && new Set(latencyRun.path.map(p=>p[3])).size>=2', 50000);
  await click('#inputSwitch');
  const before = await evaluate('latencyRun');
  const strokes = new Map();
  for (const p of before.path) {
    if (!strokes.has(p[3])) strokes.set(p[3], []);
    strokes.get(p[3]).push(p);
  }
  const group = [...strokes.values()].sort((a, b) => b.length - a.length)[0];
  assert.ok(group.length > 12);
  const px = (p) => ({ x: p[1] * 1280, y: p[2] * 720 });
  // Replay the observed centreline 24 CSS pixels away.
  const mouse = (type, p, buttons) =>
    call('Input.dispatchMouseEvent', {
      type,
      ...px(p),
      y: p[2] * 720 + 24,
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons,
      clickCount: type === 'mouseMoved' ? 0 : 1,
    });
  await mouse('mousePressed', group[0], 1);
  const start = performance.now();
  for (const p of group.slice(1)) {
    const deadline = start + p[0] - group[0][0];
    if (deadline > performance.now()) await sleep(deadline - performance.now());
    await mouse('mouseMoved', p, 1);
  }
  await mouse('mouseReleased', group.at(-1), 0);
  await sleep(100);
  const run = await evaluate('latencyRun'),
    result = {
      viewport: '1280x720 @2x, 180%',
      snowing,
      camera: summarize(run.data.camera),
      pointer: summarize(run.data.pointer),
      cameraResult: quantiles(run.capture.map((f) => f.age)),
      inference: quantiles(run.capture.map((f) => f.inference)),
      pointerPathSamples: group.length,
    };
  assert.ok(
    result.camera.inputToSubmit?.samples >= run.data.camera.length * 0.95,
    'Insufficient frames paired with capture timestamps',
  );
  assert.ok(run.data.camera.length > 24 && run.data.pointer.length > 12);
  await writeFile(path.join(out, '书写延迟.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}
