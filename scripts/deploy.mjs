// npm run deploy [-- <vault folder>]: builds nothing, copies the built plugin into a vault.
// The vault folder comes from the argument or from a one-line, gitignored file ".vault-path".
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const saved = path.join(root, '.vault-path');
const vault = process.argv[2] || (fs.existsSync(saved) ? fs.readFileSync(saved, 'utf8').trim() : '');
if (!vault || !fs.existsSync(path.join(vault, '.obsidian'))) {
  console.error('Give the vault folder (the one containing .obsidian) as an argument or in .vault-path.');
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const target = path.join(vault, '.obsidian', 'plugins', manifest.id);
fs.mkdirSync(target, { recursive: true });
for (const name of ['main.js', 'manifest.json', 'styles.css']) {
  fs.copyFileSync(path.join(root, name), path.join(target, name));
  console.log(`copied ${name}`);
}
// The WebAssembly engine is optional: without it the plugin downloads its older fallback engine.
const engineDir = path.join(root, 'engine');
const engineFiles = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'];
if (engineFiles.every((name) => fs.existsSync(path.join(engineDir, name)))) {
  for (const name of engineFiles) {
    fs.copyFileSync(path.join(engineDir, name), path.join(target, name));
    console.log(`copied ${name}`);
  }
} else {
  console.log('engine/ is incomplete (run "npm run fetch-engine"); the plugin will use its fallback engine.');
}
console.log(`Chess Analysis ${manifest.version} is in ${target}. Reload the plugin or restart Obsidian.`);
