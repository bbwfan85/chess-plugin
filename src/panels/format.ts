import type { EngineScore, PlayerInfo } from '../types';

const EVAL_SCALE_CP = 250;

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatClock(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '--:--';
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = twoDigits(total % 60);
  return hours > 0 ? `${hours}:${twoDigits(minutes)}:${rest}` : `${minutes}:${rest}`;
}

export function formatScore(score: EngineScore): string {
  if (score.type === 'mate') {
    const sign = score.winner === 'w' ? '' : '-';
    return score.moves === 0 ? `${sign}#` : `${sign}M${score.moves}`;
  }
  const pawns = (Math.abs(score.value) / 100).toFixed(1);
  if (pawns === '0.0') return pawns;
  return `${score.value > 0 ? '+' : '-'}${pawns}`;
}

export function scoreToPercent(score: EngineScore): number {
  if (score.type === 'mate') return score.winner === 'w' ? 100 : 0;
  return 100 / (1 + Math.exp(-score.value / EVAL_SCALE_CP));
}

/** PGN writes "?" for an unknown player. */
function knownName(player: PlayerInfo): string | null {
  const name = player.name?.trim();
  return name && !/^\?+$/.test(name) ? name : null;
}

export function formatTitle(white: PlayerInfo, black: PlayerInfo): string | null {
  const whiteName = knownName(white);
  const blackName = knownName(black);
  if (whiteName === null && blackName === null) return null;
  return `${whiteName ?? 'White'} vs ${blackName ?? 'Black'}`;
}
