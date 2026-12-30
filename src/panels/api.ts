import type { Range } from '../constants';
import type { ClockPair, Color, EngineScore, GameModel, PlayerInfo, ViewComponent } from '../types';

/*
 * Dumb components: they display what they are given and report user actions. Each factory appends
 * its root to `parent`, so the caller controls order by creation order or by giving each its own slot.
 */

/** Root: .chess-header with .chess-title and .chess-header-controls. */
export interface HeaderPanel extends ViewComponent {
  update(state: {
    /** Show the "Clear" button, whose space is always reserved. True only for touch with annotations present. */
    readonly showClear: boolean;
    /** Enables the reset button. */
    readonly exploring: boolean;
  }): void;
}
export interface HeaderOptions {
  /** Usually formatTitle(game.white, game.black). Without it the title is left empty. */
  readonly title?: string | null;
  readonly onFlip: () => void;
  /** Leave the exploration line. */
  readonly onReset: () => void;
  readonly onClearAnnotations: () => void;
}

export type NavAction = 'first' | 'previous' | 'next' | 'last';

/** Root: .chess-controls. Create it only for games with plies. */
export interface NavControls extends ViewComponent {
  /** `ply` uses the START_PLY convention. The counter reads "Move {ply + 1} / {total}". */
  update(state: { readonly ply: number; readonly total: number }): void;
}
export interface NavControlsOptions {
  readonly onNavigate: (action: NavAction) => void;
}

/** Notes take precedence for the tooltip. Null removes the dot. */
export type MoveMark = 'notes' | 'annotations' | null;

/**
 * - nearest: scroll only if the active move is not fully visible, and only as far as needed
 * - edge: start scrolls to the top, the last move to the bottom, others are centred
 * - none: leave the scroll position alone
 */
export type RevealMode = 'nearest' | 'edge' | 'none';

/**
 * Root: .chess-move-list; the scroll container inside is .chess-moves. Built once for a game: a
 * "Start" row, then one row per full move, with a placeholder in White's column when Black moves
 * first. Uses one delegated listener. Scrolling must affect .chess-moves only, never an ancestor.
 */
export interface MoveList extends ViewComponent {
  /** O(1). */
  setActive(ply: number, reveal: RevealMode): void;
  /** O(1). */
  setMark(ply: number, mark: MoveMark): void;
  /** Inline height of the root in px; null leaves it to CSS (narrow layout). */
  setHeight(px: number | null): void;
  getScrollTop(): number;
  /** Immediate, despite `scroll-behavior: smooth` in the stylesheet. */
  setScrollTop(top: number): void;
}
export interface MoveListOptions {
  readonly game: GameModel;
  readonly onSelect: (ply: number) => void;
}

/** Root: .chess-clocks. Create it only when game.startClock is not null. */
export interface Clocks extends ViewComponent {
  update(state: { readonly clock: ClockPair; readonly turn: Color }): void;
}
export interface ClocksOptions {
  readonly white: PlayerInfo;
  readonly black: PlayerInfo;
}

/** Root: .chess-fen, with a copy button that copies the FEN shown at the time of the click. */
export interface FenBox extends ViewComponent {
  update(fen: string): void;
}

/** Root: .chess-game-info. Static. http and https values become links. */
export type GameInfo = ViewComponent;

export type EvalDisplay =
  /** Waiting for a first result. */
  | { readonly kind: 'pending' }
  | { readonly kind: 'score'; readonly score: EngineScore; readonly depth: number }
  /** Tooltip shows the message. */
  | { readonly kind: 'error'; readonly message: string };

/**
 * Root: .chess-eval-bar-container. update() may be called at engine speed: only the last value per
 * animation frame is rendered. Create and destroy it as the engine setting changes.
 */
export interface EvalBar extends ViewComponent {
  update(display: EvalDisplay): void;
  /** Black at the bottom when flipped. */
  setFlipped(flipped: boolean): void;
}

/** Root: .chess-status, hidden while the message is null. For parse errors and warnings, or for engine failures. */
export interface StatusBanner extends ViewComponent {
  update(status: { readonly level: 'warning' | 'error'; readonly message: string } | null): void;
}

/**
 * Drag handle based on Pointer Events with capture. The cursor on the body is restored however the
 * drag ends. Root: one element with the given class.
 */
export type Resizer = ViewComponent;
export interface ResizerOptions {
  readonly cls: string;
  /** x: dragging right grows; y: dragging down grows. */
  readonly axis: 'x' | 'y';
  readonly range: Range;
  /** Measured once at pointer down. */
  readonly getSize: () => number;
  /** Clamped size, at most once per animation frame. */
  readonly onResize: (size: number) => void;
  /** Once at the end, only if the size changed, after a final onResize. */
  readonly onCommit: (size: number) => void;
}

export interface PanelsModule {
  createHeader(parent: HTMLElement, options: HeaderOptions): HeaderPanel;
  createNavControls(parent: HTMLElement, options: NavControlsOptions): NavControls;
  createMoveList(parent: HTMLElement, options: MoveListOptions): MoveList;
  createClocks(parent: HTMLElement, options: ClocksOptions): Clocks;
  createFenBox(parent: HTMLElement): FenBox;
  createGameInfo(parent: HTMLElement, tags: Readonly<Record<string, string>>): GameInfo;
  createEvalBar(parent: HTMLElement): EvalBar;
  createStatusBanner(parent: HTMLElement): StatusBanner;
  createResizer(parent: HTMLElement, options: ResizerOptions): Resizer;

  // Pure helpers, exported for tests.

  /** 3723.4 -> "1:02:03", 65 -> "1:05", null -> "--:--". */
  formatClock(seconds: number | null): string;
  /** "Carlsen vs Nepo"; an unknown side reads "White" or "Black", null when both are unknown. */
  formatTitle(white: PlayerInfo, black: PlayerInfo): string | null;
  /** "+0.3", "-1.2", "0.0", "M3", "-M3"; mate on the board is "#" for White and "-#" for Black. */
  formatScore(score: EngineScore): string;
  /** White's share of the bar, 0..100: logistic with scale 250 cp; a mate is 100 or 0. */
  scoreToPercent(score: EngineScore): number;
}
