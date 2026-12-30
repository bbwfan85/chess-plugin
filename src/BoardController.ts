import { Platform } from 'obsidian';
import type { App } from 'obsidian';
import { createBoardView } from './board';
import type { BoardView, PointerKind } from './board/api';
import { clockAt, legalTargets, playMove, positionAt } from './chess';
import {
  BOARD_WIDTH, DEFAULT_MOVE_LIST_HEIGHT, DEFAULT_TOTAL_HEIGHT, MIN_INFO_WIDTH, MOVE_LIST_HEIGHT, NARROW_CLASS,
  NARROW_LAYOUT_WIDTH, NARROW_LAYOUT_WIDTH_MOBILE, START_PLY, TOTAL_HEIGHT,
} from './constants';
import type { AnalysisHandle, EngineService } from './engine/api';
import { createNotesEditor } from './notes';
import type { NotesEditor } from './notes/api';
import {
  createClocks, createEvalBar, createFenBox, createGameInfo, createHeader, createMoveList, createNavControls,
  createResizer, createStatusBanner, formatTitle,
} from './panels';
import type {
  Clocks, EvalBar, FenBox, HeaderPanel, MoveList, MoveMark, NavAction, NavControls, RevealMode, StatusBanner,
} from './panels/api';
import type { BoardEntry, BoardUi, SessionRegistry } from './session';
import { sameSquare, squareKey } from './squares';
import type { BlockStore } from './storage/api';
import type {
  Annotation, Arrow, BoardData, BoardSession, BoardSizes, ChessPluginSettings, Coords, EngineResult, GameModel,
  MoveSquares, PositionNode, PromotionRole, ViewComponent,
} from './types';

export interface BoardServices {
  readonly app: App;
  readonly settings: Readonly<ChessPluginSettings>;
  readonly store: BlockStore;
  readonly engine: EngineService;
  readonly sessions: SessionRegistry;
}

const NO_ANNOTATION: Annotation = { arrows: [], highlights: [] };
/** Added to the threshold for leaving the narrow layout, because a scroll bar may come and go with it. */
const LAYOUT_HYSTERESIS_PX = 20;
/** Width between the board section and the info section, see the grid in styles.css. */
const COLUMN_GAP_PX = 16;
/** A focus loss this short before the DOM moved was caused by the move. */
const FOCUS_LOSS_MS = 500;
/** Re-rendering the block takes it out of the document for a moment, which must not stop the engine. */
const HIDE_DELAY_MS = 250;

type WindowWithGlobals = Window & typeof globalThis;

/** Composes the components of one board and connects them to its session, the engine and the store. */
export class BoardController implements BoardUi {
  readonly el: HTMLElement;
  private readonly session: BoardSession;
  private readonly components: ViewComponent[] = [];
  private readonly banner: StatusBanner;
  private readonly engineBanner: StatusBanner;
  private readonly header: HeaderPanel;
  private readonly nav: NavControls | null = null;
  private readonly board: BoardView;
  private readonly clocks: Clocks | null = null;
  private readonly fenBox: FenBox;
  private readonly moveList: MoveList | null = null;
  private readonly notes: NotesEditor;
  private readonly layout: HTMLElement;
  private readonly boardSection: HTMLElement;
  private readonly boardContent: HTMLElement;
  private evalBar: EvalBar | null = null;

  /** Drawn on a position of the exploration line, which has no ply to save it under. */
  private explorationAnnotation: Annotation | null = null;
  /** Sizes while a resizer is being dragged. */
  private draftSizes: BoardSizes = {};
  private narrow = false;
  private width = 0;
  private touchUsed = false;

  private analysis: AnalysisHandle | null = null;
  /** The current position still lacks a final evaluation, for whatever reason. */
  private wantsAnalysis = false;
  /** Depth of the evaluation on display, 0 when there is none for the current position. */
  private shownDepth = 0;
  private visible = false;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private engineArrow: MoveSquares | null = null;
  private cancelArrowFrame: (() => void) | null = null;
  private readonly stopEngineListener: () => void;

  private stopObservers: (() => void) | null = null;
  /** Set while a pointer is down on the board. */
  private releasePointer: (() => void) | null = null;
  private readonly scrollPositions = new Map<Element, number>();
  private focused: HTMLElement | null = null;
  /** Gets the focus back once the moved DOM is in the document. */
  private refocus: HTMLElement | null = null;
  private focusLostAt: number | null = null;
  private destroyed = false;

  constructor(
    parent: HTMLElement,
    private readonly entry: BoardEntry,
    private readonly game: GameModel,
    private dataError: string | null,
    private readonly services: BoardServices,
  ) {
    this.session = entry.session;
    const { session } = this;
    this.el = parent.createDiv({ cls: 'chess-plugin-container', attr: { tabindex: '0' } });
    this.banner = this.own(createStatusBanner(this.el));

    this.layout = this.el.createDiv({ cls: 'chess-layout' });
    this.boardSection = this.layout.createDiv({ cls: 'chess-board-section' });
    this.header = this.own(
      createHeader(this.boardSection, {
        title: formatTitle(game.white, game.black),
        onFlip: () => this.flip(),
        onReset: () => this.leaveExploration(),
        onClearAnnotations: () => this.setAnnotation(null),
      }),
    );
    const total = game.plies.length;
    if (total > 0) {
      this.nav = this.own(createNavControls(this.boardSection, { onNavigate: (action) => this.navigate(action) }));
    }
    this.boardContent = this.boardSection.createDiv({ cls: 'chess-board-content' });
    this.board = this.own(
      createBoardView(this.boardContent, {
        flipped: this.flipped,
        animationDuration: services.settings.animationDuration,
        callbacks: {
          getLegalTargets: (from) => legalTargets(this.position, from),
          onMove: (from, to, promotion) => this.explore(from, to, promotion),
          onToggleHighlight: (square) => this.toggleHighlight(square),
          onToggleArrow: (arrow) => this.toggleArrow(arrow),
          onEmptySquareClick: (pointer) => this.onEmptySquareClick(pointer),
        },
      }),
    );
    if (game.startClock) {
      this.clocks = this.own(createClocks(this.boardSection, { white: game.white, black: game.black }));
    }

    this.own(
      createResizer(this.layout, {
        cls: 'chess-resizer chess-board-resizer',
        axis: 'x',
        range: BOARD_WIDTH,
        getSize: () => this.boardSection.offsetWidth,
        onResize: (size) => this.resize({ boardWidth: this.fitBoardWidth(size) }),
        onCommit: () => this.commitSizes(),
      }),
    );

    const infoSection = this.layout.createDiv({ cls: 'chess-info-section' });
    this.fenBox = this.own(createFenBox(infoSection));
    if (total > 0) {
      const moveList = this.own(
        createMoveList(infoSection, { game, onSelect: (ply) => this.goTo(ply, { reveal: 'nearest', animate: true }) }),
      );
      this.moveList = moveList;
      this.own(
        createResizer(infoSection, {
          cls: 'chess-moves-notes-resizer',
          axis: 'y',
          range: MOVE_LIST_HEIGHT,
          getSize: () => moveList.el.offsetHeight,
          onResize: (moveListHeight) => this.resize({ moveListHeight }),
          onCommit: () => this.commitSizes(),
        }),
      );
    }
    this.notes = this.own(
      createNotesEditor(infoSection, {
        onOpenLink: (target, newLeaf) =>
          void services.app.workspace.openLinkText(target, this.entry.sourcePath, newLeaf),
        onEditStateChange: (state) => {
          session.notesEdit = state;
        },
        onCommit: (ply, text) => this.saveNote(ply, text),
      }),
    );

    if (Object.keys(game.tags).length > 0) {
      this.own(createGameInfo(this.layout.createDiv({ cls: 'chess-board-info-section' }), game.tags));
    }
    this.engineBanner = this.own(createStatusBanner(this.el));
    this.engineBanner.el.classList.add('chess-engine-status');
    this.own(
      createResizer(this.el, {
        cls: 'chess-height-resizer',
        axis: 'y',
        range: TOTAL_HEIGHT,
        getSize: () => this.el.offsetHeight,
        onResize: (totalHeight) => this.resize({ totalHeight }),
        onCommit: () => this.commitSizes(),
      }),
    );

    this.listen();
    this.stopEngineListener = services.engine.onStateChange((state) => {
      if (state.status === 'ready') this.resumeAnalysisSoon();
    });

    this.syncEvalBar();
    this.updateBanner();
    this.applySizes();
    this.moveList?.setScrollTop(session.moveListScrollTop);
    this.updateMarks(Object.keys({ ...session.data.annotations, ...session.data.notes }));
    this.showPosition({ animate: false, reveal: session.moveListScrollTop > 0 ? 'none' : 'nearest' });
    if (session.notesEdit) this.notes.resume(session.notesEdit);
    this.observe();
  }

  // Lifecycle

  attach(parent: HTMLElement, dataError: string | null): void {
    this.refocus = this.focusToRestore();
    // The picker listens to the document it was opened in.
    if (parent.ownerDocument === this.el.ownerDocument) this.board.cancelGesture();
    else this.board.cancelInteraction();
    this.releasePointer?.();
    this.stopObservers?.();
    this.width = 0;
    parent.appendChild(this.el);
    this.dataError = dataError;
    this.updateBanner();
    this.observe();
    // Otherwise the observer calls it before the block is painted for the first time.
    if (this.el.isConnected) this.updateLayout(this.el.offsetWidth);
  }

  pause(): void {
    this.rememberScroll();
    this.releasePointer?.();
    this.stopObservers?.();
    this.board.cancelGesture();
    this.setVisible(false);
  }

  dataReplaced(): void {
    const { session } = this;
    this.board.setFlipped(this.flipped);
    this.evalBar?.setFlipped(this.flipped);
    this.applySizes();
    this.updateMarks(null);
    this.showAnnotation();
    this.notes.show(session.ply, session.data.notes?.[session.ply] ?? '');
  }

  settingsChanged(): void {
    this.board.setAnimationDuration(this.services.settings.animationDuration);
    this.board.setFlipped(this.flipped);
    this.syncEvalBar();
    this.applySizes();
    this.requestAnalysis();
  }

  isBusy(): boolean {
    return this.releasePointer !== null || this.isTyping();
  }

  commitEdits(): void {
    this.notes.commit();
  }

  saveDraft(): void {
    const draft = this.notes.getEditState();
    if (!draft || draft.text === (this.session.data.notes?.[draft.ply] ?? '')) return;
    this.saveNote(draft.ply, draft.text);
    // Otherwise going back to the original text would not count as a change.
    this.notes.show(draft.ply, draft.text);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.rememberScroll();
    this.releasePointer?.();
    this.stopObservers?.();
    this.cancelHide();
    this.stopEngineListener();
    this.analysis?.cancel();
    this.cancelArrowFrame?.();
    for (const component of this.components.reverse()) component.destroy();
    this.el.remove();
  }

  private own<T extends ViewComponent>(component: T): T {
    this.components.push(component);
    return component;
  }

  // Position

  private get position(): PositionNode {
    const { exploration, ply } = this.session;
    return exploration ? exploration.plies[exploration.plies.length - 1] : positionAt(this.game, ply);
  }

  private get flipped(): boolean {
    return this.session.data.flipped ?? this.services.settings.defaultFlipped;
  }

  private navigate(action: NavAction): void {
    const { ply } = this.session;
    if (action === 'first') this.goTo(START_PLY, { reveal: 'edge', animate: false });
    else if (action === 'last') this.goTo(this.game.plies.length - 1, { reveal: 'edge', animate: false });
    else this.goTo(ply + (action === 'next' ? 1 : -1), { reveal: 'nearest', animate: true });
  }

  /** Leaves the exploration line, even when `ply` is the current one. */
  private goTo(ply: number, options: { readonly reveal: RevealMode; readonly animate: boolean }): void {
    const { session } = this;
    if (ply < START_PLY || ply >= this.game.plies.length) return;
    if (ply === session.ply && !session.exploration) return;
    const animate = options.animate && !session.exploration;
    session.ply = ply;
    session.exploration = null;
    this.explorationAnnotation = null;
    this.showPosition({ animate, reveal: options.reveal });
  }

  private leaveExploration(): void {
    this.goTo(this.session.ply, { reveal: 'none', animate: false });
  }

  private explore(from: Coords, to: Coords, promotion: PromotionRole | null): void {
    const { session } = this;
    const plies = session.exploration?.plies ?? [];
    const move = playMove(this.position, from, to, session.ply + plies.length + 1, promotion ?? undefined);
    if (!move) return;
    session.exploration = { basePly: session.ply, plies: [...plies, move] };
    this.explorationAnnotation = null;
    this.showPosition({ animate: false, reveal: 'none' });
  }

  private showPosition({ animate, reveal }: { readonly animate: boolean; readonly reveal: RevealMode }): void {
    const { session, position } = this;
    // First, because it may commit an open edit of the previous move.
    this.notes.show(session.ply, session.data.notes?.[session.ply] ?? '');
    this.board.setPosition(position, { animate });
    this.showAnnotation();
    this.nav?.update({ ply: session.ply, total: this.game.plies.length });
    this.moveList?.setActive(session.ply, reveal);
    const clock = clockAt(this.game, session.ply);
    if (clock) this.clocks?.update({ clock, turn: position.turn });
    this.fenBox.update(position.fen);
    this.requestAnalysis();
  }

  private flip(): void {
    const flipped = !this.flipped;
    this.board.setFlipped(flipped);
    this.evalBar?.setFlipped(flipped);
    this.save({ ...this.session.data, flipped });
  }

  // Annotations and notes

  private get annotation(): Annotation | null {
    const { exploration, data, ply } = this.session;
    return exploration ? this.explorationAnnotation : data.annotations?.[ply] ?? null;
  }

  private showAnnotation(): void {
    const { annotation } = this;
    this.board.setAnnotation(annotation);
    this.updateHeader();
  }

  private updateHeader(): void {
    this.header.update({
      showClear: this.annotation !== null && (Platform.isMobile || this.touchUsed),
      exploring: this.session.exploration !== null,
    });
  }

  private toggleHighlight(square: Coords): void {
    const { arrows, highlights } = this.annotation ?? NO_ANNOTATION;
    const key = squareKey(square);
    const rest = highlights.filter((other) => other !== key);
    this.setAnnotation({ arrows, highlights: rest.length < highlights.length ? rest : [...highlights, key] });
  }

  private toggleArrow({ from, to }: Arrow): void {
    const { arrows, highlights } = this.annotation ?? NO_ANNOTATION;
    const rest = arrows.filter((other) => !sameSquare(other.from, from) || !sameSquare(other.to, to));
    this.setAnnotation({ arrows: rest.length < arrows.length ? rest : [...arrows, { from, to }], highlights });
  }

  private onEmptySquareClick(pointer: PointerKind): void {
    // A finger often lands on an empty square by accident; there the "Clear" button is used.
    if (pointer === 'mouse' && this.annotation) this.setAnnotation(null);
  }

  private setAnnotation(value: Annotation | null): void {
    const { session } = this;
    const annotation = value && (value.arrows.length > 0 || value.highlights.length > 0) ? value : null;
    if (session.exploration) {
      this.explorationAnnotation = annotation;
      this.showAnnotation();
      return;
    }
    const annotations: Record<number, Annotation> = { ...session.data.annotations };
    if (annotation) annotations[session.ply] = annotation;
    else delete annotations[session.ply];
    this.save({ ...session.data, annotations });
    this.showAnnotation();
    this.updateMarks([String(session.ply)]);
  }

  private saveNote(ply: number, text: string): void {
    const { session } = this;
    const notes: Record<number, string> = { ...session.data.notes };
    if (text.trim()) notes[ply] = text;
    else delete notes[ply];
    this.save({ ...session.data, notes });
    this.updateMarks([String(ply)]);
  }

  private save(data: BoardData): void {
    this.services.sessions.update(this.entry, data);
  }

  /** Dots in the move list for the given plies, or for all of them. */
  private updateMarks(plies: readonly string[] | null): void {
    const { moveList, session, game } = this;
    if (!moveList) return;
    const { annotations, notes } = session.data;
    const markOf = (ply: number): MoveMark => (notes?.[ply]?.trim() ? 'notes' : annotations?.[ply] ? 'annotations' : null);
    if (plies) {
      for (const ply of plies) moveList.setMark(Number(ply), markOf(Number(ply)));
    } else {
      for (let ply = START_PLY; ply < game.plies.length; ply++) moveList.setMark(ply, markOf(ply));
    }
  }

  // Engine

  private syncEvalBar(): void {
    if (!this.services.settings.enableEngine) {
      this.evalBar?.destroy();
      this.evalBar = null;
      this.engineBanner.update(null);
      return;
    }
    if (!this.evalBar) {
      this.evalBar = createEvalBar(this.boardContent);
      this.boardContent.prepend(this.evalBar.el);
    }
    this.evalBar.setFlipped(this.flipped);
  }

  /**
   * Shows what is known about the position and asks the engine for the rest. When `resuming` an
   * interrupted search of the same position, its last evaluation stays until there is a better one.
   */
  private requestAnalysis(resuming = false): void {
    const { settings, engine } = this.services;
    const previous = this.analysis;
    this.analysis = null;
    this.wantsAnalysis = false;
    if (!this.evalBar) {
      previous?.cancel();
      this.showEngineArrow(null);
      return;
    }

    const { position } = this;
    const request = { position, depth: settings.engineDepth };
    if (position.status === 'illegal') {
      previous?.cancel();
      this.showEngineArrow(null);
      this.evalBar.update({ kind: 'error', message: 'This position cannot be analysed.' });
      return;
    }
    const known = engine.lookup(request);
    if (known) {
      previous?.cancel();
      this.showResult(known);
      return;
    }

    if (!resuming || this.shownDepth === 0) {
      this.shownDepth = 0;
      this.showEngineArrow(null);
      this.evalBar.update({ kind: 'pending' });
    }
    this.wantsAnalysis = true;
    if (this.visible) {
      this.analysis = engine.analyse(request, {
        onResult: (result) => {
          this.engineBanner.update(null);
          if (result.final || result.depth >= this.shownDepth) this.showResult(result);
        },
        onEnd: (reason) => {
          this.analysis = null;
          if (reason === 'superseded') return;
          this.wantsAnalysis = false;
          if (reason === 'error') this.showEngineError(engine.state.message ?? 'The chess engine failed.');
        },
      });
    }
    previous?.cancel();
  }

  private showResult({ score, depth, bestMove }: EngineResult): void {
    this.shownDepth = depth;
    this.evalBar?.update({ kind: 'score', score, depth });
    this.scheduleEngineArrow(bestMove);
  }

  private showEngineError(message: string): void {
    this.evalBar?.update({ kind: 'error', message });
    this.engineBanner.update({ level: 'warning', message });
  }

  /** Continues after another board had the engine. */
  private resumeAnalysis(): void {
    if (this.wantsAnalysis && !this.analysis && this.visible) this.requestAnalysis(true);
  }

  private resumeAnalysisSoon(): void {
    if (!this.wantsAnalysis || this.analysis) return;
    // The engine also turns ready for a moment while another board moves on to its next request.
    void Promise.resolve().then(() => {
      if (!this.destroyed && this.services.engine.state.status === 'ready') this.resumeAnalysis();
    });
  }

  private setVisible(visible: boolean): void {
    this.cancelHide();
    if (visible === this.visible) return;
    if (visible) {
      this.visible = true;
      this.resumeAnalysis();
      return;
    }
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      this.visible = false;
      this.analysis?.cancel();
      this.analysis = null;
    }, HIDE_DELAY_MS);
  }

  private cancelHide(): void {
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.hideTimer = null;
  }

  /** The engine reports many lines per frame at low depth. */
  private scheduleEngineArrow(move: MoveSquares | null): void {
    this.engineArrow = move;
    if (this.cancelArrowFrame) return;
    const view = this.el.ownerDocument.defaultView;
    if (!view) {
      this.board.setEngineMove(move);
      return;
    }
    const frame = view.requestAnimationFrame(() => {
      this.cancelArrowFrame = null;
      this.board.setEngineMove(this.engineArrow);
    });
    this.cancelArrowFrame = () => view.cancelAnimationFrame(frame);
  }

  private showEngineArrow(move: MoveSquares | null): void {
    this.cancelArrowFrame?.();
    this.cancelArrowFrame = null;
    this.engineArrow = move;
    this.board.setEngineMove(move);
  }

  private updateBanner(): void {
    const message = [this.dataError, this.game.warning].filter(Boolean).join(' ');
    this.banner.update(message ? { level: 'warning', message } : null);
  }

  // Layout

  private get sizes(): BoardSizes {
    return { ...this.session.data.sizes, ...this.draftSizes };
  }

  private resize(sizes: BoardSizes): void {
    this.draftSizes = { ...this.draftSizes, ...sizes };
    this.applySizes();
  }

  private commitSizes(): void {
    const { sizes } = this;
    this.draftSizes = {};
    this.save({ ...this.session.data, sizes });
  }

  /** Limits the board section to what leaves room for the info section. */
  private fitBoardWidth(wanted: number): number {
    const available = this.layout.clientWidth;
    if (available === 0) return wanted;
    return Math.max(BOARD_WIDTH.min, Math.min(wanted, available - COLUMN_GAP_PX - MIN_INFO_WIDTH));
  }

  private applySizes(): void {
    const { sizes, narrow } = this;
    const boardWidth = this.fitBoardWidth(sizes.boardWidth ?? this.services.settings.defaultBoardSize);
    this.layout.style.setProperty('--chess-board-width', `${boardWidth}px`);
    // Until the user picks a height, the block grows with the board so that nothing below it is cut off.
    const autoHeight = !narrow && sizes.totalHeight === undefined;
    this.el.classList.toggle('chess-auto-height', autoHeight);
    this.el.style.minHeight = autoHeight ? `${DEFAULT_TOTAL_HEIGHT}px` : '';
    this.el.style.height = narrow || autoHeight ? '' : `${sizes.totalHeight}px`;
    this.moveList?.setHeight(narrow ? null : sizes.moveListHeight ?? DEFAULT_MOVE_LIST_HEIGHT);
  }

  private updateLayout(width: number): void {
    if (width === this.width) return;
    const appeared = this.width === 0;
    this.width = width;
    if (width === 0) return;
    const threshold = Platform.isMobile ? NARROW_LAYOUT_WIDTH_MOBILE : NARROW_LAYOUT_WIDTH;
    this.narrow = width < (this.narrow ? threshold + LAYOUT_HYSTERESIS_PX : threshold);
    this.el.classList.toggle(NARROW_CLASS, this.narrow);
    this.applySizes();
    if (appeared) {
      this.services.sessions.noteHost(this.entry);
      this.restoreAfterInsertion();
    }
  }

  /** Observers belong to a window, so they are renewed whenever the board moves. */
  private observe(): void {
    const view = (this.el.ownerDocument.defaultView ?? window) as WindowWithGlobals;
    const resize = new view.ResizeObserver((entries) => {
      const last = entries[entries.length - 1];
      // Includes the padding, like offsetWidth.
      this.updateLayout((last.target as HTMLElement).offsetWidth);
    });
    resize.observe(this.el);
    const intersection = new view.IntersectionObserver((entries) => {
      this.setVisible(entries[entries.length - 1].isIntersecting);
    });
    intersection.observe(this.el);
    this.stopObservers = () => {
      resize.disconnect();
      intersection.disconnect();
      this.stopObservers = null;
    };
  }

  // Input

  private listen(): void {
    const { el } = this;
    el.addEventListener('keydown', (event) => this.onKeyDown(event));
    el.addEventListener(
      'pointerdown',
      (event) => {
        if (event.pointerType !== 'mouse' && !this.touchUsed) {
          this.touchUsed = true;
          this.updateHeader();
        }
        this.holdPointer();
        this.resumeAnalysis();
      },
      { capture: true, passive: true },
    );
    // Scroll positions are lost when an element leaves the document.
    el.addEventListener(
      'scroll',
      (event) => {
        const target = event.target as Element;
        if (target.clientHeight > 0) this.scrollPositions.set(target, target.scrollTop);
      },
      { capture: true, passive: true },
    );
    el.addEventListener('focusin', (event) => {
      this.focused = event.target as HTMLElement;
      this.focusLostAt = null;
    });
    el.addEventListener('focusout', (event) => {
      if (event.relatedTarget) this.focused = null;
      else this.focusLostAt = Date.now();
    });
  }

  /** Saving replaces the block, which would end a drag, so a pending save waits until the pointer is released. */
  private holdPointer(): void {
    this.releasePointer?.();
    const doc = this.el.ownerDocument;
    const release = (): void => {
      doc.removeEventListener('pointerup', release, true);
      doc.removeEventListener('pointercancel', release, true);
      this.releasePointer = null;
      // The click that follows still needs the elements to stay where they are.
      this.services.sessions.postponeSave(this.entry);
    };
    doc.addEventListener('pointerup', release, true);
    doc.addEventListener('pointercancel', release, true);
    this.releasePointer = release;
  }

  /** Moving a focused textarea aborts the composition of a word, which phone keyboards do all the time. */
  private isTyping(): boolean {
    const doc = this.el.ownerDocument;
    return this.notes.isEditing && doc.hasFocus() && this.notes.el.contains(doc.activeElement);
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if ((event.target as Element).closest('input, textarea, [contenteditable="true"]') !== null) return;
    if (!this.handleKey(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
  }

  private handleKey(key: string): boolean {
    switch (key) {
      case 'ArrowLeft':
        this.navigate('previous');
        return true;
      case 'ArrowRight':
        this.navigate('next');
        return true;
      case 'Home':
        this.navigate('first');
        return true;
      case 'End':
        this.navigate('last');
        return true;
      case 'f':
      case 'F':
        this.flip();
        return true;
      default:
        return false;
    }
  }

  // State that the browser drops when elements move

  private rememberScroll(): void {
    if (this.moveList) this.session.moveListScrollTop = this.moveList.getScrollTop();
  }

  private restoreAfterInsertion(): void {
    for (const [target, top] of this.scrollPositions) {
      if (!this.el.contains(target)) this.scrollPositions.delete(target);
      else if (target.matches('.chess-moves')) this.moveList?.setScrollTop(top);
      else target.scrollTop = top;
    }
    if (this.session.notesEdit) this.notes.resume(this.session.notesEdit);
    const doc = this.el.ownerDocument;
    if (doc.activeElement === doc.body) this.refocus?.focus({ preventScroll: true });
    this.refocus = null;
  }

  /** The element that had the focus until the old block was removed; the notes editor restores its own. */
  private focusToRestore(): HTMLElement | null {
    const { focused, focusLostAt } = this;
    if (!focused || focused.matches('textarea')) return null;
    const lostByMove = focusLostAt === null || Date.now() - focusLostAt < FOCUS_LOSS_MS;
    return lostByMove ? focused : null;
  }
}
