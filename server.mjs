import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn } from 'node:child_process';
const root = path.dirname(fileURLToPath(import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.cjs': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};
export function serve() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1'),
        key = decodeURIComponent(url.pathname);
      if (key === '/health') {
        res.setHeader('Content-Type', 'text/plain');
        res.end('first-snow-local-1');
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        res.end();
        return;
      }
      if (key !== '/' && !key.startsWith('/app/') && !key.startsWith('/assets/')) {
        res.writeHead(404);
        res.end();
        return;
      }
      const target = path.resolve(root, key === '/' ? 'index.html' : '.' + key);
      if (!target.startsWith(root + path.sep)) throw Error();
      const s = await stat(target);
      if (!s.isFile()) throw Error();
      res.writeHead(200, {
        'Content-Type': types[path.extname(target)] || 'application/octet-stream',
        'Content-Length': s.size,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'",
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      createReadStream(target)
        .on('error', () => res.destroy())
        .pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });
}
const host = '127.0.0.1';
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const preferred = Number(process.env.SNOW_PORT || 4176),
    open = process.argv.includes('--open');
  const run = (port) => {
    const server = serve(),
      url = 'http://' + host + ':' + port + '/';
    function show() {
      console.log('初雪  ' + url);
      if (open && process.platform === 'win32')
        spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
        }).unref();
    }
    server.once('error', async (err) => {
      if (err.code !== 'EADDRINUSE') throw err;
      try {
        if (
          (await (await fetch(url + 'health', { signal: AbortSignal.timeout(900) })).text()) ===
          'first-snow-local-1'
        ) {
          show();
          return;
        }
      } catch {}
      if (port < preferred + 10) run(port + 1);
      else throw err;
    });
    server.listen(port, host, show);
  };
  run(preferred);
}
