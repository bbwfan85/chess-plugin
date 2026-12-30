import type {} from 'obsidian';
import type { NotesEditState } from '../types';
import type { NotesEditor, NotesEditorOptions } from './api';
import { START_PLY } from '../constants';
import { renderNote } from './display';
import type { NoteDisplay } from './display';
import { parseNote } from './parse';

/** At the blur event itself the document does not yet know where the focus went. */
const BLUR_SETTLE_MS = 10;

/** Keys the surrounding block uses for navigation; they must only move the caret here. */
const CARET_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown',
]);

interface Edit {
  readonly textarea: HTMLTextAreaElement;
  /** Last state handed to or received from the caller; avoids repeats and survives detaching. */
  state: NotesEditState;
  cancelBlur: () => void;
  releaseWindow: () => void;
}

function sameState(a: NotesEditState, b: NotesEditState): boolean {
  return (
    a.ply === b.ply &&
    a.text === b.text &&
    a.selectionStart === b.selectionStart &&
    a.selectionEnd === b.selectionEnd &&
    a.scrollTop === b.scrollTop &&
    a.focused === b.focused
  );
}

function ancestorsOf(node: Node): Node[] {
  const result: Node[] = [];
  for (let parent = node.parentNode; parent; parent = parent.parentNode) result.push(parent);
  return result;
}

/** False when the user is working in some other element, whose focus must not be taken. */
function isFocusFree(doc: Document): boolean {
  const active = doc.activeElement;
  return !active || active === doc.body || active === doc.documentElement;
}

function normaliseNewlines(text: string): string {
  // A textarea does this on assignment; doing it up front keeps offsets and comparisons aligned.
  return text.replace(/\r\n?/g, '\n');
}

export function createNotesEditor(parent: HTMLElement, options: NotesEditorOptions): NotesEditor {
  const el = parent.createDiv({ cls: 'chess-notes' });
  el.createEl('h4', { text: 'Notes' });
  const container = el.createDiv({ cls: 'chess-notes-container' });
  const editorEl = container.createDiv({ cls: 'chess-notes-editor markdown-preview-view' });

  let ply = START_PLY;
  /** Text as last shown or committed; null when unknown, so that ending an edit always commits. */
  let savedText: string | null = '';
  let display: NoteDisplay | null = null;
  let edit: Edit | null = null;

  function renderDisplay(): void {
    editorEl.empty();
    const text = savedText ?? '';
    if (text.trim()) {
      display = renderNote(editorEl, parseNote(text));
    } else {
      display = null;
      editorEl.createEl('p', { cls: 'chess-notes-empty', text: 'Click to add notes for this move...' });
    }
  }

  function readState({ textarea, state }: Edit): NotesEditState {
    return {
      ply,
      text: textarea.value,
      selectionStart: textarea.selectionStart,
      selectionEnd: textarea.selectionEnd,
      // A detached element always reports 0.
      scrollTop: textarea.isConnected ? textarea.scrollTop : state.scrollTop,
      focused: state.focused,
    };
  }

  function reportState(): void {
    if (!edit) return;
    const state = readState(edit);
    if (sameState(state, edit.state)) return;
    edit.state = state;
    options.onEditStateChange(state);
  }

  function closeEdit(): void {
    if (!edit) return;
    edit.cancelBlur();
    edit.releaseWindow();
    // Cleared before the textarea is removed, because removal can fire blur synchronously.
    edit = null;
  }

  function commit(): void {
    if (!edit) return;
    const { textarea } = edit;
    const text = textarea.value;
    const scrollTop = textarea.scrollTop;
    const changed = text !== savedText;
    closeEdit();
    savedText = text;
    renderDisplay();
    editorEl.scrollTop = scrollTop;
    options.onEditStateChange(null);
    if (changed) options.onCommit(ply, text);
  }

  function scheduleBlurCheck(): void {
    if (!edit) return;
    const current = edit;
    const { textarea } = current;
    const view = textarea.ownerDocument.defaultView;
    if (!view) return;
    current.cancelBlur();
    const ancestors = ancestorsOf(textarea);
    const timer = view.setTimeout(() => {
      if (edit !== current) return;
      const doc = textarea.ownerDocument;
      if (!textarea.isConnected || doc.hidden || !doc.hasFocus() || doc.activeElement === textarea) return;
      // Moving the block within the page also drops the focus; the user did not leave the note.
      const now = ancestorsOf(textarea);
      if (now.length !== ancestors.length || now.some((node, i) => node !== ancestors[i])) return;
      commit();
    }, BLUR_SETTLE_MS);
    current.cancelBlur = () => view.clearTimeout(timer);
  }

  function focusIfFree({ textarea }: Edit): void {
    if (isFocusFree(textarea.ownerDocument)) textarea.focus({ preventScroll: true });
  }

  /** Re-run after every move in the DOM, since the block may now live in another window. */
  function watchWindow(current: Edit): void {
    current.releaseWindow();
    const doc = current.textarea.ownerDocument;
    const view = doc.defaultView;
    const onReturn = (): void => {
      if (!doc.hidden && current.state.focused && current.textarea.isConnected) focusIfFree(current);
    };
    view?.addEventListener('focus', onReturn);
    doc.addEventListener('visibilitychange', onReturn);
    current.releaseWindow = () => {
      view?.removeEventListener('focus', onReturn);
      doc.removeEventListener('visibilitychange', onReturn);
    };
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const hasModifier = event.ctrlKey || event.metaKey;
    if (event.key === 'Escape' || (event.key === 'Enter' && hasModifier)) {
      event.preventDefault();
      event.stopPropagation();
      commit();
    } else if (CARET_KEYS.has(event.key) || (event.key.length === 1 && !hasModifier && !event.altKey)) {
      event.stopPropagation();
    }
  }

  function createTextarea(): HTMLTextAreaElement {
    display = null;
    editorEl.empty();
    const textarea = editorEl.createEl('textarea', { cls: 'chess-notes-input-inline' });
    for (const type of ['input', 'keyup', 'click', 'select', 'scroll']) {
      textarea.addEventListener(type, () => {
        if (edit?.textarea === textarea) reportState();
      });
    }
    textarea.addEventListener('keydown', onKeyDown);
    textarea.addEventListener('blur', () => {
      if (edit?.textarea === textarea) scheduleBlurCheck();
    });
    textarea.addEventListener('focus', () => {
      if (edit?.textarea !== textarea) return;
      edit.cancelBlur();
      if (!edit.state.focused) edit.state = { ...edit.state, focused: true };
    });
    return textarea;
  }

  /** Opens the textarea, or puts an open one back into the given state. */
  function applyEdit(state: NotesEditState): Edit {
    if (!edit) {
      edit = { textarea: createTextarea(), state, cancelBlur: () => undefined, releaseWindow: () => undefined };
    }
    edit.cancelBlur();
    edit.state = state;
    const { textarea } = edit;
    // Assigning an equal value would still clear the undo history.
    if (textarea.value !== state.text) textarea.value = state.text;
    watchWindow(edit);
    if (state.focused) focusIfFree(edit);
    textarea.setSelectionRange(state.selectionStart, state.selectionEnd);
    textarea.scrollTop = state.scrollTop;
    edit.state = readState(edit);
    return edit;
  }

  function hasSelection(): boolean {
    const selection = editorEl.ownerDocument.getSelection();
    return !!selection && !selection.isCollapsed && editorEl.contains(selection.anchorNode);
  }

  function linkAt(event: MouseEvent): HTMLElement | null {
    return (event.target as Element).closest<HTMLElement>('a.chess-notes-link');
  }

  function openInternalLink(event: MouseEvent, link: HTMLElement): void {
    if (!link.classList.contains('internal-link')) return;
    event.preventDefault();
    const target = link.getAttribute('href');
    if (target) options.onOpenLink(target, event.button === 1 || event.ctrlKey || event.metaKey);
  }

  editorEl.addEventListener('click', (event) => {
    if (edit) return;
    const link = linkAt(event);
    if (link) {
      // Obsidian handles clicks on .internal-link further up and would open the note twice.
      event.stopPropagation();
      openInternalLink(event, link);
      return;
    }
    if (hasSelection()) return;

    const text = savedText ?? '';
    const caret = display ? display.offsetAt(event.clientX, event.clientY) : text.length;
    // The textarea wraps text like the display does, so the same offset keeps the place in view.
    const scrollTop = editorEl.scrollTop;
    const opened = applyEdit({ ply, text, selectionStart: caret, selectionEnd: caret, scrollTop, focused: true });
    // The user asked for it, so take the focus even from another element.
    opened.textarea.focus({ preventScroll: true });
    options.onEditStateChange(opened.state);
  });

  editorEl.addEventListener('auxclick', (event) => {
    const link = event.button === 1 ? linkAt(event) : null;
    if (!link) return;
    event.stopPropagation();
    openInternalLink(event, link);
  });

  renderDisplay();

  return {
    el,
    get isEditing() {
      return edit !== null;
    },
    show(nextPly, nextText) {
      const text = normaliseNewlines(nextText);
      if (edit && nextPly === ply) {
        const { textarea } = edit;
        const untouched = textarea.value === savedText;
        savedText = text;
        if (untouched && textarea.value !== text) {
          textarea.value = text;
          reportState();
        }
        return;
      }
      if (edit) commit();
      const plyChanged = nextPly !== ply;
      ply = nextPly;
      if (text !== savedText) {
        savedText = text;
        renderDisplay();
      }
      if (plyChanged) editorEl.scrollTop = 0;
    },
    getEditState() {
      return edit && readState(edit);
    },
    resume(state) {
      if (state.ply !== ply) {
        closeEdit();
        ply = state.ply;
        savedText = null;
      }
      applyEdit({ ...state, text: normaliseNewlines(state.text) });
    },
    commit,
    destroy() {
      closeEdit();
      el.remove();
    },
  };
}
