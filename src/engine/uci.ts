import { algebraicToCoords } from '../squares';
import type { Color, EngineResult, EngineScore, MoveSquares } from '../types';

export interface UciInfo {
  readonly depth: number;
  /** As printed by the engine: from the point of view of the side to move. */
  readonly score: { readonly type: 'cp' | 'mate'; readonly value: number };
  /** The score is only a lower or upper bound, not an evaluation. */
  readonly isBound: boolean;
  readonly bestMove: MoveSquares | null;
}

/** "e2e4" or "e7e8q"; null for "(none)" and anything else. */
export function parseUciMove(text: string): MoveSquares | null {
  const match = /^([a-h][1-8])([a-h][1-8])[qrbn]?$/.exec(text);
  if (!match) return null;
  const from = algebraicToCoords(match[1]);
  const to = algebraicToCoords(match[2]);
  return from && to ? { from, to } : null;
}

/** Null for lines that carry no evaluation. */
export function parseInfo(line: string): UciInfo | null {
  if (!line.startsWith('info ') || line.startsWith('info string')) return null;
  const depth = /\bdepth (\d+)/.exec(line);
  const score = /\bscore (cp|mate) (-?\d+)/.exec(line);
  if (!depth || !score) return null;
  const pv = /\spv (\S+)/.exec(line);
  return {
    depth: Number(depth[1]),
    score: { type: score[1] === 'mate' ? 'mate' : 'cp', value: Number(score[2]) },
    isBound: /\b(?:lower|upper)bound\b/.test(line),
    bestMove: pv ? parseUciMove(pv[1]) : null,
  };
}

export function opponent(color: Color): Color {
  return color === 'w' ? 'b' : 'w';
}

export function toWhiteScore(score: UciInfo['score'], turn: Color): EngineScore {
  if (score.type === 'mate') {
    // "mate 0" means that the side to move has been mated.
    return { type: 'mate', moves: Math.abs(score.value), winner: score.value > 0 ? turn : opponent(turn) };
  }
  // Avoids -0 for an equal position with Black to move.
  return { type: 'cp', value: turn === 'w' || score.value === 0 ? score.value : -score.value };
}

export interface SearchJob {
  readonly fen: string;
  readonly turn: Color;
  readonly depth: number;
}

/**
 * - starting: waiting for the handshake
 * - ready: the engine is waiting for work
 * - searching: output belongs to the current job
 * - stopping: "stop" was sent; output is stale until the "bestmove" that ends the old search
 */
export type UciPhase = 'starting' | 'ready' | 'searching' | 'stopping';

export interface UciSessionEvents {
  onResult(result: EngineResult): void;
  /** The search ended by itself. Null when the engine gave no evaluation. */
  onFinished(result: EngineResult | null): void;
}

/** UCI conversation with one engine process, independent of how lines are transported. */
export class UciSession {
  private currentPhase: UciPhase = 'starting';
  private job: SearchJob | null = null;
  private last: EngineResult | null = null;

  constructor(private readonly send: (command: string) => void, private readonly events: UciSessionEvents) {}

  get phase(): UciPhase {
    return this.currentPhase;
  }

  start(): void {
    this.send('uci');
  }

  /** Replaces the current job; starts as soon as the engine is free. */
  search(job: SearchJob): void {
    this.stop();
    this.job = job;
    if (this.currentPhase === 'ready') this.go(job);
  }

  /** Drops the current job; nothing is reported for it any more. */
  stop(): void {
    this.job = null;
    this.last = null;
    if (this.currentPhase !== 'searching') return;
    this.currentPhase = 'stopping';
    this.send('stop');
  }

  receive(line: string): void {
    const text = line.trim();
    if (this.currentPhase === 'starting') {
      if (text === 'uciok') this.send('isready');
      else if (text === 'readyok') this.becomeReady();
    } else if (/^bestmove\b/.test(text)) {
      if (this.currentPhase === 'stopping') this.becomeReady();
      else if (this.currentPhase === 'searching') this.finish(text);
    } else if (this.currentPhase === 'searching') {
      this.evaluate(text);
    }
  }

  private becomeReady(): void {
    this.currentPhase = 'ready';
    if (this.job) this.go(this.job);
  }

  private go(job: SearchJob): void {
    this.currentPhase = 'searching';
    this.send(`position fen ${job.fen}`);
    this.send(`go depth ${job.depth}`);
  }

  private evaluate(line: string): void {
    const info = parseInfo(line);
    if (!info || info.isBound || !this.job) return;
    if (this.last && info.depth < this.last.depth) return;
    this.last = {
      fen: this.job.fen,
      score: toWhiteScore(info.score, this.job.turn),
      depth: info.depth,
      bestMove: info.bestMove,
      final: false,
    };
    this.events.onResult(this.last);
  }

  private finish(line: string): void {
    const last = this.last;
    this.job = null;
    this.last = null;
    this.currentPhase = 'ready';
    const bestMove = parseUciMove(line.split(/\s+/)[1] ?? '');
    this.events.onFinished(last && { ...last, bestMove: bestMove ?? last.bestMove, final: true });
  }
}
