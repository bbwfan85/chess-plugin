import type { App } from 'obsidian';
import type { BoardData } from '../types';

export interface ParsedBlock {
  /** Text before the delimiter, trimmed. Input for parseGame and for block identity. */
  readonly gameText: string;
  /** Sanitised data; {} when absent or unreadable. */
  readonly data: BoardData;
  /** Set when a data line exists but is not valid JSON; the block should tell the user. */
  readonly dataError: string | null;
}

/** Line range of a rendered section, as returned by MarkdownPostProcessorContext.getSectionInfo. */
export interface SectionRange {
  /** Full text of the note at render time. */
  readonly text: string;
  /** Zero-based, inclusive. May span more than the fence, e.g. a whole callout. */
  readonly lineStart: number;
  readonly lineEnd: number;
}

/** Identifies one chess block within a note. */
export interface BlockTarget {
  readonly sourcePath: string;
  readonly gameText: string;
  /** 0 for the first block with this gameText in the note, 1 for the second, ... */
  readonly occurrence: number;
  /** Evaluated at save time because lines move; must return null once the element is gone. */
  readonly getSection: () => SectionRange | null;
}

export type ReplaceResult =
  | { readonly found: true; readonly text: string; readonly changed: boolean }
  | { readonly found: false };

/**
 * - written / unchanged: the note is up to date
 * - sidecar: the block is not in a Markdown note we can edit (canvas card, vanished block);
 *   data went to the annotations folder instead and will be found by loadSidecar
 * - failed: nothing was stored; onError was called
 */
export type SaveOutcome = 'written' | 'unchanged' | 'sidecar' | 'failed';

export interface SaveRequest {
  readonly target: BlockTarget;
  /** Called once, when the debounce expires, so the newest state is written. */
  readonly getData: () => BoardData;
  /**
   * Called with the canonical JSON immediately before the note is modified, because Obsidian may
   * re-render the block before the save promise resolves. Also called when unchanged.
   */
  readonly onBeforeWrite: (json: string | null) => void;
  /** Asked when the debounce expires; while true, the save is put off for another period. flush() ignores it. */
  readonly isHeld?: () => boolean;
}

/** One instance per plugin. */
export interface BlockStore {
  /**
   * Schedules a save, replacing a pending request with the same key and restarting its debounce.
   * Saves of the same note run one after another. Use the session key.
   */
  queueSave(key: string, request: SaveRequest): void;
  /** Without a key: whether anything at all is still to be written. */
  hasPending(key?: string): boolean;
  /** Writes pending saves now: those of `key`, or all. Resolves when they are finished; never rejects. */
  flush(key?: string): Promise<void>;
  /** Data stored outside the note. Synchronous null-check through hasSidecar avoids a delayed first render. */
  hasSidecar(target: BlockTarget): boolean;
  loadSidecar(target: BlockTarget): Promise<BoardData | null>;
  /**
   * Must be awaited before the code block processor is registered. Moves the boardData of an old
   * data.json and the old localStorage entries into the annotations folder, then indexes it.
   * `pluginData` is the raw loadData() result. Returns true when boardData was migrated and the
   * caller should rewrite data.json as { settings }. Never rejects; sources are only cleared after
   * all of their boards were stored, and existing files are never overwritten.
   */
  initialise(pluginData: unknown): Promise<boolean>;
  /** Flushes everything and rejects further saves. */
  destroy(): Promise<void>;
}

export interface BlockStoreOptions {
  readonly app: App;
  readonly debounceMs?: number;
  /** User-facing sentence; the caller shows a Notice. */
  readonly onError: (message: string) => void;
}

export interface StorageModule {
  /** Splits the code block source handed over by Obsidian. Never throws. */
  parseBlockSource(source: string): ParsedBlock;

  /**
   * Accepts anything and keeps only well-formed fields: on-board coordinates, integer plies >= -1,
   * finite sizes clamped to the ranges in constants.ts. Unknown fields and infoWidth are dropped.
   */
  sanitizeBoardData(raw: unknown): BoardData;

  /**
   * Canonical single-line JSON with a fixed key order, empty annotations and blank notes pruned and
   * backticks written as \u0060. Null when nothing worth storing remains; currentMove alone does not
   * count, flipped alone does. Equal data always gives equal text.
   */
  serializeBoardData(data: BoardData): string | null;

  /**
   * Pure core of saving. Finds the block and replaces its data line (json null removes it), keeping
   * the game text, fence, indentation, blockquote prefix and line endings byte for byte.
   * A match inside [lineStart, lineEnd] wins if it is unique, otherwise the occurrence-th match
   * in the note is used, and if that does not exist the only match. `changed` is false when the
   * existing data line is already equivalent after sanitising. An unreadable data line is not
   * replaced but kept below the new one.
   */
  replaceBlockData(
    noteText: string,
    target: Pick<BlockTarget, 'gameText' | 'occurrence'> & { readonly lineStart?: number; readonly lineEnd?: number },
    json: string | null,
  ): ReplaceResult;

  /**
   * Three-way merge: `local` where it differs from `base`, otherwise `remote`. Compares annotations
   * and notes move by move.
   */
  mergeBoardData(base: BoardData, local: BoardData, remote: BoardData): BoardData;

  /** Which occurrence of gameText the section holds; 0 when section is null or nothing matches. */
  findOccurrence(section: SectionRange | null, gameText: string): number;

  /** File name (without extension) used by earlier versions: chess-<hash>-<hash>[-n]. Must not change. */
  legacyBoardId(sourcePath: string, gameText: string, occurrence: number): string;

  createBlockStore(options: BlockStoreOptions): BlockStore;
}
