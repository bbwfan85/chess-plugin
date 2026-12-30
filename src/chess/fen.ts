import type { BoardMatrix, Color, PieceCode } from '../types';

export type FenResult =
  | {
      readonly ok: true;
      readonly fen: string;
      readonly board: BoardMatrix;
      readonly turn: Color;
      /** Why the position can only be displayed; chess.js throws on such a FEN. */
      readonly unplayable: string | null;
    }
  | { readonly ok: false; readonly error: string };

const MAX_FIELDS = 6;

export function detectInputKind(text: string): 'pgn' | 'fen' {
  const fields = text.trim().split(/\s+/);
  return fields.length <= MAX_FIELDS && /^[a-z0-9]+(?:\/[a-z0-9]+){7}$/i.test(fields[0]) ? 'fen' : 'pgn';
}

/** True for text that was meant as a FEN, even one with missing ranks or trailing text. */
export function resemblesFen(text: string): boolean {
  return /^[a-z0-9]+(?:\/[a-z0-9]*){4,}(?:\s|$)/i.test(text.trim());
}

export function boardFromFen(fen: string): BoardMatrix {
  const placement = fen.trim().split(/\s+/, 1)[0];
  return placement.split('/').map(expandRank);
}

function expandRank(rank: string): (PieceCode | null)[] {
  const cells: (PieceCode | null)[] = [];
  for (const char of rank) {
    if (char >= '0' && char <= '9') {
      for (let i = Number(char); i > 0; i--) cells.push(null);
    } else {
      cells.push(char as PieceCode);
    }
  }
  return cells;
}

function placementOf(board: BoardMatrix): string {
  return board
    .map((rank) => rank.map((piece) => piece ?? '1').join('').replace(/1+/g, (run) => String(run.length)))
    .join('/');
}

function placementError(placement: string, board: BoardMatrix): string | null {
  if (board.length !== 8) return `the board has ${board.length} ranks instead of 8`;
  const unknown = /[^pnbrqkPNBRQK1-8/]/.exec(placement);
  if (unknown) return `"${unknown[0]}" is not a piece`;
  const badRank = board.findIndex((rank) => rank.length !== 8);
  if (badRank !== -1) return `rank ${8 - badRank} does not have 8 squares`;
  return null;
}

/** Diagrams of pawn structures or piece movements often break these rules. */
function unplayableReason(placement: string, board: BoardMatrix): string | null {
  const kings = (code: PieceCode): number => placement.split(code).length - 1;
  if (kings('K') !== 1 || kings('k') !== 1) return 'each side needs exactly one king';
  if ([...board[0], ...board[7]].some((piece) => piece === 'P' || piece === 'p')) {
    return 'a pawn cannot stand on the first or last rank';
  }
  return null;
}

function possibleCastling(rights: string, board: BoardMatrix): string {
  const possible: readonly (readonly [string, boolean])[] = [
    ['K', board[7][4] === 'K' && board[7][7] === 'R'],
    ['Q', board[7][4] === 'K' && board[7][0] === 'R'],
    ['k', board[0][4] === 'k' && board[0][7] === 'r'],
    ['q', board[0][4] === 'k' && board[0][0] === 'r'],
  ];
  return possible.filter(([right, ok]) => ok && rights.includes(right)).map(([right]) => right).join('') || '-';
}

function possibleEnPassant(square: string, turn: Color, board: BoardMatrix): string {
  if (square === '-') return '-';
  const col = square.charCodeAt(0) - 'a'.charCodeAt(0);
  // Rows of the pawn's origin, the skipped square and the pawn itself.
  const [origin, skipped, target] = turn === 'w' ? [1, 2, 3] : [6, 5, 4];
  const isPossible = 8 - Number(square[1]) === skipped
    && board[origin][col] === null
    && board[skipped][col] === null
    && board[target][col] === (turn === 'w' ? 'p' : 'P');
  return isPossible ? square : '-';
}

/** Validates a FEN, completes missing fields and drops rights the placement rules out. */
export function normaliseFen(text: string): FenResult {
  const fail = (reason: string): FenResult => ({ ok: false, error: `Invalid FEN: ${reason}.` });
  const fields = text.trim().split(/\s+/);
  if (fields.length > MAX_FIELDS) return fail('there is extra text after the position');

  const [placement, turnField = 'w', castling = '-', enPassant = '-', halfMoves = '-', moveNumber = '-'] = fields;
  const board = boardFromFen(placement);
  const badPlacement = placementError(placement, board);
  if (badPlacement) return fail(badPlacement);

  const turn = turnField.toLowerCase();
  if (turn !== 'w' && turn !== 'b') return fail(`side to move must be "w" or "b", not "${turnField}"`);
  if (!/^(?:-|[KQkq]+)$/.test(castling)) return fail(`"${castling}" is not a castling field`);
  if (!/^(?:-|[a-h][1-8])$/.test(enPassant)) return fail(`"${enPassant}" is not an en passant square`);
  if (!/^(?:-|\d{1,6})$/.test(halfMoves) || !/^(?:-|\d{1,6})$/.test(moveNumber)) {
    return fail('the move counters must be numbers');
  }

  const fen = [
    placementOf(board),
    turn,
    possibleCastling(castling, board),
    possibleEnPassant(enPassant, turn, board),
    Number(halfMoves) || 0,
    Number(moveNumber) || 1,
  ].join(' ');
  return { ok: true, fen, board, turn, unplayable: unplayableReason(placement, board) };
}
