import type { NotesEditState, ViewComponent } from '../types';

export interface NotesEditorOptions {
  /** An internal link was activated. `newLeaf` is true for a modified or middle click. */
  readonly onOpenLink: (target: string, newLeaf: boolean) => void;
  /**
   * The textarea was opened, edited, scrolled or its selection moved; null when editing ended.
   * The caller stores it in the session. Not for persisting.
   */
  readonly onEditStateChange: (state: NotesEditState | null) => void;
  /** Editing ended with changed text (blur, Ctrl/Cmd+Enter, Escape, or commit()). Persist it. */
  readonly onCommit: (ply: number, text: string) => void;
}

/**
 * Root: .chess-notes (heading, .chess-notes-container, .chess-notes-editor). Displays the note of
 * one ply; a click that is not on a link and not a text selection swaps in a textarea with the
 * caret at the clicked place.
 *
 * Blur ends editing only when focus moves elsewhere in the same window. It must not end when the
 * window loses focus or when the element is detached or moved: in that case the text is kept and
 * resume() continues the edit.
 */
export interface NotesEditor extends ViewComponent {
  /**
   * Shows the note of `ply`. If another ply is being edited it is committed first; this is the one
   * update method that may invoke a callback. If the same ply is being edited, the text becomes the
   * saved state that the edit is compared with when it ends. What the user has typed stays; only a
   * textarea without changes takes over the new text.
   */
  show(ply: number, text: string): void;
  readonly isEditing: boolean;
  /** Current edit, or null. */
  getEditState(): NotesEditState | null;
  /**
   * Opens (or, after a move in the DOM, continues) the edit with the given text, selection and
   * scroll position; focuses without scrolling the page when state.focused. No onCommit.
   */
  resume(state: NotesEditState): void;
  /** Ends an edit in progress, as blur would. */
  commit(): void;
  /** Discards an edit without onCommit; call commit() first to keep it. */
  destroy(): void;
}

// Markdown model, separated from the DOM so it can be tested.

export type InlineStyle = 'bold' | 'italic' | 'code' | 'strike' | 'highlight';

/** Offsets index the raw note text. [start, end) includes the markup, [textStart, textStart + text.length) does not. */
export interface InlineToken {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly textStart: number;
  readonly styles: readonly InlineStyle[];
  readonly link: { readonly kind: 'internal' | 'external'; readonly target: string } | null;
}

export type LineKind =
  | { readonly type: 'empty' }
  | { readonly type: 'paragraph' }
  | { readonly type: 'heading'; readonly level: 1 | 2 | 3 | 4 | 5 | 6 }
  | { readonly type: 'checkbox'; readonly checked: boolean }
  | { readonly type: 'bullet' }
  | { readonly type: 'ordered'; readonly number: string }
  | { readonly type: 'quote' };

export interface NoteLine {
  readonly kind: LineKind;
  readonly start: number;
  readonly end: number;
  /** Tokens cover the line after its prefix without gaps. */
  readonly tokens: readonly InlineToken[];
}

export interface NotesModule {
  parseNote(text: string): readonly NoteLine[];
  /** http, https, obsidian and mailto URLs, case-insensitively; others are rendered as plain text. */
  isAllowedUrl(url: string): boolean;
  createNotesEditor(parent: HTMLElement, options: NotesEditorOptions): NotesEditor;
}
