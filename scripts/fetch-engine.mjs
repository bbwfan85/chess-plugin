// npm run fetch-engine: downloads Stockfish 19 (lite, single-threaded WebAssembly, GPL-3.0) into
// engine/. The files are not part of this repository; the deploy script copies them into the vault.
import crypto from 'crypto';
import fs from 'fs';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine');
const base = 'https://unpkg.com/stockfish@19.0.2/';
const files = [
  ['bin/stockfish-19-lite-single.js', '2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c'],
  ['bin/stockfish-19-lite-single.wasm', 'ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de'],
  ['Copying.txt', null],
];

function get(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
          res.resume();
          resolve(get(new URL(res.headers.location, url).href, redirects - 1));
        } else if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`${url}: HTTP ${res.statusCode}`));
        } else {
          const chunks = [];
          res.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks)));
        }
      })
      .on('error', reject);
  });
}

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');

fs.mkdirSync(dir, { recursive: true });
for (const [name, hash] of files) {
  const target = path.join(dir, path.basename(name));
  if (fs.existsSync(target) && (!hash || sha(fs.readFileSync(target)) === hash)) {
    console.log(`ok       ${path.basename(name)}`);
    continue;
  }
  const data = await get(base + name);
  if (hash && sha(data) !== hash) throw new Error(`${name}: checksum mismatch`);
  fs.writeFileSync(target, data);
  console.log(`fetched  ${path.basename(name)} (${data.length} bytes)`);
}
