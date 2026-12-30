# Chess Analysis

An interactive chess analysis plugin for Obsidian that allows you to analyze games using **PGN (Portable Game Notation)** and **FEN (Forsyth-Edwards Notation)** directly in your notes.

## Features

### PGN Support
Analyze complete chess games using standard PGN notation with:
- **Interactive chess board** with move navigation
- **Move list** showing algebraic notation for all moves
- **Tolerant PGN reading**: comments, variations and glyphs are skipped, clock times are shown, and custom start positions (`[FEN]` tag) are supported
- **Board flip** to view from either player's perspective
- **Custom board sizing** and responsive layout
- **Move-by-move playback** with navigation controls

![PGN Example](screenshots/pgn_example.png)

![PGN Example with Annotations](screenshots/pgn_example2_resized.png)

### FEN Support
Display any chess position using FEN notation:
- **Position analysis** from any game state
- **Tactical puzzles** and training positions
- **Custom positions** for analysis and discussion
- **Interactive board** with all standard features

![FEN Example](screenshots/fen_example.png)

### Additional Features
- **Chess engine analysis** with evaluation scores and best move suggestions
- **Draw arrows and highlights** to annotate positions
- **Add notes** to specific moves for analysis
- **Drag-and-drop pieces** to explore variations with legal moves only
- **Resizable panels** for customized layout
- **Mobile and desktop support** with touch-friendly controls
- **Persistent state** - annotations, notes, layout and orientation are saved automatically

## Installation

### From Obsidian Community Plugins
1. Open Obsidian Settings
2. Go to **Community Plugins** and disable Safe Mode
3. Click **Browse** and search for "Chess Analysis"
4. Install the plugin and enable it

### Manual Installation
1. Download the latest release from [GitHub releases](https://github.com/bbwfan85/chess-analysis/releases)
2. Put `main.js`, `manifest.json` and `styles.css` into your vault's `.obsidian/plugins/chess-analysis/` directory. No other files are needed
3. Reload Obsidian and enable the plugin in Settings → Community Plugins

## Usage

### Using PGN Notation

Create a code block with the `chess` language identifier and paste your PGN:

````markdown
```chess
[Event "Paris Opera"]
[Site "Paris"]
[Date "1858.??.??"]
[White "Morphy, Paul"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5
6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5
11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6
15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0
```
````

### Using FEN Notation

For specific positions, use FEN notation:

````markdown
```chess
rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2
```
````

### Minimal PGN Example

You can also use just the moves without headers:

````markdown
```chess
1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O
```
````

If a PGN contains a move that is not legal, the board shows the game up to that move and a message naming it. An invalid FEN shows an error message instead of a board.

## Controls

### Navigation
- **Buttons above the board** - First, previous, next and last move
- **Move list** - Click or tap a move to jump to it; a dot marks moves with notes or annotations
- **Keyboard** - Click the board first, then use the keys below

| Key | Action |
| --- | --- |
| Left / Right | Previous / next move |
| Home / End | Start position / last move |
| F | Flip the board |
| Escape | Cancel a drag or arrow in progress |

### Board

| Action | Mouse | Touch or pen |
| --- | --- | --- |
| Move a piece | Drag it, or click the piece and then the square | Drag it, or tap the piece and then the square |
| Highlight a square | Right-click | Long-press |
| Draw an arrow | Right-drag | Long-press, then drag |
| Clear the annotations of a move | Click an empty square | **Clear** button above the board |

Repeating a highlight or an arrow removes it. On touch screens, swipe on an empty square or beside the board to scroll the note.

### Exploring variations
Only legal moves of the side to move can be played; dragging the king onto its own rook also castles, and a promotion asks for the piece. Explored moves, and annotations drawn on them, are temporary. The reset button or any navigation returns to the game.

### Notes
Click the notes panel to write about the current move. Click elsewhere, or press Escape or Ctrl/Cmd+Enter, to finish. Basic Markdown and links are displayed.

### Layout
Drag the bars between the panels and below the block to resize them. In a narrow pane or on a phone the panels are stacked instead.

## Settings

Access plugin settings through Obsidian Settings → Chess Analysis:

- **Flip boards by default** - Show boards from the black side
- **Default board size** - Width of boards that you have not resized, in pixels
- **Move animation duration** - In milliseconds; 0 turns it off
- **Enable engine analysis** - Show the evaluation bar and the best move
- **Engine depth** - Higher is stronger but slower

Changes apply to open boards immediately.

## Advanced Features

### Annotations and Notes
Arrows, highlights and notes are saved automatically in the code block itself, on the line after `<!--chess-data-->`. This means:
- Your analysis persists across Obsidian sessions
- Annotations are version-controlled with your vault
- You can share annotated games by sharing the markdown file
- File sync carries them between your devices; changes that arrive while a note is open are shown right away
- If the data line gets damaged, the board says so and keeps the damaged text in the code block, below any new data, so that you can repair it

### Engine Analysis
When enabled, the chess engine provides:
- An evaluation bar, always from White's point of view
- The best move as an arrow
- Live updates as you step through the moves

Stockfish.js is downloaded from cdnjs the first time it is needed (about 1.5 MB) and stored in the plugin folder. After that it works offline. All boards share one engine, and it stops when it is not in use.

### Custom Positions
After loading a PGN or FEN, you can move pieces to explore variations. The engine analyses the explored positions too.

## Tips

1. **Studying Games** - Use PGN from your favorite games and add notes to key positions
2. **Tactical Training** - Create FEN positions from puzzle books or online resources
3. **Game Analysis** - Export your own games as PGN and analyze them with the engine
4. **Teaching** - Create instructional notes with annotated games for students
5. **Opening Preparation** - Study opening lines with annotations and variations

## Compatibility

- **Minimum Obsidian Version**: 1.1.0
- **Platforms**: Desktop (Windows, macOS, Linux) and Mobile (iOS, Android)
- **Live Preview**: Fully compatible with Obsidian's live preview mode

## Support

If you encounter issues or have suggestions:
- Report bugs on [GitHub Issues](https://github.com/bbwfan85/chess-analysis/issues)
- Check existing issues for solutions
- Include your Obsidian version and example PGN/FEN when reporting bugs

## Development

- `npm install`, then `npm run dev` rebuilds `main.js` on every change
- `npm test` runs the tests, `npm run typecheck` checks the types
- `npm run build` checks the types and creates the release `main.js`

## Credits

Developed by [bbwfan85](https://github.com/bbwfan85)

Built with:
- [chess.js](https://github.com/jhlywa/chess.js) - Chess rules
- [Stockfish](https://stockfishchess.org/) - Chess engine
- Obsidian Plugin API

## License

MIT License - see LICENSE file for details
