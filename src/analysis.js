// Post-mortem of one puzzle: the solution line move by move, your wrong move
// (if any) and links to Lichess for engine analysis. Pure, no DOM.

import { Chess } from 'chess.js';
import { parseUci, puzzleStart, fenBeforeSetup } from './puzzle.js';

/** The part of a Lichess puzzle object worth keeping with a session result. */
export function compactPuzzle(data) {
  const p = data.puzzle;
  // API puzzles carry the game PGN instead of fen / lastMove / fenBefore.
  const start = puzzleStart(data);
  const out = { id: p.id, rating: p.rating, themes: p.themes || [], fen: start.fen, lastMove: start.lastMove, solution: p.solution };
  const before = fenBeforeSetup(data);
  if (before) out.fenBefore = before; // lets the analysis board step back before the opponent's move
  return out;
}

/**
 * Build the line to step through.
 *   p:     compact puzzle (fen = solver to move)
 *   wrong: {ply, uci} - the solver's wrong move at solution index `ply`, or null
 * Returns {color, startFen, plies:[{uci, san, fen, by, label}], wrong}
 * plies[i].fen is the position after ply i; startFen is before ply 0.
 */
export function buildLine(p, wrong = null) {
  const c = new Chess(p.fen);
  const color = c.turn() === 'w' ? 'white' : 'black';
  const plies = [];
  for (const uci of p.solution) {
    const n = c.moveNumber();
    const white = c.turn() === 'w';
    const m = c.move(parseUci(uci));
    plies.push({
      uci,
      san: m.san,
      fen: c.fen(),
      by: (white ? 'white' : 'black') === color ? 'you' : 'opp',
      label: white ? `${n}.` : `${n}…`,
    });
  }
  let w = null;
  if (wrong && wrong.uci && Number.isInteger(wrong.ply)) {
    const before = wrong.ply === 0 ? p.fen : plies[wrong.ply - 1]?.fen;
    if (before) {
      const cw = new Chess(before);
      try {
        const m = cw.move(parseUci(wrong.uci));
        w = { ply: wrong.ply, uci: wrong.uci, san: m.san, fenBefore: before, fenAfter: cw.fen(), best: plies[wrong.ply]?.san };
      } catch {
        w = null;
      }
    }
  }
  return { color, startFen: p.fen, plies, wrong: w };
}

/** Lichess analysis board (with engine) at a position. */
export function lichessAnalysisUrl(fen, color = 'white') {
  return `https://lichess.org/analysis/standard/${fen.replace(/ /g, '_')}?color=${color}`;
}

/** "1. Nf3+ Kg8 2. Qh7#" style text for a line. */
export function lineText(plies) {
  return plies.map((x, i) => (x.label.endsWith('.') || i === 0 ? `${x.label} ${x.san}` : x.san)).join(' ');
}

/** Arrow brushes for Chessground, in the app's missed (red) / solved (blue) colours. */
export const MISS_BRUSHES = {
  yours: { key: 'yo', color: '#e2564f', opacity: 0.95, lineWidth: 12 },
  best: { key: 'be', color: '#4f8fe8', opacity: 0.95, lineWidth: 12 },
};

/** Board arrows for a miss: your move (red) and the best move (blue). */
export function missShapes(playedUci, bestUci) {
  const arrow = (uci, brush) => ({ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush });
  const out = [arrow(playedUci, 'yours')];
  if (bestUci && bestUci.slice(0, 4) !== playedUci.slice(0, 4)) out.push(arrow(bestUci, 'best'));
  return out;
}
