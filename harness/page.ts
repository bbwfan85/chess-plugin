// Dev harness: runs the real plugin code in a plain browser page against a fake vault and a fake
// Obsidian render cycle. Query flags: ?mobile (Platform.isMobile), ?engine=real (real Stockfish
// download + Worker instead of the scripted fake), ?engine=modern (the WebAssembly engine from
// engine/, as the deploy script installs it; add &broken to make it fail and test the fallback).
import { TFile, Component } from 'obsidian';
import ChessPlugin from '../src/main';

const P = Element.prototype as any;
const w = window as any;
const params = new URLSearchParams(location.search);

P.createEl = function (tag: string, o: any = {}) {
  if (typeof o === 'string') o = { cls: o };
  const e: any = this.ownerDocument.createElement(tag);
  if (o.cls) e.className = Array.isArray(o.cls) ? o.cls.join(' ') : o.cls;
  if (o.text) e.textContent = o.text;
  if (o.href) e.href = o.href;
  if (o.title) e.title = o.title;
  if (o.type) e.type = o.type;
  for (const k in o.attr ?? {}) e.setAttribute(k, o.attr[k]);
  this.appendChild(e);
  return e;
};
P.createDiv = function (o: any) { return this.createEl('div', o); };
P.createSpan = function (o: any) { return this.createEl('span', o); };
P.empty = function () { this.replaceChildren(); };
P.addClass = function (...c: string[]) { this.classList.add(...c); };
P.removeClass = function (...c: string[]) { this.classList.remove(...c); };
P.toggleClass = function (c: string, v: boolean) { this.classList.toggle(c, v); };
P.setAttr = function (k: string, v: string) { this.setAttribute(k, v); };

w.searches = 0;
w.workers = 0;
w.terminated = 0;
const RealWorker = window.Worker;
const realEngine = params.get('engine') === 'real' || params.get('engine') === 'modern';
if (realEngine) {
  w.Worker = class extends RealWorker {
    constructor(u: string | URL, o?: WorkerOptions) { super(u, o); w.workers++; }
    terminate() { w.terminated++; super.terminate(); }
  };
} else {
  // Scripted engine: a shallow line at once, a deep line and bestmove 150 ms later.
  w.Worker = class {
    onmessage: any; t: any; fen = '';
    constructor() { w.workers++; }
    say(d: string) { setTimeout(() => this.onmessage?.({ data: d }), 0); }
    postMessage(c: string) {
      if (c === 'uci') this.say('uciok');
      else if (c === 'isready') this.say('readyok');
      else if (c === 'stop') { if (this.t) { clearTimeout(this.t); this.t = 0; this.say('bestmove e2e4'); } }
      else if (c.startsWith('position')) this.fen = c.slice(13);
      else if (c.startsWith('go')) {
        w.searches++;
        const m = this.fen.split(' ')[1] === 'w' ? 'g1f3' : 'g8f6';
        this.say(`info depth 3 score cp 40 pv ${m}`);
        this.t = setTimeout(() => { this.t = 0; this.say(`info depth 16 score cp 55 pv ${m}`); this.say(`bestmove ${m}`); }, 150);
      }
    }
    terminate() { w.terminated++; }
  };
}

const files: Record<string, string> = (w.files = {});
const objs: Record<string, TFile> = {};
const fakeEngine = realEngine ? null : 'uci_command'.padEnd(1579948, ' ');
const binaries: Record<string, ArrayBuffer> = (w.binaries = {});
const adapter = {
  exists: async (p: string) => (fakeEngine && p.includes('stockfish-10')) || p in files || p in binaries,
  readBinary: async (p: string) => binaries[p],
  read: async (p: string) => (fakeEngine && p.includes('stockfish-10') ? fakeEngine : files[p]),
  write: async (p: string, d: string) => { files[p] = d; w.adapterWrites = (w.adapterWrites ?? []).concat(p); },
  remove: async (p: string) => { delete files[p]; },
  rename: async (a: string, b: string) => { files[b] = files[a]; delete files[a]; },
  list: async () => ({ files: Object.keys(files).filter((f) => f.endsWith('.json')), folders: [] }),
  mkdir: async () => {},
};
w.writes = 0;
const vault = {
  adapter,
  configDir: '.obsidian',
  getAbstractFileByPath: (p: string) => objs[p] ?? null,
  read: async (f: TFile) => files[f.path],
  process: async (f: TFile, fn: (s: string) => string) => {
    const n = fn(files[f.path]);
    if (n !== files[f.path]) { w.writes++; files[f.path] = n; w.rerender(f.path); }
    return n;
  },
};
const app = {
  vault,
  workspace: { on: () => ({}), openLinkText: (...a: unknown[]) => (w.opened = a) },
  loadLocalStorage: () => null,
  saveLocalStorage() {},
};

w.renders = 0;
const views: any[] = (w.views = []);
function blocks(text: string) {
  const out: any[] = [];
  const L = text.split('\n');
  for (let i = 0; i < L.length; i++)
    if (L[i] === '```chess') {
      let j = i;
      while (L[++j] !== '```');
      out.push({ src: L.slice(i + 1, j).join('\n'), s: i, e: j });
      i = j;
    }
  return out;
}
function renderBlock(v: any, b: any, text: string) {
  w.renders++;
  const el = document.createElement('div');
  el.className = 'block-language-chess';
  const comp = new Component();
  comp.load();
  (el as any)._rng = { text, lineStart: b.s, lineEnd: b.e };
  // Like Obsidian, the processor runs while the element is still detached.
  w.PROC(b.src, el, { sourcePath: v.path, addChild: (c: Component) => comp.addChild(c), getSectionInfo: (x: any) => x._rng });
  return { el, comp, src: b.src };
}
/**
 * mode 'editor': new element swapped in place, then the old one unloaded (Live Preview).
 * 'reading': same but asynchronous. 'reading2': old removed before the new one is inserted.
 * 'popover': a fixed-size .hover-popover container, like Obsidian's page preview.
 */
w.openNote = (path: string, text: string | null, mode = 'editor', width = 1000, parent: HTMLElement = document.body) => {
  if (text !== null) files[path] = text;
  if (!objs[path]) { const f: any = new TFile(); f.path = path; f.extension = 'md'; objs[path] = f; }
  const root = document.createElement('div');
  if (mode === 'popover') {
    root.className = 'hover-popover popover markdown-reading-view';
    root.style.cssText = `position:fixed;right:20px;top:20px;width:${width}px;height:400px;overflow:auto;border:1px solid #888;background:#fff;z-index:50`;
  } else {
    root.className = mode === 'editor' ? 'markdown-source-view' : 'markdown-reading-view';
    root.style.width = width + 'px';
    root.style.maxWidth = '100%';
  }
  parent.appendChild(root);
  const v: any = { path, mode, root, slots: [] };
  views.push(v);
  for (const b of blocks(files[path])) { const s = renderBlock(v, b, files[path]); root.appendChild(s.el); v.slots.push(s); }
  return views.length - 1;
};
w.closeNote = (i: number) => { const v = views[i]; v.slots.forEach((s: any) => { s.el.remove(); s.comp.unload(); }); v.root.remove(); v.closed = true; };
w.rerender = (path: string) => {
  for (const v of views) {
    if (v.closed || v.path !== path) continue;
    const text = files[path];
    const go = () => blocks(text).forEach((b, i) => {
      const old = v.slots[i];
      if (old && old.src === b.src) { old.el._rng = { text, lineStart: b.s, lineEnd: b.e }; return; }
      if (v.mode === 'reading2') {
        old.el.remove(); old.comp.unload();
        const s = renderBlock(v, b, text); v.slots[i] = s; v.root.insertBefore(s.el, v.slots[i + 1]?.el ?? null);
        return;
      }
      const s = renderBlock(v, b, text); v.slots[i] = s;
      if (old) { old.el.replaceWith(s.el); old.comp.unload(); } else v.root.appendChild(s.el);
    });
    if (v.mode === 'editor') go(); else setTimeout(go, 50);
  }
};
w.setText = (path: string, t: string) => { files[path] = t; w.rerender(path); };
w.note = (pgn: string, data?: string) => 'intro\n\n```chess\n' + pgn + (data ? '\n<!--chess-data-->\n' + data : '') + '\n```\n\noutro\n';
/** Positions and sizes of every part of the first board, for before/after comparisons. */
w.layout = (i = 0) => {
  const root = document.querySelectorAll('.chess-plugin-container')[i] as HTMLElement;
  const out: Record<string, number[]> = {};
  const parts = ['.chess-plugin-container', '.chess-header', '.chess-controls', '.chess-board', '.chess-board-section', '.chess-info-section', '.chess-fen', '.chess-move-list', '.chess-notes', '.chess-clocks', '.chess-board-info-section'];
  for (const q of parts) {
    const e = q === '.chess-plugin-container' ? root : root.querySelector(q);
    if (!e) continue;
    const r = e.getBoundingClientRect();
    out[q] = [r.left, r.top + scrollY, r.width, r.height].map((n) => Math.round(n * 10) / 10);
  }
  return out;
};
w.start = async () => {
  if (params.get('engine') === 'modern') {
    const dir = '.obsidian/plugins/chess-analysis/';
    files[dir + 'stockfish-19-lite-single.js'] = params.has('broken') ? 'uci: throw new Error("broken")' : await (await fetch('/engine/stockfish-19-lite-single.js')).text();
    binaries[dir + 'stockfish-19-lite-single.wasm'] = await (await fetch('/engine/stockfish-19-lite-single.wasm')).arrayBuffer();
  }
  w.plugin = new ChessPlugin(app as any, { id: 'chess-analysis', dir: '.obsidian/plugins/chess-analysis' } as any);
  await w.plugin.onload();
  w.plugin.loaded = true;
};
w.SAMPLE = '[White "Carlsen, Magnus"]\n[Black "Nepomniachtchi, Ian"]\n[WhiteElo "2855"]\n[BlackElo "2782"]\n[TimeControl "600"]\n[Site "https://lichess.org/x"]\n\n1. e4 {[%clk 0:10:00]} e5 {[%clk 0:09:58]} 2. Nf3 {[%clk 0:09:55]} Nc6 {[%clk 0:09:50]} 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Na5 10. Bc2 c5 11. d4 Qc7 12. Nbd2 cxd4 13. cxd4 Nc6 14. Nb3 a5';
w.ready = w.start();
