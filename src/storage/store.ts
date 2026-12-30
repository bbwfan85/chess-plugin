import { TFile } from 'obsidian';
import type { App } from 'obsidian';
import { PLUGIN_ID, SAVE_DEBOUNCE_MS } from '../constants';
import type { BoardData } from '../types';
import type { BlockStore, BlockStoreOptions, BlockTarget, SaveOutcome, SaveRequest, SectionRange } from './api';
import { occurrenceInSection, relocateSection, replaceBlockData } from './blockText';
import { serializeBoardData } from './data';
import { legacyBoardId, migrateLocalStorage, migratePluginData } from './legacy';
import { SidecarFolder } from './sidecar';

interface QueuedSave {
  readonly request: SaveRequest;
  readonly file: TFile | null;
  timer: ReturnType<typeof setTimeout>;
}

interface SaveJob {
  readonly request: SaveRequest;
  readonly file: TFile | null;
  readonly data: BoardData;
  readonly section: SectionRange | null;
}

export function createBlockStore(options: BlockStoreOptions): BlockStore {
  return new NoteBlockStore(options);
}

class NoteBlockStore implements BlockStore {
  private readonly app: App;
  private readonly debounceMs: number;
  private readonly onError: (message: string) => void;
  private readonly sidecars: SidecarFolder;
  private readonly queued = new Map<string, QueuedSave>();
  private readonly running = new Set<{ readonly key: string; readonly done: Promise<void> }>();
  /** Last save per note, so that saves of one note never overlap. */
  private readonly tails = new Map<TFile | string, Promise<void>>();
  /**
   * Notes by the path they were rendered with. Obsidian keeps the TFile across a rename, while a
   * block that is not re-rendered goes on reporting its old path.
   */
  private readonly filesByPath = new Map<string, TFile>();
  private destroyed = false;

  constructor({ app, debounceMs = SAVE_DEBOUNCE_MS, onError }: BlockStoreOptions) {
    this.app = app;
    this.debounceMs = debounceMs;
    this.onError = onError;
    this.sidecars = new SidecarFolder(
      app.vault.adapter,
      `${app.vault.configDir}/plugins/${PLUGIN_ID}/annotations`,
    );
  }

  async initialise(pluginData: unknown): Promise<boolean> {
    try {
      // Without the index, existing files could be overwritten, so a failure here stops the migration.
      await this.sidecars.index();
    } catch (error) {
      console.error('Chess analysis: could not read the annotations folder', error);
      return false;
    }
    let migrated = false;
    try {
      migrated = await migratePluginData(pluginData, this.sidecars);
    } catch (error) {
      console.error('Chess analysis: could not migrate boards from data.json', error);
    }
    try {
      await migrateLocalStorage(this.app, this.sidecars);
    } catch (error) {
      console.error('Chess analysis: could not migrate boards from local storage', error);
    }
    return migrated;
  }

  hasSidecar(target: BlockTarget): boolean {
    this.resolveFile(target.sourcePath);
    return this.sidecars.has(sidecarId(target));
  }

  async loadSidecar(target: BlockTarget): Promise<BoardData | null> {
    if (!this.hasSidecar(target)) return null;
    try {
      return await this.sidecars.read(sidecarId(target));
    } catch (error) {
      console.error('Chess analysis: could not read board data', error);
      this.onError('The saved annotations and notes of a chess board could not be read.');
      return null;
    }
  }

  queueSave(key: string, request: SaveRequest): void {
    if (this.destroyed) return;
    const previous = this.queued.get(key);
    if (previous) clearTimeout(previous.timer);
    this.queued.set(key, {
      request,
      file: this.resolveFile(request.target.sourcePath) ?? previous?.file ?? null,
      timer: this.startTimer(key),
    });
  }

  private startTimer(key: string): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const queued = this.queued.get(key);
      if (queued?.request.isHeld?.()) queued.timer = this.startTimer(key);
      else this.start(key);
    }, this.debounceMs);
  }

  hasPending(key?: string): boolean {
    if (key === undefined) return this.queued.size > 0 || this.running.size > 0;
    return this.queued.has(key) || [...this.running].some((save) => save.key === key);
  }

  async flush(key?: string): Promise<void> {
    for (const queuedKey of [...this.queued.keys()]) {
      if (key === undefined || queuedKey === key) this.start(queuedKey);
    }
    const saves = [...this.running].filter((save) => key === undefined || save.key === key);
    await Promise.all(saves.map((save) => save.done));
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    await this.flush();
    this.filesByPath.clear();
  }

  /** Takes the snapshot synchronously: after a flush on unload the element is gone. */
  private start(key: string): void {
    const queued = this.queued.get(key);
    if (!queued) return;
    clearTimeout(queued.timer);
    this.queued.delete(key);
    const { request, file } = queued;

    let job: SaveJob;
    try {
      job = { request, file, data: request.getData(), section: request.target.getSection() };
    } catch (error) {
      this.reportFailure(error);
      return;
    }

    const noteKey = file ?? request.target.sourcePath;
    const previous = this.tails.get(noteKey) ?? Promise.resolve();
    const done = previous.then(() => this.save(job)).then(() => {
      this.running.delete(entry);
      if (this.tails.get(noteKey) === done) this.tails.delete(noteKey);
    });
    const entry = { key, done };
    this.running.add(entry);
    this.tails.set(noteKey, done);
  }

  /** Never rejects. */
  private async save(job: SaveJob): Promise<SaveOutcome> {
    try {
      const outcome = await this.saveToNote(job);
      if (outcome) {
        await this.retireSidecar(job);
        return outcome;
      }
      await this.sidecars.write(this.currentSidecarId(job), job.data);
      return 'sidecar';
    } catch (error) {
      this.reportFailure(error);
      return 'failed';
    }
  }

  /** Null when the block is not in a note that can be edited. */
  private async saveToNote({ request, file, data, section }: SaveJob): Promise<SaveOutcome | null> {
    const { vault } = this.app;
    if (!file || file.extension !== 'md' || vault.getAbstractFileByPath(file.path) !== file) return null;
    const { gameText } = request.target;
    const json = serializeBoardData(data);
    const occurrence = (section && occurrenceInSection(section, gameText)) ?? request.target.occurrence;
    const replace = (text: string) => {
      const lines = section && relocateSection(section, text);
      return replaceBlockData(text, { gameText, occurrence, ...lines }, json);
    };

    // process() may touch the file even when the text stays the same, so check first.
    const current = replace(await vault.read(file));
    if (!current.found) return null;
    if (!current.changed) {
      request.onBeforeWrite(json);
      return 'unchanged';
    }

    let outcome: SaveOutcome | null = null;
    await vault.process(file, (text) => {
      const result = replace(text);
      if (!result.found) return text;
      request.onBeforeWrite(json);
      outcome = result.changed ? 'written' : 'unchanged';
      return result.text;
    });
    return outcome;
  }

  /** The note is already saved at this point, so a failure is not reported to the user. */
  private async retireSidecar(job: SaveJob): Promise<void> {
    try {
      await this.sidecars.retire(this.currentSidecarId(job));
    } catch (error) {
      console.error('Chess analysis: could not retire old board data', error);
    }
  }

  private currentSidecarId({ request, file }: SaveJob): string {
    const { target } = request;
    const id = sidecarId(target);
    if (this.sidecars.has(id) || !file) return id;
    const wasRenamed = this.app.vault.getAbstractFileByPath(target.sourcePath) !== file && file.path !== `${target.sourcePath}.md`;
    return wasRenamed ? sidecarId({ ...target, sourcePath: file.path }) : id;
  }

  private resolveFile(sourcePath: string): TFile | null {
    if (!sourcePath) return null;
    const { vault } = this.app;
    const file = vault.getAbstractFileByPath(sourcePath) ?? vault.getAbstractFileByPath(`${sourcePath}.md`);
    if (file instanceof TFile) {
      this.filesByPath.set(sourcePath, file);
      return file;
    }
    return this.filesByPath.get(sourcePath) ?? null;
  }

  private reportFailure(error: unknown): void {
    console.error('Chess analysis: could not save board data', error);
    this.onError('Your changes to a chess board could not be saved.');
  }
}

function sidecarId({ sourcePath, gameText, occurrence }: BlockTarget): string {
  return legacyBoardId(sourcePath, gameText, occurrence);
}
