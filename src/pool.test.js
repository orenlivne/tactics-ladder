import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { Chess } from 'chess.js';
import { targetRating, decodeRow, pickRow, poolPuzzle, poolPuzzleNear, DIFF_OFFSET } from './pool.js';
import { PuzzleRun, parseUci } from './puzzle.js';

// A pool row built from a real API fixture: fenBefore = game minus last move.
function rowFromFixture(name) {
  const d = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));
  const c = new Chess();
  const sans = d.game.pgn.split(' ');
  sans.slice(0, -1).forEach((s) => c.move(s));
  return { d, row: [d.puzzle.id, c.fen(), [d.puzzle.lastMove, ...d.puzzle.solution].join(' '), d.puzzle.rating, d.puzzle.themes.join(' ')] };
}

test('targetRating follows Lichess difficulty offsets', () => {
  assert.equal(targetRating(1500, 'normal'), 1500);
  assert.equal(targetRating(1800, 'hardest'), 2400);
  assert.equal(targetRating(null, 'easiest'), 900);
  assert.deepEqual(Object.keys(DIFF_OFFSET), ['easiest', 'easier', 'normal', 'harder', 'hardest']);
});

test('decodeRow reproduces the API puzzle position and is solvable', () => {
  for (const name of ['oneMove', 'short', 'long', 'veryLong']) {
    const { d, row } = rowFromFixture(name);
    const p = decodeRow(row);
    assert.equal(p.puzzle.fen.split(' ').slice(0, 3).join(' '), d.puzzle.fen.split(' ').slice(0, 3).join(' '), name);
    assert.deepEqual(p.puzzle.solution, d.puzzle.solution);
    const run = new PuzzleRun(p);
    assert.equal(run.fenBeforeSetup(), row[1], 'intro animation starts from fenBefore');
    let res;
    for (let i = 0; i < p.puzzle.solution.length; i += 2) res = run.tryMove(p.puzzle.solution[i]);
    assert.equal(res.result, 'solved', name);
  }
});

test('pickRow prefers unseen puzzles near the target, widening as needed', () => {
  const rows = Array.from({ length: 100 }, (_, i) => [`p${i}`, '', '', 1000 + i * 20, '']);
  let r = pickRow(rows, 1500, new Set(), () => 0);
  assert.ok(Math.abs(r[3] - 1500) <= 75);
  const seen = new Set(rows.filter((x) => Math.abs(x[3] - 1500) <= 300).map((x) => x[0]));
  r = pickRow(rows, 1500, seen, () => 0.5);
  assert.ok(!seen.has(r[0]), 'skips seen');
  const all = new Set(rows.map((x) => x[0]));
  r = pickRow(rows, 1500, all, () => 0);
  assert.ok(Math.abs(r[3] - 1500) <= 60, 'all seen -> closest anyway');
  assert.equal(pickRow([], 1500), null);
});

test('poolPuzzle loads through fetch once and caches', async () => {
  const { row } = rowFromFixture('short');
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, json: async () => ({ puzzles: [row] }) }; };
  const a = await poolPuzzle('short', 'normal', 1500, new Set(), { fetchImpl, base: 'x' });
  const b = await poolPuzzle('short', 'hardest', 1500, new Set(), { fetchImpl, base: 'x' });
  assert.equal(a.puzzle.id, row[0]);
  assert.equal(b.source, 'pool');
  assert.equal(calls, 1);
  const bad = async () => ({ ok: false, status: 404 });
  await assert.rejects(poolPuzzle('nope', 'normal', 1500, new Set(), { fetchImpl: bad }), /missing/);
});

// Validate the shipped pool files themselves, if built.
const ANGLES = { oneMove: [1, 1], short: [2, 2], long: [3, 3], veryLong: [4, 99] };
for (const [angle, [lo, hi]] of Object.entries(ANGLES)) {
  const file = new URL(`../pool/${angle}.json`, import.meta.url);
  test(`pool/${angle}.json: every puzzle is legal, the right length, and well spread`, { skip: !existsSync(file) }, () => {
    const { puzzles } = JSON.parse(readFileSync(file));
    assert.ok(puzzles.length >= 300, `${puzzles.length} puzzles`);
    const ids = new Set();
    for (const row of puzzles) {
      assert.ok(!ids.has(row[0]), `duplicate ${row[0]}`);
      ids.add(row[0]);
      const p = decodeRow(row);
      const n = Math.ceil(p.puzzle.solution.length / 2);
      assert.ok(n >= lo && n <= hi, `${row[0]} has ${n} moves`);
      const c = new Chess(p.puzzle.fen);
      for (const u of p.puzzle.solution) c.move(parseUci(u));
    }
    // each difficulty level around a 1500 base has fresh material
    for (const off of Object.values(DIFF_OFFSET)) {
      const near = puzzles.filter((r) => Math.abs(r[3] - (1500 + off)) <= 150).length;
      assert.ok(near >= 30, `${angle} near ${1500 + off}: ${near}`);
    }
  });
}

test('poolPuzzleNear serves a puzzle rated close to the target rating', async () => {
  const { row } = rowFromFixture('short');
  const rows = [900, 1300, 1640, 1700, 2100].map((rating, i) => [`q${i}`, row[1], row[2], rating, row[4]]);
  const fetchImpl = async () => ({ ok: true, json: async () => ({ puzzles: rows }) });
  const opts = { fetchImpl, base: 'near-test', rand: () => 0 };
  // only one unseen row: the window widens until it finds it
  const p = await poolPuzzleNear('near-test-angle', 1650, new Set(['q0', 'q1', 'q3', 'q4']), opts);
  assert.equal(p.puzzle.id, 'q2');
  assert.equal(p.puzzle.rating, 1640);
  assert.equal(p.source, 'pool');
});
