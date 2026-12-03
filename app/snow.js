// 厘米。每格的等效松雪厚度是 amount 加整场新增的 blanket；压实只改变体积。
export const W = 144,
  D = 96,
  CELL = 0.075,
  NX = Math.round(W / CELL),
  NZ = Math.round(D / CELL);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (x) => x * x * (3 - 2 * x);
const index = (x, z) =>
  clamp(Math.floor(z / CELL), 0, NZ - 1) * NX + clamp(Math.floor(x / CELL), 0, NX - 1);
function grain(i) {
  let n = Math.imul(i ^ 0x7539a, 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
export class Snow {
  constructor(kind = 'thin', mask = null) {
    this.kind = kind;
    this.mask = mask;
    this.blanket = 0;
    this.initial = new Float32Array(NX * NZ);
    this.amount = new Float32Array(NX * NZ);
    this.pack = new Uint8Array(NX * NZ);
    this.contacts = new Map();
    this.dirty = null;
    this.revision = 0;
    for (let z = 0; z < NZ; z++) {
      const drift = Math.sin(z * 0.009) * 0.023;
      for (let x = 0; x < NX; x++) {
        const i = z * NX + x;
        this.initial[i] = this.amount[i] =
          kind !== 'deep'
            ? (kind === 'glass' ? 0.255 : 0.29) +
              drift +
              0.045 * grain(i) +
              0.022 * Math.sin(x * 0.015 + z * 0.006)
            : 3.8 + drift + 0.18 * grain(i) + 0.21 * Math.sin(x * 0.012 + z * 0.006);
      }
    }
  }
  writable(x, z) {
    if (!this.mask) return true;
    const { data, width, height } = this.mask;
    const col = clamp(Math.floor((x * width) / W), 0, width - 1),
      row = clamp(Math.floor((z * height) / D), 0, height - 1);
    return data[row * width + col] !== 0;
  }
  // Replenish the writable surface layer. Loose ridges settle and grooves fill
  // at different rates across grains. End exactly at this site's fresh depth.
  nextDeposit() {
    // Net retained powder in this accelerated shower, after settling and shedding.
    const [fresh, capacity] =
      this.kind === 'glass' ? [0.038, 0.19] : this.kind === 'thin' ? [0.055, 0.38] : [0.085, 0.95];
    return fresh * Math.max(0, 1 - this.blanket / capacity);
  }
  cover(rect, from, to) {
    const ratio = to >= 1 ? 0 : (1 - to) / (1 - from);
    let changed = false;
    for (let z = rect.t; z <= rect.b; z++)
      for (let x = rect.l; x <= rect.r; x++) {
        const i = z * NX + x,
          excess = this.amount[i] - this.initial[i];
        if (excess === 0 && this.pack[i] === 0) continue;
        const retained =
          ratio === 0 ? 0 : Math.pow(ratio, (excess > 0 ? 0.84 : 1.25) * (0.6 + grain(i + 101) * 0.9));
        this.amount[i] = this.initial[i] + excess * retained;
        this.pack[i] = Math.round(this.pack[i] * retained);
        changed = true;
      }
    if (changed) this.revision++;
    return changed;
  }
  // An aggregate settles into a small patch of loose snow at its actual landing site.
  deposit(x, z, radius, depth) {
    if (x < 0 || x >= W || z < 0 || z >= D || !this.writable(x, z)) return false;
    const l = Math.max(0, Math.floor((x - radius) / CELL));
    const r = Math.min(NX - 1, Math.floor((x + radius) / CELL));
    const t = Math.max(0, Math.floor((z - radius) / CELL));
    const b = Math.min(NZ - 1, Math.floor((z + radius) / CELL));
    let added = false;
    for (let row = t; row <= b; row++) {
      for (let col = l; col <= r; col++) {
        const px = (col + 0.5) * CELL,
          pz = (row + 0.5) * CELL;
        const weight = 1 - ((px - x) ** 2 + (pz - z) ** 2) / (radius * radius);
        if (weight <= 0 || !this.writable(px, pz)) continue;
        const i = row * NX + col;
        const localDepth = depth * weight * (0.72 + 0.56 * grain(i));
        this.amount[i] += localDepth * (this.kind === 'glass' ? 0.63 : 1);
        added = true;
      }
    }
    if (added) {
      this.mark(l, t, r, b);
      this.revision++;
    }
    return added;
  }
  at(x, z) {
    const i = index(x, z);
    return this.height(i);
  }
  height(i) {
    return (this.amount[i] + this.blanket) / (1 + (this.pack[i] / 255) * 0.72);
  }
  mass() {
    return (this.amount.reduce((sum, v) => sum + v, 0) + this.blanket * NX * NZ) * CELL * CELL * 0.12;
  }
  lift() {
    this.contacts.clear();
  }
  mark(l, t, r, b) {
    const d = this.dirty;
    this.dirty = {
      l: Math.max(0, Math.min(d?.l ?? NX, l)),
      t: Math.max(0, Math.min(d?.t ?? NZ, t)),
      r: Math.min(NX - 1, Math.max(d?.r ?? 0, r)),
      b: Math.min(NZ - 1, Math.max(d?.b ?? 0, b)),
    };
  }
  // 每段扫过的指腹只求解一次；停笔不会持续向四周推雪。
  write(point) {
    const { x, z, r, id } = point;
    if (
      !Number.isFinite(x + z + r) ||
      x < 0 ||
      x >= W ||
      z < 0 ||
      z >= D ||
      r <= 0 ||
      !this.writable(x, z)
    ) {
      this.lift();
      return null;
    }
    const last = this.contacts.get(id),
      dx = last ? x - last.x : 0,
      dz = last ? z - last.z : 0;
    const distance = Math.hypot(dx, dz);
    if (last && distance < 0.045) return null;
    const startX = last?.x ?? x,
      startZ = last?.z ?? z;
    this.contacts.clear();
    const elapsed =
      last && Number.isFinite(point.time - last.time)
        ? clamp((point.time - last.time) / 1000, 0.008, 0.15)
        : 0.04;
    const speed = clamp(distance / elapsed, 0, 110);
    this.contacts.set(id, { x, z, time: point.time });
    const pieces = Math.max(1, Math.ceil(distance / Math.max(r * 1.5, 0.45)));
    let swept = 0;
    for (let j = 0; j < pieces; j++) {
      const a = j / pieces,
        b = (j + 1) / pieces;
      swept += this.carve(startX + dx * a, startZ + dz * a, startX + dx * b, startZ + dz * b, r, speed);
    }
    return { distance, swept, x, z };
  }
  // Only freshly piled, unsupported mass can slide. The compressed floor and
  // undisturbed skin stay fixed. A local pass shares mass with a downhill cell.
  settle(left, top, right, bottom) {
    for (let z = Math.max(1, top); z <= Math.min(NZ - 2, bottom); z++) {
      for (let x = Math.max(1, left); x <= Math.min(NX - 2, right); x++) {
        const i = z * NX + x,
          excess = this.amount[i] - this.initial[i];
        if (excess < 0.045) continue;
        const h = this.height(i);
        let lowest = i,
          downhill = h;
        for (const j of [i - 1, i + 1, i - NX, i + NX]) {
          // On an inclined windshield the same snow ridge slips more readily towards the wipers.
          const drop = this.kind === 'glass' ? Math.trunc((j - i) / NX) * CELL * 0.55 : 0;
          const surface = this.height(j) - drop;
          if (
            surface < downhill &&
            (!this.mask || this.writable(((j % NX) + 0.5) * CELL, (Math.floor(j / NX) + 0.5) * CELL))
          ) {
            lowest = j;
            downhill = surface;
          }
        }
        const slopeExcess = h - downhill - (0.035 + 0.7 * CELL + this.pack[i] * 0.00045);
        if (slopeExcess <= 0) continue;
        const transfer = Math.min(excess * 0.38, slopeExcess * 0.28);
        this.amount[i] -= transfer;
        this.amount[lowest] += transfer;
      }
    }
  }
  carve(ax, az, bx, bz, r, speed) {
    const dx = bx - ax,
      dz = bz - az,
      len = Math.hypot(dx, dz),
      tx = len ? dx / len : 1,
      tz = len ? dz / len : 0;
    const l = Math.max(0, Math.floor((Math.min(ax, bx) - r) / CELL)),
      right = Math.min(NX - 1, Math.floor((Math.max(ax, bx) + r) / CELL));
    const top = Math.max(0, Math.floor((Math.min(az, bz) - r) / CELL)),
      bottom = Math.min(NZ - 1, Math.floor((Math.max(az, bz) + r) / CELL));
    let swept = 0;
    for (let iz = top; iz <= bottom; iz++)
      for (let ix = l; ix <= right; ix++) {
        const i = iz * NX + ix,
          px = (ix + 0.5) * CELL,
          pz = (iz + 0.5) * CELL;
        const along = len ? clamp((px - ax) * tx + (pz - az) * tz, 0, len) : 0,
          cx = ax + tx * along,
          cz = az + tz * along;
        const rx = px - cx,
          rz = pz - cz,
          rand = grain(i);
        const q = Math.hypot(rx, rz) / (r * (0.945 + 0.1 * rand));
        if (q >= 1 || !this.writable(px, pz)) continue;
        const touch = smooth(clamp((1 - q) / 0.54, 0, 1)),
          thin = this.kind !== 'deep';
        const crust =
          thin && (this.kind !== 'glass' || this.pack[i] < 12) && grain(i + 53421) > 0.974
            ? (0.1 + 0.13 * rand) * touch
            : 0;
        const freshHeight = this.initial[i] + this.blanket;
        const residual = thin
          ? freshHeight * (1 - touch * (0.987 + 0.013 * rand)) + crust
          : freshHeight - touch * (0.31 + 0.09 * rand);
        const removed = Math.max(0, this.amount[i] + this.blanket - residual);
        if (removed < 0.000001) continue;
        this.amount[i] -= removed;
        this.pack[i] = Math.max(this.pack[i], Math.round(touch * (thin ? 65 : 42)));
        // 偏转方向与行笔垂直。落在沿途的小团雪脊有宽窄，笔端不会扩散成圆圈。
        const side = (rx * -tz + rz * tx || rand - 0.5) > 0 ? 1 : -1;
        const scatter = grain(i + 7193),
          reach = r * (1.04 + (0.53 + 0.003 * speed) * scatter),
          advance = (rand - 0.35) * r * 0.67 + r * speed * 0.0035;
        // Damp snow on glass travels with the moving finger as a small ridge in front.
        const glass = this.kind === 'glass';
        const forward = glass && len > 0 && scatter < 0.73;
        const sideways = forward ? reach * 0.47 : reach;
        const ahead = advance + (forward ? r * (1.05 + 0.4 * rand) : 0);
        const slip = glass ? r * (0.2 + 0.38 * scatter) : 0;
        let targetX = cx - tz * side * sideways + tx * ahead;
        let targetZ = cz + tx * side * sideways + tz * ahead + slip;
        let dest = index(targetX, targetZ);
        if (glass && this.pack[dest] > 15 && this.height(dest) < 0.12) {
          // A connected snowy edge retains wet grains better than the wiped pane.
          const otherX = cx + tz * side * sideways + tx * ahead,
            otherZ = cz - tx * side * sideways + tz * ahead + slip;
          const other = index(otherX, otherZ);
          if (this.height(other) > 0.16 && this.writable(otherX, otherZ)) {
            targetX = otherX;
            targetZ = otherZ;
            dest = other;
          }
        }
        if (this.mask && !this.writable(targetX, targetZ)) dest = i;
        this.amount[dest] += removed;
        this.pack[dest] = Math.floor(this.pack[dest] * 0.88);
        swept += removed;
      }
    if (swept) {
      const pad = Math.ceil((r * ((this.kind === 'glass' ? 3.5 : 2.2) + 0.0065 * speed)) / CELL) + 3;
      this.settle(l - pad, top - pad, right + pad, bottom + pad);
      this.mark(l - pad - 1, top - pad - 1, right + pad + 1, bottom + pad + 1);
      this.revision++;
    }
    return swept * CELL * CELL;
  }
}
