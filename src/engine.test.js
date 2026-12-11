import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import {
  parseInfo, whitePov, evalText, whiteShare, scoreValue, pvSan, terminal, Engine, moverScore, fenAfter, evalMoves,
} from './engine.js';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url)));

// --- parsing -----------------------------------------------------------------

test('parseInfo reads depth, multipv, score and pv', () => {
  const i = parseInfo('info depth 14 seldepth 20 multipv 2 score cp -37 nodes 12345 nps 1 time 9 pv e2e4 e7e5 g1f3');
  assert.deepEqual(i, { depth: 14, multipv: 2, score: { cp: -37 }, pv: ['e2e4', 'e7e5', 'g1f3'], nodes: 12345 });
  assert.deepEqual(parseInfo('info depth 3 score mate -2 pv a1a8').score, { mate: -2 });
  assert.equal(parseInfo('info depth 3 multipv 1 score cp 5 lowerbound nodes 1 pv e2e4'), null, 'bounds are provisional');
  assert.equal(parseInfo('info string NNUE evaluation using nn.bin'), null);
  assert.equal(parseInfo('info depth 1 currmove e2e4 currmovenumber 1'), null);
  assert.equal(parseInfo('bestmove e2e4'), null);
});

test('scores are shown from White’s point of view', () => {
  assert.deepEqual(whitePov({ cp: 50 }, 'b'), { cp: -50 });
  assert.deepEqual(whitePov({ mate: 3 }, 'b'), { mate: -3 });
  assert.deepEqual(whitePov({ cp: 50 }, 'w'), { cp: 50 });
  assert.equal(evalText({ cp: 134 }), '+1.3');
  assert.equal(evalText({ cp: -40 }), '−0.4');
  assert.equal(evalText({ cp: 2 }), '0.0');
  assert.equal(evalText({ mate: 3 }), '#3');
  assert.equal(evalText({ mate: -2 }), '#−2');
  assert.equal(evalText(null), '…');
});

test('eval bar share and ordering', () => {
  assert.equal(whiteShare({ cp: 0 }), 0.5);
  assert.ok(whiteShare({ cp: 300 }) > 0.7 && whiteShare({ cp: 300 }) < 0.8);
  assert.equal(whiteShare({ cp: 99999 }), whiteShare({ cp: 1000 }), 'clamped');
  assert.equal(whiteShare({ mate: 2 }), 1);
  assert.equal(whiteShare({ mate: -2 }), 0);
  const order = [{ mate: -1 }, { mate: -5 }, { cp: -300 }, { cp: 0 }, { cp: 300 }, { mate: 5 }, { mate: 1 }];
  const sorted = [...order].sort((a, b) => scoreValue(a) - scoreValue(b));
  assert.deepEqual(sorted, order);
});

test('pvSan numbers moves and stops at an illegal move', () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  assert.equal(pvSan(fen, ['f1b5', 'a7a6', 'b5a4']).text, '3. Bb5 a6 4. Ba4');
  const black = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
  assert.equal(pvSan(black, ['a7a6', 'b5a4']).text, '3… a6 4. Ba4');
  assert.equal(pvSan(fen, ['f1b5', 'h1h8', 'a7a6']).moves.length, 1);
  assert.equal(pvSan(fen, ['f1b5', 'a7a6', 'b5a4'], 2).moves.length, 2);
});

test('terminal positions', () => {
  const t = terminal('R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1');
  assert.equal(t.share, 1);
  assert.match(t.text, /Checkmate · White wins/);
  assert.equal(terminal('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').text, 'Stalemate');
  assert.equal(terminal('8/8/8/8/8/5k2/8/5K2 w - - 0 1').eval, '½–½');
  assert.equal(terminal(fx('long').puzzle.fen), null);
});

test('moverScore: + is good for whoever played the move', () => {
  const fen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
  assert.deepEqual(moverScore(fen, 'a1a8', null), { mate: 0 }, 'mate delivered');
  assert.equal(evalText(moverScore(fen, 'a1a8', null)), '#');
  assert.deepEqual(moverScore(fen, 'a1a2', { cp: 120 }), { cp: 120 }, 'white moved: white POV as is');
  const b = '6k1/5ppp/8/8/8/8/5PPP/r5K1 b - - 0 1';
  assert.deepEqual(moverScore('r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', 'a8a2', { cp: -300 }), { cp: 300 }, 'black moved: flipped');
  assert.equal(moverScore(fen, 'a1h8', { cp: 1 }), null, 'illegal');
  assert.equal(fenAfter(b, 'a1a2').split(' ')[1], 'w');
  assert.equal(fenAfter(b, 'h1h2'), null);
});

// --- driver with a scripted fake engine ----------------------------------------

function fakeWorker() {
  const w = { sent: [], terminated: false, onmessage: null };
  w.postMessage = (cmd) => w.sent.push(cmd);
  w.terminate = () => { w.terminated = true; };
  w.emit = (...lines) => lines.forEach((l) => w.onmessage({ data: l }));
  return w;
}
const FEN_A = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
const FEN_B = '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1';

test('driver: handshake, then position + go; lines sorted, White POV', () => {
  const w = fakeWorker();
  const eng = new Engine(() => w);
  const ups = [];
  eng.analyse(FEN_B, { multipv: 2, depth: 10 }, (u) => ups.push(u));
  assert.deepEqual(w.sent, ['uci']);
  w.emit('id name Fake', 'uciok');
  assert.deepEqual(w.sent, ['uci', 'isready']);
  w.emit('readyok');
  assert.deepEqual(w.sent.slice(2), ['setoption name MultiPV value 2', `position fen ${FEN_B}`, 'go depth 10 movetime 8000']);
  w.emit('info depth 5 multipv 2 score cp 30 pv h7h6', 'info depth 5 multipv 1 score cp 80 pv g8f8');
  const last = ups.at(-1);
  assert.equal(last.done, false);
  assert.deepEqual(last.lines.map((l) => l.multipv), [1, 2]);
  assert.deepEqual(last.lines[0].score, { cp: -80 }, 'black to move: flipped');
  w.emit('bestmove g8f8');
  assert.equal(ups.at(-1).done, true);
  assert.equal(ups.at(-1).depth, 5);
});

test('driver: switching positions mid-search never shows the old position’s lines', () => {
  const w = fakeWorker();
  const eng = new Engine(() => w);
  const seen = [];
  eng.analyse(FEN_A, {}, (u) => seen.push(['A', u.fen]));
  w.emit('uciok', 'readyok');
  w.emit('info depth 3 multipv 1 score cp 900 pv a1a8');
  // user steps twice quickly: B, then back to A
  eng.analyse(FEN_B, {}, (u) => seen.push(['B', u.fen]));
  assert.equal(w.sent.at(-1), 'stop');
  const finalSeen = [];
  eng.analyse(FEN_A, {}, (u) => finalSeen.push(u));
  assert.equal(w.sent.filter((c) => c === 'stop').length, 1, 'one stop is enough');
  // lines still in flight from the old search are dropped
  w.emit('info depth 4 multipv 1 score cp 950 pv a1a8');
  assert.equal(finalSeen.length, 0);
  w.emit('bestmove a1a8');
  // B was skipped entirely; the newest request (A again) starts
  assert.equal(w.sent.at(-1), 'go depth 20 movetime 8000');
  assert.equal(w.sent.at(-2), `position fen ${FEN_A}`);
  assert.ok(!w.sent.includes(`position fen ${FEN_B}`));
  w.emit('info depth 1 multipv 1 score mate 1 pv a1a8');
  assert.equal(finalSeen.length, 1);
  assert.deepEqual(finalSeen[0].lines[0].score, { mate: 1 });
  assert.equal(seen.filter(([k]) => k === 'B').length, 0);
});

test('driver: stop() halts, extra info ignored, destroy() terminates', () => {
  const w = fakeWorker();
  const eng = new Engine(() => w);
  const ups = [];
  eng.analyse(FEN_A, {}, (u) => ups.push(u));
  w.emit('uciok', 'readyok');
  eng.stop();
  assert.equal(w.sent.at(-1), 'stop');
  w.emit('info depth 9 multipv 1 score cp 1 pv a1a8', 'bestmove a1a8');
  assert.equal(ups.length, 0);
  eng.analyse(FEN_B, { multipv: 3 }, () => {});
  assert.ok(!w.sent.includes('setoption name MultiPV value 3') || w.sent.filter((c) => c.startsWith('setoption')).length === 1);
  eng.destroy();
  assert.equal(w.terminated, true);
});

test('driver: requests before the engine is ready wait, only the newest runs', () => {
  const w = fakeWorker();
  const eng = new Engine(() => w);
  eng.analyse(FEN_A, {}, () => {});
  eng.analyse(FEN_B, {}, () => {});
  w.emit('uciok', 'readyok');
  assert.equal(w.sent.filter((c) => c.startsWith('position')).length, 1);
  assert.ok(w.sent.includes(`position fen ${FEN_B}`));
});

// --- the real engine (the same WASM build the app ships), run under Node ----------

const ENGINE_JS = fileURLToPath(new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url));

function nodeWorker() {
  const p = spawn(process.execPath, [ENGINE_JS], { stdio: ['pipe', 'pipe', 'ignore'] });
  const w = { onmessage: null };
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    const parts = buf.split('\n');
    buf = parts.pop();
    for (const l of parts) w.onmessage?.({ data: l });
  });
  w.postMessage = (cmd) => p.stdin.write(`${cmd}\n`);
  w.terminate = () => p.kill();
  return w;
}

function analyseOnce(eng, fen, opts) {
  return new Promise((resolve) => eng.analyse(fen, opts, (u) => { if (u.done) resolve(u); }));
}

test('real engine: finds each fixture puzzle’s first move, with 3 lines', { timeout: 60000 }, async () => {
  const eng = new Engine(nodeWorker);
  try {
    for (const n of ['mateIn1', 'oneMove', 'short', 'long']) {
      const p = fx(n).puzzle;
      const u = await analyseOnce(eng, p.fen, { multipv: 3, depth: 16 });
      assert.equal(u.fen, p.fen);
      assert.equal(u.lines[0].pv[0], p.solution[0], `${n}: engine best = puzzle answer`);
      assert.ok(u.lines.length >= 2, `${n}: several lines`);
      // best line first, from White's point of view
      const white = p.fen.split(' ')[1] === 'w';
      const v = u.lines.map((l) => scoreValue(l.score) * (white ? 1 : -1));
      for (let i = 1; i < v.length; i++) assert.ok(v[i - 1] >= v[i], `${n}: lines ordered`);
      assert.ok(pvSan(p.fen, u.lines[0].pv).moves.length >= 1, 'pv is legal');
    }
  } finally {
    eng.destroy();
  }
});

test('real engine: rapid stepping ends on the last position only', { timeout: 60000 }, async () => {
  const eng = new Engine(nodeWorker);
  try {
    const fens = ['oneMove', 'short', 'long', 'veryLong', 'mateIn1'].map((n) => fx(n).puzzle.fen);
    const got = [];
    for (const f of fens.slice(0, -1)) eng.analyse(f, { depth: 18 }, (u) => got.push(u.fen));
    const last = fens.at(-1);
    const u = await analyseOnce(eng, last, { depth: 12 });
    assert.equal(u.fen, last);
    assert.deepEqual(u.lines[0].score, whitePov({ mate: 1 }, last.split(' ')[1]));
    // anything delivered for earlier positions came before the switch, never after
    assert.ok(got.every((f) => f === fens[0]), 'only the first search could report before it was stopped');
  } finally {
    eng.destroy();
  }
});

test('real engine: evalMoves scores your move against the best one', { timeout: 60000 }, async () => {
  const eng = new Engine(nodeWorker);
  try {
    const p = fx('short').puzzle;
    const c = new Chess(p.fen);
    const bad = c.moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion || '')).find((u) => u !== p.solution[0]);
    const [yours, best] = await evalMoves(eng, p.fen, [bad, p.solution[0]], 12);
    assert.equal(best.uci, p.solution[0]);
    assert.ok(scoreValue(best.score) > scoreValue(yours.score), `best ${evalText(best.score)} > yours ${evalText(yours.score)}`);
    const mate = fx('mateIn1').puzzle;
    const [m] = await evalMoves(eng, mate.fen, [mate.solution[0]]);
    assert.equal(evalText(m.score), '#');
  } finally {
    eng.destroy();
  }
});

const native = spawnSync('stockfish', [], { input: 'quit\n' }).status === 0;

// Ask the native engine and wait for its answer (it quits on end-of-input).
function nativeBest(fen, depth) {
  return new Promise((resolve) => {
    const p = spawn('stockfish', [], { stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/bestmove (\S+)/);
      if (m) { p.stdin.end('quit\n'); resolve(m[1]); }
    });
    p.stdin.write(`position fen ${fen}\ngo depth ${depth}\n`);
  });
}

test('real engine agrees with the native Stockfish on this machine', { skip: !native && 'native stockfish not installed', timeout: 60000 }, async () => {
  const eng = new Engine(nodeWorker);
  try {
    for (const n of ['mateIn1', 'oneMove', 'short', 'long', 'veryLong']) {
      const p = fx(n).puzzle;
      const nat = await nativeBest(p.fen, 18);
      const u = await analyseOnce(eng, p.fen, { multipv: 1, depth: 18 });
      assert.equal(nat, p.solution[0], `${n}: native finds the puzzle move`);
      assert.equal(u.lines[0].pv[0], nat, `${n}: wasm and native agree`);
    }
  } finally {
    eng.destroy();
  }
});
