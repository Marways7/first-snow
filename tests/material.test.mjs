import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Snow, NX, CELL } from '../app/snow.js';
import { Camera } from '../app/hands.js';
import { CaptureClock } from '../app/capture-clock.js';
import { View } from '../app/space.js';
import { HandInput } from '../app/pointing.js';
const point = (snow, x, z, id = 1, r = 0.3) => snow.write({ x, z, r, id });
const close = (a, b, epsilon = 1e-5) => assert.ok(Math.abs(a - b) < epsilon, [a, b].join(' ≠ '));
// Anatomical test hand in metres; only the requested fingers are extended.
function gesture(fingers = [5], offset = 0, thumbOut = false) {
  const xyz = (x, y, z = 0) => ({ x, y, z });
  const w = [
    xyz(0, 0.09),
    xyz(-0.028, 0.075),
    xyz(-0.041, 0.049),
    xyz(-0.029, 0.033),
    thumbOut ? xyz(-0.082, 0.026) : xyz(-0.012, 0.025),
  ];
  for (const [k, x] of [-0.033, -0.011, 0.012, 0.033].entries()) {
    const base = 5 + 4 * k;
    w.push(xyz(x, 0));
    if (fingers.includes(base)) w.push(xyz(x, -0.026), xyz(x, -0.047), xyz(x, -0.068));
    else w.push(xyz(x, -0.013, 0.023), xyz(x, 0.005, 0.032), xyz(x, 0.022, 0.018));
  }
  const m = w.map((p) => xyz(0.5 + offset + p.x * 2, 0.5 + p.y * 2, p.z));
  return { m, w };
}
const simulate = (input, t, ...states) =>
  input.update({ time: t, aspect: 1, landmarks: states.map((s) => s.m), world: states.map((s) => s.w) });

test('只伸食指落笔，握拳、张掌、多指、伸拇指均在当帧收笔', () => {
  const h = new HandInput();
  let t = 0;
  for (const other of [
    gesture([]),
    gesture([5, 9, 13, 17]),
    gesture([5, 9]),
    gesture([9]),
    gesture([5], 0, true),
    gesture([5, 17]),
    gesture([13]),
    gesture([17]),
  ]) {
    for (let k = 0; k < 3; k++) assert.equal(simulate(h, (t += 33), other).down, false);
    assert.equal(simulate(h, (t += 33), gesture()).down, true);
    assert.equal(simulate(h, (t += 33), other).down, false);
  }
});
test('入镜与丢失后需重新确认，保住新笔起点，跳到远处不连线', () => {
  const h = new HandInput();
  assert.equal(simulate(h, 0, gesture()).down, false);
  const pen = simulate(h, 33, gesture([5], 0.01));
  assert.ok(pen.down && pen.start.time === 0);
  assert.equal(simulate(h, 66), null);
  assert.equal(simulate(h, 99, gesture()).down, false);
  assert.equal(simulate(h, 132, gesture()).down, true);
  const far = simulate(h, 165, gesture([5], 0.3));
  assert.ok(!far.down && far.id !== pen.id);
  assert.equal(simulate(h, 560, gesture()).down, false);
});
test('左右手都能写，另一手张掌不抢笔，两手交叠收笔', () => {
  const h = new HandInput();
  const open = gesture([5, 9, 13, 17], -0.21),
    index = gesture([5], 0.2);
  simulate(h, 1, open, index);
  const active = simulate(h, 34, index, open);
  assert.ok(active.down && active.hand.x > 0.5);
  assert.equal(simulate(h, 67, open, index).id, active.id);
  assert.equal(simulate(h, 100, gesture(), gesture([5], 0.02)), null);
  const mirrored = gesture();
  for (const p of mirrored.w) p.x = -p.x;
  simulate(h, 133, mirrored);
  assert.ok(simulate(h, 166, mirrored).down);
});
test('旧版捏合照片的关节回放不留痕', () => {
  const h = new HandInput(),
    decode = (a) => a.map(([x, y, z]) => ({ x, y, z }));
  for (const f of JSON.parse(
    readFileSync(new URL('./fixtures/side-pinch.json', import.meta.url), 'utf8'),
  )) {
    const pen = h.update({
      time: f.ms,
      aspect: 4 / 3,
      landmarks: [decode(f.screen)],
      world: [decode(f.world)],
    });
    assert.equal(!!pen?.down, false);
  }
});
test('连续划动跟上指尖，遮挡和无效关节点收笔', () => {
  const h = new HandInput();
  simulate(h, 0, gesture([]));
  for (let k = 1; k < 8; k++) {
    const p = simulate(h, k * 33, gesture([5], k * 0.025));
    assert.ok(p.down && Math.abs(p.hand.u - p.u) * 1280 < 2);
  }
  const bad = gesture();
  bad.w[16].x = NaN;
  assert.equal(simulate(h, 280, bad), null);
});
test('陡峭的新雪脊向低处转移积雪，平坦的未扰动雪面保持原高度', () => {
  const s = new Snow(),
    i = 300 * NX + 420;
  s.amount[i] += 0.8;
  const mass = s.mass(),
    before = s.height(i),
    flat = s.at(90, 65);
  s.settle(415, 295, 425, 305);
  assert.ok(s.height(i) < before);
  close(s.mass(), mass);
  assert.equal(s.at(90, 65), flat);
  assert.ok([i - 1, i + 1, i - NX, i + NX].some((j) => s.amount[j] > s.initial[j]));
});
test('薄雪实露底，集中在毫米尺度，扫出的雪留在沟边', () => {
  const s = new Snow(),
    start = s.mass();
  point(s, 40, 45);
  point(s, 50, 45);
  assert.ok(s.at(45, 45) < 0.02);
  assert.ok(s.at(45, 46.2) > 0.2);
  const n = Array.from({ length: 21 }, (_, j) => s.at(45, 44 + j * 0.1)).filter((h) => h < 0.1).length;
  assert.ok(n >= 3 && n <= 7, '露底宽度 ' + n + 'mm');
  const row = Math.floor(45 / CELL);
  let banks = 0;
  for (let z = row - 8; z < row + 8; z++)
    for (let x = Math.floor(41 / CELL); x < Math.floor(49 / CELL); x++) {
      const i = z * NX + x;
      if (s.amount[i] > s.initial[i] + 0.02) banks++;
    }
  assert.ok(banks > 30);
  close(start, s.mass());
});
test('重复书写扫动的雪量减少，停住不挖深，松开后没有波纹', () => {
  const s = new Snow();
  point(s, 32, 45);
  const first = point(s, 45, 45);
  const rev = s.revision;
  for (let i = 0; i < 100; i++) assert.equal(point(s, 45, 45), null);
  assert.equal(s.revision, rev);
  s.lift();
  point(s, 32, 45);
  const second = point(s, 45, 45);
  assert.ok(second.swept < first.swept * 0.25);
  const height = s.at(45, 45);
  s.lift();
  point(s, 93, 45, 2);
  close(s.at(45, 45), height);
  assert.ok(s.at(63, 45) > 0.2);
});
test('厚雪保留厚底，边缘书写和两场景各自守恒', () => {
  const s = new Snow('deep'),
    m = s.mass(),
    h = s.at(37, 25);
  point(s, 32, 25);
  point(s, 44, 25);
  assert.ok(s.at(37, 25) < h - 0.32 && s.at(37, 25) > 2.7);
  s.lift();
  point(s, 0.01, 0.01);
  point(s, 0, 9);
  close(m, s.mass());
});
test('缩放对准同一个地面位置，近景与远景可逆', () => {
  const v = new View();
  v.resize(1280, 720);
  const p = v.pick(0.39, 0.63),
    size = v.scale;
  v.setZoom(1.7, 0.39, 0.63);
  close(v.scale / size, 1.7);
  close(v.pick(0.39, 0.63).x, p.x);
  close(v.project(p.x, p.z).y, 720 * 0.63);
  v.setZoom(0.72);
  assert.ok(v.scale < size);
  v.resize(390, 844);
  const q = v.pick(0.1, 0.9);
  close(v.project(q.x, q.z).x, 39);
});

test('摄像头用两个不同采集帧校准时钟，迟到帧不改变换算', () => {
  const clock = new CaptureClock(),
    origin = 48700311;
  clock.arrived(origin, 101);
  clock.presented(100, 0);
  clock.presented(100, 0);
  assert.equal(clock.captured(origin), undefined);
  clock.arrived(origin + 33, 134);
  clock.presented(133, 33);
  assert.equal(clock.captured(origin + 66), 166);
  assert.equal(clock.arrived(origin + 66, 220), 167);
  clock.presented(199, 99);
  assert.equal(clock.captured(origin + 66), 166);
});
test('识别繁忙时仅保留最新帧，离开摄像头模式即释放待处理帧', () => {
  const camera = new Camera({}, null, null, null, null, null),
    closed = [];
  camera.busy = true;
  for (let n = 1; n <= 3; n++)
    camera.offerFrame(
      {
        raw: {
          close() {
            closed.push(n);
          },
        },
        time: n,
      },
      camera.serial,
    );
  assert.deepEqual(closed, [1, 2]);
  assert.equal(camera.latestFrame.time, 3);
  camera.stop();
  assert.deepEqual(closed, [1, 2, 3]);
  assert.equal(camera.latestFrame, null);
});
test('视频回调取帧时沿用浏览器采集时间，退出后不再提交', () => {
  let next,
    callback = 0;
  const video = {
    requestVideoFrameCallback(fn) {
      next = fn;
      return ++callback;
    },
    cancelVideoFrameCallback() {},
  };
  const camera = new Camera(video, null, null, null, null, null),
    seen = [];
  camera.offerFrame = (f) => seen.push(f);
  camera.schedule(camera.serial);
  next(120, { captureTime: 105, mediaTime: 0.02 });
  assert.equal(seen[0].time, 105);
  assert.equal(seen[0].captured, 105);
  camera.stop();
  next(150, { captureTime: 139, mediaTime: 0.053 });
  assert.equal(seen.length, 1);
});

test('车窗下侧承接更多拨开的雪，车窗与平地划雪都守恒', () => {
  const measure = (kind) => {
    const s = new Snow(kind),
      before = s.mass();
    point(s, 52, 48);
    point(s, 66, 48);
    let lower = 0,
      upper = 0;
    for (let z = Math.floor(46 / CELL); z <= Math.ceil(50 / CELL); z++)
      for (let x = Math.floor(53 / CELL); x < Math.ceil(65 / CELL); x++) {
        const i = z * NX + x,
          excess = Math.max(0, s.amount[i] - s.initial[i]);
        if ((z + 0.5) * CELL > 48) lower += excess;
        else upper += excess;
      }
    close(before, s.mass());
    return lower / (upper + lower);
  };
  assert.ok(measure('glass') > measure('thin') + 0.04);
});
test('新雪逐步填沟，覆盖完成后表面高度和压实状态可供重新书写', () => {
  for (const kind of ['thin', 'deep', 'glass']) {
    const s = new Snow(kind),
      height = s.at(46, 35);
    point(s, 40, 35);
    point(s, 50, 35);
    s.lift();
    const rect = s.dirty,
      bottom = s.at(46, 35);
    s.cover(rect, 0, 0.48);
    const middle = s.at(46, 35);
    assert.ok(bottom < middle && middle < height);
    s.cover(rect, 0.48, 1);
    assert.equal(s.at(46, 35), height);
    assert.ok(s.pack.every((v) => v === 0));
    point(s, 40, 35);
    point(s, 50, 35);
    assert.equal(s.at(46, 35), bottom);
  }
});

test('新落雪增加全场质量，车窗留雪较少，重复拨开后仍可见玻璃', () => {
  const glass = new Snow('glass'),
    level = glass.at(70, 28),
    mass = glass.mass();
  const extra = glass.nextDeposit();
  assert.ok(extra > 0 && extra < new Snow('thin').nextDeposit());
  glass.blanket += extra;
  close(glass.at(70, 28), level + extra);
  close(glass.mass() - mass, 144 * 96 * extra * 0.12);
  const start = glass.mass();
  point(glass, 65, 28);
  point(glass, 75, 28);
  assert.ok(glass.at(70, 28) < 0.06);
  close(glass.mass(), start);
});

test('飘雪落在接触点，增加局部雪量，保住笔迹、当前笔和玻璃边框', () => {
  const mask = { data: Uint8Array.of(1, 0), width: 2, height: 1 };
  for (const kind of ['thin', 'deep', 'glass']) {
    const s = new Snow(kind, mask);
    point(s, 39, 45);
    point(s, 41, 45);
    const groove = s.at(40, 45),
      outside = s.at(42, 45),
      mass = s.mass(),
      active = s.contacts.size;
    assert.ok(s.deposit(40, 45, 0.2, 0.12));
    assert.ok(s.at(40, 45) > groove && s.mass() > mass);
    assert.equal(s.at(42, 45), outside);
    assert.equal(s.contacts.size, active);
    const rev = s.revision;
    assert.equal(s.deposit(100, 45, 0.2, 0.12), false);
    assert.equal(s.revision, rev);
    s.lift();
    point(s, 39, 45);
    point(s, 41, 45);
    assert.ok(s.at(40, 45) <= groove + 0.005);
  }
});
