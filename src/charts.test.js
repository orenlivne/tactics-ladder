import { test } from 'node:test';
import assert from 'node:assert/strict';
import { niceTicks, lineChart, stackedBars, stepSpark, liftColor } from './charts.js';

test('niceTicks covers the range with round steps', () => {
  assert.deepEqual(niceTicks(1430, 1690, 3), [1400, 1500, 1600, 1700]);
  assert.deepEqual(niceTicks(0, 7, 2), [0, 5, 10]);
  const flat = niceTicks(1500, 1500, 3);
  assert.ok(flat[0] < 1500 && flat.at(-1) > 1500, 'a flat series still gets a range');
});

const noBad = (svg) => assert.ok(!/NaN|undefined|Infinity/.test(svg), svg.slice(0, 200));

test('lineChart: dots only where there is data, the line breaks at gaps', () => {
  const pts = [{ label: 'a', y: 1500, tip: 't1' }, { label: 'b', y: null, tip: 't2' }, { label: 'c', y: 1600, tip: 't3' }, { label: 'd', y: 1650, tip: 't4' }];
  const svg = lineChart(pts, { width: 350 });
  noBad(svg);
  assert.equal((svg.match(/<circle/g) || []).length, 3);
  assert.equal((svg.match(/data-tip=/g) || []).length, 4, 'every column hoverable');
  const d = svg.match(/class="line" d="([^"]+)"/)[1];
  assert.equal((d.match(/M/g) || []).length, 2, 'gap starts a new segment');
  assert.match(svg, /width="350"/);
  assert.match(lineChart([{ label: 'x', y: null, tip: '' }], { width: 300 }), /Not enough data/);
});

test('stackedBars and stepSpark render clean SVG', () => {
  const svg = stackedBars([{ label: 'w1', solved: 3, missed: 1, tip: 'a' }, { label: 'w2', solved: 0, missed: 0, tip: 'b' }], { width: 300 });
  noBad(svg);
  assert.equal((svg.match(/b-solved/g) || []).length, 1);
  assert.equal((svg.match(/b-missed/g) || []).length, 1);
  const sp = stepSpark([{ level: 1, tip: 'a' }, { level: null, tip: 'b' }, { level: 3, tip: 'c' }], { width: 200 });
  noBad(sp);
  assert.match(sp, /var\(--l3\)/, 'current level dot in its rung colour');
  noBad(stepSpark([{ level: 2, tip: 'only' }], { width: 200 }));
});

test('liftColor: red above 1, blue below, grey at 1, clamped', () => {
  assert.match(liftColor(2), /--missed/);
  assert.match(liftColor(0.5), /--solved/);
  assert.match(liftColor(1), / 0%/);
  assert.equal(liftColor(100), liftColor(50));
});
