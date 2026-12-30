import { PluginSettingTab, Setting } from 'obsidian';
import type { App, Plugin } from 'obsidian';
import { DEFAULT_SETTINGS } from './types';
import type { ChessPluginSettings } from './types';

export interface SettingsHost extends Plugin {
  readonly settings: Readonly<ChessPluginSettings>;
  /** Saves the settings and applies them to open boards. */
  updateSettings(changes: Partial<ChessPluginSettings>): Promise<void>;
}

/** Reads the settings from the content of data.json, falling back to the default for each unusable value. */
export function readSettings(pluginData: unknown): ChessPluginSettings {
  const stored = (pluginData as { settings?: Partial<Record<keyof ChessPluginSettings, unknown>> } | null)?.settings;
  const flag = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);
  const size = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : fallback;
  return {
    defaultFlipped: flag(stored?.defaultFlipped, DEFAULT_SETTINGS.defaultFlipped),
    defaultBoardSize: size(stored?.defaultBoardSize, DEFAULT_SETTINGS.defaultBoardSize),
    enableEngine: flag(stored?.enableEngine, DEFAULT_SETTINGS.enableEngine),
    engineDepth: size(stored?.engineDepth, DEFAULT_SETTINGS.engineDepth),
    animationDuration: size(stored?.animationDuration, DEFAULT_SETTINGS.animationDuration),
  };
}

/**
 * Content for data.json. Boards that earlier versions stored there are kept as long as `pluginData`
 * holds them, i.e. until they have been migrated.
 */
export function toPluginData(pluginData: unknown, settings: Readonly<ChessPluginSettings>): Record<string, unknown> {
  const boardData = (pluginData as { boardData?: unknown } | null | undefined)?.boardData;
  return { ...(boardData !== undefined && { boardData }), settings };
}

export class ChessSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly host: SettingsHost) {
    super(app, host);
  }

  override display(): void {
    const { containerEl, host } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Flip boards by default')
      .setDesc('Show boards from the black side unless you flipped them yourself.')
      .addToggle((toggle) =>
        toggle
          .setValue(host.settings.defaultFlipped)
          .onChange((defaultFlipped) => host.updateSettings({ defaultFlipped })),
      );

    new Setting(containerEl)
      .setName('Default board size')
      .setDesc('Width in pixels of boards that you have not resized. Boards always fit the width of the note.')
      .addSlider((slider) =>
        slider
          .setLimits(300, 800, 50)
          .setValue(host.settings.defaultBoardSize)
          .setDynamicTooltip()
          .onChange((defaultBoardSize) => host.updateSettings({ defaultBoardSize })),
      );

    new Setting(containerEl)
      .setName('Move animation duration')
      .setDesc('Duration in milliseconds; 0 turns the animation off.')
      .addSlider((slider) =>
        slider
          .setLimits(0, 500, 50)
          .setValue(host.settings.animationDuration)
          .setDynamicTooltip()
          .onChange((animationDuration) => host.updateSettings({ animationDuration })),
      );

    new Setting(containerEl).setName('Engine analysis').setHeading();

    new Setting(containerEl)
      .setName('Enable engine analysis')
      .setDesc('Show the evaluation bar and the best move. The engine is downloaded once and then works offline.')
      .addToggle((toggle) =>
        toggle
          .setValue(host.settings.enableEngine)
          .onChange((enableEngine) => host.updateSettings({ enableEngine })),
      );

    new Setting(containerEl)
      .setName('Engine depth')
      .setDesc('Higher is stronger but slower. 12 to 20 is recommended.')
      .addSlider((slider) =>
        slider
          .setLimits(8, 24, 2)
          .setValue(host.settings.engineDepth)
          .setDynamicTooltip()
          .onChange((engineDepth) => host.updateSettings({ engineDepth })),
      );
  }
}
