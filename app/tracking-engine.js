import { measurePointing } from './pointing.js';
import { loadVision, wasmFactory } from './vision-code.js';

const visionRoot = '/assets/vision';
const modelPath = `${visionRoot}/hand_landmarker.task`;
const scope = /** @type {any} */ (globalThis);
let opening = Promise.resolve();

function unpack(blob) {
  return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function prepare(embedded) {
  const vision = await loadVision();
  const files = await vision.FilesetResolver.forVisionTasks(`${visionRoot}/wasm`);
  const [wasm, task] = embedded
    ? await Promise.all([unpack(embedded[files.wasmBinaryPath]), unpack(embedded[modelPath])])
    : [undefined, undefined];
  const loaderPath = files.wasmLoaderPath;
  const model = task ? { modelAssetBuffer: new Uint8Array(task) } : { modelAssetPath: modelPath };

  return (canvas, delegate) => {
    // MediaPipe's loader consumes a global configuration during construction.
    // Serialise starts in this context so a retry cannot replace another load.
    const start = opening.then(async () => {
      if (wasm) {
        scope.Module = { wasmBinary: wasm };
        scope.ModuleFactory = wasmFactory(loaderPath);
      }
      try {
        return await vision.HandLandmarker.createFromOptions(
          wasm ? { ...files, wasmLoaderPath: '' } : files,
          {
            baseOptions: { ...model, delegate },
            canvas,
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.56,
            minHandPresenceConfidence: 0.55,
            minTrackingConfidence: 0.56,
          },
        );
      } finally {
        if (wasm) {
          delete scope.Module;
          delete scope.ModuleFactory;
        }
      }
    });
    opening = start.then(
      () => {},
      () => {},
    );
    return start;
  };
}

export async function createTrackingEngine(embedded, makeCanvas, preferCPU = false) {
  const open = await prepare(embedded);
  let delegate = preferCPU ? 'CPU' : 'GPU';
  let tracker;
  try {
    tracker = await open(makeCanvas(1, 1), delegate);
  } catch (error) {
    if (delegate === 'CPU') throw error;
    delegate = 'CPU';
    tracker = await open(makeCanvas(1, 1), delegate);
  }

  const luminance = makeCanvas(20, 14).getContext('2d', { willReadFrequently: true });
  let light = 128,
    lastLight = -Infinity,
    comparingCPU = false,
    selectionFinished = delegate === 'CPU',
    warmup = 3,
    gpuCost = 0;
  const durations = [];

  async function adapt(ms, result, aspect) {
    if (selectionFinished) return false;
    if (warmup > 0) {
      warmup--;
      return false;
    }
    if (result.landmarks.length) {
      durations.push(ms);
      if (durations.length > 20) durations.shift();
      // Switch delegates only between strokes. An open palm is enough to
      // compare hardware even when the user keeps their hand in the frame.
      if (result.landmarks.some((m, i) => measurePointing(m, result.worldLandmarks[i], aspect)?.held))
        return false;
    }
    if (durations.length < (comparingCPU ? 6 : 12)) return false;
    const sorted = [...durations].sort((a, b) => a - b);
    const cost =
      0.6 * sorted[Math.floor(sorted.length * 0.5)] + 0.4 * sorted[Math.floor(sorted.length * 0.85)];
    // Trying the other delegate costs two graph rebuilds plus about a second of
    // slower tracking, so only a delegate that cannot reach roughly 18 fps is worth it.
    if (!comparingCPU && cost <= 55) {
      durations.shift();
      return false;
    }
    const next = comparingCPU && cost >= gpuCost * 0.93 ? 'GPU' : 'CPU';
    if (comparingCPU) selectionFinished = true;
    else {
      gpuCost = cost;
      comparingCPU = true;
    }
    durations.length = 0;
    warmup = 3;
    if (next === delegate) return false;
    try {
      await tracker.setOptions({ baseOptions: { delegate: next } });
      delegate = next;
      return true;
    } catch {
      selectionFinished = true;
      return false;
    }
  }

  return {
    get delegate() {
      return delegate;
    },
    async detect(image, time) {
      const start = performance.now();
      let result;
      try {
        result = tracker.detectForVideo(image, time);
      } catch (error) {
        if (delegate === 'CPU') throw error;
        // A graphics context can initialise successfully and still reject the
        // first video frame. Restart the graph before receiving a newer frame.
        const replacement = await open(makeCanvas(1, 1), 'CPU');
        tracker.close();
        tracker = replacement;
        delegate = 'CPU';
        selectionFinished = true;
        return {
          landmarks: [],
          world: [],
          sides: [],
          ms: performance.now() - start,
          delegate,
          changed: true,
          light,
        };
      }
      const ms = performance.now() - start;
      if (luminance && time - lastLight > 1000) {
        luminance.drawImage(image, 0, 0, 20, 14);
        const rgba = luminance.getImageData(0, 0, 20, 14).data;
        let sum = 0;
        for (let i = 0; i < rgba.length; i += 4)
          sum += rgba[i] * 0.21 + rgba[i + 1] * 0.72 + rgba[i + 2] * 0.07;
        light = sum / (20 * 14);
        lastLight = time;
      }
      const changed = await adapt(
        ms,
        result,
        (image.videoWidth || image.width) / (image.videoHeight || image.height),
      );
      return {
        landmarks: result.landmarks,
        world: result.worldLandmarks,
        sides: result.handedness,
        ms,
        delegate,
        changed,
        light,
      };
    },
    close() {
      tracker.close();
    },
  };
}
