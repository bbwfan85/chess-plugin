import type { GameInfo } from './api';

const WEB_URL = /^https?:\/\/\S+$/i;

export function createGameInfo(parent: HTMLElement, tags: Readonly<Record<string, string>>): GameInfo {
  const el = parent.createDiv({ cls: 'chess-game-info' });
  el.createEl('h4', { text: 'Game info' });
  const list = el.createDiv({ cls: 'chess-info-list' });

  for (const [name, value] of Object.entries(tags)) {
    const item = list.createDiv({ cls: 'chess-info-item' });
    item.createEl('strong', { text: `${name}: ` });
    if (WEB_URL.test(value)) {
      item.createEl('a', { text: value, href: value, attr: { target: '_blank', rel: 'noopener noreferrer' } });
    } else {
      item.createSpan({ text: value });
    }
  }

  return { el, destroy: () => el.remove() };
}
