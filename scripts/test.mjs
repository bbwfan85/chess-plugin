// Usage: node scripts/test.mjs [filter]
// Bundles every tests/**/*.test.ts whose path contains the filter and runs each in its own process.
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = path.join(root, 'tests');
const cacheDir = path.join(root, 'node_modules', '.cache');
const filter = process.argv[2] ?? '';

function findTests(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return findTests(full);
    return entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

const files = findTests(testsDir)
  .filter((file) => path.relative(testsDir, file).split(path.sep).join('/').includes(filter))
  .sort();

if (files.length === 0) {
  console.error(filter ? `No test files match "${filter}".` : 'No test files found.');
  process.exit(1);
}

fs.mkdirSync(cacheDir, { recursive: true });
// A directory per run, so several engineers can run tests at the same time.
const outDir = fs.mkdtempSync(path.join(cacheDir, 'chess-tests-'));
const failed = [];

try {
  for (const [index, file] of files.entries()) {
    const name = path.relative(root, file).split(path.sep).join('/');
    const outfile = path.join(outDir, `${index}.cjs`);
    console.log(`\n${name}`);
    try {
      await esbuild.build({
        entryPoints: [file],
        outfile,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'es2020',
        loader: { '.svg': 'dataurl' },
        alias: { obsidian: path.join(root, 'scripts', 'obsidian-stub.ts') },
        sourcemap: 'inline',
        logLevel: 'error',
      });
    } catch {
      failed.push(name);
      continue;
    }
    const result = spawnSync(process.execPath, ['--enable-source-maps', outfile], { cwd: root, stdio: 'inherit' });
    if (result.status !== 0) failed.push(name);
  }
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}

console.log(`\n${files.length - failed.length}/${files.length} test files passed.`);
if (failed.length > 0) {
  console.error(`Failed:\n${failed.map((name) => `  ${name}`).join('\n')}`);
  process.exit(1);
}
