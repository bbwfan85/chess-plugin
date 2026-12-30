import type { EvalBar, EvalDisplay } from './api';
import { createFrameTask } from './dom';
import { formatScore, scoreToPercent } from './format';

export function createEvalBar(parent: HTMLElement): EvalBar {
  const el = parent.createDiv({ cls: 'chess-eval-bar-container', attr: { role: 'img' } });
  const fill = el.createDiv({ cls: 'chess-eval-bar' }).createDiv({ cls: 'chess-eval-bar-fill' });
  const text = el.createDiv({ cls: 'chess-eval-text' });

  let display: EvalDisplay = { kind: 'pending' };

  const render = (): void => {
    el.classList.toggle('chess-eval-pending', display.kind === 'pending');
    el.classList.toggle('chess-eval-error', display.kind === 'error');
    let label: string;
    switch (display.kind) {
      case 'pending':
        // The bar keeps its height, so that stepping through moves does not bounce it to the middle.
        text.textContent = '...';
        label = 'Evaluating position';
        break;
      case 'score': {
        const score = formatScore(display.score);
        fill.style.height = `${scoreToPercent(display.score).toFixed(1)}%`;
        text.textContent = score;
        label = display.depth > 0 ? `Evaluation ${score}, depth ${display.depth}` : `Evaluation ${score}`;
        break;
      }
      case 'error':
        fill.style.height = '50%';
        text.textContent = '!';
        label = display.message;
        break;
    }
    el.setAttribute('aria-label', label);
  };
  const frame = createFrameTask(el, render);
  render();

  return {
    el,
    update(next) {
      display = next;
      frame.schedule();
    },
    setFlipped(flipped) {
      el.classList.toggle('chess-eval-flipped', flipped);
    },
    destroy() {
      frame.cancel();
      el.remove();
    },
  };
}
