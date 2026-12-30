import type { InlineToken, NotesModule } from '../src/notes/api';
import * as impl from '../src/notes';
import { assert, test } from './_harness';

const notes: NotesModule = impl;

function tokensOf(text: string): readonly InlineToken[] {
  return notes.parseNote(text).flatMap((line) => line.tokens);
}

/** "bold+italic:text" per token, "" as style for plain text. */
function brief(text: string): string[] {
  return tokensOf(text).map((t) => `${t.styles.join('+')}:${t.text}`);
}

function assertOffsets(text: string): void {
  let previousEnd = -1;
  for (const line of notes.parseNote(text)) {
    assert.equal(line.start, previousEnd + 1, text);
    assert.ok(!text.slice(line.start, line.end).includes('\n'), text);
    line.tokens.forEach((token, i) => {
      assert.equal(text.substr(token.textStart, token.text.length), token.text, text);
      assert.ok(token.start <= token.textStart && token.textStart + token.text.length <= token.end, text);
      if (i > 0) assert.equal(token.start, line.tokens[i - 1].end, text);
    });
    if (line.tokens.length > 0) assert.equal(line.tokens[line.tokens.length - 1].end, line.end, text);
    previousEnd = line.end;
  }
  assert.equal(previousEnd, text.length, text);
}

test('simple inline styles', () => {
  assert.deepEqual(brief('a **b** *c* ***d*** `e` ~~f~~ ==g=='), [
    ':a ', 'bold:b', ': ', 'italic:c', ': ', 'bold+italic:d', ': ', 'code:e', ': ', 'strike:f', ': ', 'highlight:g',
  ]);
  const [, bold] = tokensOf('a **b**');
  assert.deepEqual([bold.start, bold.end, bold.textStart], [2, 7, 4]);
});

test('nested styles', () => {
  assert.deepEqual(brief('**a *b* c**'), ['bold:a ', 'bold+italic:b', 'bold: c']);
  assert.deepEqual(brief('**a *b***'), ['bold:a ', 'bold+italic:b']);
  assert.deepEqual(brief('*a **b** c*'), ['italic:a ', 'italic+bold:b', 'italic: c']);
  assert.deepEqual(brief('*a **b***'), ['italic:a ', 'italic+bold:b']);
  assert.deepEqual(brief('==~~a~~=='), ['highlight+strike:a']);
  assert.deepEqual(brief('`**a**`'), ['code:**a**']);
  const [token] = tokensOf('==~~a~~==');
  assert.deepEqual([token.start, token.end, token.textStart], [0, 9, 4]);
});

test('unterminated and empty markers stay literal', () => {
  for (const text of ['**a', '*a', '`a', '~~a', '==a', '***a', '****', '``', '[[a', '[a](b', '[a]', '*', '```a```']) {
    assert.deepEqual(tokensOf(text).map((t) => t.text).join(''), text);
    assert.ok(tokensOf(text).every((t) => t.styles.length === 0 && !t.link), text);
  }
});

test('wikilinks', () => {
  const [plain] = tokensOf('[[Note#Part]]');
  assert.deepEqual(plain.link, { kind: 'internal', target: 'Note#Part' });
  assert.deepEqual([plain.text, plain.textStart, plain.end], ['Note#Part', 2, 13]);

  const [alias] = tokensOf('[[Note|shown]]');
  assert.deepEqual(alias.link, { kind: 'internal', target: 'Note' });
  assert.deepEqual([alias.text, alias.textStart, alias.end], ['shown', 7, 14]);

  const [bold] = tokensOf('**[[Note]]**');
  assert.deepEqual([bold.styles, bold.start, bold.end, bold.textStart], [['bold'], 0, 12, 4]);
});

test('external links are filtered by scheme', () => {
  const [link] = tokensOf('[site](https://example.com/a_*b*)');
  assert.deepEqual(link.link, { kind: 'external', target: 'https://example.com/a_*b*' });
  assert.equal(link.textStart, 1);

  for (const text of ['[x](javascript:alert)', '[x](file:///c)', '[x](a*b*c)', '[x](//host)']) {
    assert.deepEqual(brief(text), [`:${text}`]);
  }
});

test('isAllowedUrl', () => {
  for (const url of ['http://a', 'HTTPS://a', 'obsidian://open?vault=v', 'mailto:a@b.c']) assert.ok(notes.isAllowedUrl(url), url);
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///c', ' javascript:x', 'java\nscript:x', 'httpsx:a', '']) {
    assert.ok(!notes.isAllowedUrl(url), url);
  }
});

test('line kinds', () => {
  const text = '# One\n###### Six\n####### seven\n- a\n* b\n+ c\n- [ ] d\n* [X] e\n12. f\n> g\n\nplain\n#tag';
  assert.deepEqual(notes.parseNote(text).map((line) => line.kind), [
    { type: 'heading', level: 1 },
    { type: 'heading', level: 6 },
    { type: 'paragraph' },
    { type: 'bullet' },
    { type: 'bullet' },
    { type: 'bullet' },
    { type: 'checkbox', checked: false },
    { type: 'checkbox', checked: true },
    { type: 'ordered', number: '12' },
    { type: 'quote' },
    { type: 'empty' },
    { type: 'paragraph' },
    { type: 'paragraph' },
  ]);
  assert.deepEqual(notes.parseNote('12. **f**')[0].tokens, [
    { text: 'f', start: 4, end: 9, textStart: 6, styles: ['bold'], link: null },
  ]);
});

test('offsets hold for arbitrary markup', () => {
  const parts = ['*', '**', '***', '`', '~~', '==', '[[', ']]', '|', '[', '](https://x)', '](bad)', 'a', 'b c', '\n', '- ', '# ', '> '];
  let seed = 7;
  const random = (limit: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * limit);
  };
  for (let i = 0; i < 20000; i++) {
    assertOffsets(Array.from({ length: random(14) }, () => parts[random(parts.length)]).join(''));
  }
});
