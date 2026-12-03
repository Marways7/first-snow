import { W, D, clamp } from './snow.js';

const turn = Math.PI * 2;
// Small porous aggregates. The same outline has a softer image high above the focal plane.
function stamp(soft) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 40;
  const ctx = canvas.getContext('2d');
  const lobes = Array.from({ length: 7 }, (_, i) => {
    const angle = (i * turn) / 7 + Math.random() * 0.35,
      offset = 3 + Math.random() * 4;
    return [20 + Math.cos(angle) * offset, 20 + Math.sin(angle) * offset, 3 + Math.random() * 3];
  });
  for (const [x, y, radius] of lobes) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius + (soft ? 5 : 1));
    g.addColorStop(0, soft ? 'rgba(252,253,255,.44)' : 'rgba(255,255,255,.97)');
    g.addColorStop(0.62, soft ? 'rgba(232,241,248,.20)' : 'rgba(230,239,246,.75)');
    g.addColorStop(1, 'rgba(164,184,202,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 40, 40);
  }
  return canvas;
}

export class Flurries {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.stamps = Array.from({ length: 8 }, (_, i) => stamp(i >= 4));
    this.reset();
  }
  reset() {
    this.flakes = [];
    this.last = null;
    this.carry = 0;
    this.canvas.hidden = true;
  }
  spawn(glass, settle) {
    const radius = 0.075 + 0.19 * Math.random() ** 1.6;
    return {
      x: Math.random() * (W + 18) - 10,
      z: Math.random() * (D + 30) - 13,
      height: 38 + Math.random() * 38,
      speed: 37 + Math.random() * 47,
      drift: 0,
      radius,
      depth: radius * (0.48 + Math.random() * 0.42),
      phase: Math.random() * turn,
      flutter: 2 + Math.random() * 3.2,
      flatness: 0.35 + Math.random() * 0.42,
      shape: Math.floor(Math.random() * 4),
      slope: glass ? 0.78 : 0.34,
      settle,
    };
  }
  draw(now, view, active, snowing, shower, kind, reduced, land) {
    if (!active || (!snowing && !shower && !this.flakes.length)) {
      if (this.last !== null) this.reset();
      return;
    }
    const dt = this.last === null ? 0 : clamp((now - this.last) / 1000, 0, 0.08);
    this.last = now;
    const t = now / 1000,
      glass = kind === 'glass';
    let intensity = snowing ? 1 : 0;
    if (shower) {
      const progress = clamp((now - shower.start) / shower.duration, 0, 1);
      intensity = Math.max(intensity, 2.5 * Math.min(1, progress * 9, (1 - progress) * 5));
    }
    this.carry += dt * intensity * 70;
    while (this.carry >= 1) {
      this.carry--;
      this.flakes.push(this.spawn(glass, snowing && !shower));
    }
    const c = this.canvas,
      ctx = this.ctx;
    c.hidden = reduced;
    if (!reduced) {
      const ratio = Math.min(1.5, devicePixelRatio || 1);
      const width = Math.round(view.width * ratio),
        height = Math.round(view.height * ratio);
      if (c.width !== width || c.height !== height) {
        c.width = width;
        c.height = height;
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, view.width, view.height);
    }
    const wind = 3.5 + 4.5 * Math.sin(t * 0.38) + 2 * Math.sin(t * 0.79 + 0.7);
    let kept = 0;
    for (const f of this.flakes) {
      f.phase += f.flutter * dt;
      f.drift += (wind + 3 * Math.sin(f.phase) - f.drift) * (1 - Math.exp(-dt * 3));
      const step = Math.min(dt, f.height / f.speed);
      f.x += step * f.drift;
      f.z += step * (0.7 + 1.6 * Math.cos(f.phase));
      f.height -= step * f.speed;
      if (f.height < 0.001) {
        if (f.settle && !shower) land(f.x, f.z, f.radius, f.depth);
        continue;
      }
      this.flakes[kept++] = f;
      if (reduced) continue;
      const projection = 1 + f.height * 0.0055;
      const x = view.width / 2 + (f.x - view.cx) * view.scale * projection;
      const y = view.height / 2 + (f.z - view.cz - f.height * f.slope) * view.scale * projection;
      if (x < -15 || x > view.width + 15 || y < -15 || y > view.height + 15) continue;
      const span = Math.max(1.7, f.radius * 3.6 * view.scale * projection);
      const thickness = f.flatness + (1 - f.flatness) * Math.abs(Math.sin(f.phase));
      ctx.globalAlpha = Math.min(1, (78 - f.height) / 16) * (0.68 + 0.25 * thickness);
      if (f.height < 1.3) {
        ctx.fillStyle = 'rgba(54,71,87,.17)';
        ctx.beginPath();
        ctx.ellipse(
          x - f.height * view.scale * 0.45,
          y + f.height * view.scale * 0.33,
          span * 0.27,
          span * 0.19,
          0,
          0,
          turn,
        );
        ctx.fill();
      }
      ctx.drawImage(
        this.stamps[f.shape + (f.height > 39 ? 4 : 0)],
        x - span / 2,
        y - (span * thickness) / 2,
        span,
        span * thickness,
      );
    }
    this.flakes.length = kept;
    ctx.globalAlpha = 1;
  }
}
