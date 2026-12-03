import { clamp } from './snow.js';
import { resourceUrl } from './resources.js';

function holdValue(param, now) {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(now);
  } else {
    const value = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(value, now);
  }
}

export class WritingAudio {
  constructor() {
    this.muted = false;
    this.level = 0;
    this.until = 0;
  }
  async unlock() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0;
      this.pan = this.ctx.createStereoPanner();
      this.filter = this.ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.frequency.value = 2200;
      this.filter.Q.value = 0.45;
      this.filter.connect(this.pan).connect(this.gain).connect(this.ctx.destination);
      this.loading = fetch(resourceUrl('/assets/sound/writing.wav'))
        .then((r) => r.arrayBuffer())
        .then((b) => this.ctx.decodeAudioData(b))
        .then((buffer) => {
          this.source = this.ctx.createBufferSource();
          this.source.buffer = buffer;
          this.source.loop = true;
          this.source.connect(this.filter);
          this.source.start();
        });
    }
    await Promise.all([this.ctx.resume(), this.loading]);
  }
  mute(value) {
    this.muted = value;
    if (value) this.stop();
  }
  motion(event, dt, u, kind) {
    if (this.muted || !this.source || !event || event.distance < 0.012) return;
    const c = this.ctx,
      now = c.currentTime,
      speed = clamp(event.distance / Math.max(0.012, dt), 0, 100);
    const loose = clamp(event.swept / Math.max(0.001, event.distance * 0.12), 0, 1);
    const target =
      (0.011 + 0.104 * loose) *
      (kind === 'glass' ? 0.68 : kind === 'thin' ? 0.84 : 1.04) *
      Math.sqrt(speed / (speed + 22));
    const hold = clamp(dt * 1.15, 0.038, 0.105);
    const a = this.gain.gain;
    holdValue(a, now);
    a.linearRampToValueAtTime(target, now + 0.015);
    a.setValueAtTime(target, now + hold);
    a.linearRampToValueAtTime(0, now + hold + 0.037);
    this.filter.frequency.setTargetAtTime(
      (kind === 'glass' ? 860 : 1100) + loose * 1250 + speed * 5,
      now,
      0.023,
    );
    this.pan.pan.setTargetAtTime((u - 0.5) * 1.25, now, 0.022);
    this.until = now + hold + 0.037;
    this.level = target;
  }
  stop() {
    if (this.gain) {
      const now = this.ctx.currentTime,
        a = this.gain.gain;
      holdValue(a, now);
      a.linearRampToValueAtTime(0, now + 0.027);
      this.until = now + 0.027;
    }
    this.level = 0;
  }
}
