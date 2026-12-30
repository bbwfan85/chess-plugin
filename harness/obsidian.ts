// Browser stand-in for the "obsidian" module, used only by the dev harness (npm run harness).
export * from '../scripts/obsidian-stub';
import { TFile } from '../scripts/obsidian-stub';

const params = new URLSearchParams(location.search);
export const Platform = { isMobile: params.has('mobile'), isDesktop: !params.has('mobile') };

type Fn = () => void;
export class Component {
  private kids: Component[] = [];
  private cbs: Fn[] = [];
  private loaded = false;
  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    (this as unknown as { onload?: Fn }).onload?.();
    this.kids.forEach((k) => k.load());
  }
  unload(): void {
    if (!this.loaded) return;
    this.loaded = false;
    this.kids.forEach((k) => k.unload());
    this.kids = [];
    this.cbs.forEach((c) => c());
    this.cbs = [];
    (this as unknown as { onunload?: Fn }).onunload?.();
  }
  addChild<T extends Component>(c: T): T {
    this.kids.push(c);
    if (this.loaded) c.load();
    return c;
  }
  register(f: Fn): void {
    this.cbs.push(f);
  }
  registerEvent(): void {}
  registerInterval(id: number): number {
    this.register(() => clearInterval(id));
    return id;
  }
  registerDomEvent(t: EventTarget, e: string, f: EventListener, o?: AddEventListenerOptions): void {
    t.addEventListener(e, f, o);
    this.register(() => t.removeEventListener(e, f, o));
  }
}
export class MarkdownRenderChild extends Component {
  constructor(public containerEl: HTMLElement) {
    super();
  }
}
export class Plugin extends Component {
  constructor(public app: unknown, public manifest: unknown) {
    super();
  }
  loadData(): Promise<unknown> {
    return Promise.resolve((window as any).DATA ?? null);
  }
  saveData(d: unknown): Promise<void> {
    (window as any).DATA = d;
    return Promise.resolve();
  }
  addSettingTab(): void {}
  registerMarkdownCodeBlockProcessor(_l: string, f: unknown): void {
    (window as any).PROC = f;
  }
}
export function setIcon(el: HTMLElement, name: string): void {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('width', '18');
  s.setAttribute('height', '18');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('data-icon', name);
  const c = document.createElementNS(ns, 'circle');
  c.setAttribute('cx', '12');
  c.setAttribute('cy', '12');
  c.setAttribute('r', '8');
  s.appendChild(c);
  el.appendChild(s);
}
export async function requestUrl(req: { url: string }): Promise<{ text: string; status: number }> {
  (window as any).downloads = ((window as any).downloads ?? 0) + 1;
  const r = await fetch(req.url);
  return { text: await r.text(), status: r.status };
}
export { TFile };
