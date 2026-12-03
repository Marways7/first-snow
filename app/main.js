import { Flurries } from './flurries.js';
import { View } from './space.js';
import { Scene } from './render.js';
import { WritingAudio } from './audio.js';
import { Camera } from './hands.js';
import { HandInput } from './pointing.js';
import { drawHand } from './hand-mesh.js';
import { decorate, icon } from './icons.js';

const el = (id) => document.getElementById(id);
const snowCanvas = /** @type {HTMLCanvasElement} */ (el('snow')),
  overlay = /** @type {HTMLCanvasElement} */ (el('motion'));
const ctx = overlay.getContext('2d'),
  dialog = /** @type {HTMLDialogElement} */ (el('details'));
const zoom = /** @type {HTMLInputElement} */ (el('zoom')),
  width = /** @type {HTMLInputElement} */ (el('width'));
const fresh = /** @type {HTMLButtonElement} */ (el('fresh')),
  weather = /** @type {HTMLButtonElement} */ (el('weather')),
  flakes = new Flurries(el('falling')),
  reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function syncWeather() {
  const falling = !!scene.active?.fall;
  fresh.disabled = selecting || falling;
  fresh.textContent = falling ? '正在落雪…' : '下一场新雪';
  weather.disabled = selecting;
  weather.setAttribute('aria-pressed', String(snowing));
  weather.textContent = snowing ? '停止下雪' : '开始下雪';
}
const view = new View(),
  scene = new Scene(snowCanvas, view, /** @type {HTMLCanvasElement} */ (el('surface'))),
  audio = new WritingAudio(),
  hands = new HandInput();
let mode = 'intro',
  kind = 'thin',
  pointer = null,
  pen = null,
  lastPen = null,
  lastPenAt = -Infinity,
  lastId = null,
  lastTime = 0,
  frameAt = 0,
  guideTimer,
  selecting = false,
  sceneSerial = 0;
let snowing = false,
  liftAfterCover = false,
  missingSince = null;
let cameraFrames = 0,
  seenHands = 0,
  hasWrittenWithHand = false;
decorate();
function guidance(message = '', hold = 0) {
  const box = el('guidance');
  clearTimeout(guideTimer);
  box.textContent = message;
  box.hidden = !message;
  if (hold)
    guideTimer = setTimeout(() => {
      box.hidden = true;
    }, hold);
}
let handBounds = null,
  handDirty = false,
  penId = null,
  penIdAt = -Infinity;
function eraseHand() {
  if (handBounds) {
    const { x, y, w, h } = handBounds;
    ctx.clearRect(x, y, w, h);
    handBounds = null;
  }
}
function clearHand() {
  eraseHand();
  pen = null;
  lastPen = null;
  lastPenAt = -Infinity;
  penId = null;
  handDirty = false;
}
function queueHand() {
  handDirty = true;
}
// The detector drops a frame now and then. The last hand stays on screen for a moment
// so neither the photo nor the hint blinks; no stroke is written while it is missing.
function visiblePen(now) {
  return pen ?? (lastPen && now - lastPenAt <= 160 ? { ...lastPen, down: false } : null);
}
function paintHand() {
  handDirty = false;
  eraseHand();
  const now = performance.now(),
    shown = visiblePen(now),
    portrait = camera.portrait;
  if ((shown?.id ?? null) !== penId) {
    penId = shown?.id ?? null;
    penIdAt = now;
  }
  // A cutout outlives a short detection gap and a track that was just renumbered, so
  // the hand photo fades out instead of blinking back to the fingertip dot.
  const age = portrait ? now - portrait.time : Infinity,
    usable =
      !!portrait && !!shown && age <= 360 && (portrait.owner === shown.id || now - penIdAt <= 180);
  handBounds = drawHand(ctx, shown, view, usable ? portrait : null, usable ? Math.min(1, (360 - age) / 120) : 1);
}
function lift() {
  scene.active?.snow.lift();
  if (lastId !== null) audio.stop();
  lastId = null;
  lastTime = 0;
}
function interrupt() {
  if (pointer !== null && snowCanvas.hasPointerCapture(pointer))
    snowCanvas.releasePointerCapture(pointer);
  pointer = null;
  lift();
  hands.reset();
  clearHand();
}
function write(u, v, id, time) {
  const p = view.pick(u, v),
    dt = lastId === id ? (time - lastTime) / 1000 : 0.03;
  if (lastId !== id) lift();
  const event = scene.active.snow.write({ ...p, id, time, r: Number(width.value) / 20 });
  if (!event && !scene.active.snow.contacts.has(id)) {
    lift();
    return;
  }
  if (event?.swept > 0) audio.motion(event, dt, u, kind);
  lastId = id;
  if (event || !lastTime) lastTime = time;
}
function cameraFrame(frame) {
  if (mode !== 'camera' || dialog.open || selecting || !scene.active || scene.active.fall) return;
  frameAt = performance.now();
  cameraFrames++;
  seenHands += frame.landmarks.length;
  // A slow delegate still tracks. Only a frame far too old to place a stroke is
  // skipped, and then the stroke lifts while the hand stays on screen.
  if (frameAt - frame.time > Math.max(260, frame.ms * 4 + 120)) {
    lift();
    guidance('画面延迟，先张开手再落笔。');
    return;
  }
  pen = hands.update(frame);
  if (pen) {
    lastPen = pen;
    lastPenAt = frameAt;
  }
  if (liftAfterCover) {
    if (frame.landmarks.length) missingSince = null;
    else missingSince ??= frame.time;
    const lifted = pen && hands.tracks.every((t) => !t.hand.held);
    if (lifted || (missingSince !== null && frame.time - missingSince >= 180)) {
      liftAfterCover = false;
      missingSince = null;
    } else {
      if (pen) pen = { ...pen, down: false };
      queueHand();
      const hint = '新雪落定。弯回食指，再伸出写下一笔。';
      if (el('guidance').textContent !== hint) guidance(hint);
      return;
    }
  }
  if (pen?.down) {
    if (pen.start && lastId !== pen.id) write(pen.start.u, pen.start.v, pen.id, pen.start.time);
    write(pen.u, pen.v, pen.id, frame.time);
    scene.draw();
    hasWrittenWithHand = true;
  } else lift();
  queueHand();
  const shown = visiblePen(frameAt);
  const hint =
    frame.light < 28
      ? '让光线照到指尖。'
      : !shown
        ? '把写字的手移入画面。'
        : !hasWrittenWithHand && !shown.down
          ? '只伸出食指写字，其余四指自然收回。'
          : '';
  if (el('guidance').textContent !== hint) guidance(hint);
}
const camera = new Camera(
  el('video'),
  cameraFrame,
  (message) => {
    if (mode !== 'camera') return;
    enterPointer(message);
  },
  () => {
    if (mode === 'camera') guidance('只伸出食指写字，弯回食指或张开手掌即可提笔。');
  },
  () => pen,
  queueHand,
);
function unlock() {
  void audio.unlock().catch(() => guidance('声音暂时无法播放，可以继续写字。', 3200));
}
function setMode(next) {
  interrupt();
  camera.stop();
  mode = next;
  liftAfterCover = false;
  missingSince = null;
  if (next === 'intro') {
    snowing = false;
    flakes.reset();
    syncWeather();
  }
  const play = next !== 'intro';
  document.body.classList.toggle('play', play);
  if (!play) void select('thin');
  el('intro').hidden = play;
  el('conditions').hidden = play;
  el('controls').hidden = !play;
  el('inputSwitch').textContent = next === 'camera' ? '换用鼠标或触屏' : '换用摄像头';
  guidance();
}
function enterPointer(message = '按住左键或用手指拖动，松开换笔。') {
  setMode('pointer');
  unlock();
  guidance(message, message.startsWith('按') ? 3700 : 6500);
}
function enterCamera() {
  hasWrittenWithHand = false;
  setMode('camera');
  unlock();
  guidance('正在打开本地摄像头…');
  void camera.start();
}
let displayRatio = devicePixelRatio;
function resize() {
  displayRatio = devicePixelRatio;
  interrupt();
  const w = innerWidth,
    h = innerHeight;
  scene.resize(w, h);
  overlay.width = snowCanvas.width;
  overlay.height = snowCanvas.height;
  ctx.setTransform(overlay.width / w, 0, 0, overlay.height / h, 0, 0);
}
async function select(value) {
  const serial = ++sceneSerial;
  liftAfterCover = false;
  missingSince = null;
  interrupt();
  selecting = true;
  syncWeather();
  try {
    if (!(await scene.select(value))) return;
    if (kind !== value) flakes.reset();
    kind = value;
    document.body.dataset.place = kind;
    zoom.value = String(Math.round(view.zoom * 100));
    el('zoomRead').textContent = zoom.value + '%';
    for (const k of ['thin', 'deep', 'glass']) el(k).setAttribute('aria-pressed', String(k === kind));
  } catch {
    guidance('雪地素材未能载入，请刷新后重试。');
  } finally {
    if (sceneSerial === serial) {
      selecting = false;
      syncWeather();
    }
  }
}
function setZoom(value, u = 0.5, v = 0.5) {
  interrupt();
  view.setZoom(value, u, v);
  scene.invalid = true;
  zoom.value = String(Math.round(view.zoom * 100));
  el('zoomRead').textContent = zoom.value + '%';
}
let lastSampleTime = -Infinity,
  lastSampleX = NaN,
  lastSampleY = NaN,
  lastPresentation = -Infinity;
function presentPointer(force = false) {
  const now = performance.now();
  if (force || now - lastPresentation >= 7) {
    scene.draw();
    lastPresentation = now;
  }
}
function pointerSample(e) {
  if (e.timeStamp < lastSampleTime || (e.clientX === lastSampleX && e.clientY === lastSampleY)) return;
  lastSampleTime = e.timeStamp;
  lastSampleX = e.clientX;
  lastSampleY = e.clientY;
  write(e.clientX / view.width, e.clientY / view.height, 'pointer-' + e.pointerId, e.timeStamp);
}
snowCanvas.addEventListener('pointerdown', (e) => {
  if (
    mode !== 'pointer' ||
    dialog.open ||
    selecting ||
    !scene.active ||
    scene.active.fall ||
    pointer !== null ||
    !e.isPrimary ||
    e.button !== 0
  )
    return;
  e.preventDefault();
  pointer = e.pointerId;
  lastSampleTime = -Infinity;
  lastSampleX = NaN;
  lastSampleY = NaN;
  snowCanvas.setPointerCapture(pointer);
  guidance();
  pointerSample(e);
  presentPointer(true);
});
function pointerMove(e) {
  if (pointer !== e.pointerId || mode !== 'pointer') return;
  if (!(e.buttons & 1)) {
    interrupt();
    return;
  }
  if (!snowCanvas.hasPointerCapture(pointer)) snowCanvas.setPointerCapture(pointer);
  for (const sample of e.getCoalescedEvents?.() ?? []) pointerSample(sample);
  pointerSample(e);
  presentPointer();
}
snowCanvas.addEventListener('pointerrawupdate', pointerMove);
snowCanvas.addEventListener('pointermove', pointerMove);
snowCanvas.addEventListener('pointerup', (e) => {
  if (pointer === e.pointerId) {
    pointerSample(e);
    presentPointer(true);
    interrupt();
  }
});
snowCanvas.addEventListener('pointercancel', (e) => {
  if (pointer === e.pointerId) interrupt();
});
snowCanvas.addEventListener('lostpointercapture', (e) => {
  if (pointer !== e.pointerId) return;
  // Some browsers release capture on the first move after a context click.
  // Continue only when the same depressed pointer is visibly over the writing surface.
  if (!(e.buttons & 1) || document.elementFromPoint(e.clientX, e.clientY) !== snowCanvas) interrupt();
});
snowCanvas.addEventListener('pointerleave', (e) => {
  if (pointer === e.pointerId && !snowCanvas.hasPointerCapture(pointer)) interrupt();
});
snowCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
snowCanvas.addEventListener(
  'wheel',
  (e) => {
    if (mode === 'intro') return;
    e.preventDefault();
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.height : 1);
    setZoom(view.zoom * Math.exp(-dy * 0.0018), e.clientX / view.width, e.clientY / view.height);
  },
  { passive: false },
);
zoom.oninput = () => setZoom(Number(zoom.value) / 100);
width.oninput = () => {
  interrupt();
  el('widthRead').textContent = width.value + ' 毫米';
};
for (const id of ['thin', 'deep', 'glass']) el(id).onclick = () => select(id);
fresh.onclick = () => {
  if (mode === 'intro' || selecting || !scene.active || scene.active.fall) return;
  liftAfterCover = mode === 'camera' && !!pen?.hand.held;
  missingSince = null;
  interrupt();
  guidance();
  flakes.reset();
  scene.startSnowfall(performance.now(), reducedMotion.matches ? 350 : 3300);
  syncWeather();
};
weather.onclick = () => {
  snowing = !snowing;
  syncWeather();
};
el('camera').onclick = enterCamera;
el('pointer').onclick = () => enterPointer();
el('inputSwitch').onclick = () => (mode === 'camera' ? enterPointer() : enterCamera());
el('leave').onclick = () => setMode('intro');
el('sound').onclick = () => {
  audio.mute(!audio.muted);
  if (!audio.muted) unlock();
  el('sound').innerHTML = icon(audio.muted ? 'mute' : 'volume');
  const label = audio.muted ? '开启声音' : '关闭声音';
  el('sound').setAttribute('aria-label', label);
  el('sound').title = label;
  el('sound').setAttribute('aria-pressed', String(!audio.muted));
};
el('help').onclick = () => {
  interrupt();
  dialog.showModal();
};
el('full').onclick = () => {
  void (
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  ).catch(() => guidance('当前窗口无法进入全屏。', 2500));
};
document.addEventListener('fullscreenchange', () => {
  const label = document.fullscreenElement ? '退出全屏' : '全屏';
  el('full').setAttribute('aria-label', label);
  el('full').title = label;
});
window.addEventListener('resize', resize);
window.addEventListener('blur', interrupt);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    flakes.reset();
    interrupt();
    if (mode === 'camera') setMode('intro');
  }
});
window.addEventListener('pagehide', () => {
  interrupt();
  camera.stop();
});
function draw(t) {
  if (displayRatio !== devicePixelRatio) resize();
  if (mode === 'camera' && pen && t - frameAt > Math.max(230, camera.inferMs * 3 + 100)) {
    interrupt();
    guidance('追踪中断，请把手重新移入镜头。');
  }
  if (mode !== 'intro') {
    if (scene.active?.fall && scene.advanceSnowfall(t)) {
      flakes.reset();
      interrupt();
      syncWeather();
      guidance('新雪落定，可以重新写了。', 1800);
    }
    scene.draw();
  }
  flakes.draw(
    t,
    view,
    mode !== 'intro' && !selecting && !!scene.active,
    snowing,
    scene.active?.fall,
    kind,
    reducedMotion.matches,
    (x, z, radius, depth) => scene.land(x, z, radius, depth),
  );
  if (handDirty) paintHand();
  requestAnimationFrame(draw);
}
resize();
void select('thin');
requestAnimationFrame(draw);
if (new URLSearchParams(location.search).has('measure'))
  Object.assign(window, {
    snowLab: {
      scene,
      view,
      audio,
      hands,
      camera,
      get snow() {
        return scene.active?.snow;
      },
      get mode() {
        return mode;
      },
      get cameraFrames() {
        return cameraFrames;
      },
      get seenHands() {
        return seenHands;
      },
    },
  });
