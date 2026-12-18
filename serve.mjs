// Serves the org site on http://localhost:8080 (PORT overrides). Run: node serve.mjs
// site/ is read on every request, so edit and refresh. The Chip Looper site is mounted under /chiplooper/ from a
// local chiplooper checkout (CHIPLOOPER_DIR, default ../chiplooper), built first when it is there, like the Pages
// workflow does. Plain node:http, no dependencies. A directory URL serves its index.html, like GitHub Pages does.
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = dirname(fileURLToPath(import.meta.url));
const site = join(root, 'site');
const chiplooper = resolve(root, process.env.CHIPLOOPER_DIR || '../chiplooper');
const chiplooperDist = join(chiplooper, 'website', 'dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg'
};

if (existsSync(join(chiplooper, 'website', 'build.mjs'))) {
  try {
    execFileSync(process.execPath, [join(chiplooper, 'website', 'build.mjs')], { stdio: 'inherit' });
  } catch {
    console.warn('Could not build the Chip Looper site (run `npm ci` in its mobile/ folder?); /chiplooper/ may be stale.');
  }
} else {
  console.warn(`No Chip Looper checkout at ${chiplooper} (set CHIPLOOPER_DIR): /chiplooper/ will be missing.`);
}

createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (path.endsWith('/') || path.endsWith('\\')) path = join(path, 'index.html');
  const mounted = path.startsWith('/chiplooper/');
  const file = mounted ? join(chiplooperDist, path.slice('/chiplooper'.length)) : join(site, path);
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(Number(process.env.PORT) || 8080, () => {
  console.log(`http://localhost:${process.env.PORT || 8080}/  (site/ is live; restart to rebuild Chip Looper)`);
});
