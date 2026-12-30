import type { Color, PlayerInfo } from '../types';
import type { Clocks, ClocksOptions } from './api';
import { formatClock } from './format';

interface ClockFace {
  update(seconds: number | null, active: boolean): void;
}

function createFace(parent: HTMLElement, color: Color, player: PlayerInfo): ClockFace {
  const isWhite = color === 'w';
  const el = parent.createDiv({ cls: `chess-clock ${isWhite ? 'chess-clock-white' : 'chess-clock-black'}` });
  el.createDiv({ cls: 'chess-clock-name', text: player.name || (isWhite ? 'White' : 'Black') });
  const time = el.createDiv({ cls: 'chess-clock-time' });
  if (player.elo) el.createDiv({ cls: 'chess-clock-elo', text: `(${player.elo})` });

  return {
    update(seconds, active) {
      const text = formatClock(seconds);
      if (time.textContent !== text) time.textContent = text;
      el.classList.toggle('active', active);
    },
  };
}

export function createClocks(parent: HTMLElement, options: ClocksOptions): Clocks {
  const el = parent.createDiv({ cls: 'chess-clocks' });
  const white = createFace(el, 'w', options.white);
  const black = createFace(el, 'b', options.black);

  return {
    el,
    update({ clock, turn }) {
      white.update(clock.white, turn === 'w');
      black.update(clock.black, turn === 'b');
    },
    destroy() {
      el.remove();
    },
  };
}
