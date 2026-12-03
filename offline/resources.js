/** @type {Map<string, HTMLScriptElement>} */
const entries = new Map();
for (const element of document.scripts) {
  const path = element.dataset.snowAsset;
  if (path) entries.set(path, element);
}
/** @type {Map<string, string>} */
const urls = new Map();
/** @type {Map<string, Blob>} */
const blobs = new Map();
const bytesType =
  /** @type {typeof Uint8Array & { fromBase64?(text: string): Uint8Array<ArrayBuffer> }} */ (Uint8Array);

function resourceBlob(path) {
  if (blobs.has(path)) return blobs.get(path);
  const element = entries.get(path);
  if (!element) throw Error(`离线文件缺少资源 ${path}`);
  const encoded = element.textContent;
  let bytes;
  if (bytesType.fromBase64) {
    bytes = bytesType.fromBase64(encoded);
  } else {
    const binary = atob(encoded);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: element.dataset.mime });
  blobs.set(path, blob);
  entries.delete(path);
  element.remove();
  return blob;
}

export function resourceUrl(path) {
  let url = urls.get(path);
  if (!url) {
    url = URL.createObjectURL(resourceBlob(path));
    urls.set(path, url);
  }
  return url;
}

export function embeddedTrackingAssets() {
  const prefix = '/assets/vision/';
  const paths = [...entries.keys(), ...blobs.keys()].filter(
    (path) => path.startsWith(prefix) && !path.endsWith('.txt'),
  );
  return Object.fromEntries(paths.map((path) => [path, resourceBlob(path)]));
}
