import { START_PLY } from '../constants';
import type { MoveList, MoveListOptions, MoveMark, RevealMode } from './api';
import { listen } from './dom';

/** Space kept between a revealed move and the edge of the list. */
const REVEAL_MARGIN_PX = 8;
// Missing from the TypeScript 4.7 DOM types; overrides `scroll-behavior: smooth`.
const INSTANT = 'instant' as ScrollBehavior;

const MARK_LABELS: Readonly<Record<Exclude<MoveMark, null>, string>> = {
  notes: 'Has notes',
  annotations: 'Has annotations',
};

interface MoveItem {
  readonly el: HTMLElement;
  mark: MoveMark;
  dot: HTMLElement | null;
}

export function createMoveList(parent: HTMLElement, { game, onSelect }: MoveListOptions): MoveList {
  const el = parent.createDiv({ cls: 'chess-move-list' });
  el.createDiv({ cls: 'chess-section-header' }).createEl('h4', { text: 'Moves' });
  const list = el.createDiv({ cls: 'chess-moves' });

  /** Index 0 is the start position, index i + 1 is ply i. */
  const items: MoveItem[] = [];

  const addRow = (number: string): HTMLElement => {
    const row = list.createDiv({ cls: 'chess-move-row' });
    row.createSpan({ cls: 'chess-move-number', text: number });
    return row;
  };
  const addItem = (row: HTMLElement, text: string, cls: string): void => {
    const item = row.createDiv({ cls, attr: { 'data-ply': String(items.length - 1) } });
    item.createSpan({ cls: 'chess-move-text', text });
    items.push({ el: item, mark: null, dot: null });
  };
  const addPlaceholder = (row: HTMLElement): void => {
    row.createDiv({ cls: 'chess-move-item chess-move-placeholder' });
  };

  const startRow = addRow('');
  addItem(startRow, 'Start', 'chess-move-item chess-move-start');
  addPlaceholder(startRow);

  let openRow: HTMLElement | null = null;
  for (const ply of game.plies) {
    if (ply.color === 'w' || !openRow) {
      openRow = addRow(`${ply.moveNumber}.`);
      if (ply.color === 'b') addPlaceholder(openRow);
    }
    addItem(openRow, ply.san, 'chess-move-item');
    if (ply.color === 'b') openRow = null;
  }
  if (openRow) addPlaceholder(openRow);

  let activePly: number | null = null;
  /** Scrolling has no effect without layout, so the position is remembered while there is none. */
  let scrollTop = 0;
  let pendingScroll: (() => void) | null = null;
  let layoutObserver: ResizeObserver | null = null;

  const hasLayout = (): boolean => list.clientHeight > 0;

  const cancelPendingScroll = (): void => {
    pendingScroll = null;
    layoutObserver?.disconnect();
    layoutObserver = null;
  };

  /** Obsidian renders blocks detached and attaches them later; the scroll then waits for layout. */
  const scrollWhenLaidOut = (scroll: () => void): void => {
    cancelPendingScroll();
    if (hasLayout()) {
      scroll();
      return;
    }
    pendingScroll = scroll;
    layoutObserver = new ResizeObserver(() => {
      if (!pendingScroll || !hasLayout()) return;
      const run = pendingScroll;
      cancelPendingScroll();
      run();
    });
    layoutObserver.observe(list);
  };

  const scrollTo = (top: number, behavior: ScrollBehavior): void => {
    list.scrollTo({ top, behavior });
  };

  const reveal = (ply: number, mode: RevealMode, behavior: ScrollBehavior): void => {
    const viewHeight = list.clientHeight;
    if (mode === 'edge' && ply === START_PLY) {
      scrollTo(0, behavior);
      return;
    }
    if (mode === 'edge' && ply === items.length - 2) {
      scrollTo(list.scrollHeight, behavior);
      return;
    }
    // Relative to .chess-moves, which is positioned and therefore the offset parent.
    const item = items[ply + 1].el;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (mode === 'edge') {
      scrollTo((top + bottom - viewHeight) / 2, behavior);
    } else if (top < list.scrollTop) {
      scrollTo(top - REVEAL_MARGIN_PX, behavior);
    } else if (bottom > list.scrollTop + viewHeight) {
      scrollTo(bottom - viewHeight + REVEAL_MARGIN_PX, behavior);
    }
  };

  const removers = [
    listen(list, 'click', (event) => {
      const item = (event.target as Element | null)?.closest<HTMLElement>('.chess-move-item');
      const ply = item?.dataset.ply;
      if (ply === undefined) return;
      event.preventDefault();
      onSelect(Number(ply));
    }),
    listen(
      list,
      'scroll',
      () => {
        if (hasLayout()) scrollTop = list.scrollTop;
      },
      { passive: true },
    ),
  ];

  return {
    el,
    setActive(ply, mode) {
      if (!items[ply + 1]) return;
      if (ply !== activePly) {
        if (activePly !== null) {
          const previous = items[activePly + 1].el;
          previous.classList.remove('active');
          previous.removeAttribute('aria-current');
        }
        const current = items[ply + 1].el;
        current.classList.add('active');
        current.setAttribute('aria-current', 'true');
        activePly = ply;
      }
      if (mode === 'none') return;
      if (hasLayout()) {
        cancelPendingScroll();
        reveal(ply, mode, 'auto');
      } else {
        const restoreTop = scrollTop;
        scrollWhenLaidOut(() => {
          scrollTo(restoreTop, INSTANT);
          reveal(ply, mode, INSTANT);
        });
      }
    },
    setMark(ply, mark) {
      const item = items[ply + 1];
      if (!item || item.mark === mark) return;
      item.mark = mark;
      item.el.classList.toggle('has-annotation', mark !== null);
      if (mark === null) {
        item.dot?.remove();
        item.dot = null;
        return;
      }
      item.dot ??= item.el.createSpan({ cls: 'chess-move-indicator' });
      item.dot.setAttribute('aria-label', MARK_LABELS[mark]);
    },
    setHeight(px) {
      el.style.height = px === null ? '' : `${px}px`;
    },
    getScrollTop() {
      return hasLayout() && !pendingScroll ? list.scrollTop : scrollTop;
    },
    setScrollTop(top) {
      scrollTop = top;
      scrollWhenLaidOut(() => scrollTo(top, INSTANT));
    },
    destroy() {
      cancelPendingScroll();
      for (const remove of removers) remove();
      el.remove();
    },
  };
}
