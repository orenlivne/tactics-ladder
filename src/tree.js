// The move tree behind the analysis board, like a Lichess study: a main line
// (the puzzle solution) plus any variations you or the engine add. Pure, no DOM.

import { Chess } from 'chess.js';
import { parseUci } from './puzzle.js';

/**
 * node = {id, parent, children:[ids], fen, uci, san, ply, kind}
 *   ply  = half-moves from the start position (root = 0)
 *   kind = 'root' | 'solution' | 'wrong' | 'user'
 * children[0] is the main continuation; the rest are variations.
 */
export class MoveTree {
  constructor(startFen) {
    this.nodes = new Map();
    this.seq = 0;
    this.root = this.#add({ parent: null, fen: startFen, uci: null, san: null, ply: 0, kind: 'root' });
  }

  #add(n) {
    const id = n.parent === null ? 'r' : `n${++this.seq}`;
    const node = { id, children: [], ...n };
    this.nodes.set(id, node);
    if (n.parent !== null) this.nodes.get(n.parent).children.push(id);
    return id;
  }

  get(id) {
    return this.nodes.get(id);
  }

  /**
   * Play `uci` from node `from`. If that move already exists there, returns
   * the existing child (no duplicates); otherwise adds it as the last
   * variation. Returns the child id, or null for an illegal move.
   */
  play(from, uci, kind = 'user') {
    const parent = this.nodes.get(from);
    if (!parent) return null;
    const norm = uci.toLowerCase();
    for (const c of parent.children) {
      if (this.nodes.get(c).uci === norm) return c;
    }
    const chess = new Chess(parent.fen);
    let m;
    try {
      m = chess.move(parseUci(norm));
    } catch {
      return null;
    }
    const exact = m.from + m.to + (m.promotion || '');
    return this.#add({ parent: from, fen: chess.fen(), uci: exact, san: m.san, ply: parent.ply + 1, kind });
  }

  /** Play a sequence from `from`; returns the last node id reached (stops at the first illegal move). */
  playLine(from, ucis, kind = 'user') {
    let at = from;
    for (const u of ucis) {
      const next = this.play(at, u, kind);
      if (!next) break;
      at = next;
    }
    return at;
  }

  parent(id) {
    return this.nodes.get(id)?.parent ?? null;
  }

  /** Main continuation (first child), or null at the end of a line. */
  next(id) {
    return this.nodes.get(id)?.children[0] ?? null;
  }

  /** End of the line that runs through `id` (following first children). */
  lineEnd(id) {
    let at = id;
    while (this.next(at)) at = this.next(at);
    return at;
  }

  /** Node ids from the root to `id`, inclusive. */
  path(id) {
    const out = [];
    for (let at = id; at !== null; at = this.parent(at)) out.unshift(at);
    return out;
  }

  /** Make `id`'s branch the main continuation at every fork on its path. */
  promote(id) {
    for (let at = id; this.parent(at) !== null; at = this.parent(at)) {
      const p = this.nodes.get(this.parent(at));
      p.children = [at, ...p.children.filter((c) => c !== at)];
    }
  }

  /** Delete a node and everything after it. Returns the parent id (where to go next). */
  remove(id) {
    const n = this.nodes.get(id);
    if (!n || n.parent === null) return id;
    const p = this.nodes.get(n.parent);
    p.children = p.children.filter((c) => c !== id);
    const drop = (x) => {
      for (const c of this.nodes.get(x).children) drop(c);
      this.nodes.delete(x);
    };
    drop(id);
    return n.parent;
  }

  /** Is `id` on the main line (only first children from the root)? */
  isMainline(id) {
    for (let at = id; this.parent(at) !== null; at = this.parent(at)) {
      if (this.nodes.get(this.parent(at)).children[0] !== at) return false;
    }
    return true;
  }

  /** Whose move a node was: 'w' or 'b' (the side that just moved). */
  mover(id) {
    return this.nodes.get(id).fen.split(' ')[1] === 'w' ? 'b' : 'w';
  }

  /** Full-move number of the move that led to `id`. */
  moveNumber(id) {
    const n = this.nodes.get(id);
    const full = +n.fen.split(' ')[5];
    return this.mover(id) === 'b' ? full - 1 : full;
  }

  /**
   * The move list as flat tokens, Lichess style: main line moves with each
   * fork's variations in brackets right after the main move at that ply.
   *   {t:'move', id, san, label, kind, depth}   label = "12." / "12…" / ""
   *   {t:'open', depth} / {t:'close', depth}
   */
  tokens() {
    const out = [];
    const line = (start, depth) => {
      let at = start;
      let needLabel = true;
      while (at) {
        const n = this.nodes.get(at);
        const white = this.mover(at) === 'w';
        const label = white ? `${this.moveNumber(at)}.` : needLabel ? `${this.moveNumber(at)}…` : '';
        out.push({ t: 'move', id: at, san: n.san, label, kind: n.kind, depth });
        needLabel = false;
        const p = this.nodes.get(n.parent);
        const siblings = p.children[0] === at ? p.children.slice(1) : [];
        for (const v of siblings) {
          out.push({ t: 'open', depth: depth + 1 });
          line(v, depth + 1);
          out.push({ t: 'close', depth: depth + 1 });
          needLabel = true;
        }
        at = n.children[0] ?? null;
      }
    };
    const root = this.nodes.get(this.root);
    if (root.children.length) {
      // variations of the very first move sit after it, like any other fork
      line(root.children[0], 0);
    }
    return out;
  }
}

/**
 * Tree for a puzzle: the solution as the main line, your wrong move (if
 * any) as a variation where you played it. Returns {tree, start, wrongId,
 * wrongParent} - start is where the board opens: the position where you
 * went wrong (so both moves can be compared), else the start.
 */
export function puzzleTree(p, wrong = null) {
  const tree = new MoveTree(p.fen);
  const sol = [];
  let at = tree.root;
  for (const u of p.solution) {
    const next = tree.play(at, u, 'solution');
    if (!next) break;
    sol.push(next);
    at = next;
  }
  let wrongId = null;
  let wrongParent = null;
  if (wrong && wrong.uci && Number.isInteger(wrong.ply) && wrong.ply >= 0 && wrong.ply <= sol.length) {
    wrongParent = wrong.ply === 0 ? tree.root : sol[wrong.ply - 1];
    const id = tree.play(wrongParent, wrong.uci, 'wrong');
    if (id && !sol.includes(id)) wrongId = id;
    else wrongParent = null;
  }
  return { tree, start: wrongParent ?? tree.root, wrongId, wrongParent, solution: sol };
}
