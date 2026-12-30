import { parseClock } from './clock';

export interface PgnMove {
  /** The move as written. */
  readonly text: string;
  /** Seconds from the [%clk] that follows the move. */
  readonly clock: number | null;
}

export interface PgnText {
  readonly tags: Readonly<Record<string, string>>;
  /** Everything that is not known PGN syntax, in order; the caller decides whether it is a move. */
  readonly moves: readonly PgnMove[];
  readonly warning: string | null;
}

const SPACE = /\s+/y;
const ESCAPED_LINE = /%[^\n]*/y;
const TAG = /\[\s*(\w+)\s+["“”]((?:\\.|[^\\\n])*?)["“”]\s*\]/y;
const COMMAND = /\[%[^\]]*\]/y;
const COMMENT = /\{[^}]*\}/y;
const LINE_COMMENT = /;[^\n]*/y;
const NAG = /\$\d+/y;
const RESULT = /(?:\*|1[-–]0|0[-–]1|1\/2(?:[-–]1\/2)?|½(?:[-–]½)?)(?![^\s{}()[\];$*])/y;
const MOVE_NUMBER = /\d+(?:[.…]+|(?![^\s{}()[\];$*]))|[.…]+/y;
const GLYPH = /(?:[!?]+|\+-|-\+|\+\/[-=]|[-=]\/\+|\+=|=\+|[=±∓∞⩲⩱□]|e\.?p\.?)(?![^\s{}()[\];$*])/y;
const WORD = /[^\s{}()[\];$*]+/y;
const REST_OF_LINE = /[^\n]*/y;

const CLOCK = /\[%clk\s+([^\]\s]+)\s*\]/g;

function clockIn(comment: string): number | null {
  let seconds: number | null = null;
  for (const [, value] of comment.matchAll(CLOCK)) seconds = parseClock(value) ?? seconds;
  return seconds;
}

/** Index after the variation opening at `start`, or -1 when it is never closed. */
function skipVariation(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === '(') {
      depth++;
    } else if (char === ')') {
      if (--depth === 0) return i + 1;
    } else if (char === '{') {
      i = text.indexOf('}', i);
      if (i === -1) return -1;
    }
  }
  return -1;
}

/** Splits one PGN game into tags and candidate moves without judging legality. */
export function readPgn(source: string): PgnText {
  // Zero-width characters come along when copying from web pages.
  const text = source.replace(/[\u200b-\u200f\u2060]/g, '');
  const tags: Record<string, string> = {};
  const moves: { text: string; clock: number | null }[] = [];
  let warning: string | null = null;
  let hasResult = false;
  let pos = 0;

  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = pos;
    const match = pattern.exec(text);
    if (match) pos += match[0].length;
    return match;
  };
  const done = (finalWarning = warning): PgnText => ({ tags, moves, warning: finalWarning });
  const applyClock = (comment: string): void => {
    const seconds = clockIn(comment);
    if (seconds !== null && moves.length > 0) moves[moves.length - 1].clock = seconds;
  };

  while (pos < text.length) {
    if (take(SPACE)) continue;
    const char = text[pos];

    if (char === '%' && (pos === 0 || text[pos - 1] === '\n')) {
      take(ESCAPED_LINE);
      continue;
    }
    if (char === '{') {
      const comment = take(COMMENT);
      if (!comment) return done('A comment is not closed with "}". Everything after it was ignored.');
      applyClock(comment[0]);
      continue;
    }
    if (char === '(') {
      pos = skipVariation(text, pos);
      if (pos === -1) return done('A variation is not closed with ")". Everything after it was ignored.');
      continue;
    }
    if (char === '[') {
      const command = take(COMMAND);
      if (command) {
        applyClock(command[0]);
        continue;
      }
      const inMoves = moves.length > 0 || hasResult;
      const tag = take(TAG);
      if (tag) {
        if (inMoves) return done('Only the first game in this block is shown.');
        const value = tag[2].replace(/\\(["\\])/g, '$1').trim();
        if (value) tags[tag[1]] = value;
        continue;
      }
      if (!inMoves) {
        const line = take(REST_OF_LINE);
        warning = `Ignored an unreadable tag: ${line ? line[0].trim() : ''}`;
        continue;
      }
    }
    if (take(LINE_COMMENT) || take(NAG)) continue;
    if (hasResult) return done('Text after the game result was ignored.');
    if (take(RESULT)) {
      hasResult = true;
      continue;
    }
    if (take(MOVE_NUMBER) || take(GLYPH)) continue;

    const word = take(WORD);
    moves.push({ text: word ? word[0] : text[pos++], clock: null });
  }
  return done();
}
