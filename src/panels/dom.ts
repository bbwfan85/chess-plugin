import { setIcon } from 'obsidian';

/** Adds a listener and returns the function that removes it. */
export function listen<K extends keyof HTMLElementEventMap>(
  el: HTMLElement,
  type: K,
  handler: (event: HTMLElementEventMap[K]) => void,
  options?: AddEventListenerOptions,
): () => void {
  el.addEventListener(type, handler, options);
  return () => el.removeEventListener(type, handler, options);
}

/** Obsidian shows the aria-label as a tooltip, so no title attribute is needed. */
export function createIconButton(parent: HTMLElement, cls: string, icon: string, label: string): HTMLButtonElement {
  const button = parent.createEl('button', { cls, attr: { 'aria-label': label } });
  setIcon(button, icon);
  return button;
}

/**
 * A focused button that becomes disabled swallows key events, which would silently switch off the
 * keyboard shortcuts of the block. Focus then moves to `fallback`, which needs a tabindex.
 */
export function setDisabled(button: HTMLButtonElement, disabled: boolean, fallback: HTMLElement): void {
  if (button.disabled === disabled) return;
  if (disabled && button.ownerDocument.activeElement === button) fallback.focus({ preventScroll: true });
  button.disabled = disabled;
}

export interface FrameTask {
  schedule(): void;
  /** Runs the task now if it is scheduled. */
  flush(): void;
  cancel(): void;
}

/** Runs `task` at most once per animation frame of the window that currently shows `el`. */
export function createFrameTask(el: HTMLElement, task: () => void): FrameTask {
  let pending: { readonly view: Window; readonly handle: number } | null = null;

  const cancel = (): void => {
    if (pending) pending.view.cancelAnimationFrame(pending.handle);
    pending = null;
  };

  return {
    schedule() {
      const view = el.ownerDocument.defaultView;
      if (pending && pending.view === view) return;
      // The element moved to another window; the old one may be closed and never run its frame.
      cancel();
      if (!view) {
        task();
        return;
      }
      const handle = view.requestAnimationFrame(() => {
        pending = null;
        task();
      });
      pending = { view, handle };
    },
    flush() {
      if (!pending) return;
      cancel();
      task();
    },
    cancel,
  };
}
