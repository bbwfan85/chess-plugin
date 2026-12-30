import { BOARD_WIDTH, DATA_DELIMITER, MOVE_LIST_HEIGHT, START_PLY, TOTAL_HEIGHT } from '../constants';
import type { Range } from '../constants';
import { isOnBoard, parseSquareKey, sameSquare } from '../squares';
import type { Annotation, Arrow, BoardData, BoardSizes, Coords } from '../types';
import type { ParsedBlock } from './api';

type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJsonObject(text: string): JsonObject | null {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

const UNREADABLE_DATA =
  'The saved board data in this code block cannot be read and was ignored. ' +
  'It stays in the note, below the data of any new changes.';

export interface DataSection {
  /** Null when there is no readable JSON object. */
  readonly raw: JsonObject | null;
  /**
   * False when only the first line is (or should be) the data line and other text follows it,
   * e.g. after a sync conflict or in an unclosed fence. That text must survive a save.
   */
  readonly spansAll: boolean;
}

/** Interprets the text after the delimiter. */
export function readDataSection(section: string): DataSection {
  const trimmed = section.trim();
  if (trimmed === '') return { raw: {}, spansAll: true };
  const whole = parseJsonObject(trimmed);
  if (whole) return { raw: whole, spansAll: true };
  const lines = trimmed.split(/\r\n?|\n/);
  return { raw: parseJsonObject(lines[0]), spansAll: lines.length === 1 };
}

export function parseBlockSource(source: string): ParsedBlock {
  const index = source.indexOf(DATA_DELIMITER);
  if (index === -1) return { gameText: source.trim(), data: {}, dataError: null };
  const { raw } = readDataSection(source.slice(index + DATA_DELIMITER.length));
  return {
    gameText: source.slice(0, index).trim(),
    data: sanitizeBoardData(raw),
    dataError: raw ? null : UNREADABLE_DATA,
  };
}

function isPly(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= START_PLY;
}

function toCoords(value: unknown): Coords | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [row, col] = value as unknown[];
  return typeof row === 'number' && typeof col === 'number' && isOnBoard(row, col) ? [row, col] : null;
}

function toArrows(value: unknown): Arrow[] {
  const arrows: Arrow[] = [];
  for (const item of Array.isArray(value) ? (value as unknown[]) : []) {
    if (!isObject(item)) continue;
    const from = toCoords(item.from);
    const to = toCoords(item.to);
    if (!from || !to || sameSquare(from, to)) continue;
    if (arrows.some((arrow) => sameSquare(arrow.from, from) && sameSquare(arrow.to, to))) continue;
    arrows.push({ from, to });
  }
  return arrows;
}

function toHighlights(value: unknown): string[] {
  const keys = Array.isArray(value) ? (value as unknown[]) : [];
  return [...new Set(keys.filter((key): key is string => typeof key === 'string' && parseSquareKey(key) !== null))];
}

/** Converts the entries keyed by a valid ply, in ascending order; null when none is left. */
function toPlyRecord<T>(value: unknown, convert: (item: unknown) => T | null): Record<number, T> | null {
  if (!isObject(value)) return null;
  const plies = Object.keys(value)
    .filter((key) => /^(-1|0|[1-9]\d*)$/.test(key) && isPly(Number(key)))
    .map(Number)
    .sort((a, b) => a - b);
  const result: Record<number, T> = {};
  for (const ply of plies) {
    const item = convert(value[String(ply)]);
    if (item !== null) result[ply] = item;
  }
  return Object.keys(result).length > 0 ? result : null;
}

function toAnnotation(value: unknown): Annotation | null {
  if (!isObject(value)) return null;
  const arrows = toArrows(value.arrows);
  const highlights = toHighlights(value.highlights);
  return arrows.length > 0 || highlights.length > 0 ? { arrows, highlights } : null;
}

function toNote(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function toSize(value: unknown, range: Range): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(range.max, Math.max(range.min, value));
}

function toSizes(value: unknown): BoardSizes | null {
  if (!isObject(value)) return null;
  const boardWidth = toSize(value.boardWidth, BOARD_WIDTH);
  const totalHeight = toSize(value.totalHeight, TOTAL_HEIGHT);
  const moveListHeight = toSize(value.moveListHeight, MOVE_LIST_HEIGHT);
  if (boardWidth === null && totalHeight === null && moveListHeight === null) return null;
  return {
    ...(boardWidth !== null && { boardWidth }),
    ...(totalHeight !== null && { totalHeight }),
    ...(moveListHeight !== null && { moveListHeight }),
  };
}

/** The key order of the result is the key order on disk. */
export function sanitizeBoardData(raw: unknown): BoardData {
  if (!isObject(raw)) return {};
  const sizes = toSizes(raw.sizes);
  const annotations = toPlyRecord(raw.annotations, toAnnotation);
  const notes = toPlyRecord(raw.notes, toNote);
  return {
    ...(sizes && { sizes }),
    ...(annotations && { annotations }),
    ...(notes && { notes }),
    ...(isPly(raw.currentMove) && { currentMove: raw.currentMove }),
    ...(typeof raw.flipped === 'boolean' && { flipped: raw.flipped }),
  };
}

const UNSAFE_IN_FENCE = /[`\u2028\u2029]/g;

export function serializeBoardData(data: BoardData): string | null {
  const clean = sanitizeBoardData(data);
  if (!clean.sizes && !clean.annotations && !clean.notes && clean.flipped === undefined) return null;
  // These characters can only occur inside JSON strings, where the escape means the same.
  return JSON.stringify(clean).replace(
    UNSAFE_IN_FENCE,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}
