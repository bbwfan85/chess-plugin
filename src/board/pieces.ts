import bishopB from '../../pieces/bishop-b.svg';
import bishopW from '../../pieces/bishop-w.svg';
import kingB from '../../pieces/king-b.svg';
import kingW from '../../pieces/king-w.svg';
import knightB from '../../pieces/knight-b.svg';
import knightW from '../../pieces/knight-w.svg';
import pawnB from '../../pieces/pawn-b.svg';
import pawnW from '../../pieces/pawn-w.svg';
import queenB from '../../pieces/queen-b.svg';
import queenW from '../../pieces/queen-w.svg';
import rookB from '../../pieces/rook-b.svg';
import rookW from '../../pieces/rook-w.svg';
import type { PieceCode } from '../types';
import { colorOf } from './geometry';

const PIECE_IMAGES: Readonly<Record<PieceCode, string>> = {
  P: pawnW, N: knightW, B: bishopW, R: rookW, Q: queenW, K: kingW,
  p: pawnB, n: knightB, b: bishopB, r: rookB, q: queenB, k: kingB,
};

export function pieceBackground(piece: PieceCode): string {
  return `url("${PIECE_IMAGES[piece].replace(/"/g, '%22')}")`;
}

export function createPieceElement(doc: Document, piece: PieceCode): HTMLElement {
  const el = doc.createElement('div');
  el.className = `chess-piece ${colorOf(piece) === 'w' ? 'white' : 'black'}`;
  el.dataset.piece = piece;
  el.style.backgroundImage = pieceBackground(piece);
  return el;
}
