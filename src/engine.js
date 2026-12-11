// Stockfish in the browser: UCI parsing (pure) and a small driver around the
// engine worker (vendor/stockfish, Stockfish 19 lite, single-threaded WASM).
//
// The driver's one job beyond plumbing is never to show lines for the wrong
// position: when you step through moves quickly it stops the running search,
// waits for the engine's `bestmove` (which ends it), drops anything that
// arrives in between and only then starts the newest position.

import { Chess } from 'chess.js';
import { parseUci } from './puzzle.js';

export const ENGINE_URL = 'vendor/stockfish/stockfish-19-lite-single.js';
export const DEFAULT_MULTIPV = 3;
export const DEFAULT_DEPTH = 20;
export const DEFAULT_MOVETIME = 8000; // ms cap, so a phone never spins for long

/**
 * Parse one `info` line. Returns {depth, multipv, score, pv, nodes} or null
 * for lines without a principal variation or with only a bound (those are
 * provisional and would make the numbers flicker).
 * score: {cp} or {mate}, from the side to move's point of view (raw UCI).
 */
export function parseInfo(line) {
  if (!line.startsWith('info ') || !line.includes(' pv ')) return null;
  const tok = line.split(/\s+/);
  const out = { depth: 0, multipv: 1, score: null, pv: [], nodes: 0 };
  for (let i = 1; i < tok.length; i++) {
    const t = tok[i];
    if (t === 'depth') out.depth = +tok[++i];
    else if (t === 'multipv') out.multipv = +tok[++i];
    else if (t === 'nodes') out.nodes = +tok[++i];
    else if (t === 'score') {
      const kind = tok[++i];
      const v = +tok[++i];
      if (kind === 'cp') out.score = { cp: v };
      else if (kind === 'mate') out.score = { mate: v };
      if (tok[i + 1] === 'lowerbound' || tok[i + 1] === 'upperbound') return null;
    } else if (t === 'pv') {
      out.pv = tok.slice(i + 1).filter(Boolean);
      break;
    }
  }
  if (!out.score || !out.pv.length) return null;
  return out;
}

/** Turn a side-to-move score into White's point of view. turn: 'w' | 'b'. */
export function whitePov(score, turn) {
  if (turn === 'w') return { ...score };
  return 'mate' in score ? { mate: -score.mate } : { cp: -score.cp };
}

/** "+1.3", "−0.4", "0.0", "#3", "#−2" (White's point of view). */
export function evalText(score) {
  if (!score) return '…';
  if ('mate' in score) {
    if (score.mate === 0) return '#';
    return score.mate > 0 ? `#${score.mate}` : `#−${-score.mate}`;
  }
  const p = score.cp / 100;
  if (Math.abs(p) < 0.05) return '0.0';
  return p > 0 ? `+${p.toFixed(1)}` : `−${(-p).toFixed(1)}`;
}

/**
 * Share of the eval bar that is White's, 0..1 (0.5 = equal). Same curve as
 * Lichess (winning chances from centipawns); mates fill the bar.
 */
export function whiteShare(score) {
  if (!score) return 0.5;
  if ('mate' in score) return score.mate > 0 ? 1 : score.mate < 0 ? 0 : 0.5;
  const cp = Math.max(-1000, Math.min(1000, score.cp));
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

/** Sort key: higher is better for White. */
export function scoreValue(score) {
  if ('mate' in score) return score.mate > 0 ? 100000 - score.mate : -100000 - score.mate;
  return score.cp;
}

/**
 * SAN for a principal variation, with move numbers: "12. Nf3 Kg8 13. Qh7#".
 * Stops at the first move that isn't legal (never throws). Returns
 * {text, moves:[{uci, san, label}]}.
 */
export function pvSan(fen, pv, max = 10) {
  const c = new Chess(fen);
  const moves = [];
  for (const uci of pv.slice(0, max)) {
    const white = c.turn() === 'w';
    const n = c.moveNumber();
    let m;
    try {
      m = c.move(parseUci(uci));
    } catch {
      break;
    }
    moves.push({ uci, san: m.san, label: white ? `${n}.` : moves.length === 0 ? `${n}…` : '' });
  }
  return { moves, text: moves.map((m) => (m.label ? `${m.label} ${m.san}` : m.san)).join(' ') };
}

/** Game over: {text, eval, share} for positions the engine has nothing to say about, else null. */
export function terminal(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) {
    const white = c.turn() === 'b';
    return { text: `Checkmate · ${white ? 'White' : 'Black'} wins`, eval: white ? '1–0' : '0–1', share: white ? 1 : 0 };
  }
  if (c.isStalemate()) return { text: 'Stalemate', eval: '½–½', share: 0.5 };
  if (c.isInsufficientMaterial()) return { text: 'Insufficient material', eval: '½–½', share: 0.5 };
  return null;
}

/**
 * Score of a position after `uci` was played from `fen`, from the point of
 * view of the side that played it (so + is good for the mover). Checkmate
 * delivered is {mate: 0} (shown as "#"). Returns {cp}|{mate}, or null for an
 * illegal move.
 */
export function moverScore(fen, uci, engineScoreWhite) {
  const c = new Chess(fen);
  const mover = c.turn();
  try {
    c.move(parseUci(uci));
  } catch {
    return null;
  }
  if (c.isCheckmate()) return { mate: 0 };
  if (c.isDraw()) return { cp: 0 };
  if (!engineScoreWhite) return null;
  return mover === 'w' ? { ...engineScoreWhite } : whitePov(engineScoreWhite, 'b');
}

/** The position after a move (or null if illegal). */
export function fenAfter(fen, uci) {
  const c = new Chess(fen);
  try {
    c.move(parseUci(uci));
  } catch {
    return null;
  }
  return c.fen();
}

/**
 * Evaluate several candidate moves from `fen`, one after the other.
 * Resolves to [{uci, score}] (mover's point of view, see moverScore).
 * If something else takes the engine meanwhile, it never resolves.
 */
export async function evalMoves(engine, fen, ucis, depth = 14) {
  const out = [];
  for (const uci of ucis) {
    const after = fenAfter(fen, uci);
    if (!after) {
      out.push({ uci, score: null });
      continue;
    }
    const done = moverScore(fen, uci, null);
    if (done) {
      out.push({ uci, score: done });
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const u = await new Promise((resolve) => engine.analyse(after, { multipv: 1, depth }, (x) => { if (x.done) resolve(x); }));
    out.push({ uci, score: moverScore(fen, uci, u.lines[0]?.score) });
  }
  return out;
}

/**
 * Driver for one engine worker. makeWorker() returns an object with
 * postMessage(string), terminate() and an assignable onmessage; it is called
 * lazily on the first analyse().
 *
 * analyse(fen, opts, onUpdate) - onUpdate({fen, depth, lines, done}) where
 * lines = [{multipv, score (White POV), pv:[uci]}] sorted best first.
 */
export class Engine {
  constructor(makeWorker) {
    this.makeWorker = makeWorker;
    this.worker = null;
    this.ready = false;
    this.searching = false; // a `go` was sent and its `bestmove` hasn't come
    this.stopping = false;
    this.current = null; // the request the running search belongs to
    this.want = null; // the newest request (what should run)
    this.multipv = 0;
    this.seq = 0;
    this.log = null; // optional (dir, line) => void for debugging
  }

  #boot() {
    if (this.worker) return;
    this.worker = this.makeWorker();
    this.worker.onmessage = (e) => {
      const data = typeof e === 'string' ? e : e?.data;
      if (typeof data !== 'string') return;
      for (const line of data.split('\n')) if (line) this.#onLine(line.trim());
    };
    this.#send('uci');
  }

  #send(cmd) {
    this.log?.('>', cmd);
    this.worker.postMessage(cmd);
  }

  analyse(fen, { multipv = DEFAULT_MULTIPV, depth = DEFAULT_DEPTH, movetime = DEFAULT_MOVETIME } = {}, onUpdate = () => {}) {
    this.#boot();
    this.want = { id: ++this.seq, fen, multipv, depth, movetime, onUpdate, turn: fen.split(' ')[1] === 'b' ? 'b' : 'w', lines: new Map(), depthSeen: 0 };
    this.#pump();
    return this.want.id;
  }

  /** Stop analysing (keeps the engine loaded for next time). */
  stop() {
    this.want = null;
    this.#pump();
  }

  destroy() {
    this.want = null;
    this.current = null;
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.searching = false;
    this.stopping = false;
    this.multipv = 0;
  }

  #pump() {
    if (!this.ready) return;
    if (this.searching) {
      if (this.current !== this.want && !this.stopping) {
        this.stopping = true;
        this.#send('stop');
      }
      return;
    }
    const req = this.want;
    if (!req || req === this.current) return;
    this.current = req;
    if (this.multipv !== req.multipv) {
      this.#send(`setoption name MultiPV value ${req.multipv}`);
      this.multipv = req.multipv;
    }
    this.#send(`position fen ${req.fen}`);
    this.#send(`go depth ${req.depth} movetime ${req.movetime}`);
    this.searching = true;
    this.stopping = false;
  }

  #onLine(line) {
    this.log?.('<', line);
    if (line === 'uciok') {
      this.#send('isready');
      return;
    }
    if (line === 'readyok') {
      this.ready = true;
      this.#pump();
      return;
    }
    if (line.startsWith('bestmove')) {
      const req = this.current;
      this.searching = false;
      this.stopping = false;
      if (req && req === this.want) {
        req.onUpdate(this.#snapshot(req, true));
        this.want = null; // finished: nothing more to run
      }
      this.current = null;
      this.#pump();
      return;
    }
    const req = this.current;
    if (!req || req !== this.want || this.stopping) return; // stale search: drop
    const info = parseInfo(line);
    if (!info || info.multipv > req.multipv) return;
    req.lines.set(info.multipv, { multipv: info.multipv, depth: info.depth, score: whitePov(info.score, req.turn), pv: info.pv });
    req.depthSeen = Math.max(req.depthSeen, info.depth);
    req.onUpdate(this.#snapshot(req, false));
  }

  #snapshot(req, done) {
    const lines = [...req.lines.values()].sort((a, b) => a.multipv - b.multipv);
    return { id: req.id, fen: req.fen, depth: req.depthSeen, lines, done };
  }
}

/** The app's engine: one worker, created on first use. */
let shared = null;
export function sharedEngine() {
  if (!shared) shared = new Engine(() => new Worker(ENGINE_URL));
  return shared;
}
