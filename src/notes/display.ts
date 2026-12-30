import type {} from 'obsidian';
import type { InlineToken, NoteLine } from './api';

/** Raw text range shown by an element. */
interface RawRange {
  readonly start: number;
  readonly length: number;
}

interface CaretDocument {
  caretPositionFromPoint?(x: number, y: number): { readonly offsetNode: Node; readonly offset: number } | null;
  caretRangeFromPoint?(x: number, y: number): Range | null;
}

export interface NoteDisplay {
  /** Offset in the raw note text for a click at viewport coordinates. */
  offsetAt(clientX: number, clientY: number): number;
}

function caretFromPoint(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
  const caretDoc = doc as unknown as CaretDocument;
  if (caretDoc.caretPositionFromPoint) {
    const position = caretDoc.caretPositionFromPoint(x, y);
    return position && { node: position.offsetNode, offset: position.offset };
  }
  // WebKit (iOS) only gained caretPositionFromPoint recently.
  const range = caretDoc.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

function lineClasses(line: NoteLine): string[] {
  const { kind } = line;
  switch (kind.type) {
    case 'empty':
      return ['chess-notes-line', 'chess-notes-empty-line'];
    case 'heading':
      return ['chess-notes-line', `chess-notes-h${kind.level}`];
    case 'checkbox':
      return ['chess-notes-line', 'chess-notes-checkbox'];
    case 'bullet':
      return ['chess-notes-line', 'chess-notes-list-item'];
    case 'ordered':
      return ['chess-notes-line', 'chess-notes-list-item', 'chess-notes-ordered'];
    case 'quote':
      return ['chess-notes-line', 'chess-notes-blockquote'];
    case 'paragraph':
      return ['chess-notes-line'];
  }
}

function renderToken(parent: HTMLElement, token: InlineToken): HTMLElement {
  const cls = token.styles.map((style) => `chess-notes-${style}`);
  if (!token.link) return parent.createSpan({ cls, text: token.text });

  const { kind, target } = token.link;
  return parent.createEl('a', {
    cls: ['chess-notes-link', `${kind}-link`, ...cls],
    text: token.text,
    href: target,
    attr: kind === 'external' ? { target: '_blank', rel: 'noopener nofollow' } : {},
  });
}

export function renderNote(parent: HTMLElement, lines: readonly NoteLine[]): NoteDisplay {
  const root = parent.createDiv({ cls: 'chess-notes-display' });
  const ranges = new WeakMap<Node, RawRange>();
  const lineEls: HTMLElement[] = [];

  for (const line of lines) {
    const lineEl = root.createDiv({ cls: lineClasses(line) });
    lineEls.push(lineEl);
    ranges.set(lineEl, { start: line.start, length: line.end - line.start });

    const addMarker = (cls: string, text: string): HTMLElement => {
      const marker = lineEl.createSpan({ cls, text });
      ranges.set(marker, { start: line.start, length: text.length });
      return lineEl.createSpan({ cls: 'chess-notes-list-content' });
    };

    let contentEl: HTMLElement = lineEl;
    const { kind } = line;
    if (kind.type === 'empty') {
      // The zero-width space gives the browser a caret position on an otherwise empty line.
      ranges.set(lineEl.createSpan({ text: '\u200B' }), { start: line.start, length: 0 });
    } else if (kind.type === 'checkbox') {
      contentEl = addMarker(`chess-notes-checkbox-box${kind.checked ? ' checked' : ''}`, kind.checked ? '☑' : '☐');
    } else if (kind.type === 'bullet') {
      contentEl = addMarker('chess-notes-list-bullet', '•');
    } else if (kind.type === 'ordered') {
      contentEl = addMarker('chess-notes-list-number', `${kind.number}.`);
    }

    for (const token of line.tokens) {
      ranges.set(renderToken(contentEl, token), { start: token.textStart, length: token.text.length });
    }
  }

  return {
    offsetAt(clientX, clientY) {
      const caret = caretFromPoint(root.ownerDocument, clientX, clientY);
      if (caret && root.contains(caret.node)) {
        let node: Node | null = caret.node;
        while (node && !ranges.has(node)) node = node.parentNode;
        const range = node && ranges.get(node);
        if (range) {
          // For an element the caret offset counts child nodes, not characters.
          const isText = caret.node.nodeType === 3;
          const offset = isText ? Math.min(caret.offset, range.length) : caret.offset > 0 ? range.length : 0;
          return range.start + offset;
        }
      }
      const index = lineEls.findIndex((el) => clientY <= el.getBoundingClientRect().bottom);
      return index === -1 ? lines[lines.length - 1].end : lines[index].start;
    },
  };
}
