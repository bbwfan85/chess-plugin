// Runtime stand-in for the "obsidian" module in tests. It only has to exist so that bundles
// load; behaviour that a test depends on should be injected through the module's own options.

export const Platform = { isMobile: false, isDesktop: true, isMobileApp: false, isDesktopApp: true };

export class Component {
  load(): void {}
  onload(): void {}
  unload(): void {}
  onunload(): void {}
  addChild<T>(child: T): T {
    return child;
  }
  register(): void {}
  registerEvent(): void {}
  registerDomEvent(): void {}
  registerInterval(id: number): number {
    return id;
  }
}

export class MarkdownRenderChild extends Component {
  constructor(public containerEl: HTMLElement) {
    super();
  }
}

export class Plugin extends Component {}
export class PluginSettingTab {}
export class Setting {}

export class Notice {
  constructor(public message: string) {}
}

export class TAbstractFile {
  path = '';
  name = '';
}

export class TFile extends TAbstractFile {
  extension = 'md';
  basename = '';
}

export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\/|\/$/g, '');
}

export function requestUrl(): Promise<never> {
  return Promise.reject(new Error('requestUrl is not available in tests; inject a fake instead'));
}

export function setIcon(): void {}
export function setTooltip(): void {}
