import { MarkdownRenderChild } from 'obsidian';
import type { MarkdownPostProcessorContext } from 'obsidian';
import { BoardController } from './BoardController';
import type { BoardServices } from './BoardController';
import { parseGame } from './chess';
import { START_PLY } from './constants';
import { createStatusBanner } from './panels';
import { blockKeyOf, hostOf } from './session';
import type { BlockHandle, BoardEntry } from './session';
import { findOccurrence, parseBlockSource, serializeBoardData } from './storage';
import type { BlockTarget, ParsedBlock, SectionRange } from './storage/api';
import type { BoardData } from './types';

/** How long to wait for Obsidian to insert this block, or to remove the one it replaces. */
const TAKEOVER_FRAMES = 12;

/**
 * One rendered code block. The board itself lives in a BoardEntry, because Obsidian renders the
 * block anew whenever the note changes; this class finds the entry and shows its DOM.
 */
export class ChessBlock extends MarkdownRenderChild implements BlockHandle {
  readonly sourcePath: string;
  readonly occurrence: number;
  private readonly parsed: ParsedBlock;
  private readonly blockKey: string;
  private entry: BoardEntry | null = null;
  private unloaded = false;
  private stopWaiting: (() => void) | null = null;

  constructor(
    containerEl: HTMLElement,
    source: string,
    private readonly context: MarkdownPostProcessorContext,
    private readonly services: BoardServices,
  ) {
    super(containerEl);
    this.parsed = parseBlockSource(source);
    this.sourcePath = context.sourcePath;
    this.occurrence = findOccurrence(this.readSection(), this.parsed.gameText);
    this.blockKey = blockKeyOf(this.sourcePath, this.parsed.gameText, this.occurrence);
  }

  override onload(): void {
    this.findBoard();
  }

  private findBoard(): void {
    const known = this.services.sessions.find(this.blockKey);
    if (known.length === 0) this.openNew();
    else if (known.length === 1 && !known[0].block) this.open(known[0]);
    else this.waitForTakeover(known);
  }

  override onunload(): void {
    this.unloaded = true;
    this.stopWaiting?.();
    if (this.entry) this.services.sessions.release(this.entry, this);
    this.entry = null;
  }

  /** If this block, which was out of the document, comes back after all, it needs a board again. */
  boardTaken(): void {
    this.entry = null;
    if (this.unloaded) return;
    const { containerEl } = this;
    const view = (containerEl.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
    const observer = new view.ResizeObserver(() => {
      if (!containerEl.isConnected) return;
      this.stopWaiting?.();
      this.findBoard();
    });
    this.stopWaiting = () => {
      observer.disconnect();
      this.stopWaiting = null;
    };
    observer.observe(containerEl);
  }

  getSection(): SectionRange | null {
    return this.containerEl.isConnected ? this.readSection() : null;
  }

  private readSection(): SectionRange | null {
    return this.context.getSectionInfo(this.containerEl);
  }

  /**
   * Another block still shows this board. Either Obsidian is about to remove it in favour of this
   * one, or the note is open in a second pane. That can only be decided once this block is in the
   * document. In the editor this happens before the next paint, so nothing flickers.
   */
  private waitForTakeover(known: readonly BoardEntry[]): void {
    const { containerEl } = this;
    const height = Math.max(...known.map(({ ui }) => ui?.el.offsetHeight ?? 0));
    if (height > 0) containerEl.style.minHeight = `${height}px`;

    const view = containerEl.ownerDocument.defaultView ?? window;
    let frame = 0;
    let framesLeft = TAKEOVER_FRAMES;
    const stopListening = this.services.sessions.onRelease(() => decide());
    this.stopWaiting = () => {
      stopListening();
      view.cancelAnimationFrame(frame);
      containerEl.style.minHeight = '';
      this.stopWaiting = null;
    };
    const decide = (): void => {
      if (!this.stopWaiting) return;
      const choice = this.chooseEntry(framesLeft === 0);
      if (choice === 'wait') return;
      this.stopWaiting();
      if (choice) this.open(choice);
      else this.openNew();
    };
    const countDown = (): void => {
      framesLeft--;
      decide();
      if (this.stopWaiting) frame = view.requestAnimationFrame(countDown);
    };
    frame = view.requestAnimationFrame(countDown);
    void Promise.resolve().then(decide);
  }

  /** The board to take over, null for a new one. */
  private chooseEntry(lastChance: boolean): BoardEntry | null | 'wait' {
    const known = this.services.sessions.find(this.blockKey);
    const host = hostOf(this.containerEl);
    if (host) {
      const own = known.filter((entry) => entry.host === host);
      const free = own.find((entry) => !entry.block?.containerEl.isConnected);
      if (free) return free;
      if (own.length > 0) return lastChance ? null : 'wait';
      // Reading view detaches blocks that are scrolled away but shows them again later, so the board
      // of a block that is still loaded belongs to the other view even if it is not in the document.
      return known.find((entry) => !entry.block && !entry.host?.isConnected) ?? null;
    }
    if (known.length === 1 && !known[0].block) return known[0];
    if (!lastChance) return 'wait';
    return known.find((entry) => !entry.block) ?? null;
  }

  private open(entry: BoardEntry): void {
    const { data, dataError } = this.parsed;
    // Unreadable data in the note is reported, but it must not wipe a board that is still open.
    if (!dataError) this.services.sessions.reconcile(entry, data, serializeBoardData(data));
    if (entry.ui) {
      this.entry = entry;
      this.services.sessions.bind(entry, this);
      entry.ui.attach(this.containerEl, dataError);
      return;
    }
    this.show(() => entry);
  }

  private openNew(): void {
    const { data, dataError, gameText } = this.parsed;
    const json = serializeBoardData(data);
    const { sessions, store } = this.services;

    const create = (content: BoardData): void => {
      // Opening the note in another pane, or switching its mode, continues at the same move.
      const host = hostOf(this.containerEl);
      const twin = sessions.find(this.blockKey).find((entry) => entry.host !== host);
      this.show((plyCount) =>
        sessions.create(this, gameText, {
          data: content,
          json,
          ply: Math.min(content.currentMove ?? START_PLY, plyCount - 1),
          twin,
        }),
      );
    };

    const target: BlockTarget = {
      sourcePath: this.sourcePath,
      gameText,
      occurrence: this.occurrence,
      getSection: () => this.getSection(),
    };
    // Asked for every board, because the store also remembers the note's file for later saves.
    const hasSidecar = store.hasSidecar(target);
    if (!hasSidecar || json !== null || dataError) {
      create(data);
      return;
    }
    void store.loadSidecar(target).then((stored) => {
      if (!this.unloaded) create(stored ?? data);
    });
  }

  private show(getEntry: (plyCount: number) => BoardEntry): void {
    const result = parseGame(this.parsed.gameText);
    if (!result.ok) {
      this.showError(result.error);
      return;
    }
    const { game } = result;
    const entry = getEntry(game.plies.length);
    this.entry = entry;
    this.services.sessions.bind(entry, this);
    entry.ui = new BoardController(this.containerEl, entry, game, this.parsed.dataError, this.services);
  }

  private showError(message: string): void {
    const container = this.containerEl.createDiv({ cls: 'chess-plugin-container chess-block-invalid' });
    createStatusBanner(container).update({ level: 'error', message });
    if (this.parsed.gameText) container.createEl('pre', { cls: 'chess-block-source', text: this.parsed.gameText });
  }
}
