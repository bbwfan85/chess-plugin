import { START_PLY } from '../constants';
import type { NavAction, NavControls, NavControlsOptions } from './api';
import { createIconButton, listen, setDisabled } from './dom';

export function createNavControls(parent: HTMLElement, options: NavControlsOptions): NavControls {
  const el = parent.createDiv({ cls: 'chess-controls', attr: { tabindex: '-1' } });
  const removers: (() => void)[] = [];

  const addButton = (action: NavAction, icon: string, label: string): HTMLButtonElement => {
    const button = createIconButton(el, 'chess-control-btn', icon, label);
    removers.push(listen(button, 'click', () => options.onNavigate(action)));
    return button;
  };

  const first = addButton('first', 'skip-back', 'Go to start');
  const previous = addButton('previous', 'chevron-left', 'Previous move');
  const counter = el.createSpan({ cls: 'chess-move-counter' });
  const next = addButton('next', 'chevron-right', 'Next move');
  const last = addButton('last', 'skip-forward', 'Go to last move');

  return {
    el,
    update({ ply, total }) {
      const text = `Move ${ply + 1} / ${total}`;
      if (counter.textContent !== text) counter.textContent = text;
      const atStart = ply <= START_PLY;
      const atEnd = ply >= total - 1;
      setDisabled(first, atStart, el);
      setDisabled(previous, atStart, el);
      setDisabled(next, atEnd, el);
      setDisabled(last, atEnd, el);
    },
    destroy() {
      for (const remove of removers) remove();
      el.remove();
    },
  };
}
