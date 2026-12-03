import { W, D, clamp } from './snow.js';

// 正交俯视。缩放时围绕指定的落笔位置保留同一个世界坐标。
export class View {
  constructor() {
    this.zoom = 1;
    this.cx = W / 2;
    this.cz = D / 2;
    this.resize(1280, 720);
  }
  resize(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.scale = Math.max(this.width / W, this.height / D) * 1.4 * this.zoom;
    const hw = this.width / (2 * this.scale),
      hh = this.height / (2 * this.scale);
    this.cx = clamp(this.cx, hw, W - hw);
    this.cz = clamp(this.cz, hh, D - hh);
  }
  pick(u, v) {
    return {
      x: this.cx + ((u - 0.5) * this.width) / this.scale,
      z: this.cz + ((v - 0.5) * this.height) / this.scale,
    };
  }
  project(x, z) {
    return {
      x: (x - this.cx) * this.scale + this.width / 2,
      y: (z - this.cz) * this.scale + this.height / 2,
    };
  }
  setZoom(value, u = 0.5, v = 0.5) {
    const origin = this.pick(u, v);
    this.zoom = clamp(value, 0.72, 2.2);
    this.resize(this.width, this.height);
    const next = this.pick(u, v);
    this.cx += origin.x - next.x;
    this.cz += origin.z - next.z;
    this.resize(this.width, this.height);
  }
}
