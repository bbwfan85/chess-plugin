import type { BoardMatrix, Color, Coords, PieceCode, PieceRole } from '../types';
import { sameSquare } from '../squares';
import type { PieceChange, PieceGlide } from './api';

/** Side of one square in the arrow overlay, whose viewBox is 8 x 8 squares. */
export const SQUARE_UNITS = 100;
const ARROW_HEAD_LENGTH = 26;
const ARROW_HEAD_HALF_WIDTH = 22;

export function colorOf(piece: PieceCode): Color {
  return piece === piece.toUpperCase() ? 'w' : 'b';
}

export function roleOf(piece: PieceCode): PieceRole {
  return piece.toLowerCase() as PieceRole;
}

export function squareIndex([row, col]: Coords): number {
  return row * 8 + col;
}

/** Board coordinates to on-screen row and column, or back: the mapping is its own inverse. */
export function toDisplay([row, col]: Coords, flipped: boolean): Coords {
  return flipped ? [7 - row, 7 - col] : [row, col];
}

export function squareAtPoint(x: number, y: number, size: number, flipped: boolean): Coords | null {
  if (!(size > 0) || !(x >= 0 && x < size && y >= 0 && y < size)) return null;
  return toDisplay([Math.floor((y * 8) / size), Math.floor((x * 8) / size)], flipped);
}

export function diffBoards(before: BoardMatrix, after: BoardMatrix): readonly PieceChange[] {
  const changes: PieceChange[] = [];
  if (before === after) return changes;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const old = before[row][col];
      const now = after[row][col];
      if (old !== now) changes.push({ square: [row, col], before: old, after: now });
    }
  }
  return changes;
}

/** True when `pawn` on `from` can become `piece` on `to`. */
function isPromotionStep(pawn: PieceCode, from: Coords, piece: PieceCode, to: Coords): boolean {
  const color = colorOf(pawn);
  return (
    roleOf(pawn) === 'p' &&
    colorOf(piece) === color &&
    roleOf(piece) !== 'p' &&
    roleOf(piece) !== 'k' &&
    to[0] === (color === 'w' ? 0 : 7) &&
    Math.abs(from[0] - to[0]) === 1 &&
    Math.abs(from[1] - to[1]) <= 1
  );
}

/** The piece that left `source` arrived on `target`, playing or taking back one move. */
function glideBetween(source: PieceChange, target: PieceChange): PieceGlide | null {
  const moved = source.before;
  const shown = target.after;
  if (!moved || !shown) return null;
  const glide = { from: source.square, to: target.square, piece: shown };
  const canCapture = (piece: PieceCode | null): boolean => !piece || colorOf(piece) !== colorOf(shown);

  const forwards =
    source.after === null &&
    canCapture(target.before) &&
    (moved === shown || isPromotionStep(moved, source.square, shown, target.square));
  const backwards =
    target.before === null &&
    canCapture(source.after) &&
    (moved === shown || isPromotionStep(shown, target.square, moved, source.square));
  return forwards || backwards ? glide : null;
}

function enPassantGlide(changes: readonly PieceChange[]): PieceGlide | null {
  for (const source of changes) {
    for (const target of changes) {
      if (source === target || source.after !== null || target.before !== null) continue;
      const pawn = source.before;
      if (!pawn || pawn !== target.after || roleOf(pawn) !== 'p') continue;
      const [fromRow, fromCol] = source.square;
      const [toRow, toCol] = target.square;
      if (Math.abs(fromRow - toRow) !== 1 || Math.abs(fromCol - toCol) !== 1) continue;

      const taken = changes.find((change) => change !== source && change !== target);
      if (!taken) continue;
      const enemy: PieceCode = colorOf(pawn) === 'w' ? 'p' : 'P';
      const played = taken.before === enemy && taken.after === null && sameSquare(taken.square, [fromRow, toCol]);
      const takenBack = taken.before === null && taken.after === enemy && sameSquare(taken.square, [toRow, fromCol]);
      if (played || takenBack) return { from: source.square, to: target.square, piece: pawn };
    }
  }
  return null;
}

function castlingGlides(changes: readonly PieceChange[]): readonly PieceGlide[] {
  const row = changes[0].square[0];
  if (changes.some((change) => change.square[0] !== row || (change.before && change.after))) return [];
  const glideOf = (piece: PieceCode): PieceGlide | null => {
    const source = changes.find((change) => change.before === piece);
    const target = changes.find((change) => change.after === piece);
    return source && target ? { from: source.square, to: target.square, piece } : null;
  };
  for (const [kingCode, rookCode] of [['K', 'R'], ['k', 'r']] as const) {
    const king = glideOf(kingCode);
    const rook = glideOf(rookCode);
    if (king && rook && Math.abs(king.from[1] - king.to[1]) === 2) return [king, rook];
  }
  return [];
}

export function findGlides(changes: readonly PieceChange[]): readonly PieceGlide[] {
  if (changes.length === 2) {
    const glide = glideBetween(changes[0], changes[1]) ?? glideBetween(changes[1], changes[0]);
    return glide ? [glide] : [];
  }
  if (changes.length === 3) {
    const glide = enPassantGlide(changes);
    return glide ? [glide] : [];
  }
  return changes.length === 4 ? castlingGlides(changes) : [];
}

/** CSS translation that puts a piece displayed on `to` back over `from`; it fills its square, so 100% is one square. */
export function glideTransform(from: Coords, to: Coords, flipped: boolean): string {
  const [fromRow, fromCol] = toDisplay(from, flipped);
  const [toRow, toCol] = toDisplay(to, flipped);
  return `translate(${(fromCol - toCol) * 100}%, ${(fromRow - toRow) * 100}%)`;
}

export type Point = readonly [x: number, y: number];

export interface ArrowShape {
  readonly start: Point;
  /** Where the shaft meets the head. */
  readonly neck: Point;
  readonly head: readonly [tip: Point, left: Point, right: Point];
}

export function squareCenter([row, col]: Coords): Point {
  return [(col + 0.5) * SQUARE_UNITS, (row + 0.5) * SQUARE_UNITS];
}

/** Arrow between square centres in overlay units, for the unflipped board; null when the squares are equal. */
export function arrowShape(from: Coords, to: Coords): ArrowShape | null {
  const start = squareCenter(from);
  const tip = squareCenter(to);
  const dx = tip[0] - start[0];
  const dy = tip[1] - start[1];
  const length = Math.hypot(dx, dy);
  if (length === 0) return null;
  const ux = dx / length;
  const uy = dy / length;
  const neck: Point = [tip[0] - ux * ARROW_HEAD_LENGTH, tip[1] - uy * ARROW_HEAD_LENGTH];
  const sideX = -uy * ARROW_HEAD_HALF_WIDTH;
  const sideY = ux * ARROW_HEAD_HALF_WIDTH;
  return { start, neck, head: [tip, [neck[0] + sideX, neck[1] + sideY], [neck[0] - sideX, neck[1] - sideY]] };
}
