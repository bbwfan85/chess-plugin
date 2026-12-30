import type { DataAdapter } from 'obsidian';
import type { BoardData } from '../types';
import { sanitizeBoardData, serializeBoardData } from './data';

const EXTENSION = '.json';
const RETIRED_EXTENSION = '.json.migrated';

/** The annotations folder of earlier versions: one JSON file per board, outside the notes. */
export class SidecarFolder {
  private readonly active = new Set<string>();
  private readonly retired = new Set<string>();

  constructor(private readonly adapter: DataAdapter, private readonly folder: string) {}

  /** Reads the directory once so that has() can answer synchronously. */
  async index(): Promise<void> {
    if (!(await this.adapter.exists(this.folder))) return;
    const { files } = await this.adapter.list(this.folder);
    for (const file of files) {
      const name = file.slice(file.lastIndexOf('/') + 1);
      if (name.endsWith(RETIRED_EXTENSION)) this.retired.add(name.slice(0, -RETIRED_EXTENSION.length));
      else if (name.endsWith(EXTENSION)) this.active.add(name.slice(0, -EXTENSION.length));
    }
  }

  has(id: string): boolean {
    return this.active.has(id);
  }

  /** Also true for boards whose data has since moved into the note. */
  isKnown(id: string): boolean {
    return this.active.has(id) || this.retired.has(id);
  }

  async read(id: string): Promise<BoardData> {
    return sanitizeBoardData(JSON.parse(await this.adapter.read(this.path(id, EXTENSION))));
  }

  /** Stores the data; removes the file when there is nothing worth storing. */
  async write(id: string, data: BoardData): Promise<void> {
    const json = serializeBoardData(data);
    if (json === null) {
      if (this.active.has(id)) await this.adapter.remove(this.path(id, EXTENSION));
      this.active.delete(id);
      return;
    }
    if (!(await this.adapter.exists(this.folder))) await this.adapter.mkdir(this.folder);
    await this.adapter.write(this.path(id, EXTENSION), json);
    this.active.add(id);
  }

  /**
   * Called once the note itself holds the current state. Otherwise the old data would come back
   * when the user clears the board. Renamed instead of deleted, so nothing is lost for good.
   */
  async retire(id: string): Promise<void> {
    if (!this.active.delete(id)) return;
    const target = this.path(id, RETIRED_EXTENSION);
    if (await this.adapter.exists(target)) await this.adapter.remove(target);
    await this.adapter.rename(this.path(id, EXTENSION), target);
    this.retired.add(id);
  }

  private path(id: string, extension: string): string {
    return `${this.folder}/${id}${extension}`;
  }
}
