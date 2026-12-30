import type { BoardData } from '../types';
import { sanitizeBoardData } from './data';

function pick<T>(base: T, local: T, remote: T): T {
  return JSON.stringify(local) === JSON.stringify(base) ? remote : local;
}

type PlyRecord<T> = Readonly<Record<number, T>>;

function mergePlies<T>(
  base: PlyRecord<T> = {}, local: PlyRecord<T> = {}, remote: PlyRecord<T> = {},
): PlyRecord<T | undefined> {
  const merged: Record<number, T | undefined> = {};
  for (const key of Object.keys({ ...local, ...remote })) {
    const ply = Number(key);
    merged[ply] = pick<T | undefined>(base[ply], local[ply], remote[ply]);
  }
  return merged;
}

export function mergeBoardData(base: BoardData, local: BoardData, remote: BoardData): BoardData {
  // Brings all three into the same form, so that equal content compares as equal.
  const [b, l, r] = [base, local, remote].map(sanitizeBoardData);
  return sanitizeBoardData({
    sizes: pick(b.sizes, l.sizes, r.sizes),
    annotations: mergePlies(b.annotations, l.annotations, r.annotations),
    notes: mergePlies(b.notes, l.notes, r.notes),
    currentMove: r.currentMove,
    flipped: pick(b.flipped, l.flipped, r.flipped),
  });
}
