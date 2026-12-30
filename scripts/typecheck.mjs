// Usage: node scripts/typecheck.mjs [path ...]
// Without paths the whole project is checked. With paths (repo-relative prefixes such as
// "src/chess" or "tests/chess") only matching files are used as roots and only their
// diagnostics are reported, so unfinished work in other modules does not get in the way.
import path from 'path';
import { fileURLToPath } from 'url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toRelative = (file) => path.relative(root, file).split(path.sep).join('/');

const configPath = path.join(root, 'tsconfig.json');
const config = ts.readConfigFile(configPath, ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config ?? {}, ts.sys, root);
const configErrors = [...(config.error ? [config.error] : []), ...parsed.errors];

const filters = process.argv.slice(2).map((f) => f.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, ''));
const matches = (file) => filters.length === 0 || filters.some((f) => toRelative(file).startsWith(f));

const selected = parsed.fileNames.filter(matches);
if (selected.length === 0) {
  console.error(`No TypeScript files match: ${filters.join(', ')}`);
  process.exit(1);
}

const ambient = parsed.fileNames.filter((f) => f.endsWith('.d.ts'));
const program = ts.createProgram([...new Set([...ambient, ...selected])], parsed.options);

const diagnostics = filters.length === 0
  ? [...configErrors, ...ts.getPreEmitDiagnostics(program)]
  : [
      ...configErrors,
      ...selected.flatMap((file) => {
        const source = program.getSourceFile(file);
        return source ? [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)] : [];
      }),
    ];

if (diagnostics.length > 0) {
  console.error(
    ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: (f) => f,
      getCurrentDirectory: () => root,
      getNewLine: () => '\n',
    }),
  );
  process.exit(1);
}
console.log(`Typecheck passed (${selected.length} files).`);
