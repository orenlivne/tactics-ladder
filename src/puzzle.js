// One puzzle being solved. Wraps chess.js; no DOM.
//
// Lichess puzzle JSON: puzzle.fen is the position with the player to move
// (the opponent's setup move, puzzle.lastMove, already played), and
// puzzle.solution alternates player / opponent moves in UCI, ending on a
// player move. Like Lichess, any move that delivers checkmate is accepted.

import { Chess } from 'chess.js';

export function parseUci(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined };
}

function moveUci(m) {
  return m.from + m.to + (m.promotion || '');
}

/** Position of the puzzle, from puzzle.fen or by replaying the game PGN. */
export function puzzleStart(data) {
  if (data.puzzle.fen) {
    return { fen: data.puzzle.fen, lastMove: data.puzzle.lastMove || null };
  }
  const chess = new Chess();
  let last = null;
  for (const san of data.game.pgn.trim().split(/\s+/)) {
    last = chess.move(san);
  }
  return { fen: chess.fen(), lastMove: last ? moveUci(last) : null };
}

/**
 * Position just before the opponent's setup move: puzzle.fenBefore (offline
 * pool) or replayed from the game PGN (Lichess API). null if unknown.
 */
export function fenBeforeSetup(data) {
  if (data.puzzle.fenBefore) return data.puzzle.fenBefore;
  const pgn = (data.game && data.game.pgn || '').trim();
  if (!pgn) return null;
  const c = new Chess();
  try {
    for (const san of pgn.split(/\s+/).slice(0, -1)) c.move(san);
  } catch {
    return null;
  }
  return c.fen();
}

export class PuzzleRun {
  constructor(data) {
    this.data = data;
    this.id = data.puzzle.id;
    this.rating = data.puzzle.rating;
    this.themes = data.puzzle.themes || [];
    this.solution = data.puzzle.solution.slice();
    const start = puzzleStart(data);
    this.chess = new Chess(start.fen);
    this.lastMove = start.lastMove;
    this.color = this.chess.turn() === 'w' ? 'white' : 'black';
    this.ply = 0; // index into solution
    this.status = 'playing'; // 'playing' | 'solved' | 'failed'
    this.history = []; // SAN of moves played since the start
  }

  fen() {
    return this.chess.fen();
  }

  /** Position just before the opponent's setup move (for the intro animation). */
  fenBeforeSetup() {
    return fenBeforeSetup(this.data);
  }

  /** Square of the side-to-move's king if it is in check (for highlighting). */
  checkSquare() {
    if (!this.chess.inCheck()) return null;
    const turn = this.chess.turn();
    for (const row of this.chess.board()) {
      for (const sq of row) if (sq && sq.type === 'k' && sq.color === turn) return sq.square;
    }
    return null;
  }

  turnColor() {
    return this.chess.turn() === 'w' ? 'white' : 'black';
  }

  /** Number of player moves in the full solution. */
  get playerMoves() {
    return Math.ceil(this.solution.length / 2);
  }

  /** Legal destinations, as chessground wants them: Map<from, to[]>. */
  dests() {
    const out = new Map();
    if (this.status !== 'playing') return out;
    for (const m of this.chess.moves({ verbose: true })) {
      if (!out.has(m.from)) out.set(m.from, []);
      out.get(m.from).push(m.to);
    }
    return out;
  }

  isPromotion(from, to) {
    const p = this.chess.get(from);
    return !!p && p.type === 'p' && (to[1] === '8' || to[1] === '1');
  }

  /**
   * Turn a from/to move into full UCI. For a promotion, `promo` is the piece
   * you picked (q/r/b/n). Without one (scripted moves), use the expected
   * piece if the squares match, else a queen.
   */
  resolveMove(from, to, promo) {
    if (!this.isPromotion(from, to)) return from + to;
    if (promo && 'qrbn'.includes(promo)) return from + to + promo;
    const exp = this.solution[this.ply];
    if (exp && exp.slice(0, 4) === from + to && exp.length > 4) return exp;
    return from + to + 'q';
  }

  _apply(uci) {
    const m = this.chess.move(parseUci(uci));
    this.history.push(m.san);
    this.lastMove = uci.slice(0, 4);
    return m;
  }

  /**
   * Try a player move (UCI). Returns
   *   {result:'illegal'}
   *   {result:'wrong', expected, expectedSan}
   *   {result:'correct', san, fenAfterMove, reply, replySan}   (puzzle continues)
   *   {result:'solved', san}
   */
  tryMove(uci) {
    if (this.status !== 'playing') throw new Error(`puzzle is ${this.status}`);
    const expected = this.solution[this.ply];
    let m;
    try {
      m = this.chess.move(parseUci(uci));
    } catch {
      return { result: 'illegal' };
    }
    if (!m) return { result: 'illegal' };
    const isMate = this.chess.isCheckmate();
    if (moveUci(m) !== expected && !isMate) {
      this.chess.undo();
      this.status = 'failed';
      return { result: 'wrong', expected, expectedSan: this.sanOf(expected) };
    }
    this.history.push(m.san);
    this.lastMove = uci.slice(0, 4);
    this.ply++;
    if (isMate || this.ply >= this.solution.length) {
      this.status = 'solved';
      return { result: 'solved', san: m.san };
    }
    const fenAfterMove = this.chess.fen();
    const reply = this.solution[this.ply];
    const r = this._apply(reply);
    this.ply++;
    if (this.ply >= this.solution.length) {
      // Shouldn't happen with Lichess data (solutions end on a player move).
      this.status = 'solved';
      return { result: 'solved', san: m.san };
    }
    return { result: 'correct', san: m.san, fenAfterMove, reply, replySan: r.san };
  }

  /** SAN of a UCI move in the current position (without playing it). */
  sanOf(uci) {
    if (!uci) return null;
    const m = this.chess.move(parseUci(uci));
    this.chess.undo();
    return m.san;
  }

  /** After a miss: play the next solution move. Returns it, or null at the end. */
  revealStep() {
    if (this.ply >= this.solution.length) return null;
    const uci = this.solution[this.ply];
    const m = this._apply(uci);
    this.ply++;
    return { uci, san: m.san };
  }

  /** The full solution in SAN with move numbers, from the starting position. */
  solutionSan() {
    const start = puzzleStart(this.data);
    const c = new Chess(start.fen);
    const parts = [];
    for (const uci of this.solution) {
      const n = c.moveNumber();
      const white = c.turn() === 'w';
      const m = c.move(parseUci(uci));
      if (white) parts.push(`${n}. ${m.san}`);
      else parts.push(parts.length === 0 ? `${n}… ${m.san}` : m.san);
    }
    return parts.join(' ');
  }
}
