// Executed in the portrait worker. Bone locations seed colours for this frame only.
// The colour comparison is fitted to the observed hand and its nearby background.
const cutoutWorkspace = new OffscreenCanvas(1, 1),
  silhouette = new OffscreenCanvas(1, 1);
const colourCtx = cutoutWorkspace.getContext('2d', { willReadFrequently: true });
const shapeCtx = silhouette.getContext('2d', { willReadFrequently: true });
const cutChains = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];
function cutHand(bitmap, marks) {
  const pts = marks.map((p) => ({ x: p.x * bitmap.width, y: p.y * bitmap.height }));
  const wrist = pts[0],
    mid = pts[9],
    across = { x: pts[17].x - pts[5].x, y: pts[17].y - pts[5].y };
  const palmWidth = Math.max(
    10,
    Math.hypot(across.x, across.y),
    Math.hypot(mid.x - wrist.x, mid.y - wrist.y) * 0.69,
  );
  const fore = { x: wrist.x + (wrist.x - mid.x) * 0.78, y: wrist.y + (wrist.y - mid.y) * 0.78 };
  const all = [...pts, fore],
    pad = palmWidth * 0.47;
  const left = Math.max(0, Math.floor(Math.min(...all.map((p) => p.x)) - pad)),
    top = Math.max(0, Math.floor(Math.min(...all.map((p) => p.y)) - pad));
  const right = Math.min(bitmap.width, Math.ceil(Math.max(...all.map((p) => p.x)) + pad)),
    bottom = Math.min(bitmap.height, Math.ceil(Math.max(...all.map((p) => p.y)) + pad));
  const sw = Math.max(1, right - left),
    sh = Math.max(1, bottom - top),
    scale = Math.min(1, 320 / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale)),
    h = Math.max(1, Math.round(sh * scale));
  if (cutoutWorkspace.width !== w) cutoutWorkspace.width = silhouette.width = w;
  if (cutoutWorkspace.height !== h) cutoutWorkspace.height = silhouette.height = h;
  shapeCtx.clearRect(0, 0, w, h);
  colourCtx.drawImage(bitmap, left, top, sw, sh, 0, 0, w, h);
  const img = colourCtx.getImageData(0, 0, w, h),
    rgba = img.data;
  const local = (p) => ({ x: ((p.x - left) * w) / sw, y: ((p.y - top) * h) / sh });
  const points = pts.map(local),
    palm = palmWidth * scale,
    elbow = local(fore),
    base = points[0];
  const side = (p, n) => ({ x: p.x + n * across.x * scale, y: p.y + n * across.y * scale });
  const polygon = (vertices) => {
    shapeCtx.beginPath();
    shapeCtx.moveTo(vertices[0].x, vertices[0].y);
    for (const p of vertices.slice(1)) shapeCtx.lineTo(p.x, p.y);
    shapeCtx.closePath();
    shapeCtx.fill();
    shapeCtx.stroke();
  };
  shapeCtx.strokeStyle = shapeCtx.fillStyle = '#fff';
  shapeCtx.lineJoin = shapeCtx.lineCap = 'round';
  shapeCtx.lineWidth = palm * 0.26;
  polygon([
    side(elbow, -0.36),
    side(base, -0.36),
    points[1],
    points[2],
    points[5],
    points[9],
    points[13],
    points[17],
    side(base, 0.36),
    side(elbow, 0.36),
  ]);
  for (const [f, chain] of cutChains.entries()) {
    for (let j = 0; j < 3; j++) {
      const a = points[chain[j]],
        b = points[chain[j + 1]];
      shapeCtx.lineWidth = palm * (f === 0 ? 0.35 : f === 4 ? 0.25 : 0.31) * (1 - 0.09 * j);
      shapeCtx.beginPath();
      shapeCtx.moveTo(a.x, a.y);
      shapeCtx.lineTo(b.x, b.y);
      shapeCtx.stroke();
    }
  }
  const mask = shapeCtx.getImageData(0, 0, w, h).data;
  function colourAt(i) {
    const r = rgba[i],
      g = rgba[i + 1],
      b = rgba[i + 2];
    return [(r + 2 * g + b) * 0.25, r - g, b - g];
  }
  const foreground = [0, 2, 4, 5, 7, 8, 9, 11, 12, 13, 15, 16, 17, 19, 20].map((j) => {
    const p = points[j];
    return colourAt(
      (Math.max(0, Math.min(h - 1, Math.round(p.y))) * w +
        Math.max(0, Math.min(w - 1, Math.round(p.x)))) *
        4,
    );
  });
  const bins = new Map();
  for (let i = 0; i < rgba.length; i += 28)
    if (mask[i + 3] < 4) {
      const c = colourAt(i),
        key = (c[0] >> 5) * 1024 + ((c[1] + 255) >> 5) * 32 + ((c[2] + 255) >> 5);
      let bin = bins.get(key);
      if (!bin) {
        bin = [0, 0, 0, 0];
        bins.set(key, bin);
      }
      bin[0] += c[0];
      bin[1] += c[1];
      bin[2] += c[2];
      bin[3]++;
    }
  const ranked = [...bins.values()].sort((a, b) => b[3] - a[3]);
  const background = ranked
    .filter((v) => v[3] >= Math.max(4, ranked[0][3] * 0.1))
    .slice(0, 5)
    .map((v) => v.slice(0, 3).map((n) => n / v[3]))
    .filter((c) => nearest(...c, foreground) > 12);
  function nearest(y, a, b, palette) {
    let best = 65535;
    for (const c of palette) {
      const l = y - c[0],
        u = a - c[1],
        v = b - c[2];
      best = Math.min(best, 0.32 * l * l + 1.8 * u * u + 1.8 * v * v);
    }
    return Math.sqrt(best);
  }
  const ax = elbow.x - base.x,
    ay = elbow.y - base.y,
    alen = ax * ax + ay * ay || 1;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!mask[i + 3]) {
      rgba[i + 3] = 0;
      continue;
    }
    const r = rgba[i],
      g = rgba[i + 1],
      b = rgba[i + 2],
      y = (r + 2 * g + b) * 0.25,
      a = r - g,
      c = b - g;
    const skin = nearest(y, a, c, foreground),
      bg = nearest(y, a, c, background);
    const op = Math.min(1, Math.max(0, (bg - skin * 0.56 - 1) / 8));
    const px = (i / 4) % w,
      py = Math.floor(i / (4 * w)),
      along = ((px - base.x) * ax + (py - base.y) * ay) / alen;
    // A close-up camera often crops the wrist itself. Taper inside the palm
    // so that the camera frame never appears as a hard edge over the snow.
    const fade = Math.min(1, Math.max(0, (0.05 - along) / 0.82));
    rgba[i + 3] = Math.round(mask[i + 3] * op * fade * fade * (3 - 2 * fade));
  }
  colourCtx.putImageData(img, 0, 0);
  return {
    image: cutoutWorkspace.transferToImageBitmap(),
    left: left / bitmap.width,
    top: top / bitmap.height,
    width: sw / bitmap.width,
    height: sh / bitmap.height,
  };
}
