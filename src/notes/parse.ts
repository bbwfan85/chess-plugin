import type { InlineStyle, InlineToken, LineKind, NoteLine } from './api';

const ALLOWED_URL = /^(?:https?|obsidian|mailto):/i;
const WIKI_LINK = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/y;
const EXTERNAL_LINK = /\[([^\]]+)\]\(([^)]+)\)/y;

interface Span {
  readonly style: InlineStyle | 'bold-italic';
  readonly markerLength: number;
  /** Index of the closing marker. */
  readonly close: number;
}

type Draft = { -readonly [K in keyof InlineToken]: InlineToken[K] };

export function isAllowedUrl(url: string): boolean {
  return ALLOWED_URL.test(url);
}

function matchAt(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

function countAsterisks(text: string, index: number): number {
  let end = index;
  while (text[end] === '*') end++;
  return end - index;
}

/** The "*" that closes an italic span opened just before `from`, skipping "**" pairs inside it. */
function findItalicClose(text: string, from: number): number {
  let insideBold = false;
  let index = text.indexOf('*', from);
  while (index !== -1) {
    const run = countAsterisks(text, index);
    if (run === 1) return index;
    if (run > 2) return insideBold ? index + run - 1 : index;
    insideBold = !insideBold;
    index = text.indexOf('*', index + run);
  }
  return -1;
}

/** In "**a *b***" the first "*" of the closing run belongs to the nested italic. */
function findBoldClose(text: string, from: number): number {
  const close = text.indexOf('**', from);
  if (close === -1 || countAsterisks(text, close) !== 3) return close;
  const asterisks = text.slice(from, close).split('*').length - 1;
  return asterisks % 2 === 1 ? close + 1 : close;
}

function matchSpan(text: string, index: number): Span | null {
  let style: Span['style'];
  let markerLength: number;
  let close: number;

  if (text.startsWith('***', index)) {
    [style, markerLength, close] = ['bold-italic', 3, text.indexOf('***', index + 3)];
  } else if (text.startsWith('**', index)) {
    [style, markerLength, close] = ['bold', 2, findBoldClose(text, index + 2)];
  } else if (text[index] === '*') {
    [style, markerLength, close] = ['italic', 1, findItalicClose(text, index + 1)];
  } else if (text[index] === '`' && text[index - 1] !== '`' && !text.startsWith('```', index)) {
    [style, markerLength, close] = ['code', 1, text.indexOf('`', index + 1)];
  } else if (text.startsWith('~~', index)) {
    [style, markerLength, close] = ['strike', 2, text.indexOf('~~', index + 2)];
  } else if (text.startsWith('==', index)) {
    [style, markerLength, close] = ['highlight', 2, text.indexOf('==', index + 2)];
  } else {
    return null;
  }
  return close > index + markerLength ? { style, markerLength, close } : null;
}

/** `base` is the offset of `text` in the note. Tokens cover `text` without gaps. */
function parseInline(text: string, base: number, styles: readonly InlineStyle[]): Draft[] {
  const tokens: Draft[] = [];
  let plainStart = 0;
  let index = 0;

  const flushPlain = (): void => {
    if (index === plainStart) return;
    const start = base + plainStart;
    tokens.push({ text: text.slice(plainStart, index), start, end: base + index, textStart: start, styles, link: null });
  };
  const skipTo = (next: number): void => {
    index = next;
    plainStart = next;
  };

  while (index < text.length) {
    const wiki = matchAt(WIKI_LINK, text, index);
    if (wiki) {
      flushPlain();
      const [raw, target, alias] = wiki;
      const start = base + index;
      tokens.push({
        text: alias ?? target,
        start,
        end: start + raw.length,
        textStart: start + 2 + (alias === undefined ? 0 : target.length + 1),
        styles,
        link: { kind: 'internal', target },
      });
      skipTo(index + raw.length);
      continue;
    }

    const external = matchAt(EXTERNAL_LINK, text, index);
    if (external) {
      const [raw, label, url] = external;
      if (!isAllowedUrl(url)) {
        index += raw.length;
        continue;
      }
      flushPlain();
      const start = base + index;
      tokens.push({
        text: label,
        start,
        end: start + raw.length,
        textStart: start + 1,
        styles,
        link: { kind: 'external', target: url },
      });
      skipTo(index + raw.length);
      continue;
    }

    const span = matchSpan(text, index);
    if (span) {
      flushPlain();
      const { style, markerLength, close } = span;
      const contentStart = index + markerLength;
      const content = text.slice(contentStart, close);
      const added: InlineStyle[] = style === 'bold-italic' ? ['bold', 'italic'] : [style];
      const inner: Draft[] =
        style === 'code'
          ? [{
              text: content,
              start: base + contentStart,
              end: base + close,
              textStart: base + contentStart,
              styles: [...styles, 'code'],
              link: null,
            }]
          : parseInline(content, base + contentStart, [...styles, ...added.filter((s) => !styles.includes(s))]);
      // The outermost tokens absorb the markers, which keeps the coverage free of gaps.
      inner[0].start -= markerLength;
      inner[inner.length - 1].end += markerLength;
      tokens.push(...inner);
      skipTo(close + markerLength);
      continue;
    }

    index++;
  }

  flushPlain();
  return tokens;
}

function parseLinePrefix(line: string): { kind: LineKind; length: number } {
  if (line === '') return { kind: { type: 'empty' }, length: 0 };

  const heading = /^(#{1,6}) /.exec(line);
  if (heading) {
    const level = heading[1].length as 1 | 2 | 3 | 4 | 5 | 6;
    return { kind: { type: 'heading', level }, length: heading[0].length };
  }
  const checkbox = /^[-*+] \[([x ])\] /i.exec(line);
  if (checkbox) return { kind: { type: 'checkbox', checked: checkbox[1] !== ' ' }, length: checkbox[0].length };
  if (/^[-*+] /.test(line)) return { kind: { type: 'bullet' }, length: 2 };

  const ordered = /^(\d+)\. /.exec(line);
  if (ordered) return { kind: { type: 'ordered', number: ordered[1] }, length: ordered[0].length };
  if (line.startsWith('> ')) return { kind: { type: 'quote' }, length: 2 };
  return { kind: { type: 'paragraph' }, length: 0 };
}

export function parseNote(text: string): readonly NoteLine[] {
  let start = 0;
  return text.split('\n').map((line) => {
    const { kind, length } = parseLinePrefix(line);
    const parsed: NoteLine = {
      kind,
      start,
      end: start + line.length,
      tokens: parseInline(line.slice(length), start + length, []),
    };
    start += line.length + 1;
    return parsed;
  });
}
