import type {
  BoardMatrix, ClockPair, Coords, GameModel, LegalTarget, ParseGameResult, Ply, PositionNode, PromotionRole,
} from '../types';

/**
 * Rules and game model. Pure: no DOM, no Obsidian, no state visible to callers.
 * index.ts exports one function per member.
 */
export interface ChessModule {
  /**
   * "fen" only when the text, ignoring surrounding whitespace, consists of a piece placement
   * field (eight ranks separated by "/") optionally followed by the other FEN fields.
   * Everything else, including empty text, is "pgn".
   */
  detectInputKind(text: string): 'pgn' | 'fen';

  /**
   * Parses the part of the code block before the data delimiter. Never throws. O(game length);
   * called once per block.
   *
   * PGN: empty movetext, or empty text, gives a playable board without plies. A [FEN] tag sets the
   * start position (with or without [SetUp "1"]); an unusable one gives ok: false. Reading stops at
   * the first token that is not a legal move; the plies so far are returned and `warning` names the
   * token and its move number.
   * FEN: missing trailing fields default to "w - - 0 1"; castling rights and en passant squares
   * that contradict the placement are removed. A malformed placement gives ok: false. A position
   * that can be displayed but not played (not exactly one king each, a pawn on the first or last
   * rank, the side not to move in check) is ok with start.status "illegal" and a warning.
   *
   * Clocks: [%clk] belongs to the move it follows; a move without one carries the previous value of
   * its side. The initial clock comes from TimeControl ("600", "600+5", "40/9000", first period
   * only) or DEFAULT_CLOCK_SECONDS. startClock and ply.clock are null when no [%clk] occurs at all.
   */
  parseGame(text: string): ParseGameResult;

  /** Position at a game ply; START_PLY gives game.start. Out-of-range values are clamped. O(1). */
  positionAt(game: GameModel, ply: number): PositionNode;

  /** Clocks at a game ply, same clamping. O(1). */
  clockAt(game: GameModel, ply: number): ClockPair | null;

  /**
   * Legal destinations of the piece on `from`. Empty when the square is empty, the piece belongs
   * to the side not to move, or the position is over or illegal. Each destination appears once,
   * even for promotions. Called on every selection, so reuse the chess.js instance per FEN.
   */
  legalTargets(position: PositionNode, from: Coords): readonly LegalTarget[];

  /**
   * Plays a move and returns the resulting ply, or null when it is not legal. `to` may be the
   * king's destination or the own rook's square for castling. `promotion` defaults to queen and is
   * ignored for other moves. `index` is stored in the result (see Ply.index).
   */
  playMove(position: PositionNode, from: Coords, to: Coords, index: number, promotion?: PromotionRole): Ply | null;

  /** Expands the placement field of a valid FEN. */
  boardFromFen(fen: string): BoardMatrix;

  /** "1:02:03.4", "2:03" or "45" -> seconds; null when unreadable. */
  parseClock(text: string): number | null;
}
