import { parseSquareKey, sameSquare } from '../squares';
import type {
  Annotation, BoardMatrix, Color, Coords, LegalTarget, MoveSquares, PieceCode, PositionNode, PromotionRole,
} from '../types';
import type { BoardView, BoardViewOptions, PointerKind } from './api';
import { colorOf, diffBoards, findGlides, glideTransform, squareAtPoint, squareIndex } from './geometry';
import type { GestureHandlers } from './gestures';
import { GestureRecognizer } from './gestures';
import { ArrowOverlay } from './overlay';
import { createPieceElement } from './pieces';
import { openPromotionPicker } from './promotion';

type Position = Pick<PositionNode, 'board' | 'turn' | 'status' | 'lastMove'>;

/** Classes put on squares; each is tracked separately so that only affected squares are touched. */
type Mark =
  | 'move-from'
  | 'move-to'
  | 'highlighted'
  | 'selected'
  | 'legal-move'
  | 'legal-capture'
  | 'in-check'
  | 'checkmate'
  | 'drag-over'
  | 'annotating';

interface Selection {
  readonly square: Coords;
  readonly targets: readonly LegalTarget[];
}

interface DragGhost {
  readonly el: HTMLElement;
  readonly original: HTMLElement;
  readonly halfSize: number;
}

const EMPTY_BOARD: BoardMatrix = Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => null));
const TURN_CLASS: Readonly<Record<Color, string>> = { w: 'chess-turn-white', b: 'chess-turn-black' };

function findPiece(board: BoardMatrix, piece: PieceCode): Coords | null {
  for (let row = 0; row < 8; row++) {
    const col = board[row].indexOf(piece);
    if (col >= 0) return [row, col];
  }
  return null;
}

/** The side that may move, or null when the position cannot be played. */
function playableTurn(position: Position): Color | null {
  return position.status === 'active' || position.status === 'check' ? position.turn : null;
}

function sameMove(a: MoveSquares | null, b: MoveSquares | null): boolean {
  return a === b || (!!a && !!b && sameSquare(a.from, b.from) && sameSquare(a.to, b.to));
}

class ChessBoardView implements BoardView {
  readonly el: HTMLElement;
  private readonly boardEl: HTMLElement;
  /** Indexed by squareIndex(), whatever the orientation: flipping only reorders them in the DOM. */
  private readonly squares: HTMLElement[] = [];
  private readonly pieces: (HTMLElement | null)[] = new Array<HTMLElement | null>(64).fill(null);
  private readonly fileLabels: HTMLElement[] = [];
  private readonly rankLabels: HTMLElement[] = [];
  private readonly marks = new Map<Mark, readonly number[]>();
  private readonly overlay: ArrowOverlay;
  private readonly gestures: GestureRecognizer;
  private readonly callbacks: BoardViewOptions['callbacks'];
  private position: Position | null = null;
  private flipped: boolean;
  private animationDuration: number;
  private animations: Animation[] = [];
  private selection: Selection | null = null;
  private ghost: DragGhost | null = null;
  private closePicker: (() => void) | null = null;

  constructor(parent: HTMLElement, options: BoardViewOptions) {
    this.callbacks = options.callbacks;
    this.flipped = options.flipped;
    this.animationDuration = options.animationDuration;

    const doc = parent.ownerDocument;
    this.el = doc.createElement('div');
    this.el.className = 'chess-board-wrapper';
    this.boardEl = doc.createElement('div');
    this.boardEl.className = 'chess-board';
    this.createSquares(doc);
    this.overlay = new ArrowOverlay(doc);
    this.applyOrientation();
    this.el.append(this.boardEl, this.overlay.el);
    parent.appendChild(this.el);

    this.gestures = new GestureRecognizer(this.boardEl, this.gestureHandlers());
    this.boardEl.addEventListener('mousedown', this.onMouseDown);
    this.boardEl.addEventListener('touchend', this.onTouchEnd);
  }

  setPosition(position: Position, options: { readonly animate: boolean }): void {
    const previous = this.position;
    const changes = diffBoards(previous?.board ?? EMPTY_BOARD, position.board);
    const unchanged =
      !!previous &&
      changes.length === 0 &&
      previous.turn === position.turn &&
      previous.status === position.status &&
      sameMove(previous.lastMove, position.lastMove);
    this.position = position;
    if (unchanged) return;

    this.cancelInteraction();
    this.finishAnimations();

    const spare = new Map<PieceCode, HTMLElement[]>();
    for (const { square, before } of changes) {
      const index = squareIndex(square);
      const el = this.pieces[index];
      if (!before || !el) continue;
      this.pieces[index] = null;
      el.remove();
      const sameKind = spare.get(before);
      if (sameKind) sameKind.push(el);
      else spare.set(before, [el]);
    }
    for (const { square, after } of changes) {
      if (!after) continue;
      const index = squareIndex(square);
      const el = spare.get(after)?.pop() ?? createPieceElement(this.el.ownerDocument, after);
      this.pieces[index] = el;
      this.squares[index].appendChild(el);
    }

    const { lastMove, status, turn } = position;
    this.setMark('move-from', lastMove ? [lastMove.from] : []);
    this.setMark('move-to', lastMove ? [lastMove.to] : []);
    const king = status === 'check' || status === 'checkmate' ? findPiece(position.board, turn === 'w' ? 'K' : 'k') : null;
    this.setMark('in-check', king && status === 'check' ? [king] : []);
    this.setMark('checkmate', king && status === 'checkmate' ? [king] : []);

    // Lets the style sheet reserve touches on movable pieces for dragging, see GestureRecognizer.
    const playable = playableTurn(position);
    this.boardEl.classList.toggle(TURN_CLASS.w, playable === 'w');
    this.boardEl.classList.toggle(TURN_CLASS.b, playable === 'b');

    if (previous && options.animate && this.animationDuration > 0) {
      for (const { from, to } of findGlides(changes)) {
        const piece = this.pieces[squareIndex(to)];
        if (piece) this.animatePiece(piece, glideTransform(from, to, this.flipped));
      }
    }
  }

  setAnnotation(annotation: Annotation | null): void {
    const highlights = (annotation?.highlights ?? []).map(parseSquareKey);
    this.setMark('highlighted', highlights.filter((square): square is Coords => square !== null));
    this.overlay.setUserArrows(annotation?.arrows ?? []);
  }

  setEngineMove(move: MoveSquares | null): void {
    this.overlay.setEngineMove(move);
  }

  setFlipped(flipped: boolean): void {
    if (flipped === this.flipped) return;
    this.gestures.cancel();
    this.dismissPicker();
    this.finishAnimations();
    this.flipped = flipped;
    this.applyOrientation();
  }

  setAnimationDuration(ms: number): void {
    this.animationDuration = ms;
  }

  cancelGesture(): void {
    this.gestures.cancel();
  }

  cancelInteraction(): void {
    this.gestures.cancel();
    this.dismissPicker();
    this.select(null);
  }

  destroy(): void {
    this.cancelInteraction();
    this.gestures.destroy();
    this.finishAnimations();
    this.boardEl.removeEventListener('mousedown', this.onMouseDown);
    this.boardEl.removeEventListener('touchend', this.onTouchEnd);
    this.el.remove();
  }

  // Rendering

  private createSquares(doc: Document): void {
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const square = doc.createElement('div');
        square.className = `chess-square ${(row + col) % 2 === 0 ? 'light' : 'dark'}`;
        square.dataset.row = String(row);
        square.dataset.col = String(col);
        this.squares.push(square);
      }
    }
    for (let i = 0; i < 8; i++) {
      const file = doc.createElement('div');
      file.className = 'chess-file-label';
      file.textContent = 'abcdefgh'[i];
      this.fileLabels.push(file);
      const rank = doc.createElement('div');
      rank.className = 'chess-rank-label';
      rank.textContent = String(8 - i);
      this.rankLabels.push(rank);
    }
  }

  private applyOrientation(): void {
    this.boardEl.append(...(this.flipped ? [...this.squares].reverse() : this.squares));
    const bottomRow = this.flipped ? 0 : 7;
    const leftCol = this.flipped ? 7 : 0;
    this.fileLabels.forEach((label, col) => this.squares[squareIndex([bottomRow, col])].appendChild(label));
    this.rankLabels.forEach((label, row) => this.squares[squareIndex([row, leftCol])].appendChild(label));
    this.overlay.setFlipped(this.flipped);
  }

  private setMark(mark: Mark, squares: readonly Coords[]): void {
    const previous = this.marks.get(mark) ?? [];
    const next = squares.map(squareIndex);
    for (const index of previous) if (!next.includes(index)) this.squares[index].classList.remove(mark);
    for (const index of next) if (!previous.includes(index)) this.squares[index].classList.add(mark);
    this.marks.set(mark, next);
  }

  /** The piece is already on its final square, so cancelling the animation leaves nothing behind. */
  private animatePiece(piece: HTMLElement, startTransform: string): void {
    const animation = piece.animate(
      [
        { transform: startTransform, zIndex: 30 },
        { transform: 'translate(0, 0)', zIndex: 30 },
      ],
      { duration: this.animationDuration, easing: 'ease-out' },
    );
    animation.onfinish = () => {
      this.animations = this.animations.filter((running) => running !== animation);
    };
    this.animations.push(animation);
  }

  private finishAnimations(): void {
    for (const animation of this.animations) animation.cancel();
    this.animations = [];
  }

  // Interaction

  private gestureHandlers(): GestureHandlers {
    return {
      squareAt: (x, y) => this.squareAt(x, y),
      canDrag: (square) => this.isMovable(square),
      onTap: (square, pointer) => this.tap(square, pointer),
      onDragStart: (from) => this.startDrag(from),
      onDragMove: (x, y, over) => {
        if (!this.ghost) return;
        const { el, halfSize } = this.ghost;
        el.style.transform = `translate3d(${x - halfSize}px, ${y - halfSize}px, 0)`;
        this.setMark('drag-over', over ? [over] : []);
      },
      onDragEnd: (from, to) => this.endDrag(from, to),
      onAnnotateMove: (from, to) => {
        this.setMark('annotating', [from]);
        this.overlay.setPreview(to && !sameSquare(from, to) ? { from, to } : null);
      },
      onAnnotateEnd: () => {
        this.setMark('annotating', []);
        this.overlay.setPreview(null);
      },
      onHighlight: (square) => this.callbacks.onToggleHighlight(square),
      onArrow: (from, to) => this.callbacks.onToggleArrow({ from, to }),
    };
  }

  /** Playing area without the border, measured from the squares so that it is right on a zoomed canvas too. */
  private measure(): { readonly left: number; readonly top: number; readonly size: number } {
    const first = this.squares[this.flipped ? 63 : 0].getBoundingClientRect();
    const last = this.squares[this.flipped ? 0 : 63].getBoundingClientRect();
    return { left: first.left, top: first.top, size: last.right - first.left };
  }

  private squareAt(x: number, y: number): Coords | null {
    const { left, top, size } = this.measure();
    return squareAtPoint(x - left, y - top, size, this.flipped);
  }

  private pieceAt([row, col]: Coords): PieceCode | null {
    return this.position?.board[row][col] ?? null;
  }

  private isMovable(square: Coords): boolean {
    const piece = this.pieceAt(square);
    return !!piece && !!this.position && colorOf(piece) === playableTurn(this.position);
  }

  private select(square: Coords | null): void {
    if (!square && !this.selection) return;
    const targets = square ? this.callbacks.getLegalTargets(square) : [];
    this.selection = square ? { square, targets } : null;
    this.setMark('selected', square ? [square] : []);
    this.setMark('legal-move', targets.map((target) => target.to));
    this.setMark('legal-capture', targets.filter((target) => target.isCapture).map((target) => target.to));
  }

  private tap(square: Coords, pointer: PointerKind): void {
    if (this.tryMove(square)) return;
    if (this.isMovable(square)) {
      this.select(square);
      return;
    }
    this.select(null);
    if (!this.pieceAt(square)) this.callbacks.onEmptySquareClick(pointer);
  }

  /** Plays the selected piece to `square` if that is legal. */
  private tryMove(square: Coords): boolean {
    if (!this.selection) return false;
    const { square: from, targets } = this.selection;
    const target =
      targets.find(({ to }) => sameSquare(to, square)) ??
      targets.find(({ castlingRook }) => castlingRook !== null && sameSquare(castlingRook, square));
    if (!target) return false;

    if (target.isPromotion) {
      this.askPromotion(from, target.to);
    } else {
      this.select(null);
      this.callbacks.onMove(from, target.to, null);
    }
    return true;
  }

  private askPromotion(from: Coords, to: Coords): void {
    this.closePicker = openPromotionPicker(this.el, {
      square: to,
      color: this.position?.turn ?? 'w',
      flipped: this.flipped,
      onChoose: (role: PromotionRole) => {
        this.cancelInteraction();
        this.callbacks.onMove(from, to, role);
      },
      onDismiss: () => this.cancelInteraction(),
    });
  }

  private dismissPicker(): void {
    const close = this.closePicker;
    this.closePicker = null;
    close?.();
  }

  private startDrag(from: Coords): void {
    const original = this.pieces[squareIndex(from)];
    const code = this.pieceAt(from);
    if (!original || !code) return;
    this.finishAnimations();
    this.select(from);

    const doc = this.el.ownerDocument;
    const squareSize = this.measure().size / 8;
    const el = createPieceElement(doc, code);
    el.classList.add('chess-piece-dragging');
    el.style.width = `${squareSize}px`;
    el.style.height = `${squareSize}px`;
    // Outside the note, whose scroll containers would clip it.
    doc.body.appendChild(el);
    original.classList.add('chess-piece-lifted');
    this.boardEl.classList.add('chess-board-dragging');
    this.ghost = { el, original, halfSize: squareSize / 2 };
  }

  private endDrag(from: Coords, to: Coords | null): void {
    this.ghost?.el.remove();
    this.ghost?.original.classList.remove('chess-piece-lifted');
    this.ghost = null;
    this.boardEl.classList.remove('chess-board-dragging');
    this.setMark('drag-over', []);
    if (!to || sameSquare(from, to) || !this.tryMove(to)) this.select(null);
  }

  private readonly onMouseDown = (event: MouseEvent): void => {
    // Keeps a surrounding canvas card or editor from starting its own drag. The default action
    // stays, because it moves the focus to the block and enables its keyboard shortcuts.
    if (event.button === 0 && (event.target as Element).closest('.chess-piece')) event.stopPropagation();
  };

  private readonly onTouchEnd = (event: TouchEvent): void => {
    // The tap that opened the picker must not also click the choice that appeared under the finger.
    if (this.closePicker && event.cancelable) event.preventDefault();
  };
}

export function createBoardView(parent: HTMLElement, options: BoardViewOptions): BoardView {
  return new ChessBoardView(parent, options);
}
