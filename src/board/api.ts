import type {
  Annotation, Arrow, BoardMatrix, Coords, LegalTarget, MoveSquares, PieceCode, PositionNode, PromotionRole, ViewComponent,
} from '../types';

export type PointerKind = 'mouse' | 'touch' | 'pen';

export interface BoardCallbacks {
  /** Asked synchronously when a piece is picked up or selected. Empty means it cannot move. */
  readonly getLegalTargets: (from: Coords) => readonly LegalTarget[];
  /**
   * The user completed a legal move, after the promotion choice if there was one. `to` is a
   * LegalTarget.to, never the castling rook. The board has not changed yet: the caller answers
   * synchronously with setPosition(..., { animate: false }), otherwise the piece snaps back.
   */
  readonly onMove: (from: Coords, to: Coords, promotion: PromotionRole | null) => void;
  /** Right-click, or long-press on touch and pen. The caller toggles and calls setAnnotation. */
  readonly onToggleHighlight: (square: Coords) => void;
  /** Right-drag, or long-press then drag. from and to differ. */
  readonly onToggleArrow: (arrow: Arrow) => void;
  /** Click or tap on an empty square that is not a move. The caller clears annotations for a mouse only. */
  readonly onEmptySquareClick: (pointer: PointerKind) => void;
}

export interface BoardViewOptions {
  readonly callbacks: BoardCallbacks;
  readonly flipped: boolean;
  /** Milliseconds; 0 disables animation. */
  readonly animationDuration: number;
}

/**
 * Root: .chess-board-wrapper, containing .chess-board (64 .chess-square) and .chess-svg-overlay
 * (viewBox 0 0 800 800). The board fills the width of its parent and stays square through CSS;
 * it measures itself when a gesture starts, so callers never report size changes.
 *
 * Selection, legal-move markers, dragging, the promotion picker and the arrow preview are internal.
 * The position is null until the first setPosition call, which renders without animation.
 */
export interface BoardView extends ViewComponent {
  /**
   * Shows a position by updating only the squares that differ. Cancels a gesture, selection or
   * picker in progress if the position differs from the displayed one. With animate, pieces glide
   * when the change is a single move forwards or backwards (castling moves both); state is final
   * immediately, so a further call during an animation just finishes it. No callback on completion.
   */
  setPosition(position: Pick<PositionNode, 'board' | 'turn' | 'status' | 'lastMove'>, options: { readonly animate: boolean }): void;
  /** Redraws highlights and arrows of the current position; null for none. */
  setAnnotation(annotation: Annotation | null): void;
  /** Engine arrow (.chess-engine-arrow); null removes it. Not cleared by setPosition. */
  setEngineMove(move: MoveSquares | null): void;
  setFlipped(flipped: boolean): void;
  setAnimationDuration(ms: number): void;
  /** Aborts a drag or arrow in progress, e.g. before the DOM is moved. A selected piece and an open picker stay. */
  cancelGesture(): void;
  /** Aborts a drag, arrow, selection or promotion choice, e.g. before the DOM moves to another window. */
  cancelInteraction(): void;
}

export interface PieceChange {
  readonly square: Coords;
  readonly before: PieceCode | null;
  readonly after: PieceCode | null;
}

export interface PieceGlide {
  readonly from: Coords;
  readonly to: Coords;
  /** Piece shown at `to`. */
  readonly piece: PieceCode;
}

export interface BoardModule {
  createBoardView(parent: HTMLElement, options: BoardViewOptions): BoardView;

  // Pure helpers, exported for tests.

  /** Squares whose content differs, in row-major order. */
  diffBoards(before: BoardMatrix, after: BoardMatrix): readonly PieceChange[];
  /** Glides that explain the changes as one move or its reversal; empty when they do not. */
  findGlides(changes: readonly PieceChange[]): readonly PieceGlide[];
  /** Square under a point given relative to the 8x8 playing area of side `size`; null outside. */
  squareAtPoint(x: number, y: number, size: number, flipped: boolean): Coords | null;
}
