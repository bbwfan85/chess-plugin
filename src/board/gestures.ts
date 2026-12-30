import { DRAG_THRESHOLD_PX, LONG_PRESS_MS, TOUCH_DRAG_THRESHOLD_PX } from '../constants';
import { sameSquare } from '../squares';
import type { Coords } from '../types';
import type { PointerKind } from './api';

const RIGHT_BUTTON = 2;

export interface GestureHandlers {
  /** Square under a point in client coordinates. */
  squareAt(x: number, y: number): Coords | null;
  /** Whether a drag starting here picks up a piece. */
  canDrag(square: Coords): boolean;
  onTap(square: Coords, pointer: PointerKind): void;
  onDragStart(from: Coords): void;
  /** At most once per frame. */
  onDragMove(x: number, y: number, over: Coords | null): void;
  /** Ends every started drag; `to` is null when it was cancelled or left the board. */
  onDragEnd(from: Coords, to: Coords | null): void;
  /** An annotation is in progress; `to` equals `from` until the pointer has left the square. */
  onAnnotateMove(from: Coords, to: Coords | null): void;
  /** Ends every annotation, before onHighlight or onArrow if it was completed. */
  onAnnotateEnd(): void;
  onHighlight(square: Coords): void;
  onArrow(from: Coords, to: Coords): void;
}

interface Gesture {
  readonly pointerId: number;
  readonly pointer: PointerKind;
  readonly buttons: number;
  readonly startX: number;
  readonly startY: number;
  readonly origin: Coords;
  readonly draggable: boolean;
  readonly win: Window;
  /** pending: may still become a tap, a drag or a long-press. */
  mode: 'pending' | 'drag' | 'annotate';
  x: number;
  y: number;
  leftOrigin: boolean;
  timer: number;
  frame: number;
  readonly release: () => void;
}

function pointerKind(event: PointerEvent): PointerKind {
  return event.pointerType === 'touch' || event.pointerType === 'pen' ? event.pointerType : 'mouse';
}

/**
 * Turns the pointer events of the board into taps, piece drags and annotations.
 *
 * Touch scrolling: styles.css gives the board `touch-action: pan-y pinch-zoom`, so the browser
 * scrolls the note when a swipe starts on an empty square or on a piece that cannot move, and
 * tells us with pointercancel. Only pieces of the side to move have `touch-action: none`.
 * The browser fixes touch-action when the finger lands, which is too early for a long-press on
 * an empty square, so once a gesture is ours the touchmove listener prevents scrolling instead;
 * that is why it cannot be passive.
 */
export class GestureRecognizer {
  private gesture: Gesture | null = null;
  private stopMenuBlock: (() => void) | null = null;

  constructor(private readonly target: HTMLElement, private readonly handlers: GestureHandlers) {
    target.addEventListener('pointerdown', this.onPointerDown);
    target.addEventListener('pointermove', this.onPointerMove);
    target.addEventListener('pointerup', this.onPointerUp);
    target.addEventListener('pointercancel', this.onPointerLost);
    target.addEventListener('lostpointercapture', this.onPointerLost);
    target.addEventListener('contextmenu', this.onContextMenu);
    target.addEventListener('touchstart', this.onTouch, { passive: true });
    target.addEventListener('touchmove', this.onTouch, { passive: false });
  }

  /** Abandons the gesture in progress without reporting a user action. */
  cancel(): void {
    const gesture = this.end();
    if (gesture?.mode === 'drag') this.handlers.onDragEnd(gesture.origin, null);
    else if (gesture?.mode === 'annotate') this.handlers.onAnnotateEnd();
  }

  destroy(): void {
    this.cancel();
    this.stopMenuBlock?.();
    const { target } = this;
    target.removeEventListener('pointerdown', this.onPointerDown);
    target.removeEventListener('pointermove', this.onPointerMove);
    target.removeEventListener('pointerup', this.onPointerUp);
    target.removeEventListener('pointercancel', this.onPointerLost);
    target.removeEventListener('lostpointercapture', this.onPointerLost);
    target.removeEventListener('contextmenu', this.onContextMenu);
    target.removeEventListener('touchstart', this.onTouch);
    target.removeEventListener('touchmove', this.onTouch);
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    // A second finger means pinching or a stray palm, never a move.
    if (this.gesture || !event.isPrimary) {
      this.cancel();
      return;
    }
    const annotate = event.button === RIGHT_BUTTON;
    if (!annotate && event.button !== 0) return;
    const origin = this.handlers.squareAt(event.clientX, event.clientY);
    const doc = this.target.ownerDocument;
    const win = doc.defaultView;
    if (!origin || !win) return;

    const pointer = pointerKind(event);
    doc.addEventListener('keydown', this.onKeyDown, true);
    if (annotate) this.blockContextMenu(doc, win);
    const gesture: Gesture = {
      pointerId: event.pointerId,
      pointer,
      buttons: event.buttons,
      startX: event.clientX,
      startY: event.clientY,
      origin,
      draggable: !annotate && this.handlers.canDrag(origin),
      win,
      mode: annotate ? 'annotate' : 'pending',
      x: event.clientX,
      y: event.clientY,
      leftOrigin: false,
      timer: 0,
      frame: 0,
      release: () => doc.removeEventListener('keydown', this.onKeyDown, true),
    };
    this.gesture = gesture;
    try {
      this.target.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone (or the event is synthetic); the gesture still works while
      // the pointer stays over the board.
    }

    if (!annotate && pointer !== 'mouse') {
      gesture.timer = win.setTimeout(() => {
        gesture.timer = 0;
        gesture.mode = 'annotate';
        this.handlers.onAnnotateMove(origin, origin);
      }, LONG_PRESS_MS);
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const gesture = this.gesture;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    // Pressing another mouse button mid-gesture arrives as a move, and is a common way to abort.
    if (event.buttons !== gesture.buttons) {
      this.cancel();
      return;
    }
    gesture.x = event.clientX;
    gesture.y = event.clientY;

    if (gesture.mode === 'pending') {
      if (!this.isBeyondSlop(gesture)) return;
      if (gesture.draggable) {
        this.clearTimer(gesture);
        gesture.mode = 'drag';
        this.handlers.onDragStart(gesture.origin);
        this.track(gesture);
      } else if (gesture.pointer !== 'mouse') {
        this.cancel();
      }
      return;
    }
    if (!gesture.frame) {
      gesture.frame = gesture.win.requestAnimationFrame(() => {
        gesture.frame = 0;
        this.track(gesture);
      });
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.gesture?.pointerId) return;
    const gesture = this.end();
    if (!gesture) return;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    const { origin, pointer } = gesture;
    const over = this.handlers.squareAt(gesture.x, gesture.y);
    const onOrigin = !!over && sameSquare(over, origin);

    if (gesture.mode === 'drag') {
      this.handlers.onDragEnd(origin, over);
    } else if (gesture.mode === 'annotate') {
      this.handlers.onAnnotateEnd();
      if (over && !onOrigin) this.handlers.onArrow(origin, over);
      else if (onOrigin && !gesture.leftOrigin) this.handlers.onHighlight(origin);
    } else if (onOrigin || !this.isBeyondSlop(gesture)) {
      this.handlers.onTap(origin, pointer);
    }
  };

  private readonly onPointerLost = (event: PointerEvent): void => {
    if (event.target === this.target || event.type === 'pointercancel') {
      if (event.pointerId === this.gesture?.pointerId) this.cancel();
    }
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.cancel();
  };

  private readonly onContextMenu = (event: Event): void => {
    // Also sent for a long-press on Android, where the default action would cancel the pointer.
    event.preventDefault();
    event.stopPropagation();
  };

  private readonly onTouch = (event: TouchEvent): void => {
    const gesture = this.gesture;
    if (!gesture || (gesture.mode === 'pending' && !gesture.draggable)) return;
    // Obsidian opens its sidebars on horizontal swipes, which it detects with touch events.
    event.stopPropagation();
    if (event.type === 'touchmove' && event.cancelable) event.preventDefault();
  };

  private isBeyondSlop({ x, y, startX, startY, pointer }: Gesture): boolean {
    const slop = pointer === 'mouse' ? DRAG_THRESHOLD_PX : TOUCH_DRAG_THRESHOLD_PX;
    return Math.max(Math.abs(x - startX), Math.abs(y - startY)) > slop;
  }

  private track(gesture: Gesture): void {
    const over = this.handlers.squareAt(gesture.x, gesture.y);
    if (gesture.mode === 'drag') {
      this.handlers.onDragMove(gesture.x, gesture.y, over);
      return;
    }
    if (!over || !sameSquare(over, gesture.origin)) gesture.leftOrigin = true;
    if (gesture.leftOrigin) this.handlers.onAnnotateMove(gesture.origin, over);
  }

  private clearTimer(gesture: Gesture): void {
    if (gesture.timer) gesture.win.clearTimeout(gesture.timer);
    gesture.timer = 0;
  }

  /** Releases everything the gesture holds, so that handlers called afterwards may start afresh. */
  private end(): Gesture | null {
    const gesture = this.gesture;
    if (!gesture) return null;
    this.gesture = null;
    this.clearTimer(gesture);
    if (gesture.frame) gesture.win.cancelAnimationFrame(gesture.frame);
    gesture.release();
    if (this.target.hasPointerCapture(gesture.pointerId)) this.target.releasePointerCapture(gesture.pointerId);
    return gesture;
  }

  /** A right-drag may be released outside the board, where the context menu would open. */
  private blockContextMenu(doc: Document, win: Window): void {
    this.stopMenuBlock?.();
    let timer = 0;
    const stop = (): void => {
      win.clearTimeout(timer);
      doc.removeEventListener('contextmenu', this.onContextMenu, true);
      doc.removeEventListener('pointerup', stopSoon, true);
      doc.removeEventListener('pointercancel', stopSoon, true);
      this.stopMenuBlock = null;
    };
    // The menu event follows pointerup within the same task.
    const stopSoon = (): void => {
      timer = win.setTimeout(stop, 0);
    };
    doc.addEventListener('contextmenu', this.onContextMenu, true);
    doc.addEventListener('pointerup', stopSoon, true);
    doc.addEventListener('pointercancel', stopSoon, true);
    this.stopMenuBlock = stop;
  }
}
