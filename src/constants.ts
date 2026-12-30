export const START_PLY = -1;
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const PLUGIN_ID = 'chess-analysis';
export const CODE_BLOCK_LANGUAGE = 'chess';
export const DATA_DELIMITER = '<!--chess-data-->';

export interface Range {
  readonly min: number;
  readonly max: number;
}

export const BOARD_WIDTH: Range = { min: 250, max: 1000 };
export const TOTAL_HEIGHT: Range = { min: 300, max: 1200 };
export const MOVE_LIST_HEIGHT: Range = { min: 60, max: 400 };
export const DEFAULT_TOTAL_HEIGHT = 700;
export const DEFAULT_MOVE_LIST_HEIGHT = 200;

/**
 * Container width in px below which the stacked layout (class NARROW_CLASS) is used. Below 700 so
 * that notes with Obsidian's default readable line width keep the side-by-side layout.
 */
export const NARROW_LAYOUT_WIDTH = 640;
/** On phones and tablets a note with readable line width is stacked, for a board that is easy to touch. */
export const NARROW_LAYOUT_WIDTH_MOBILE = 760;
/** In the wide layout the board section must leave at least this much for the info section. */
export const MIN_INFO_WIDTH = 250;
export const NARROW_CLASS = 'chess-narrow';

export const SAVE_DEBOUNCE_MS = 600;

export const ENGINE_DEBOUNCE_MS = 120;
export const ENGINE_IDLE_MS = 60_000;
export const ENGINE_CACHE_SIZE = 200;
export const STOCKFISH_URL = 'https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.2/stockfish.js';
export const STOCKFISH_CACHE_FILE = 'stockfish-10.0.2.js';
/**
 * Stockfish 19 (lite, single-threaded WebAssembly). The two files are put into the plugin folder
 * by the deploy script; STOCKFISH_URL is only the fallback when they are missing or do not start.
 */
export const MODERN_ENGINE_SCRIPT = 'stockfish-19-lite-single.js';
export const MODERN_ENGINE_WASM = 'stockfish-19-lite-single.wasm';

/** Used for the start position of a game that has clock data but no usable TimeControl tag. */
export const DEFAULT_CLOCK_SECONDS = 600;

export const DRAG_THRESHOLD_PX = 3;
export const TOUCH_DRAG_THRESHOLD_PX = 8;
export const LONG_PRESS_MS = 400;

export const ARROW_COLOR = 'rgba(241, 190, 60, 0.9)';
export const ARROW_PREVIEW_COLOR = 'rgba(241, 190, 60, 0.6)';
export const ENGINE_ARROW_COLOR = 'rgba(136, 97, 204, 0.9)';
