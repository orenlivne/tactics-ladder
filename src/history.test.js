import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appRecord, lichessRecord, mergeRecords, parseNdjson, puzzleLen, filterSince } from './history.js';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url)));
const H = 3600 * 1000;

const activity = {
  date: 1793058159900,
  win: true,
  puzzle: {
    id: '0haqU', rating: 1167, plays: 24913,
    solution: ['d4d3', 'e4c5', 'd3c2', 'c5b7', 'c2c1q'],
    themes: ['endgame', 'advancedPawn', 'crushing', 'long', 'promotion', 'discoveredAttack'],
    fen: '6k1/1q3p2/5prp/2b5/3pN3/1PP2P1P/2Q1R1P1/6K1 b - - 0 1', lastMove: 'f2f3',
  },
};

test('puzzleLen caps at 4', () => {
  assert.equal(puzzleLen(['a']), 1);
  assert.equal(puzzleLen(['a', 'b', 'c']), 2);
  assert.equal(puzzleLen(new Array(11).fill('x')), 4);
});

test('lichessRecord from the API example', () => {
  const r = lichessRecord(activity);
  assert.equal(r.id, '0haqU');
  assert.equal(r.len, 3);
  assert.equal(r.src, 'lichess');
  assert.ok(r.tags.includes('m:black'));
  assert.ok(r.tags.includes('m:promotion'));
  assert.ok(r.tags.includes('discoveredAttack'));
  assert.ok(!r.tags.includes('crushing'));
});

test('appRecord keeps timing, level and the miss description', () => {
  const p = fx('short').puzzle;
  const r = appRecord({ puzzle: p, t: 5, win: false, secs: 12.34, level: 2, review: false, fail: { at: 1, tags: ['w:played-check'] } });
  assert.equal(r.secs, 12.3);
  assert.equal(r.len, 2);
  assert.deepEqual(r.fail, { at: 1, tags: ['w:played-check'] });
  assert.equal(appRecord({ puzzle: p, t: 5, win: true, secs: 1, level: 2 }).fail, undefined);
});

test('merge: Lichess copy of an app attempt is dropped; real repeats kept', () => {
  const app = { id: 'a', t: 10 * H, win: false, src: 'app', tags: [] };
  const synced = { id: 'a', t: 10 * H + 5000, win: false, src: 'lichess', tags: [] };
  const later = { id: 'a', t: 40 * H, win: true, src: 'lichess', tags: [] };
  const other = { id: 'b', t: 1 * H, win: true, src: 'lichess', tags: [] };
  const { log, added } = mergeRecords([app], [synced, later, other]);
  assert.equal(added, 2);
  assert.deepEqual(log.map((r) => [r.id, r.src]), [['b', 'lichess'], ['a', 'app'], ['a', 'lichess']]);
  const again = mergeRecords(log, [synced, later, other]);
  assert.equal(again.added, 0, 're-import is idempotent');
});

test('merge caps the log to the newest records', () => {
  const rs = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, t: i, src: 'app', win: true, tags: [] }));
  const { log } = mergeRecords([], rs, 4);
  assert.deepEqual(log.map((r) => r.t), [6, 7, 8, 9]);
});

test('parseNdjson skips blank and broken lines', () => {
  assert.deepEqual(parseNdjson('{"a":1}\n\n{bad\n{"b":2}\n'), [{ a: 1 }, { b: 2 }]);
});

test('filterSince', () => {
  const rs = [{ t: 1 }, { t: 5 }];
  assert.equal(filterSince(rs, 0).length, 2);
  assert.equal(filterSince(rs, 3).length, 1);
});
