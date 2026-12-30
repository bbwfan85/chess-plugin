import type { Coords } from './types';

const FILES = 'abcdefgh';

export function isOnBoard(row: number, col: number): boolean {
  return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < 8 && col >= 0 && col < 8;
}

/** "e4" -> [4, 4]; null when the text is not a square. */
export function algebraicToCoords(square: string): Coords | null {
  if (!/^[a-h][1-8]$/.test(square)) return null;
  return [8 - Number(square[1]), FILES.indexOf(square[0])];
}

/** [4, 4] -> "e4". The coordinates must be on the board. */
export function coordsToAlgebraic([row, col]: Coords): string {
  return `${FILES[col]}${8 - row}`;
}

/** [6, 4] -> "6-4", the persisted form of a highlighted square. */
export function squareKey([row, col]: Coords): string {
  return `${row}-${col}`;
}

export function parseSquareKey(key: string): Coords | null {
  const match = /^([0-7])-([0-7])$/.exec(key);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

export function sameSquare(a: Coords, b: Coords): boolean {
  return a[0] === b[0] && a[1] === b[1];
}
