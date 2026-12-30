import type { Color, Coords, PieceCode, PromotionRole } from '../types';
import { toDisplay } from './geometry';
import { pieceBackground } from './pieces';

const CHOICES: readonly (readonly [PromotionRole, string])[] = [
  ['q', 'queen'],
  ['r', 'rook'],
  ['b', 'bishop'],
  ['n', 'knight'],
];

export interface PromotionPickerOptions {
  readonly square: Coords;
  readonly color: Color;
  readonly flipped: boolean;
  readonly onChoose: (role: PromotionRole) => void;
  /** Escape, or a press outside the choices. */
  readonly onDismiss: () => void;
}

/** Shows the choices over the board, starting on the promotion square. Returns a function that closes it. */
export function openPromotionPicker(parent: HTMLElement, options: PromotionPickerOptions): () => void {
  const doc = parent.ownerDocument;
  const previousFocus = doc.activeElement as HTMLElement | null;
  const el = doc.createElement('div');
  el.className = 'chess-promotion-picker';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Choose a promotion piece');

  const [row, col] = toDisplay(options.square, options.flipped);
  const step = row < 4 ? 1 : -1;
  CHOICES.forEach(([role, name], i) => {
    const piece = (options.color === 'w' ? role.toUpperCase() : role) as PieceCode;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'chess-promotion-choice';
    button.dataset.role = role;
    button.setAttribute('aria-label', `Promote to ${name}`);
    button.style.left = `${col * 12.5}%`;
    button.style.top = `${(row + i * step) * 12.5}%`;
    button.style.backgroundImage = pieceBackground(piece);
    el.appendChild(button);
  });

  const onClick = (event: MouseEvent): void => {
    const button = (event.target as Element).closest<HTMLElement>('.chess-promotion-choice');
    if (button) options.onChoose(button.dataset.role as PromotionRole);
  };
  const onPointerDown = (event: PointerEvent): void => {
    if (!(event.target as Element).closest('.chess-promotion-choice')) options.onDismiss();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    options.onDismiss();
  };
  const onContextMenu = (event: Event): void => event.preventDefault();

  el.addEventListener('click', onClick);
  el.addEventListener('contextmenu', onContextMenu);
  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('keydown', onKeyDown, true);
  parent.appendChild(el);
  el.querySelector('button')?.focus({ preventScroll: true });

  return () => {
    const hadFocus = el.contains(doc.activeElement);
    el.removeEventListener('click', onClick);
    el.removeEventListener('contextmenu', onContextMenu);
    doc.removeEventListener('pointerdown', onPointerDown, true);
    doc.removeEventListener('keydown', onKeyDown, true);
    el.remove();
    // Otherwise focus falls back to the body and the block's keyboard shortcuts stop working.
    if (hadFocus) previousFocus?.focus({ preventScroll: true });
  };
}
