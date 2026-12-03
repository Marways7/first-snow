let loading;

export function loadVision() {
  if (loading) return loading;
  const scope = /** @type {any} */ (globalThis);
  const exports = /** @type {typeof import('../assets/vision/vision')} */ ({});
  scope.exports = exports;
  const path = '/assets/vision/vision_bundle.cjs';
  loading = (async () => {
    if (typeof scope.importScripts === 'function') {
      scope.importScripts(path);
    } else {
      await new Promise((resolve, reject) => {
        const script = scope.document.createElement('script');
        script.src = path;
        script.onload = resolve;
        script.onerror = () => reject(new Error('MediaPipe script could not be loaded'));
        scope.document.head.append(script);
      });
    }
    return exports;
  })().catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

// The served edition lets MediaPipe load the script from its original URL.
// In the single file the build supplies that script as a function instead.
export function wasmFactory(path) {
  return undefined;
}
