import { Notice, Plugin } from 'obsidian';
import type { BoardServices } from './BoardController';
import { ChessBlock } from './ChessBlock';
import { CODE_BLOCK_LANGUAGE } from './constants';
import { createEngineService, createStockfishLoader } from './engine';
import type { EngineService } from './engine/api';
import { SessionRegistry } from './session';
import { ChessSettingTab, readSettings, toPluginData } from './settings';
import type { SettingsHost } from './settings';
import { createBlockStore } from './storage';
import type { BlockStore } from './storage/api';
import { DEFAULT_SETTINGS } from './types';
import type { ChessPluginSettings } from './types';

export default class ChessPlugin extends Plugin implements SettingsHost {
  override settings: Readonly<ChessPluginSettings> = DEFAULT_SETTINGS;
  /** Content of data.json as last read; null once its boards have been migrated. */
  private pluginData: unknown = null;
  private store: BlockStore | null = null;
  private engine: EngineService | null = null;
  private sessions: SessionRegistry | null = null;

  override async onload(): Promise<void> {
    const { app, manifest } = this;
    await this.readPluginData();

    const store = createBlockStore({ app, onError: (message) => new Notice(message) });
    // Old boards have to be in place before the first block is rendered.
    if (await store.initialise(this.pluginData)) {
      this.pluginData = null;
      await this.saveSettings();
    }

    const pluginDir = manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`;
    const engine = createEngineService({
      createWorker: createStockfishLoader({ adapter: app.vault.adapter, pluginDir }),
    });
    const sessions = new SessionRegistry(store);
    this.store = store;
    this.engine = engine;
    this.sessions = sessions;

    const getSettings = (): Readonly<ChessPluginSettings> => this.settings;
    const services: BoardServices = {
      app,
      store,
      engine,
      sessions,
      get settings() {
        return getSettings();
      },
    };
    this.registerMarkdownCodeBlockProcessor(CODE_BLOCK_LANGUAGE, (source, el, context) => {
      context.addChild(new ChessBlock(el, source, context, services));
    });
    this.addSettingTab(new ChessSettingTab(app, this));

    this.registerEvent(
      app.workspace.on('quit', (tasks) => {
        sessions.forEachUi((ui) => ui.saveDraft());
        // Obsidian shows its "Saving..." screen for any task, so only ask when there is work.
        if (store.hasPending()) tasks.add(() => store.flush());
      }),
    );
    // Phones end apps in the background without notice.
    this.registerDomEvent(document, 'visibilitychange', () => {
      if (!document.hidden) return;
      sessions.forEachUi((ui) => ui.saveDraft());
      void store.flush();
    });
  }

  override onunload(): void {
    this.sessions?.destroy();
    void this.store?.destroy();
    this.engine?.destroy();
  }

  /** data.json was changed by a sync service. */
  override async onExternalSettingsChange(): Promise<void> {
    await this.readPluginData();
    this.applySettings();
  }

  async updateSettings(changes: Partial<ChessPluginSettings>): Promise<void> {
    this.settings = { ...this.settings, ...changes };
    this.applySettings();
    await this.saveSettings();
  }

  private async readPluginData(): Promise<void> {
    this.pluginData = await this.loadData();
    this.settings = readSettings(this.pluginData);
  }

  private async saveSettings(): Promise<void> {
    await this.saveData(toPluginData(this.pluginData, this.settings));
  }

  private applySettings(): void {
    if (!this.settings.enableEngine) this.engine?.suspend();
    this.sessions?.forEachUi((ui) => ui.settingsChanged());
  }
}
