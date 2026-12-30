import type { HeaderOptions, HeaderPanel } from './api';
import { createIconButton, listen, setDisabled } from './dom';

export function createHeader(parent: HTMLElement, options: HeaderOptions): HeaderPanel {
  const el = parent.createDiv({ cls: 'chess-header', attr: { tabindex: '-1' } });
  // Always present, because it keeps the buttons on the right; a heading only if there is a title.
  if (options.title) el.createEl('h3', { cls: 'chess-title', text: options.title });
  else el.createDiv({ cls: 'chess-title' });

  const controls = el.createDiv({ cls: 'chess-header-controls' });
  const clearButton = controls.createEl('button', {
    cls: 'chess-clear-annotations-btn',
    text: 'Clear',
    attr: { 'aria-label': 'Clear annotations' },
  });
  clearButton.disabled = true;
  const flipButton = createIconButton(controls, 'chess-flip-btn', 'refresh-cw', 'Flip board');
  const resetButton = createIconButton(controls, 'chess-reset-btn', 'rotate-ccw', 'Return to the game position');
  resetButton.disabled = true;

  const removers = [
    listen(clearButton, 'click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      options.onClearAnnotations();
    }),
    listen(flipButton, 'click', () => options.onFlip()),
    listen(resetButton, 'click', () => options.onReset()),
  ];

  return {
    el,
    update({ showClear, exploring }) {
      // Only made invisible by the style sheet: the title must not wrap differently from move to move.
      setDisabled(clearButton, !showClear, el);
      setDisabled(resetButton, !exploring, el);
    },
    destroy() {
      for (const remove of removers) remove();
      el.remove();
    },
  };
}
