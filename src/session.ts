import { START_PLY } from './constants';
import { mergeBoardData, serializeBoardData } from './storage';
import type { BlockStore, SectionRange } from './storage/api';
import type { BoardData, BoardSession } from './types';

/** A re-render caused by one of our saves may arrive after the next save has already started. */
const OWN_WRITE_MS = 5_000;
/** How long the DOM of a block outlives it, waiting for the re-render that replaces the block. */
const RELEASE_GRACE_MS = 1_500;
/** View states kept for boards that are not on screen. */
const MAX_DORMANT = 100;

/** The rendered block that currently shows a board. */
export interface BlockHandle {
  readonly containerEl: HTMLElement;
  readonly sourcePath: string;
  readonly occurrence: number;
  /** Null when the block is no longer in the document. */
  getSection(): SectionRange | null;
  /** Another block took over the board while this one was still loaded. */
  boardTaken(): void;
}

/** The DOM of a board. It moves from block to block when Obsidian re-renders the note. */
export interface BoardUi {
  readonly el: HTMLElement;
  /** `dataError` is shown to the user until the next attach(). */
  attach(parent: HTMLElement, dataError: string | null): void;
  /** The block is gone; stop background work until attach() or destroy(). */
  pause(): void;
  /** entry.session.data was replaced from outside this board. */
  dataReplaced(): void;
  settingsChanged(): void;
  /** The user is in the middle of something that a save, which replaces the block, would disturb. */
  isBusy(): boolean;
  /** Ends an open edit so that its text is saved. */
  commitEdits(): void;
  /** Saves the text of an open edit without ending it. */
  saveDraft(): void;
  destroy(): void;
}

export interface BoardEntry {
  readonly session: BoardSession;
  readonly gameText: string;
  readonly blockKey: string;
  /** Null while no block shows the board. */
  block: BlockHandle | null;
  ui: BoardUi | null;
  /** View the block was last seen in; tells apart two panes showing the same note. Null if never in the document. */
  host: Element | null;
  sourcePath: string;
  occurrence: number;
}

interface Entry extends BoardEntry {
  /** Unsaved changes exist whose debounce has not expired. */
  dirty: boolean;
  graceTimer: ReturnType<typeof setTimeout> | null;
  ownWrites: { readonly json: string | null; readonly time: number }[];
}

/** The part of the note's view that a block belongs to; null while the block is detached. */
export function hostOf(el: HTMLElement): Element | null {
  if (!el.isConnected) return null;
  return (
    el.closest('.markdown-source-view, .markdown-reading-view, .canvas-node, .hover-popover, .workspace-leaf') ??
    el.ownerDocument.body
  );
}

/** Content of the note as this board knows it. */
function savedDataOf({ lastSavedJson }: BoardSession): BoardData {
  return lastSavedJson === null ? {} : (JSON.parse(lastSavedJson) as BoardData);
}

/** Without the current move, which is saved along with other changes but is not one itself. */
function contentOf({ currentMove: _ignored, ...content }: BoardData): string | null {
  return serializeBoardData(content);
}

export function blockKeyOf(sourcePath: string, gameText: string, occurrence: number): string {
  return [sourcePath, String(occurrence), gameText].join('\n');
}

/**
 * Owns the state of every board for the lifetime of the plugin. Saving rewrites the note, whereupon
 * Obsidian replaces the block; the new block finds its entry here and takes over the existing DOM.
 */
export class SessionRegistry {
  /** In order of last use, oldest first. */
  private readonly entries = new Set<Entry>();
  private readonly releaseListeners = new Set<() => void>();
  private nextKey = 1;
  private destroyed = false;

  constructor(private readonly store: BlockStore) {}

  /** Every known board of this block; more than one if the note is open in several panes. */
  find(blockKey: string): BoardEntry[] {
    const found = [...this.entries].filter((entry) => entry.blockKey === blockKey).reverse();
    found.forEach((entry) => this.noteHost(entry));
    return found;
  }

  /**
   * Remembers the view that shows the board. Obsidian loads blocks before it inserts them, and takes
   * them out of the document again when they are scrolled away, so this is called at every chance.
   */
  noteHost(target: BoardEntry): void {
    if (target.block) target.host = hostOf(target.block.containerEl) ?? target.host;
  }

  create(
    block: BlockHandle,
    gameText: string,
    initial: { readonly data: BoardData; readonly json: string | null; readonly ply: number; readonly twin?: BoardEntry },
  ): BoardEntry {
    const twin = initial.twin?.session;
    const entry: Entry = {
      session: {
        key: `board-${this.nextKey++}`,
        ply: twin?.ply ?? initial.ply,
        exploration: twin?.exploration ?? null,
        // The note does not contain the latest changes of the other board yet.
        data: twin ? mergeBoardData(savedDataOf(twin), twin.data, initial.data) : initial.data,
        lastSavedJson: initial.json,
        notesEdit: null,
        moveListScrollTop: twin?.moveListScrollTop ?? 0,
      },
      gameText,
      blockKey: blockKeyOf(block.sourcePath, gameText, block.occurrence),
      block: null,
      ui: null,
      host: null,
      sourcePath: block.sourcePath,
      occurrence: block.occurrence,
      dirty: false,
      graceTimer: null,
      ownWrites: [],
    };
    this.entries.add(entry);
    return entry;
  }

  /** Gives the board to a block, taking it away from the block that had it. */
  bind(target: BoardEntry, block: BlockHandle): void {
    const entry = target as Entry;
    this.stopGrace(entry);
    const previous = entry.block;
    entry.block = block;
    entry.sourcePath = block.sourcePath;
    entry.occurrence = block.occurrence;
    this.noteHost(entry);
    this.touch(entry);
    if (previous && previous !== block) previous.boardTaken();
  }

  /** The block was unloaded. Its board stays intact for a moment, in case it is being re-rendered. */
  release(target: BoardEntry, block: BlockHandle): void {
    const entry = target as Entry;
    if (this.destroyed || entry.block !== block) return;
    entry.block = null;
    entry.ui?.pause();
    this.stopGrace(entry);
    entry.graceTimer = setTimeout(() => this.retire(entry), RELEASE_GRACE_MS);
    for (const listener of [...this.releaseListeners]) listener();
  }

  /** Called whenever a board has lost its block. Returns the unsubscribe function. */
  onRelease(listener: () => void): () => void {
    this.releaseListeners.add(listener);
    return () => this.releaseListeners.delete(listener);
  }

  /**
   * Compares the data found in a freshly rendered block with what this board last wrote. Data from
   * anywhere else, such as a manual edit or file sync, replaces the state of the board, except for
   * changes made here that the note does not contain yet.
   */
  reconcile(target: BoardEntry, data: BoardData, json: string | null): void {
    const entry = target as Entry;
    const { session } = entry;
    if (json === session.lastSavedJson) return;
    const oldest = Date.now() - OWN_WRITE_MS;
    if (entry.ownWrites.some((write) => write.json === json && write.time >= oldest)) return;
    session.data = mergeBoardData(savedDataOf(session), session.data, data);
    session.lastSavedJson = json;
    entry.ownWrites = [];
    entry.ui?.dataReplaced();
    if (contentOf(session.data) !== contentOf(data)) this.queueSave(entry);
  }

  /** Replaces the persisted content after a user action and schedules a save. */
  update(target: BoardEntry, data: BoardData): void {
    const entry = target as Entry;
    entry.session.data = data;
    for (const other of this.twinsOf(entry)) {
      other.session.data = data;
      other.ui?.dataReplaced();
    }
    this.queueSave(entry);
  }

  /** Restarts the debounce of a pending save; does nothing when there is none. */
  postponeSave(target: BoardEntry): void {
    const entry = target as Entry;
    if (entry.dirty) this.queueSave(entry);
  }

  forEachUi(action: (ui: BoardUi) => void): void {
    for (const { ui } of [...this.entries]) if (ui) action(ui);
  }

  /** Commits open edits and removes all boards. The caller still has to flush the store. */
  destroy(): void {
    this.forEachUi((ui) => ui.commitEdits());
    this.destroyed = true;
    this.releaseListeners.clear();
    for (const entry of this.entries) this.stopGrace(entry);
    this.forEachUi((ui) => ui.destroy());
    for (const entry of this.entries) entry.ui = null;
  }

  private queueSave(entry: Entry): void {
    entry.dirty = true;
    this.store.queueSave(entry.session.key, {
      target: {
        sourcePath: entry.sourcePath,
        gameText: entry.gameText,
        occurrence: entry.occurrence,
        getSection: () => entry.block?.getSection() ?? null,
      },
      getData: () => {
        entry.dirty = false;
        const { data, ply } = entry.session;
        const { currentMove: _saved, ...rest } = data;
        return { ...rest, ...(ply !== START_PLY && { currentMove: ply }) };
      },
      isHeld: () => entry.ui?.isBusy() ?? false,
      onBeforeWrite: (json) => {
        this.recordWrite(entry, json);
        for (const twin of this.twinsOf(entry)) {
          // A twin opened after the change still holds the old data and has to adopt the new.
          if (twin.session.data === entry.session.data) this.recordWrite(twin, json);
        }
      },
    });
  }

  private recordWrite(entry: Entry, json: string | null): void {
    const time = Date.now();
    entry.ownWrites = entry.ownWrites.filter((write) => write.time >= time - OWN_WRITE_MS);
    entry.ownWrites.push({ json, time });
    entry.session.lastSavedJson = json;
  }

  /**
   * The same block in other panes, or remembered from one. Two boards in one view are different
   * blocks that could not be told apart when they were rendered, so they must not share their data.
   */
  private twinsOf(entry: Entry): Entry[] {
    for (const other of this.entries) if (other.blockKey === entry.blockKey) this.noteHost(other);
    return [...this.entries].filter((other) => {
      if (other === entry || other.blockKey !== entry.blockKey) return false;
      if (!other.block && !other.ui) return true;
      return other.host !== null && entry.host !== null && other.host !== entry.host;
    });
  }

  /** No new block appeared: keep only the view state, for when the note is opened again. */
  private retire(entry: Entry): void {
    entry.graceTimer = null;
    entry.ui?.commitEdits();
    entry.ui?.destroy();
    entry.ui = null;
    void this.store.flush(entry.session.key);

    let dormant = [...this.entries].filter((other) => !other.block && !other.ui).length;
    for (const other of [...this.entries]) {
      if (dormant <= MAX_DORMANT) break;
      if (other.block || other.ui || this.store.hasPending(other.session.key)) continue;
      this.entries.delete(other);
      dormant--;
    }
  }

  private stopGrace(entry: Entry): void {
    if (entry.graceTimer !== null) clearTimeout(entry.graceTimer);
    entry.graceTimer = null;
  }

  private touch(entry: Entry): void {
    this.entries.delete(entry);
    this.entries.add(entry);
  }
}
