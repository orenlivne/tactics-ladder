import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyze, blindSpots, strengths, firstAttempts, expectedMiss, confidence, missProfile,
  dailySeries, byLength, tagLabel, tagFamily, tagTip, themeUrl, TAG_INFO, FAMILIES,
} from './insights.js';
import { localDate } from './ladder.js';

let seed = 3;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
let nextId = 0;
const rec = (o) => ({ id: `p${nextId++}`, t: 1e12 + nextId * 1000, len: 2, rating: 1500, win: true, tags: [], src: 'app', ...o });

test('every TAG_INFO entry has a known family and a tip', () => {
  for (const [k, [label, fam, tip]] of Object.entries(TAG_INFO)) {
    assert.ok(label && tip, k);
    assert.ok(FAMILIES[fam], `${k} -> ${fam}`);
  }
  assert.equal(tagLabel('m:diagonal'), 'Diagonal key move');
  assert.equal(tagLabel('someNewTheme'), 'Some New Theme');
  assert.equal(tagFamily('hookMate'), 'king');
  assert.equal(tagFamily('vukovicMate'), 'king');
  assert.ok(tagTip('pin'));
  assert.equal(themeUrl('pin'), 'https://lichess.org/training/pin');
  assert.equal(themeUrl('m:diagonal'), null);
});

test('firstAttempts keeps only the earliest attempt at each puzzle', () => {
  const rs = [rec({ id: 'a', t: 5, win: true }), rec({ id: 'a', t: 1, win: false }), rec({ id: 'b', t: 3 })];
  const f = firstAttempts(rs);
  assert.deepEqual(f.map((r) => [r.id, r.t]), [['a', 1], ['b', 3]]);
});

test('expectedMiss is higher for harder rating buckets', () => {
  const rs = [];
  for (let i = 0; i < 60; i++) rs.push(rec({ rating: 1000, win: rand() < 0.9 }));
  for (let i = 0; i < 60; i++) rs.push(rec({ rating: 2000, win: rand() < 0.4 }));
  const p = expectedMiss(rs);
  assert.ok(p[0] < 0.25 && p[0] > 0.02, `easy ${p[0]}`);
  assert.ok(p[119] > 0.4, `hard ${p[119]}`);
  assert.deepEqual(expectedMiss([]), []);
});

test('blind spot detection is difficulty-adjusted', () => {
  // "hardTheme" only on hard puzzles, missed at the hard base rate -> NOT a blind spot.
  // "diag" spread over all ratings but missed far more than its peers -> blind spot.
  // "fork" missed less than expected -> strength.
  const rs = [];
  for (let i = 0; i < 400; i++) {
    const hard = i % 2 === 0;
    const tags = [];
    if (hard && rand() < 0.5) tags.push('hardTheme');
    let pMiss = hard ? 0.55 : 0.15;
    if (i % 5 === 0) { tags.push('m:diagonal'); pMiss = Math.min(0.95, pMiss + 0.35); }
    if (i % 7 === 1) { tags.push('fork'); pMiss = pMiss * 0.2; }
    rs.push(rec({ rating: hard ? 2000 : 1100, win: rand() >= pMiss, tags }));
  }
  const a = analyze(rs);
  const row = (k) => a.tags.find((t) => t.key === k);
  assert.ok(row('m:diagonal').z > 2.33, `diag z=${row('m:diagonal').z}`);
  assert.ok(Math.abs(row('hardTheme').z) < 1.64, `hardTheme z=${row('hardTheme').z}`);
  assert.ok(row('hardTheme').missRate > a.missRate, 'raw miss rate would have flagged it');
  assert.ok(row('fork').z < -1.64, `fork z=${row('fork').z}`);
  assert.equal(blindSpots(a)[0].key, 'm:diagonal');
  assert.ok(!blindSpots(a).some((t) => t.key === 'hardTheme'));
  assert.equal(strengths(a)[0].key, 'fork');
  const geo = a.families.find((f) => f.key === 'geometry');
  assert.ok(geo && geo.z > 2, 'geometry family inherits the diagonal problem');
});

test('analyze ignores reviews/repeats, wrong-move tags and tiny samples', () => {
  const rs = [rec({ id: 'x', tags: ['pin', 'w:played-check'], win: false })];
  for (let i = 0; i < 3; i++) rs.push(rec({ id: 'x', t: 2e12 + i, win: true, tags: ['pin'] }));
  const a = analyze(rs, { minN: 1 });
  assert.equal(a.n, 1);
  assert.equal(a.tags.length, 1);
  assert.equal(a.tags[0].key, 'pin');
  assert.equal(analyze(rs).tags.length, 0, 'n < 5 hidden by default');
  assert.equal(analyze([]).missRate, 0);
});

test('confidence thresholds', () => {
  assert.equal(confidence(3), 'strong');
  assert.equal(confidence(2), 'moderate');
  assert.equal(confidence(1.3), 'tentative');
  assert.equal(confidence(1), null);
});

test('missProfile counts kinds of mistakes', () => {
  const rs = [
    rec({ win: false, fail: { at: 1, tags: ['w:played-check', 'w:needed-quiet', 'w:other-piece'] } }),
    rec({ win: false, fail: { at: 2, tags: ['w:played-capture', 'w:needed-check', 'w:right-piece'] } }),
    rec({ win: false, fail: { at: 1, tags: ['w:played-quiet', 'w:needed-quiet', 'w:right-piece', 'w:right-square'] } }),
    rec({ win: false, src: 'lichess' }),
    rec({ win: true }),
  ];
  const m = missProfile(rs);
  assert.equal(m.n, 3);
  assert.equal(m.firstMove, 2);
  assert.equal(m.laterMove, 1);
  assert.equal(m.quietNeeded, 2);
  assert.equal(m.forcingInsteadOfQuiet, 1);
  assert.equal(m.captureInsteadOfCheck, 1);
  assert.equal(m.rightPieceWrongSquare, 1);
  assert.equal(m.wrongPiece, 1);
});

test('dailySeries buckets by local date, oldest first', () => {
  const now = new Date(2026, 10, 30, 9).getTime();
  const day = 86400000;
  const rs = [rec({ t: now, win: true }), rec({ t: now - 3600000, win: false }), rec({ t: now - 2 * day }), rec({ t: now - 40 * day })];
  const s = dailySeries(rs, now, 7, localDate);
  assert.equal(s.length, 7);
  assert.equal(s[6].date, '2026-11-30');
  assert.deepEqual([s[6].n, s[6].solved], [2, 1]);
  assert.equal(s[4].n, 1);
  assert.equal(s.reduce((a, d) => a + d.n, 0), 3);
});

test('byLength accuracy and median time', () => {
  const rs = [rec({ len: 1, secs: 10 }), rec({ len: 1, secs: 30, win: false }), rec({ len: 1, secs: 20 }), rec({ len: 3, src: 'lichess' })];
  const b = byLength(rs);
  assert.deepEqual(b[0], { len: 1, n: 3, solved: 2, medianSecs: 20 });
  assert.equal(b[2].medianSecs, null);
  assert.equal(b[3].n, 0);
});
