import { CODE_BLOCK_LANGUAGE, DATA_DELIMITER } from '../constants';
import type { BlockTarget, ReplaceResult, SectionRange } from './api';
import { parseBlockSource, readDataSection, serializeBoardData } from './data';

interface Line {
  /** Offset of the first character in the note. */
  readonly start: number;
  /** Without the line ending. */
  readonly text: string;
}

interface ChessBlock {
  /** Line index of the opening fence. */
  readonly open: number;
  /** Line index after the content: the closing fence, or the end of the enclosing container or note. */
  readonly close: number;
  /** Quote markers and indentation for lines added to the block. */
  readonly prefix: string;
  /** Content without quote prefixes and outer whitespace of each line. */
  readonly source: string;
}

export interface LineRange {
  readonly lineStart: number;
  readonly lineEnd: number;
}

const LIST_MARKER = /(?:[-*+]|\d{1,9}[.)])(?=[ \t])/;
const CONTAINER_PREFIX = new RegExp(`^(?:[ \\t]*(?:>|${LIST_MARKER.source}))*[ \\t]*`);
const OPENING_FENCE = /^(?:(`{3,})([^`]*)|(~{3,})(.*))$/;

function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  const lineEnding = /\r\n?|\n/g;
  let start = 0;
  for (let match = lineEnding.exec(text); match; match = lineEnding.exec(text)) {
    lines.push({ start, text: text.slice(start, match.index) });
    start = lineEnding.lastIndex;
  }
  lines.push({ start, text: text.slice(start) });
  return lines;
}

/** Width of the text in columns, with tab stops every four columns. */
function columns(text: string): number {
  let width = 0;
  for (const char of text) width += char === '\t' ? 4 - (width % 4) : 1;
  return width;
}

function indentOf(text: string): number {
  return columns(/^[ \t]*/.exec(text)?.[0] ?? '');
}

/** Removes `depth` quote markers; null when the line has fewer, i.e. the quote has ended. */
function stripQuotes(text: string, depth: number): string | null {
  let rest = text;
  for (let i = 0; i < depth; i++) {
    const marker = /^[ \t]*>/.exec(rest);
    if (!marker) return null;
    rest = rest.slice(marker[0].length);
  }
  return rest;
}

/** Finds the chess blocks, skipping everything inside other fences. */
function findChessBlocks(lines: readonly Line[], firstLine = 0): ChessBlock[] {
  const blocks: ChessBlock[] = [];
  let inList = false;
  let index = firstLine;

  while (index < lines.length) {
    const { text } = lines[index];
    const prefix = CONTAINER_PREFIX.exec(text)?.[0] ?? '';
    const rest = text.slice(prefix.length);
    const innerPrefix = prefix.slice(prefix.lastIndexOf('>') + 1);
    const hasMarker = LIST_MARKER.test(innerPrefix);
    const indent = columns(innerPrefix);
    if (hasMarker) inList = true;
    else if (rest !== '' && indent < 2) inList = false;

    const fence = OPENING_FENCE.exec(rest);
    // Outside a list, four columns (plus the space after a quote marker) make it indented code.
    if (!fence || (!inList && indent > (prefix.includes('>') ? 4 : 3))) {
      index++;
      continue;
    }

    const marker = fence[1] ?? fence[3];
    const language = (fence[2] ?? fence[4]).trim().split(/\s+/)[0];
    const depth = prefix.split('>').length - 1;
    const closing = new RegExp(`^[ \\t]*${marker[0]}{${marker.length},}[ \\t]*$`);
    const content: string[] = [];
    let end = index + 1;
    let closed = false;
    for (; end < lines.length; end++) {
      const line = stripQuotes(lines[end].text, depth);
      if (line === null) break;
      const lineIndent = indentOf(line);
      if (hasMarker && line.trim() !== '' && lineIndent < indent) break;
      if (closing.test(line) && lineIndent <= indent + 3) {
        closed = true;
        break;
      }
      content.push(line.trim());
    }
    if (language === CODE_BLOCK_LANGUAGE) {
      const continuation = prefix.replace(new RegExp(LIST_MARKER.source, 'g'), (item) => ' '.repeat(item.length));
      blocks.push({ open: index, close: end, prefix: continuation, source: content.join('\n') });
    }
    index = closed ? end + 1 : end;
  }
  return blocks;
}

/** Obsidian may strip indentation differently from us, so whitespace around lines is ignored. */
function normalizeGameText(text: string): string {
  return text
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

function matchingBlocks(lines: readonly Line[], gameText: string, firstLine = 0): ChessBlock[] {
  const wanted = normalizeGameText(gameText);
  return findChessBlocks(lines, firstLine).filter((block) => parseBlockSource(block.source).gameText === wanted);
}

/** Null when the section does not contain a matching block. */
export function occurrenceInSection(section: SectionRange, gameText: string): number | null {
  const index = matchingBlocks(splitLines(section.text), gameText).findIndex(
    (block) => block.open >= section.lineStart && block.open <= section.lineEnd,
  );
  return index === -1 ? null : index;
}

export function findOccurrence(section: SectionRange | null, gameText: string): number {
  return (section && occurrenceInSection(section, gameText)) ?? 0;
}

/**
 * Translates the section's lines to the current text of the note, which may have changed since the
 * section was rendered. Null when the change touches the section itself.
 */
export function relocateSection(section: SectionRange, noteText: string): LineRange | null {
  const { lineStart, lineEnd } = section;
  if (section.text === noteText) return { lineStart, lineEnd };
  const before = splitLines(section.text);
  const after = splitLines(noteText);
  const shared = Math.min(before.length, after.length);

  let head = 0;
  while (head < shared && before[head].text === after[head].text) head++;
  if (lineEnd < head) return { lineStart, lineEnd };

  let tail = 0;
  while (tail < shared && before[before.length - 1 - tail].text === after[after.length - 1 - tail].text) tail++;
  if (lineStart < before.length - tail) return null;
  const shift = after.length - before.length;
  return { lineStart: lineStart + shift, lineEnd: lineEnd + shift };
}

function selectBlock(
  lines: readonly Line[],
  { gameText, occurrence, lineStart, lineEnd }: Pick<BlockTarget, 'gameText' | 'occurrence'> & Partial<LineRange>,
): ChessBlock | null {
  if (lineStart !== undefined && lineEnd !== undefined) {
    // Scanning from the section start is independent of any malformed Markdown above it.
    const inSection = matchingBlocks(lines, gameText, Math.max(0, lineStart)).filter((block) => block.open <= lineEnd);
    if (inSection.length === 1) return inSection[0];
  }
  const all = matchingBlocks(lines, gameText);
  return all[occurrence] ?? (all.length === 1 ? all[0] : null);
}

export function replaceBlockData(
  noteText: string,
  target: Pick<BlockTarget, 'gameText' | 'occurrence'> & Partial<LineRange>,
  json: string | null,
): ReplaceResult {
  const lines = splitLines(noteText);
  const block = selectBlock(lines, target);
  if (!block) return { found: false };
  if (serializeBoardData(parseBlockSource(block.source).data) === json) {
    return { found: true, text: noteText, changed: false };
  }

  const endOf = (index: number): number => (index < lines.length ? lines[index].start : noteText.length);
  const contentEnd = endOf(block.close);
  let dataStart = contentEnd;
  let dataEnd = contentEnd;
  let keptPrefix = '';

  let delimiterLine = block.open + 1;
  while (delimiterLine < block.close && !lines[delimiterLine].text.includes(DATA_DELIMITER)) delimiterLine++;
  if (delimiterLine < block.close) {
    const { start, text } = lines[delimiterLine];
    const column = text.indexOf(DATA_DELIMITER);
    const isOwnLine = (stripQuotes(text.slice(0, column), block.prefix.split('>').length - 1) ?? '').trim() === '';
    dataStart = isOwnLine ? start : start + column;

    const section = block.source.slice(block.source.indexOf(DATA_DELIMITER) + DATA_DELIMITER.length);
    const isInline = text.slice(column + DATA_DELIMITER.length).trim() !== '';
    const { raw, spansAll } = readDataSection(section);
    if (!raw) {
      // Unreadable text stays below the new data line, where the user can still repair it.
      dataEnd = isInline ? start + column + DATA_DELIMITER.length : endOf(delimiterLine + 1);
      if (isInline) keptPrefix = block.prefix;
    } else if (!spansAll) {
      let dataLine = delimiterLine;
      if (!isInline) {
        do dataLine++;
        while ((stripQuotes(lines[dataLine].text, block.prefix.split('>').length - 1) ?? '').trim() === '');
      }
      dataEnd = endOf(dataLine + 1);
    }
  }

  // Text after the data line would become part of the game if the delimiter were removed.
  const newJson = json ?? (dataEnd < contentEnd ? '{}' : null);
  const eol = /\r\n?|\n/.exec(noteText.slice(lines[block.open].start))?.[0] ?? '\n';
  const head = noteText.slice(0, dataStart);
  const tail = keptPrefix + noteText.slice(dataEnd);
  const endsLine = /[\r\n]$/;
  const lead = endsLine.test(head) || (newJson === null && tail === '') ? '' : eol;
  const trail = tail !== '' || endsLine.test(noteText) ? eol : '';
  const dataLines =
    newJson === null ? '' : `${block.prefix}${DATA_DELIMITER}${eol}${block.prefix}${newJson}${trail}`;
  const text = head + lead + dataLines + tail;
  return { found: true, text, changed: text !== noteText };
}
