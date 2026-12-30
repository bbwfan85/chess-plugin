// npm run harness: bundles the plugin with a fake Obsidian and serves it on http://localhost:4173
import esbuild from 'esbuild';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const port = Number(process.env.PORT || 4173);
const vars = ':root{--background-primary:#fff;--background-secondary:#f3f3f3;--background-modifier-border:#ddd;--background-modifier-border-focus:#888;--background-modifier-error:#c33;--interactive-accent:#7a5;--interactive-accent-hover:#6a4;--interactive-normal:#eee;--interactive-hover:#ddd;--text-normal:#222;--text-muted:#777;--text-on-accent:#fff;--color-yellow-rgb:220,170,0;--color-red-rgb:220,40,40;--font-monospace:monospace;--font-text:sans-serif;font-family:sans-serif}body{margin:0}';

async function build() {
  await esbuild.build({
    entryPoints: [path.join(here, 'page.ts')],
    bundle: true,
    outfile: path.join(dist, 'page.js'),
    format: 'iife',
    target: 'es2020',
    loader: { '.svg': 'dataurl' },
    alias: { obsidian: path.join(here, 'obsidian.ts') },
    logLevel: 'warning',
  });
  const css = fs.readFileSync(path.join(here, '..', 'styles.css'), 'utf8');
  fs.writeFileSync(
    path.join(dist, 'index.html'),
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chess plugin harness</title><style>${vars}${css}</style><body><script src="page.js"></script>`,
  );
}

await build();
http
  .createServer(async (req, res) => {
    const url = (req.url || '/').split('?')[0];
    const name = url === '/page.js' ? 'page.js' : 'index.html';
    try {
      if (url.startsWith('/engine/')) {
        const file = path.join(here, '..', 'engine', path.basename(url));
        res.writeHead(200, { 'content-type': file.endsWith('.wasm') ? 'application/wasm' : 'application/javascript' });
        res.end(fs.readFileSync(file));
        return;
      }
      if (name === 'index.html') await build();
      res.writeHead(200, { 'content-type': name.endsWith('.js') ? 'application/javascript' : 'text/html', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(path.join(dist, name)));
    } catch (e) {
      res.writeHead(500);
      res.end(String(e));
    }
  })
  .listen(port, () => console.log(`harness on http://localhost:${port}`));
