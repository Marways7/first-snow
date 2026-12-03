import { CaptureClock } from './capture-clock.js';
import { embeddedTrackingAssets, resourceUrl } from './resources.js';
export class Camera {
  constructor(video, onFrame, onError, onReady, getPen, onPortrait) {
    this.getPen = getPen;
    this.onPortrait = onPortrait;
    this.video = video;
    this.onFrame = onFrame;
    this.onError = onError;
    this.onReady = onReady;
    this.serial = 0;
    this.running = false;
    this.readMs = 0;
    this.inferMs = 0;
    this.captureAge = 0;
    this.lastPortrait = -Infinity;
  }
  trackerAssets() {
    return {
      script: resourceUrl('/app/tracker-worker.js'),
      embedded: embeddedTrackingAssets(),
    };
  }
  async start() {
    this.stop();
    const token = this.serial;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.fail('此打开方式无法调用摄像头。可以用触屏写字，或通过手机本机网页服务在浏览器中打开。');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 960 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
          facingMode: 'user',
        },
        audio: false,
      });
      if (token !== this.serial) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      this.video.srcObject = stream;
      stream.getVideoTracks()[0].onended = () => {
        if (token === this.serial) this.fail('摄像头已断开，可以继续用鼠标或触屏玩雪。');
      };
      await this.video.play();
      if (token !== this.serial) return;
      const { script, embedded } = this.trackerAssets();
      this.embedded = embedded;
      this.startWorker(script, token);
    } catch (e) {
      if (token === this.serial) {
        const localFile = location.protocol === 'file:' || location.protocol === 'content:';
        this.fail(
          e.name === 'NotAllowedError'
            ? localFile
              ? '摄像头未获授权。若浏览器限制本地文件，可用手机本机网页服务打开，也可直接触屏写字。'
              : '摄像头未获授权，可在浏览器地址栏重新允许，或直接用鼠标体验。'
            : '摄像头暂时不可用，请检查占用情况，或用鼠标体验。',
        );
      }
    }
  }
  startWorker(script, token) {
    try {
      const worker = (this.worker = new Worker(script));
      const recover = (error) => {
        if (token === this.serial && worker === this.worker) void this.startCompatible(token, error);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        recover(event.message);
      };
      worker.onmessage = ({ data }) => {
        if (token !== this.serial || worker !== this.worker) {
          data.bitmap?.close();
          return;
        }
        if (data.type === 'error') recover(`${data.phase}: ${data.message}`);
        else if (data.type === 'ready') this.trackerReady(token, data.delegate);
        else this.receiveFrame(data, token);
      };
      this.startupTimer = setTimeout(() => recover('Hand tracking worker timed out'), 14000);
      worker.postMessage({ type: 'init', returnFrame: true, embedded: this.embedded });
    } catch (error) {
      void this.startCompatible(token, error);
    }
  }
  trackerReady(token, delegate) {
    clearTimeout(this.startupTimer);
    if (!this.portraitWorker) this.startPortraits(token);
    this.running = true;
    this.delegate = delegate;
    this.onReady();
    this.startCapture(token);
  }
  async startCompatible(token, error) {
    clearTimeout(this.startupTimer);
    this.worker?.terminate();
    this.worker = null;
    this.pauseCapture();
    console.warn('Hand tracking worker:', error);
    try {
      const { createTrackingEngine } = await import('./tracking-engine.js');
      if (token !== this.serial) return;
      const tracker = await createTrackingEngine(
        this.embedded,
        (width, height) => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          return canvas;
        },
        true,
      );
      if (token !== this.serial) {
        tracker.close();
        return;
      }
      this.compatibleTracker = tracker;
      this.trackerReady(token, tracker.delegate);
    } catch (error) {
      console.warn('Compatible hand tracker:', error);
      if (token === this.serial)
        this.fail(
          '摄像头已开启，但兼容识别未能加载。可用 Safari 通过本机网页服务打开，或直接触屏写字。',
        );
    }
  }
  receiveFrame(data, token) {
    this.busy = false;
    this.inferMs = data.ms;
    this.delegate = data.delegate;
    data.captured =
      this.submitted.source === undefined
        ? this.submitted.captured
        : this.clock.captured(this.submitted.source);
    this.captureAge = performance.now() - (data.captured ?? data.time);
    void this.submitLatest(token);
    try {
      this.onFrame(data);
    } finally {
      this.offerPortrait(data);
    }
  }
  startPortraits(token) {
    let worker;
    try {
      worker = this.portraitWorker = new Worker(resourceUrl('/app/portrait-worker.js'));
    } catch {
      return;
    }
    worker.onmessage = ({ data }) => {
      if (token !== this.serial) {
        data.cutout.image.close();
        return;
      }
      this.portraitBusy = false;
      if (this.getPen()?.id !== data.owner || performance.now() - data.time > 200) {
        data.cutout.image.close();
        return;
      }
      this.portrait?.cutout.image.close();
      this.portrait = data;
      this.onPortrait();
    };
    worker.onerror = () => {
      if (token === this.serial) {
        worker.terminate();
        this.portraitWorker = null;
        this.portraitBusy = false;
      }
    };
  }
  offerPortrait(frame) {
    const bitmap = frame.bitmap;
    if (!bitmap) return;
    const p = this.getPen();
    if (this.portraitBusy || !this.portraitWorker || !p || !frame.landmarks.includes(p.hand.marks)) {
      bitmap.close();
      return;
    }
    this.portraitBusy = true;
    try {
      this.portraitWorker.postMessage(
        {
          bitmap,
          marks: p.hand.marks,
          owner: p.id,
          time: frame.time,
          size: p.hand.size,
          aspect: frame.aspect,
        },
        [bitmap],
      );
    } catch {
      bitmap.close();
      this.portraitWorker.terminate();
      this.portraitWorker = null;
      this.portraitBusy = false;
    }
  }
  async capturePortrait(frame, token) {
    if (
      !this.portraitWorker ||
      this.portraitBusy ||
      !this.getPen() ||
      !frame.landmarks.length ||
      frame.time - this.lastPortrait < 60
    )
      return;
    this.lastPortrait = frame.time;
    try {
      const bitmap = await createImageBitmap(this.video);
      if (token === this.serial) this.offerPortrait({ ...frame, bitmap });
      else bitmap.close();
    } catch {
      // The landmarks can still draw the hand when video bitmaps are restricted.
    }
  }
  startCapture(token) {
    this.clock = new CaptureClock();
    const Processor = /** @type {any} */ (window).MediaStreamTrackProcessor;
    if (Processor && !this.compatibleTracker) {
      try {
        const stream = new Processor({ track: this.stream.getVideoTracks()[0], maxBufferSize: 1 });
        this.reader = stream.readable.getReader();
        void this.readFrames(this.reader, token);
      } catch {
        this.reader = null;
      }
    }
    this.schedule(token);
  }
  async readFrames(reader, token) {
    try {
      while (token === this.serial) {
        const { value: raw, done } = await reader.read();
        if (done || token !== this.serial) {
          raw?.close();
          break;
        }
        const arrival = performance.now(),
          source = raw.timestamp / 1000;
        const time = this.clock.arrived(source, arrival);
        this.offerFrame({ raw, source, time }, token);
      }
    } catch {
      /* The video element continues delivering frames if the track reader ends. */
    } finally {
      reader.releaseLock();
      if (token === this.serial) this.reader = null;
    }
  }
  schedule(token) {
    this.callback = this.video.requestVideoFrameCallback((now, meta) => {
      if (token !== this.serial) return;
      this.schedule(token);
      if (this.reader) this.clock.presented(meta.captureTime, meta.mediaTime * 1000);
      else this.offerFrame({ time: meta.captureTime ?? now, captured: meta.captureTime }, token);
    });
  }
  offerFrame(frame, token) {
    this.latestFrame?.raw?.close();
    this.latestFrame = frame;
    void this.submitLatest(token);
  }
  async submitLatest(token) {
    const frame = this.latestFrame;
    if (token !== this.serial || this.busy || !frame) return;
    this.latestFrame = null;
    const start = performance.now();
    if (start - frame.time > 55 || frame.time <= this.lastSubmitted) {
      frame.raw?.close();
      return;
    }
    this.lastSubmitted = frame.time;
    this.busy = true;
    this.submitted = { source: frame.source, captured: frame.captured };
    const tracker = this.compatibleTracker;
    const worker = this.worker;
    try {
      if (tracker) {
        this.readMs = 0;
        const data = await tracker.detect(this.video, frame.time);
        if (token !== this.serial) return;
        const result = {
          ...data,
          time: frame.time,
          aspect: this.video.videoWidth / this.video.videoHeight,
        };
        this.receiveFrame(result, token);
        void this.capturePortrait(result, token);
        return;
      }
      const bitmap = await createImageBitmap(frame.raw ?? this.video);
      if (token !== this.serial || worker !== this.worker) {
        bitmap.close();
        return;
      }
      this.readMs = performance.now() - start;
      try {
        worker.postMessage({ type: 'frame', bitmap, time: frame.time }, [bitmap]);
      } catch (error) {
        bitmap.close();
        throw error;
      }
    } catch {
      if (token !== this.serial || worker !== this.worker) return;
      if (tracker) this.fail('摄像头的画面无法用于手部识别。可用 Safari 打开，或直接触屏写字。');
      else if (worker) void this.startCompatible(token, 'Camera frame could not be transferred');
    } finally {
      frame.raw?.close();
    }
  }
  fail(message) {
    this.stop();
    this.onError(message);
  }
  pauseCapture() {
    this.running = false;
    this.busy = false;
    this.reader?.cancel().catch(() => {});
    this.reader = null;
    this.latestFrame?.raw?.close();
    this.latestFrame = null;
    this.lastSubmitted = -Infinity;
    if (this.callback != null) this.video.cancelVideoFrameCallback?.(this.callback);
    this.callback = null;
  }
  stop() {
    this.serial++;
    clearTimeout(this.startupTimer);
    this.pauseCapture();
    this.worker?.terminate();
    this.worker = null;
    const tracker = this.compatibleTracker;
    this.compatibleTracker = null;
    this.embedded = null;
    this.portraitWorker?.terminate();
    this.portraitWorker = null;
    this.portraitBusy = false;
    this.portrait?.cutout.image.close();
    this.portrait = null;
    this.stream?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.stream = null;
    this.video.srcObject = null;
    tracker?.close();
  }
}
