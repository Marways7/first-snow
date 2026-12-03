import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => readFile(path.join(root, file));
const readText = async (file) => (await read(file)).toString('utf8');
const replaceOnce = (source, match, replacement) => {
  if (source.split(match).length !== 2) throw Error(`打包入口未找到唯一匹配 ${match}`);
  return source.replace(match, () => replacement);
};

const javascript = 'text/javascript';
const vision = 'assets/vision';
const wasmNames = ['vision_wasm_internal', 'vision_wasm_nosimd_internal'];
const loaders = await Promise.all(wasmNames.map((name) => readText(`${vision}/wasm/${name}.js`)));
const visionCode = `
let library;
export function loadVision() {
  if (!library) {
    const exports = {};
    ${await readText(`${vision}/vision_bundle.cjs`)}
    library = exports;
  }
  return library;
}
const wasmLoaders = {
${loaders.map((source, i) => `  '/${vision}/wasm/${wasmNames[i]}.js'() {\nconst module = undefined;\nconst dbg = console.warn.bind(console);\n${source}\nreturn ModuleFactory;\n}`).join(',\n')}
};
export function wasmFactory(path) {
  return wasmLoaders[path]();
}`;

// The packaged worker and the page both contain the executable loader. A local
// browser can run them without resolving another script URL from a blob worker.
const bundleOptions = {
  absWorkingDir: root,
  bundle: true,
  write: false,
  minify: true,
  format: 'iife',
  target: ['chrome100', 'safari16.4'],
  charset: 'utf8',
  external: ['fs', 'crypto'], // Node-only branches in the vendor loader.
  plugins: [
    {
      name: 'offline-resources',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/resources\.js$/ }, (args) =>
          args.resolveDir === path.join(root, 'app')
            ? { path: path.join(root, 'offline', 'resources.js') }
            : null,
        );
        builder.onResolve({ filter: /^\.\/vision-code\.js$/ }, () => ({
          path: 'vision-code',
          namespace: 'embedded',
        }));
        builder.onLoad({ filter: /^vision-code$/, namespace: 'embedded' }, () => ({
          contents: visionCode,
          loader: 'js',
        }));
      },
    },
  ],
};
const [bundle, tracker] = await Promise.all([
  build({ ...bundleOptions, entryPoints: ['offline/entry.js'] }),
  build({ ...bundleOptions, entryPoints: ['app/tracker-worker.js'] }),
]);

const assets = [
  ...['courtyard', 'dawn', 'windshield-snow', 'windshield-clear', 'cement-detail', 'snow-grain'].map(
    (name) => [`assets/${name}.webp`, 'image/webp'],
  ),
  ['assets/sound/writing.wav', 'audio/wav'],
  ['assets/来源.txt', 'text/plain;charset=utf-8'],
  ['app/tracker-worker.js', javascript, tracker.outputFiles[0].text],
  [
    'app/portrait-worker.js',
    javascript,
    replaceOnce(
      await readText('app/portrait-worker.js'),
      "importScripts('/app/cutout.js');",
      await readText('app/cutout.js'),
    ),
  ],
  [
    `${vision}/hand_landmarker.task`,
    'application/gzip',
    gzipSync(await read(`${vision}/hand_landmarker.task`)),
  ],
];
for (const name of wasmNames) {
  const wasm = `${vision}/wasm/${name}`;
  assets.push([`${wasm}.wasm`, 'application/gzip', gzipSync(await read(`${wasm}.wasm`))]);
}

const embedded = await Promise.all(
  assets.map(async ([file, mime, supplied]) => {
    const data = Buffer.from(supplied ?? (await read(file))).toString('base64');
    return `<script type="application/octet-stream" data-snow-asset="/${file}" data-mime="${mime}">${data}</script>`;
  }),
);
const csp = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:",
  "style-src 'unsafe-inline'",
  'img-src blob: data:',
  'media-src blob:',
  'connect-src blob:',
  'worker-src blob:',
  "base-uri 'none'",
].join('; ');
const css = replaceOnce(
  await readText('app/style.css'),
  "url('/assets/courtyard.webp')",
  'var(--courtyard-photo, none)',
);
let html = await readText('index.html');
html = replaceOnce(
  html,
  '<link rel="preload" as="image" href="/assets/courtyard.webp" />',
  `<meta http-equiv="Content-Security-Policy" content="${csp}" />`,
);
html = replaceOnce(html, '<link rel="stylesheet" href="/app/style.css" />', `<style>\n${css}\n</style>`);
html = replaceOnce(html, 'href="/assets/来源.txt"', 'href="#"');
html = replaceOnce(
  html,
  '<script type="module" src="/app/main.js"></script>',
  `<noscript>请用可以运行网页脚本的浏览器打开这个文件。</noscript>\n${embedded.join('\n')}\n<script>${bundle.outputFiles[0].text}</script>`,
);
// Keep the original license in the distributed file alongside the source credits.
html += `\n<!-- MediaPipe\n${(await readText(`${vision}/LICENSE.txt`)).replaceAll('-->', '--&gt;')}\n-->\n`;

const output = path.resolve(root, process.argv[2] ?? '离线版/初雪.html');
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, html);
console.log(`${output}  ${(Buffer.byteLength(html) / 1024 / 1024).toFixed(1)} MiB`);
