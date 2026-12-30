import { DATA_DELIMITER } from '../src/constants';
import * as impl from '../src/storage';
import type { SectionRange, StorageModule } from '../src/storage';
import { relocateSection } from '../src/storage/blockText';
import type { BoardData } from '../src/types';
import { assert, test } from './_harness';

const api: StorageModule = impl;
const PGN = '[White "A"]\n\n1. e4 e5 2. Nf3 *';
const JSON_A = '{"flipped":true}';
const D = DATA_DELIMITER;

function replace(text: string, json: string | null, gameText = PGN, occurrence = 0, range?: [number, number]): string {
  const result = api.replaceBlockData(
    text,
    { gameText, occurrence, ...(range && { lineStart: range[0], lineEnd: range[1] }) },
    json,
  );
  assert.ok(result.found, 'block not found');
  if (!result.found) throw new Error('unreachable');
  assert.equal(result.changed, result.text !== text);
  return result.text;
}

function isMissing(text: string, gameText = PGN, occurrence = 0): boolean {
  return !api.replaceBlockData(text, { gameText, occurrence }, JSON_A).found;
}

const withPrefix = (prefix: string, text: string): string =>
  text.split('\n').map((line) => prefix + line).join('\n');

test('adds, replaces and removes the data line', () => {
  const note = `# Title\n\n\`\`\`chess\n${PGN}\n\`\`\`\nafter\n`;
  const added = replace(note, JSON_A);
  assert.equal(added, `# Title\n\n\`\`\`chess\n${PGN}\n${D}\n${JSON_A}\n\`\`\`\nafter\n`);
  assert.equal(replace(added, JSON_A), added);
  const replaced = replace(added, '{"flipped":false}');
  assert.equal(replaced, added.replace('true', 'false'));
  assert.equal(replace(replaced, null), note);
  assert.equal(replace(note, null), note);
});

test('keeps CRLF line endings', () => {
  const note = `x\n\n\`\`\`chess\n${PGN}\n\n\`\`\`\ny`.replace(/\n/g, '\r\n');
  const added = replace(note, JSON_A);
  assert.equal(/[^\r]\n/.test(added), false);
  assert.ok(added.includes(`\r\n${D}\r\n${JSON_A}\r\n\`\`\`\r\ny`));
  assert.equal(replace(added, null), note);
});

test('keeps fence characters, length and info string', () => {
  for (const [open, close] of [['````chess', '````'], ['~~~chess', '~~~'], ['``` chess title', '`````'], ['~~~~ chess `x`', '~~~~~  ']]) {
    const note = `${open}\n${PGN}\n${close}\n`;
    assert.equal(replace(note, JSON_A), `${open}\n${PGN}\n${D}\n${JSON_A}\n${close}\n`);
  }
});

test('ignores other languages and blocks inside other fences', () => {
  assert.ok(isMissing(`\`\`\`chessboard\n${PGN}\n\`\`\``));
  assert.ok(isMissing(`\`\`\`js\n${PGN}\n\`\`\``));
  const inner = `\`\`\`chess\n${PGN}\n\`\`\``;
  for (const fence of ['````', '~~~']) {
    const outer = `${fence}md\n${inner}\n${fence}\n`;
    assert.ok(isMissing(outer));
    assert.equal(replace(`${outer}\n${inner}\n`, JSON_A), `${outer}\n${replace(`${inner}\n`, JSON_A)}`);
  }
  // Inside an unclosed fence nothing is a block; indented code is not a fence.
  assert.ok(isMissing(`\`\`\`\`md\n${inner}`));
  assert.ok(isMissing(withPrefix('    ', inner)));
});

test('changes only the requested one of identical blocks', () => {
  const block = `\`\`\`chess\n${PGN}\n\`\`\`\n`;
  const note = `${block}between\n${block}`;
  const changed = replace(block, JSON_A);
  assert.equal(replace(note, JSON_A, PGN, 0), `${changed}between\n${block}`);
  assert.equal(replace(note, JSON_A, PGN, 1), `${block}between\n${changed}`);
  assert.ok(isMissing(note, PGN, 2));
  // The section wins over the occurrence.
  assert.equal(replace(note, JSON_A, PGN, 0, [6, 10]), `${block}between\n${changed}`);
  // A section without the block, or with both, falls back to the occurrence.
  assert.equal(replace(note, JSON_A, PGN, 1, [5, 5]), `${block}between\n${changed}`);
  assert.equal(replace(note, JSON_A, PGN, 1, [0, 10]), `${block}between\n${changed}`);
  // A single match is used whatever the occurrence.
  assert.equal(replace(block, JSON_A, PGN, 3), changed);
});

test('findOccurrence counts identical blocks from the section', () => {
  const block = `\`\`\`chess\n${PGN}\n\`\`\`\n`;
  const other = '```chess\n1. d4\n```\n';
  const text = `${block}${other}${replace(block, JSON_A)}`;
  const section = (lineStart: number, lineEnd: number): SectionRange => ({ text, lineStart, lineEnd });
  assert.equal(api.findOccurrence(section(0, 4), PGN), 0);
  assert.equal(api.findOccurrence(section(8, 14), PGN), 1);
  assert.equal(api.findOccurrence(section(5, 7), PGN), 0);
  assert.equal(api.findOccurrence(null, PGN), 0);
});

test('keeps blockquote, callout and list prefixes', () => {
  const block = `\`\`\`chess\n${PGN}\n\`\`\``;
  const data = `\n${D}\n${JSON_A}\n\`\`\``;
  for (const [before, prefix] of [
    ['> [!note] Game\n', '> '],
    ['> [!a]\n> > [!b]\n', '> > '],
    ['- item\n\n', '  '],
    ['- item\n  - nested\n', '    '],
    ['1. item\n', '\t'],
    ['- item\n', '  > '],
    ['', '   '],
    ['', '>'],
  ]) {
    const note = `${before}${withPrefix(prefix, block)}\n\nafter`;
    const expected = `${before}${withPrefix(prefix, block.replace(/\n```$/, data))}\n\nafter`;
    assert.equal(replace(note, JSON_A), expected);
    assert.equal(replace(expected, null), note);
  }
});

test('handles a fence that starts on the list item line', () => {
  const note = '> - ```chess\n>   1. e4\n>   ```\n> - next';
  const added = replace(note, JSON_A, '1. e4');
  assert.equal(added, `> - \`\`\`chess\n>   1. e4\n>   ${D}\n>   ${JSON_A}\n>   \`\`\`\n> - next`);
  assert.equal(replace(added, null, '1. e4'), note);
});

test('a quote ends an unclosed fence', () => {
  const note = '> ```chess\n> 1. e4\n\n```chess\n1. d4\n```\n';
  assert.equal(replace(note, JSON_A, '1. d4'), `> \`\`\`chess\n> 1. e4\n\n\`\`\`chess\n1. d4\n${D}\n${JSON_A}\n\`\`\`\n`);
  assert.equal(replace(note, JSON_A, '1. e4'), `> \`\`\`chess\n> 1. e4\n> ${D}\n> ${JSON_A}\n\n\`\`\`chess\n1. d4\n\`\`\`\n`);
});

test('handles a fence that is never closed', () => {
  assert.equal(replace('```chess\n1. e4', JSON_A, '1. e4'), `\`\`\`chess\n1. e4\n${D}\n${JSON_A}`);
  assert.equal(replace('```chess\n1. e4\n', JSON_A, '1. e4'), `\`\`\`chess\n1. e4\n${D}\n${JSON_A}\n`);
  // The rest of the note sits after the data line and must survive.
  const note = `\`\`\`chess\n1. e4\n${D}\n${JSON_A}\n\nImportant text\n`;
  const changed = replace(note, '{"flipped":false}', '1. e4');
  assert.equal(changed, note.replace('true', 'false'));
  assert.equal(replace(note, null, '1. e4'), note.replace(JSON_A, '{}'));
});

test('an empty block can store data', () => {
  assert.equal(replace('```chess\n```\n', JSON_A, ''), `\`\`\`chess\n${D}\n${JSON_A}\n\`\`\`\n`);
});

test('reads data on the delimiter line and over several lines', () => {
  const inline = `\`\`\`chess\n1. e4 ${D} {"flipped":true}\n\`\`\`\n`;
  assert.equal(replace(inline, JSON_A, '1. e4'), inline);
  assert.equal(replace(inline, '{"flipped":false}', '1. e4'), `\`\`\`chess\n1. e4 \n${D}\n{"flipped":false}\n\`\`\`\n`);
  const pretty = `\`\`\`chess\n1. e4\n${D}\n{\n  "flipped": true\n}\n\`\`\`\n`;
  assert.equal(replace(pretty, JSON_A, '1. e4'), pretty);
  assert.equal(replace(pretty, null, '1. e4'), '```chess\n1. e4\n```\n');
});

test('does not touch the note for equivalent or unreadable data', () => {
  const old = `\`\`\`chess\n1. e4\n${D}\n{"flipped":true,"sizes":{"infoWidth":300},"notes":{"0":" "}}\n\`\`\`\n`;
  assert.equal(replace(old, JSON_A, '1. e4'), old);
  const broken = `\`\`\`chess\n1. e4\n${D}\n{"flipped":tr\n<<<<<<<\n\`\`\`\n`;
  assert.equal(replace(broken, null, '1. e4'), broken);
});

test('unreadable data is kept below the new data line', () => {
  const broken = `\`\`\`chess\n1. e4\n${D}\n{"notes":{"0":"long\n<<<<<<<\n\`\`\`\n`;
  const saved = replace(broken, JSON_A, '1. e4');
  assert.equal(saved, broken.replace(D, `${D}\n${JSON_A}`));
  const parsed = api.parseBlockSource(saved.split('\n').slice(1, -2).join('\n'));
  assert.deepEqual(parsed, { gameText: '1. e4', data: { flipped: true }, dataError: null });
  const again = replace(saved, '{"flipped":false}', '1. e4');
  assert.equal(again, saved.replace('true', 'false'));
  assert.equal(replace(again, null, '1. e4'), saved.replace(JSON_A, '{}'));

  const quoted = `> \`\`\`chess\n> 1. e4\n> ${D} {bad\n> \`\`\`\n`;
  assert.equal(
    replace(quoted, JSON_A, '1. e4'),
    `> \`\`\`chess\n> 1. e4\n> ${D}\n> ${JSON_A}\n>  {bad\n> \`\`\`\n`,
  );
});

test('mergeBoardData keeps local changes and takes everything else from the note', () => {
  const arrow = { arrows: [{ from: [6, 4], to: [4, 4] }], highlights: [] } as const;
  const base: BoardData = { notes: { 0: 'a', 1: 'b', 2: 'c' }, sizes: { boardWidth: 400 }, currentMove: 1 };
  assert.deepEqual(api.mergeBoardData(base, base, { notes: { 1: 'x' }, currentMove: 3 }), { notes: { 1: 'x' }, currentMove: 3 });
  assert.deepEqual(
    api.mergeBoardData(
      base,
      { notes: { 0: 'mine', 1: 'b' }, annotations: { 0: arrow }, sizes: { boardWidth: 400 }, flipped: true },
      { notes: { 0: 'theirs', 1: 'phone', 2: 'c', 3: 'new' }, sizes: { boardWidth: 500 }, currentMove: 2 },
    ),
    {
      notes: { 0: 'mine', 1: 'phone', 3: 'new' },
      annotations: { 0: arrow },
      sizes: { boardWidth: 500 },
      currentMove: 2,
      flipped: true,
    },
  );
});

test('parseBlockSource', () => {
  assert.deepEqual(api.parseBlockSource('  1. e4\r\n'), { gameText: '1. e4', data: {}, dataError: null });
  assert.deepEqual(api.parseBlockSource(`1. e4\n${D}\n`), { gameText: '1. e4', data: {}, dataError: null });
  assert.deepEqual(api.parseBlockSource(`1. e4\n${D}\n${JSON_A}\ntrailing`).data, { flipped: true });
  for (const bad of ['{oops', '[1]', 'null', '3']) {
    const parsed = api.parseBlockSource(`1. e4\n${D}\n${bad}`);
    assert.deepEqual(parsed.data, {});
    assert.equal(typeof parsed.dataError, 'string');
  }
});

test('sanitizeBoardData drops malformed fields', () => {
  assert.deepEqual(
    api.sanitizeBoardData({
      sizes: { boardWidth: 99999, infoWidth: 300, totalHeight: 'x', moveListHeight: 1 },
      annotations: {
        '-1': { arrows: [{ from: [6, 4], to: [4, 4] }, { from: [6, 4], to: [4, 4] }, { from: [8, 0], to: [0, 0] }, { from: [1, 1], to: [1, 1] }, null] },
        '0': { highlights: ['4-4', '4-4', '9-1', 5] },
        '1': { arrows: [], highlights: [] },
        '-2': { highlights: ['0-0'] },
        '1.5': { highlights: ['0-0'] },
        '01': { highlights: ['0-0'] },
        x: { highlights: ['0-0'] },
      },
      notes: { '2': 'n', '3': 4 },
      currentMove: -5,
      flipped: 'yes',
      extra: 1,
    }),
    {
      sizes: { boardWidth: 1000, moveListHeight: 60 },
      annotations: {
        '-1': { arrows: [{ from: [6, 4], to: [4, 4] }], highlights: [] },
        '0': { arrows: [], highlights: ['4-4'] },
      },
      notes: { '2': 'n' },
    },
  );
  for (const raw of [null, undefined, 3, 'x', [], [1]]) assert.deepEqual(api.sanitizeBoardData(raw), {});
});

test('serializeBoardData prunes and is canonical', () => {
  assert.equal(api.serializeBoardData({}), null);
  assert.equal(api.serializeBoardData({ currentMove: 4, sizes: {}, notes: { 1: '  ' }, annotations: { 0: { arrows: [], highlights: [] } } }), null);
  assert.equal(api.serializeBoardData({ flipped: false }), '{"flipped":false}');
  const a = api.serializeBoardData({ flipped: true, notes: { 10: 'x', [-1]: 's', 2: 'y' }, currentMove: 3 });
  const b = api.serializeBoardData({ currentMove: 3, notes: { [-1]: 's', 2: 'y', 10: 'x' }, flipped: true });
  assert.equal(a, b);
});

const TRICKY: BoardData = {
  sizes: { boardWidth: 420.5 },
  annotations: { [-1]: { arrows: [{ from: [7, 6], to: [5, 5] }], highlights: ['0-0'] } },
  notes: {
    [-1]: `\`\`\`\n~~~\n${D}\n{"flipped":true}\n\`\`\`chess`,
    0: 'tab\t "quotes" \\ \r\n> quote\n- list \u2028 \u2029 \ud83d\ude00 \u00e9 \ud800',
    7: '\\u0060 `code`',
  },
  currentMove: 7,
  flipped: true,
};

test('tricky notes round trip through every kind of block', () => {
  const json = api.serializeBoardData(TRICKY);
  assert.ok(json);
  assert.equal(/[`\r\n\u2028\u2029]/.test(json ?? ''), false);
  for (const eol of ['\n', '\r\n']) {
    for (const prefix of ['', '> ', '> > ']) {
      for (const fence of ['```', '~~~~']) {
        const note = `${withPrefix(prefix, `${fence}chess\n${PGN}\n${fence}`)}\n`.replace(/\n/g, eol);
        const saved = replace(note, json);
        const source = saved.split(/\r?\n/).slice(1, -2).map((line) => line.slice(prefix.length)).join('\n');
        assert.deepEqual(api.parseBlockSource(source), { gameText: PGN, data: TRICKY, dataError: null });
        assert.equal(replace(saved, json), saved);
        assert.equal(replace(saved, null), note);
      }
    }
  }
});

test('saving one block never changes anything else', () => {
  let seed = 7;
  const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  const json = api.serializeBoardData(TRICKY);
  const games = ['1. e4', '1. d4', PGN];
  const filler = ['text', '', '- item', '> quote', '```js\nx\n```', '````md\n```chess\n1. e4\n```\n````', '# h'];
  for (let round = 0; round < 500; round++) {
    const parts: { text: string; game: string | null }[] = [];
    for (let i = 0; i < 8; i++) {
      if (random(2)) parts.push({ text: `${filler[random(filler.length)]}\n\n`, game: null });
      else {
        const game = games[random(games.length)];
        parts.push({ text: `${withPrefix(['', '> '][random(2)], `\`\`\`chess\n${game}\n\`\`\``)}\n\n`, game });
      }
    }
    const targets = parts.filter((part) => part.game !== null);
    if (targets.length === 0) continue;
    const target = targets[random(targets.length)];
    const occurrence = targets.filter((part) => part.game === target.game).indexOf(target);
    const eol = random(2) ? '\r\n' : '\n';
    const join = (list: { text: string }[]): string => list.map((part) => part.text).join('').replace(/\n/g, eol);
    const index = parts.indexOf(target);
    const note = join(parts);
    const saved = replace(note, json, target.game ?? '', occurrence);
    assert.ok(saved.startsWith(join(parts.slice(0, index))));
    assert.ok(saved.endsWith(join(parts.slice(index + 1))));
    assert.equal(saved.split(D).length > 1, true);
    assert.equal(replace(saved, null, target.game ?? '', occurrence), note);
  }
});

test('relocateSection follows edits outside the section', () => {
  const section: SectionRange = { text: 'a\nb\nc\nd', lineStart: 1, lineEnd: 2 };
  assert.deepEqual(relocateSection(section, 'a\nb\nc\nd'), { lineStart: 1, lineEnd: 2 });
  assert.deepEqual(relocateSection(section, 'a\r\nb\r\nc\r\nd\r\ne'), { lineStart: 1, lineEnd: 2 });
  assert.deepEqual(relocateSection(section, 'x\ny\na\nb\nc\nd'), { lineStart: 3, lineEnd: 4 });
  assert.equal(relocateSection(section, 'a\nb\nX\nd'), null);
});

test('legacyBoardId matches the ids of earlier versions', () => {
  // Reference implementation copied from version 1.0.0.
  const hashCode = (str: string): string => {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(36);
  };
  for (const path of ['Chess/My game.md', 'Sch\u00e4ch/\u68cb.md']) {
    const base = `chess-${hashCode(path)}-${hashCode(PGN)}`;
    assert.equal(api.legacyBoardId(path, PGN, 0), base);
    assert.equal(api.legacyBoardId(path, PGN, 2), `${base}-2`);
  }
  assert.equal(api.legacyBoardId('', PGN, 0), api.legacyBoardId('unknown', PGN, 0));
});
