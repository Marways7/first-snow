import { Snow, W, D, NX, NZ, CELL, clamp } from './snow.js';
import { SurfaceLight } from './surface-light.js';
import { resourceUrl } from './resources.js';
const loadImage = async (url) => {
  const image = new Image();
  image.src = resourceUrl(url);
  await image.decode();
  return image;
};
function texels(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, image.width, image.height);
}
// A low-resolution contact mask keeps fruit, bark, and car trim outside the writable snow.
function surfaceMask(photo, kind) {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 256;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(photo, 0, 0, 384, 256);
  const pixels = ctx.getImageData(0, 0, 384, 256).data,
    data = new Uint8Array(384 * 256);
  let pane;
  if (kind === 'glass') {
    // Trace the glass just inside the rubber seal and along the parked wipers (1536 × 1024 plate).
    pane = new Path2D(
      'M 0 550 Q 55 300 116 214 Q 130 190 259 187 Q 790 146 1296 188 Q 1394 190 1410 213 Q 1483 324 1536 548 L 1536 773 L 1440 777 Q 1360 743 1244 730 Q 1040 638 713 734 L 710 770 L 678 777 Q 455 704 260 707 Q 110 720 12 761 L 0 763 Z',
    );
  }
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 384; x++) {
      const i = y * 384 + x,
        j = i * 4,
        r = pixels[j],
        g = pixels[j + 1],
        b = pixels[j + 2];
      data[i] = Number(
        kind === 'glass'
          ? ctx.isPointInPath(pane, x * 4 + 2, y * 4 + 2)
          : g > 100 && b > 94 && r - g < 40,
      );
    }
  return { width: 384, height: 256, data };
}
const BLOCK = 48,
  COLS = Math.ceil(NX / BLOCK);
const smooth = (t) => t * t * (3 - 2 * t);
export class Scene {
  constructor(canvas, view, lightCanvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.gpu = new SurfaceLight(lightCanvas, () => {
      this.invalid = true;
    });
    this.view = view;
    this.pending = new Map();
    this.token = 0;
    this.invalid = true;
  }
  async select(kind) {
    const serial = ++this.token;
    if (!this.pending.has(kind))
      this.pending.set(
        kind,
        this.create(kind).catch((e) => {
          this.pending.delete(kind);
          throw e;
        }),
      );
    const layer = await this.pending.get(kind);
    if (serial !== this.token) return false;
    if (this.active !== layer) {
      const view = this.view;
      if (this.active) this.active.framing = { zoom: view.zoom, cx: view.cx, cz: view.cz };
      Object.assign(
        view,
        layer.framing ?? {
          zoom: kind === 'glass' ? 0.78 : 0.9,
          cx: view.width < view.height ? W * { thin: 0.7, deep: 0.3, glass: 0.53 }[kind] : W / 2,
          cz: D / 2,
        },
      );
      view.resize(view.width, view.height);
    }
    this.active = layer;
    this.invalid = true;
    this.draw();
    return true;
  }
  async create(kind) {
    this.materials ??= Promise.all([
      loadImage('/assets/snow-grain.webp'),
      loadImage('/assets/cement-detail.webp'),
    ])
      .then(([relief, cement]) => ({ relief, cement }))
      .catch((e) => {
        this.materials = null;
        throw e;
      });
    const file = { thin: 'courtyard', deep: 'dawn', glass: 'windshield-snow' }[kind];
    const [photo, materials, glass] = await Promise.all([
      loadImage('/assets/' + file + '.webp'),
      this.materials,
      kind === 'glass' ? loadImage('/assets/windshield-clear.webp') : null,
    ]);
    const optics = new Uint8Array(4 * NX * NZ);
    for (let i = 0; i < optics.length; i += 4) {
      optics[i] = 255;
      optics[i + 1] = 128;
      optics[i + 2] = 128;
    }
    return {
      snow: new Snow(kind, surfaceMask(photo, kind)),
      photo,
      glass,
      materials,
      blocks: new Set(),
      optics,
      fall: null,
    };
  }
  resize(w, h) {
    this.view.resize(w, h);
    const ratio = Math.min(devicePixelRatio || 1, Math.sqrt(14000000 / (w * h)));
    this.canvas.width = Math.max(1, Math.round(w * ratio));
    this.canvas.height = Math.max(1, Math.round(h * ratio));
    this.invalid = true;
  }
  background(layer) {
    const { ctx, canvas, view } = this,
      { photo, materials } = layer,
      origin = view.pick(0, 0);
    const sx = (view.scale * canvas.width) / view.width,
      sy = (view.scale * canvas.height) / view.height;
    ctx.save();
    ctx.setTransform(sx, 0, 0, sy, -origin.x * sx, -origin.z * sy);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, 0, 0, W, D);
    // The scan is anchored in centimetres. Both grain scales remain registered
    // under zoom; the light field and crystal relief are sampled independently.
    const pattern = ctx.createPattern(materials.relief, 'repeat');
    ctx.fillStyle = pattern;
    ctx.globalCompositeOperation = 'overlay';
    for (const [period, alpha, rotation] of [
      [75, 0.72, 0],
      [27, 0.53, 31],
    ]) {
      pattern.setTransform(new DOMMatrix().rotate(rotation).scale(period / materials.relief.width));
      ctx.globalAlpha = alpha;
      ctx.fillRect(0, 0, W, D);
    }
    ctx.restore();
    this.clean = null;
  }
  // A low winter sun casts short shadows from raised banks across both materials.
  // Store normals and visibility in world space; interpolate them at display resolution.
  relight(layer, rect) {
    const s = layer.snow,
      delta = (k) => s.height(k) - (s.initial[k] + s.blanket);
    for (let z = rect.t; z <= rect.b; z++)
      for (let x = rect.l; x <= rect.r; x++) {
        const i = z * NX + x,
          h = delta(i);
        const dx = (delta(x < NX - 1 ? i + 1 : i) - delta(x ? i - 1 : i)) / (2 * CELL);
        const dz = (delta(z < NZ - 1 ? i + NX : i) - delta(z ? i - NX : i)) / (2 * CELL);
        const tilt = -dx * 0.73 + dz * 0.46;
        const j = i * 4;
        layer.optics[j] = Math.round(255 * clamp(s.height(i) / 0.64, 0, 1));
        layer.optics[j + 1] = clamp(Math.round(128 + h * 100), 0, 255);
        layer.optics[j + 2] = 128 + Math.round((24 * tilt) / Math.sqrt(1 + tilt * tilt));
        let horizon = 0;
        for (const cells of [1, 2, 4, 6]) {
          const k = Math.max(0, z - Math.round(cells * 0.5)) * NX + Math.min(NX - 1, x + cells);
          horizon = Math.max(horizon, delta(k) - h - 0.48 * CELL * cells);
        }
        layer.optics[j + 3] = Math.round(255 * clamp(horizon / 0.42, 0, 1));
      }
  }
  shade(layer, rect) {
    const { canvas, view, ctx } = this,
      { snow, materials } = layer;
    const origin = view.pick(0, 0),
      sx = (view.scale * canvas.width) / view.width,
      sy = (view.scale * canvas.height) / view.height;
    const left = clamp(Math.floor((rect.l * CELL - origin.x) * sx), 0, canvas.width),
      top = clamp(Math.floor((rect.t * CELL - origin.z) * sy), 0, canvas.height),
      right = clamp(Math.ceil(((rect.r + 1) * CELL - origin.x) * sx), 0, canvas.width),
      bottom = clamp(Math.ceil(((rect.b + 1) * CELL - origin.z) * sy), 0, canvas.height);
    const width = right - left,
      height = bottom - top;
    if (!width || !height) return;
    this.clean ??= ctx.getImageData(0, 0, canvas.width, canvas.height);
    const base = this.clean.data,
      pixels = ctx.createImageData(width, height),
      out = pixels.data;
    const glass = snow.kind === 'glass';
    const cement = glass
        ? (layer.glassPixels ??= texels(layer.glass))
        : (materials.cementPixels ??= texels(materials.cement)),
      grains = (materials.grains ??= texels(materials.relief)),
      thin = snow.kind !== 'deep';
    const grainWidth = grains.width,
      groundWidth = cement.width,
      mmPerPixel = 10 / sx;
    for (let y = 0; y < height; y++) {
      const z = origin.z + (top + y + 0.5) / sy;
      const gz = clamp(z / CELL - 0.5, 0, NZ - 1.001),
        iz = Math.floor(gz),
        v = gz - iz;
      const gRow = (Math.floor(z * 48) % grainWidth) * grainWidth;
      const cRow = (Math.floor(z * 39) % groundWidth) * groundWidth;
      const start = ((top + y) * canvas.width + left) * 4;
      out.set(base.subarray(start, start + width * 4), y * width * 4);
      for (let x = 0; x < width; x++) {
        const wx = origin.x + (left + x + 0.5) / sx,
          gx = clamp(wx / CELL - 0.5, 0, NX - 1.001),
          ix = Math.floor(gx),
          u = gx - ix;
        const a = iz * NX + ix,
          b = a + 1,
          c = a + NX,
          d = c + 1;
        const field = layer.optics;
        const interp = (n) =>
          (field[a * 4 + n] + (field[b * 4 + n] - field[a * 4 + n]) * u) * (1 - v) +
          (field[c * 4 + n] + (field[d * 4 + n] - field[c * 4 + n]) * u) * v;
        const surface = (interp(0) * 0.64) / 255,
          shift = (interp(1) - 128) * 0.01,
          tilt = interp(2) - 128,
          shadow = interp(3) / 255;
        if (shift === 0 && tilt === 0 && shadow === 0 && surface > 0.25) continue;
        const sample = (gRow + (Math.floor(wx * 48) % grainWidth)) * 4;
        const facet = (grains.data[sample] - 128) / 85;
        const shade = tilt - shadow * 13 + clamp(shift, -0.62, 0.46) * (thin ? 14 : 24);
        const edge = Math.min(0.145, 0.105 + mmPerPixel * 0.04);
        const bare = thin ? smooth(clamp((0.125 + facet * 0.023 - surface) / edge + 0.5, 0, 1)) : 0;
        const ground = glass
          ? (clamp(Math.floor((z / D) * cement.height), 0, cement.height - 1) * groundWidth +
              clamp(Math.floor((wx / W) * groundWidth), 0, groundWidth - 1)) *
            4
          : (cRow + (Math.floor(wx * 39) % groundWidth)) * 4;
        const j = (y * width + x) * 4,
          k = start + x * 4;
        const neutral =
          cement.data[ground] * 0.22 + cement.data[ground + 1] * 0.62 + cement.data[ground + 2] * 0.16;
        const daylight = 0.85 + (base[k] + base[k + 1] + base[k + 2]) / 4500;
        const broken = clamp(shift / 0.28, 0, 1) * facet * 3;
        for (let n = 0; n < 3; n++) {
          const upper = base[k + n] + shade * (n === 2 ? 0.88 : 1) + broken;
          const lower = glass
            ? (cement.data[ground + n] * 0.91 + base[k + n] * 0.09) * (1 - 0.12 * shadow)
            : ((neutral * 0.68 + cement.data[ground + n] * 0.32) * 0.72 + 10) *
              daylight *
              (1 - 0.16 * shadow);
          out[j + n] = upper + (lower - upper) * bare;
        }
      }
    }
    ctx.putImageData(pixels, left, top);
  }
  land(x, z, radius, depth) {
    // Flush each compact patch separately; distant flakes must not turn a pen stroke
    // into one screen-sized update.
    if (!this.active || this.active.fall) return;
    if (this.active.snow.deposit(x, z, radius, depth)) this.draw();
  }
  startSnowfall(now, duration) {
    const layer = this.active;
    if (!layer || layer.fall) return false;
    this.draw();
    layer.snow.lift();
    const tiles = Array.from(layer.blocks, (key) => {
      const l = (key % COLS) * BLOCK,
        t = Math.floor(key / COLS) * BLOCK;
      return {
        l,
        t,
        r: Math.min(NX - 1, l + BLOCK - 1),
        b: Math.min(NZ - 1, t + BLOCK - 1),
        progress: 0,
      };
    });
    layer.fall = {
      start: now,
      duration,
      baseline: layer.snow.blanket,
      deposit: layer.snow.nextDeposit(),
      tiles,
      index: 0,
      finished: 0,
    };
    return true;
  }
  advanceSnowfall(now) {
    const layer = this.active,
      fall = layer?.fall;
    if (!fall) return false;
    this.draw();
    const progress = clamp((now - fall.start) / fall.duration, 0, 1);
    layer.snow.blanket = fall.baseline + progress * fall.deposit;
    const end = performance.now() + 5;
    for (let count = 0; count < fall.tiles.length && performance.now() < end; count++) {
      const tile = fall.tiles[fall.index];
      fall.index = (fall.index + 1) % fall.tiles.length;
      if (tile.progress === 1 || (progress < 1 && progress - tile.progress < 0.055)) continue;
      if (layer.snow.cover(tile, tile.progress, progress)) {
        const area = {
          l: Math.max(0, tile.l - 7),
          t: Math.max(0, tile.t - 7),
          r: Math.min(NX - 1, tile.r + 7),
          b: Math.min(NZ - 1, tile.b + 7),
        };
        this.relight(layer, area);
        if (this.gpu.ready)
          this.gpu.draw(layer, area, this.view, this.canvas.width, this.canvas.height, false);
        else this.shade(layer, area);
      }
      tile.progress = progress;
      if (progress === 1) fall.finished++;
    }
    if (progress === 1 && fall.finished === fall.tiles.length) {
      layer.fall = null;
      layer.blocks.clear();
      layer.snow.lift();
      return true;
    }
    return false;
  }
  draw() {
    const layer = this.active;
    if (!layer) return;
    const changed = layer.snow.dirty;
    const dirty = changed
      ? {
          l: Math.max(0, changed.l - 7),
          t: Math.max(0, changed.t - 7),
          r: Math.min(NX - 1, changed.r + 7),
          b: Math.min(NZ - 1, changed.b + 7),
        }
      : null;
    if (!this.invalid && !dirty) return;
    if (dirty) {
      this.relight(layer, dirty);
      for (let z = Math.floor(dirty.t / BLOCK); z <= Math.floor(dirty.b / BLOCK); z++)
        for (let x = Math.floor(dirty.l / BLOCK); x <= Math.floor(dirty.r / BLOCK); x++)
          layer.blocks.add(z * COLS + x);
      layer.snow.dirty = null;
    }
    if (this.gpu.ready)
      this.gpu.draw(layer, dirty, this.view, this.canvas.width, this.canvas.height, this.invalid);
    if (this.gpu.ready) {
      this.gpu.canvas.hidden = false;
    } else if (this.invalid) {
      this.gpu.canvas.hidden = true;
      this.background(layer);
      for (const key of layer.blocks) {
        const l = (key % COLS) * BLOCK,
          t = Math.floor(key / COLS) * BLOCK;
        this.shade(layer, {
          l,
          t,
          r: Math.min(NX - 1, l + BLOCK - 1),
          b: Math.min(NZ - 1, t + BLOCK - 1),
        });
      }
    } else this.shade(layer, dirty);
    this.invalid = false;
  }
}
