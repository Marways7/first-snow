import { readFile, writeFile } from 'node:fs/promises';
import { HandInput } from '../app/pointing.js';

// Read recorded light fields through the shipped model. Only the test harness
// receives the frames; the application never accesses this contact sheet.
export async function measurePoses(evaluate) {
  const encoded = (await readFile(new URL('./fixtures/hand-poses.png', import.meta.url))).toString(
    'base64',
  );
  const frames = await evaluate('(' + String(detect) + ')(' + JSON.stringify(encoded) + ')');
  if (process.env.SNOW_POSE_TRACE) await writeFile(process.env.SNOW_POSE_TRACE, JSON.stringify(frames));
  return scorePoses(frames, HandInput);
}
export function scorePoses(cases, Input) {
  const stationary = [];
  let detected = 0,
    pointing = 0,
    other = 0,
    open = 0,
    missed = [];
  for (const group of cases) {
    const h = new Input();
    let previous;
    let hit = false,
      tracked = false,
      wrong = false,
      openMark = false;
    for (const f of group.frames) {
      const pen = h.update(f);
      if (f.pose === 1) {
        tracked ||= f.landmarks.length > 0;
        if (f.repeat < 5) hit ||= !!pen?.down;
        if (f.repeat >= 8 && pen?.down && previous?.down)
          stationary.push(Math.hypot((pen.u - previous.u) * 1280, (pen.v - previous.v) * 720));
      }
      previous = pen;
      if (f.pose === 7 || f.pose === 8 || f.pose === 9) wrong ||= !!pen?.down;
      if (f.pose === 5 && f.repeat >= 1) openMark ||= !!pen?.down;
    }
    detected += Number(tracked);
    pointing += Number(hit);
    other += Number(wrong);
    open += Number(openMark);
    if (!hit) missed.push(group.label);
  }
  return {
    cases: cases.length,
    handDetected: detected,
    stationaryP95Pixels: stationary.length
      ? +stationary.sort((a, b) => a - b)[Math.floor(0.95 * stationary.length)].toFixed(2)
      : null,
    pointing,
    wrongOtherFinger: other,
    wrongOpen: open,
    missed,
  };
}
async function detect(encoded) {
  const image = new Image();
  image.src = 'data:image/png;base64,' + encoded;
  await image.decode();
  const { script, embedded } = snowLab.camera.trackerAssets();
  const worker = new Worker(script);
  function request(data, transfer = []) {
    return new Promise((resolve, reject) => {
      worker.onerror = (e) => reject(Error(e.message));
      worker.onmessage = (e) =>
        e.data.type === 'error' ? reject(Error(e.data.message)) : resolve(e.data);
      worker.postMessage(data, transfer);
    });
  }
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  const cases = [];
  let time = performance.now();
  try {
    await request({ type: 'init', embedded });
    for (let column = 0; column < 8; column++)
      for (let variant = 0; variant < 3; variant++) {
        const frames = [],
          size = [245, 205, 177][variant];
        for (const [pose, repeats] of [
          [-1, 2],
          [5, 3],
          [1, 12],
          [9, 4],
          [5, 3],
          [7, 3],
          [5, 3],
          [8, 3],
        ]) {
          for (let repeat = 0; repeat < repeats; repeat++) {
            ctx.fillStyle = '#afb3b1';
            ctx.fillRect(0, 0, 480, 360);
            if (pose !== -1) {
              ctx.save();
              ctx.translate(240 + Math.min(repeat, 4) * 1.7, 183);
              ctx.rotate([0, 0.47, -0.61][variant]);
              ctx.scale(variant === 1 ? -1 : 1, 1);
              ctx.filter = variant === 2 ? 'brightness(0.72)' : 'none';
              ctx.drawImage(
                image,
                column * 100,
                [5, 7, 8, 9, 1].indexOf(pose) * 100,
                100,
                100,
                -size / 2,
                -size / 2,
                size,
                size,
              );
              ctx.restore();
            }
            const bitmap = await createImageBitmap(canvas);
            time += 48;
            const r = await request({ type: 'frame', bitmap, time }, [bitmap]);
            frames.push({
              time,
              aspect: r.aspect,
              landmarks: r.landmarks,
              world: r.world,
              sides: r.sides,
              pose,
              repeat,
            });
          }
        }
        cases.push({ label: column + '-' + variant, frames });
      }
  } finally {
    worker.terminate();
  }
  return cases;
}
