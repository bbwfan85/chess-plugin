import type { FenBox } from './api';
import { listen } from './dom';

const FEEDBACK_MS = 2000;

export function createFenBox(parent: HTMLElement): FenBox {
  const el = parent.createDiv({ cls: 'chess-fen' });
  const header = el.createDiv({ cls: 'chess-section-header' });
  header.createEl('h4', { text: 'Current FEN' });
  const copyButton = header.createEl('button', { cls: 'chess-copy-fen-btn', text: 'Copy' });
  const code = el.createEl('code');

  let current = '';
  let destroyed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stopTimer = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const showFeedback = (text: string): void => {
    if (destroyed) return;
    stopTimer();
    copyButton.textContent = text;
    timer = setTimeout(() => {
      timer = null;
      copyButton.textContent = 'Copy';
    }, FEEDBACK_MS);
  };

  const copy = async (): Promise<void> => {
    try {
      // The clipboard API rejects unless its own window has focus, which matters in popouts.
      const view = el.ownerDocument.defaultView;
      if (!view) throw new Error('No window');
      await view.navigator.clipboard.writeText(current);
      showFeedback('Copied');
    } catch {
      showFeedback('Copy failed');
    }
  };

  const removeListener = listen(copyButton, 'click', () => void copy());

  return {
    el,
    update(fen) {
      if (fen === current) return;
      current = fen;
      code.textContent = fen;
    },
    destroy() {
      destroyed = true;
      stopTimer();
      removeListener();
      el.remove();
    },
  };
}
