// VideoFrame timestamps use the camera clock. Keep model timestamps monotonic,
// and pair them with the video element's capture metadata for latency measurements.
export class CaptureClock {
  constructor() {
    this.offset = Infinity;
    this.pairs = [];
    this.mediaOffset = null;
    this.captureOffset = null;
  }
  arrived(source, arrival) {
    this.offset = Math.min(this.offset, arrival - source);
    this.pairs.push(source);
    if (this.pairs.length > 12) this.pairs.shift();
    return source + this.offset;
  }
  presented(capture, media) {
    if (!Number.isFinite(capture) || !Number.isFinite(media)) return;
    const candidates = this.pairs.filter((source) => Math.abs(source + this.offset - capture) < 5);
    if (candidates.length !== 1) return;
    const source = candidates[0],
      phase = source - media;
    if (source === this.lastPair) return;
    this.lastPair = source;
    if (this.mediaOffset !== null && Math.abs(this.mediaOffset - phase) < 2)
      this.captureOffset = capture - source;
    else this.captureOffset = null;
    this.mediaOffset = phase;
  }
  captured(source) {
    return this.captureOffset !== null ? source + this.captureOffset : undefined;
  }
}
