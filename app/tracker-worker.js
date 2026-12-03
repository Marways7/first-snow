/* Keep this a classic worker for MediaPipe's served WASM loader. */
const trackingEngine = import('./tracking-engine.js');
let engine;
let returnFrame;
let lastPortrait = -Infinity;

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    returnFrame = data.returnFrame === true;
    try {
      const { createTrackingEngine } = await trackingEngine;
      engine = await createTrackingEngine(data.embedded, (w, h) => new OffscreenCanvas(w, h));
      self.postMessage({ type: 'ready', delegate: engine.delegate });
    } catch (error) {
      self.postMessage({ type: 'error', phase: 'initializing', message: String(error) });
    }
    return;
  }
  const { bitmap, time } = data;
  try {
    const frame = await engine.detect(bitmap, time);
    const sendImage = returnFrame && frame.landmarks.length > 0 && time - lastPortrait >= 60;
    if (sendImage) lastPortrait = time;
    self.postMessage(
      {
        type: 'hands',
        ...frame,
        time,
        bitmap: sendImage ? bitmap : null,
        aspect: bitmap.width / bitmap.height,
      },
      sendImage ? [bitmap] : [],
    );
    if (!sendImage) bitmap.close();
  } catch (error) {
    bitmap.close();
    self.postMessage({ type: 'error', phase: 'processing', message: String(error) });
  }
};
