import { clamp } from './snow.js';
const distance = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
const aim = (value) => {
  const t = 2 * clamp(value, 0, 1) - 1;
  return 0.5 + 0.5 * t * (0.68 + 0.32 * t * t);
};
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
// Chord / chain length measures how straight the finger is at any wrist rotation.
// Tip reach from the wrist also rejects straight fingers folded at the knuckle.
function extension(w, base, palm) {
  const a = w[base],
    b = w[base + 1],
    c = w[base + 2],
    tip = w[base + 3];
  const length = dist3(a, b) + dist3(b, c) + dist3(c, tip);
  const line = dist3(tip, a) / length;
  const reach = (dist3(w[0], tip) - dist3(w[0], a)) / length;
  return Math.min(line, 0.42 + 0.58 * reach, dist3(tip, a) / (0.51 * palm));
}
export function measurePointing(m, w, aspect) {
  if (m?.length !== 21 || w?.length !== 21) return null;
  const size = Math.max(distance(m[0], m[9], aspect), distance(m[5], m[17], aspect));
  const palm = Math.max(dist3(w[0], w[9]), dist3(w[5], w[17]));
  if (size < 0.052 || palm < 0.022) return null;
  const index = extension(w, 5, palm);
  const others = Math.max(extension(w, 9, palm), extension(w, 13, palm), extension(w, 17, palm));
  const width = dist3(w[5], w[17]);
  const lateral =
    ((w[4].x - w[5].x) * (w[5].x - w[17].x) +
      (w[4].y - w[5].y) * (w[5].y - w[17].y) +
      (w[4].z - w[5].z) * (w[5].z - w[17].z)) /
    (width * palm);
  const thumbOut = lateral > 0.34 || dist3(w[4], w[5]) > 0.87 * palm;
  const separate = dist3(w[8], w[4]) / palm;
  if (!Number.isFinite(index + others + lateral + separate + size + m[8].x + m[8].y)) return null;
  // Occluded fingertips can be slightly overextended in the estimated 3-D hand.
  // Accept that ambiguity only when all three also fold visibly in the image.
  const length = distance(m[5], m[8], aspect);
  const foldedInView =
    length > size * 0.55 &&
    Math.max(...[9, 13, 17].map((j) => distance(m[j], m[j + 3], aspect))) < length * 0.45;
  const clear = !thumbOut && index > 0.78 && others < (foldedInView ? 0.74 : 0.64) && separate > 0.48;
  const held = !thumbOut && index > 0.72 && others < (foldedInView ? 0.76 : 0.69) && separate > 0.42;
  return {
    marks: m,
    size,
    aspect,
    clear,
    held,
    x: m[9].x,
    y: m[9].y,
    u: aim(1 - m[8].x),
    v: aim(m[8].y),
  };
}

export class HandInput {
  constructor() {
    this.serial = 0;
    this.reset();
  }
  reset() {
    this.tracks = [];
    this.owner = null;
    this.time = -Infinity;
    this.pen = null;
  }
  update(frame) {
    const { landmarks, world, aspect = 1, time } = frame;
    // A delegate switch keeps delivering usable landmarks, so only a real gap or a
    // backwards clock restarts tracking. Slow inference widens the tolerated gap.
    if (time <= this.time || time - this.time > Math.max(260, (frame.ms || 0) * 3 + 120))
      this.reset();
    const dt = clamp((time - this.time) / 1000, 0.009, 0.14);
    this.time = time;
    const found = landmarks
      .map((m, i) => {
        const h = measurePointing(m, world?.[i], aspect);
        return h ? { ...h, side: frame.sides?.[i]?.[0] } : null;
      })
      .filter(Boolean);
    if (
      found.length === 2 &&
      distance(found[0], found[1], aspect) <
        Math.max(0.085, Math.min(found[0].size, found[1].size) * 0.6)
    ) {
      this.reset();
      return null;
    }
    if (!found.length) {
      this.tracks = this.tracks.filter((t) => (t.down || t.missing) && time - t.seen <= 145);
      for (const t of this.tracks) {
        t.missing = true;
        t.down = false;
        t.pending = null;
      }
      this.pen = null;
      return null;
    }
    const pairs = [];
    for (const h of found)
      for (const t of this.tracks) {
        const d = distance(h, t, aspect),
          sideFlip =
            h.side?.score > 0.82 &&
            t.hand.side?.score > 0.82 &&
            h.side.categoryName !== t.hand.side.categoryName;
        const limit = t.missing ? Math.min(0.063, h.size * 0.42) : clamp(0.065 + dt * 0.95, 0.095, 0.2);
        if (
          d < limit &&
          (!t.missing ||
            (time - t.seen <= 145 &&
              !sideFlip &&
              Math.abs(h.size / t.hand.size - 1) < 0.28 &&
              Math.hypot(h.u - t.rawU, h.v - t.rawV) < 0.075))
        )
          pairs.push({ h, t, d: d + (sideFlip ? 0.035 : 0) });
      }
    pairs.sort((a, b) => a.d - b.d);
    const paired = new Map(),
      used = new Set();
    for (const { h, t } of pairs)
      if (!paired.has(h) && !used.has(t)) {
        paired.set(h, t);
        used.add(t);
      }
    this.tracks = found.map((h) => {
      const old = paired.get(h),
        jump = old?.down && h.held && Math.hypot(h.u - old.rawU, h.v - old.rawV) > 0.19;
      const t = old && !jump ? old : { id: ++this.serial, down: false, pending: null, u: h.u, v: h.v };
      const du = h.u - t.u,
        dv = h.v - t.v;
      const d = Math.hypot(du, dv);
      // Keep large intentional moves at the measured position. Only damp subpixel tremor.
      const gain = t.down ? Math.min(1, 1 - Math.exp(-dt * 20) + 36 * d) : 1;
      if (d > 0.00085) {
        t.u += du * gain;
        t.v += dv * gain;
      }
      t.start = null;
      if (!h.held) {
        t.down = false;
        t.pending = null;
      } else if (!t.down && h.clear) {
        // A visible hand changing pose can land immediately. A newly acquired hand
        // needs a second sample; its first point becomes the start of this new stroke.
        if (old && !jump && !t.missing && ((t.hand && !t.hand.held) || t.pending)) {
          t.start = t.pending;
          t.down = true;
          t.pending = null;
        } else t.pending = { u: t.u, v: t.v, time };
      } else if (!h.clear) t.pending = null;
      Object.assign(t, {
        x: h.x,
        y: h.y,
        rawU: h.u,
        rawV: h.v,
        hand: h,
        seen: time,
        missing: false,
      });
      return t;
    });
    const prev = this.tracks.find((t) => t.id === this.owner),
      chosen = (prev?.down ? prev : null) ?? this.tracks.find((t) => t.down) ?? prev ?? this.tracks[0];
    this.owner = chosen.id;
    this.pen = {
      id: chosen.id,
      u: chosen.u,
      v: chosen.v,
      down: chosen.down,
      hand: chosen.hand,
      start: chosen.start,
    };
    return this.pen;
  }
}
