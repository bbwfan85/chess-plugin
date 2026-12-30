import type { App } from 'obsidian';
import { isObject, sanitizeBoardData, serializeBoardData } from './data';
import type { SidecarFolder } from './sidecar';

const LOCAL_STORAGE_KEYS = {
  sizes: 'chess-board-sizes',
  annotations: 'chess-board-annotations',
  notes: 'chess-board-notes',
} as const;

function hashCode(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return Math.abs(hash).toString(36);
}

export function legacyBoardId(sourcePath: string, gameText: string, occurrence: number): string {
  const base = `chess-${hashCode(sourcePath || 'unknown')}-${hashCode(gameText)}`;
  return occurrence > 0 ? `${base}-${occurrence}` : base;
}

function toFileName(boardId: string): string {
  return boardId.replace(/[^a-zA-Z0-9\-_]/g, '_');
}

/** Moves the old {sizes, annotations, notes} layout, each keyed by board id. Rejects if a board could not be stored. */
async function migrateBoards(boards: Record<string, unknown>, sidecars: SidecarFolder): Promise<void> {
  const part = (name: string): Record<string, unknown> => {
    const value = boards[name];
    return isObject(value) ? value : {};
  };
  const sizes = part('sizes');
  const annotations = part('annotations');
  const notes = part('notes');
  const ids = new Set([...Object.keys(sizes), ...Object.keys(annotations), ...Object.keys(notes)]);
  for (const boardId of ids) {
    const id = toFileName(boardId);
    if (sidecars.isKnown(id)) continue;
    const data = sanitizeBoardData({
      sizes: sizes[boardId],
      annotations: annotations[boardId],
      notes: notes[boardId],
    });
    if (serializeBoardData(data) !== null) await sidecars.write(id, data);
  }
}

/** Returns true when data.json contained boards and all of them are now stored elsewhere. */
export async function migratePluginData(pluginData: unknown, sidecars: SidecarFolder): Promise<boolean> {
  if (!isObject(pluginData) || !isObject(pluginData.boardData)) return false;
  await migrateBoards(pluginData.boardData, sidecars);
  return true;
}

export async function migrateLocalStorage(app: App, sidecars: SidecarFolder): Promise<void> {
  // Missing in Obsidian versions before 1.8.7.
  if (typeof app.loadLocalStorage !== 'function') return;
  const boards: Record<string, unknown> = {};
  let found = false;
  for (const [name, key] of Object.entries(LOCAL_STORAGE_KEYS)) {
    const stored: unknown = app.loadLocalStorage(key);
    if (stored === null || stored === undefined) continue;
    found = true;
    boards[name] = typeof stored === 'string' && stored !== '' ? JSON.parse(stored) : stored;
  }
  if (!found) return;
  await migrateBoards(boards, sidecars);
  for (const key of Object.values(LOCAL_STORAGE_KEYS)) app.saveLocalStorage(key, null);
}
