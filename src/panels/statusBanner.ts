import type { StatusBanner } from './api';

export function createStatusBanner(parent: HTMLElement): StatusBanner {
  const el = parent.createDiv({ cls: 'chess-status', attr: { role: 'status' } });
  el.hidden = true;

  return {
    el,
    update(status) {
      el.hidden = status === null;
      el.classList.toggle('chess-status-warning', status?.level === 'warning');
      el.classList.toggle('chess-status-error', status?.level === 'error');
      const message = status?.message ?? '';
      if (el.textContent !== message) el.textContent = message;
    },
    destroy() {
      el.remove();
    },
  };
}
