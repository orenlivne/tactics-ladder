// Insights screen: stats, trends, blind spots, how you miss, data import/export.

import {
  analyze, blindSpots, strengths, confidence, missProfile, dailySeries, byLength,
  tagTip, tagFamily, themeUrl, FAMILIES, firstAttempts,
} from './insights.js';
import { lichessRecord, mergeRecords, filterSince } from './history.js';
import { localDate, CATEGORIES, LEVEL_LABELS } from './ladder.js';
import { weeklyTrend, weeksSpan, levelHistory, familyTrend } from './trends.js';
import { lineChart, stackedBars, stepSpark, liftColor } from './charts.js';
import * as lichess from './lichess.js';

const DAY = 86400000;
const RANGES = [
  { key: 'all', label: 'All time', days: 0 },
  { key: '90', label: '90 days', days: 90 },
  { key: '30', label: '30 days', days: 30 },
];
const LEN_LABEL = ['', '1 move', '2 moves', '3 moves', '4+ moves'];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pct = (x) => `${Math.round(100 * x)}%`;

let range = 'all';

export function renderInsights(app, ctx) {
  const { store } = ctx;
  const log = store.loadLog();
  const now = Date.now();
  const r = RANGES.find((x) => x.key === range);
  const recs = filterSince(log, r.days ? now - r.days * DAY : 0);
  const a = analyze(recs);
  const spots = blindSpots(a);
  const strong = strengths(a);
  const miss = missProfile(recs);
  const series = dailySeries(log, now, 30, localDate);
  const lens = byLength(recs);
  const appN = recs.filter((x) => x.src === 'app').length;
  const liN = recs.length - appN;
  const meta = store.loadLogMeta();
  const solvedRatings = recs.filter((x) => x.win && x.rating).map((x) => x.rating);
  const avgSolved = solvedRatings.length ? Math.round(solvedRatings.reduce((s, x) => s + x, 0) / solvedRatings.length) : null;
  const appTimes = recs.filter((x) => x.src === 'app' && Number.isFinite(x.secs)).map((x) => x.secs).sort((p, q) => p - q);
  const medTime = appTimes.length ? Math.round(appTimes[Math.floor(appTimes.length / 2)]) : null;
  const firstById = new Map(firstAttempts(recs).map((x) => [x.id, x]));
  const weeks = r.days ? Math.max(4, Math.ceil(r.days / 7)) : weeksSpan(log, now);
  const wk = weeklyTrend(log, now, weeks);
  const months = r.days ? Math.max(2, Math.ceil(r.days / 30)) : Math.max(3, Math.min(6, Math.ceil(weeksSpan(log, now, 1, 60) / 4.35)));
  const ft = familyTrend(log, now, months, { minN: 8, minCell: 3 });
  const state = ctx.state || store.loadState();
  const lh = levelHistory(state.sessions || [], CATEGORIES.map((c) => c.key));
  chartData = { wk, lh };
  const recentMisses = (tag) => [...firstById.values()].filter((x) => !x.win && (x.tags || []).includes(tag)).slice(-4).reverse();

  app.innerHTML = `
    <header class="top">
      <button class="iconbtn" id="back" title="Back">←</button>
      <div class="brand">Stats &amp; blind spots</div>
    </header>

    <div class="seg" role="tablist">${RANGES.map((x) => `<button class="${x.key === range ? 'on' : ''}" data-range="${x.key}">${x.label}</button>`).join('')}</div>

    <section class="card">
      <div class="kpis">
        <div><b>${recs.length}</b><span>attempts</span></div>
        <div><b>${recs.length ? pct(recs.filter((x) => x.win).length / recs.length) : '–'}</b><span>solved</span></div>
        <div><b>${avgSolved ?? '–'}</b><span>avg rating solved</span></div>
        <div><b>${medTime != null ? `${medTime}s` : '–'}</b><span>median time</span></div>
      </div>
      <p class="sub" style="margin:12px 0 0">${appN} from this app · ${liN} from your Lichess history${meta.lastImport ? ` (synced ${new Date(meta.lastImport).toLocaleDateString()})` : ''}.
        ${ctx.auth ? '' : 'Log in with Lichess to pull in all your past puzzles.'}</p>
      ${ctx.auth ? `<button class="secondary" id="sync">${meta.lastImport ? 'Sync new Lichess puzzles' : 'Import my Lichess puzzle history'}</button>` : ''}
    </section>

    <section class="card">
      <h2>Progress over time</h2>
      <p class="sub">${perfSummary(wk)}</p>
      <div class="chartbox" data-chart="perf"></div>
      <h3 class="h3">Puzzles per week</h3>
      <div class="legend2"><span><i class="sw b-solved"></i>solved</span><span><i class="sw b-missed"></i>missed</span></div>
      <div class="chartbox" data-chart="weekly"></div>
    </section>

    <section class="card">
      <h2>Ladder level by length</h2>
      <p class="sub">Where the app has you on each length’s difficulty staircase, after every session${lh.length ? ` (${lh.length - 1} so far)` : ''}.</p>
      ${lh.length > 1 ? `<div class="lvlrows">${CATEGORIES.map((c) => {
        const cur = lh.at(-1).levels[c.key];
        return `<div class="lvlrow"><span class="ll">${esc(c.label)}</span><div class="chartbox" data-chart="lvl:${c.key}"></div><b class="lv" style="--c:var(--l${cur ?? 1})">${cur != null ? LEVEL_LABELS[cur] : '–'}</b></div>`;
      }).join('')}</div>` : '<p class="empty">Play a session or two to see this.</p>'}
    </section>

    <section class="card">
      <h2>Error patterns over time</h2>
      <p class="sub">Each cell compares your misses that month with what the puzzles’ difficulty predicts: <b class="tx-bad">red</b> = more misses than expected, <b class="tx-good">blue</b> = fewer. 1.5× means 50% more misses than expected. Blank: too few puzzles. First attempts only.</p>
      ${heatmap(ft)}
    </section>

    <section class="card">
      <h2>Last 30 days</h2>
      ${dailyChart(series)}
    </section>

    ${a.n < 30 ? `<section class="card note"><b>Not much data yet.</b> Patterns get reliable after about 50–100 puzzles (${a.n} so far${r.days ? ' in this range' : ''}). ${ctx.auth ? 'Import your Lichess history to get a head start.' : 'Log in and import your Lichess history to get a head start.'}</section>` : ''}

    <section class="card">
      <h2>Your blind spots</h2>
      <p class="sub">Motifs you miss more often than the puzzles’ difficulty would predict. Each puzzle’s expected miss rate comes from your own results on puzzles of the same length and rating, so a theme isn’t flagged just because it shows up on hard puzzles. First attempts only.</p>
      ${spots.length ? spots.map((t) => spotCard(t, recentMisses(t.key))).join('') : `<p class="empty">No clear blind spot yet${a.n < 30 ? ' — needs more data' : ' — your misses are spread evenly across motifs'}.</p>`}
    </section>

    <section class="card">
      <h2>Patterns by family</h2>
      <p class="sub">Motifs grouped into broader families. Bars to the right mean more misses than expected; bars to the left mean fewer.</p>
      ${familyChart(a.families)}
    </section>

    <section class="card">
      <h2>How you miss</h2>
      ${missHtml(miss)}
    </section>

    ${strong.length ? `<section class="card"><h2>Strengths</h2><p class="sub">You miss these less often than expected.</p>
      <div class="chips">${strong.map((t) => `<span class="schip">${esc(t.label)} <small>${pct(t.missRate)} vs ${pct(t.expRate)}</small></span>`).join('')}</div></section>` : ''}

    <section class="card">
      <h2>By length</h2>
      <table class="rows">
        <tr class="th"><td></td><td class="r">attempts</td><td class="r">solved</td><td class="r">median time</td></tr>
        ${lens.map((l) => `<tr><td>${LEN_LABEL[l.len]}</td><td class="r">${l.n}</td><td class="r">${l.n ? pct(l.solved / l.n) : '–'}</td><td class="r">${l.medianSecs != null ? `${Math.round(l.medianSecs)}s` : '–'}</td></tr>`).join('')}
      </table>
    </section>

    <section class="card">
      <details>
        <summary><h2 style="display:inline">All motifs (table)</h2></summary>
        <p class="sub" style="margin-top:10px">z = (misses − expected) / standard deviation. Above 1.64 is moderate evidence, above 2.33 strong. Motifs seen at least 5 times.</p>
        <div class="tablewrap"><table class="rows small">
          <tr class="th"><td>Motif</td><td class="r">n</td><td class="r">missed</td><td class="r">expected</td><td class="r">z</td></tr>
          ${a.tags.map((t) => `<tr><td>${esc(t.label)}</td><td class="r">${t.n}</td><td class="r">${pct(t.missRate)}</td><td class="r">${pct(t.expRate)}</td><td class="r ${t.z > 1.28 ? 'down' : t.z < -1.64 ? 'up' : ''}">${t.z.toFixed(1)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Not enough data yet.</td></tr>'}
        </table></div>
      </details>
    </section>

    <section class="card">
      <h2>Your data</h2>
      <p class="sub">Stored on this device (${log.length} records). Export a backup or move it between devices.</p>
      <div class="row2">
        <button class="secondary" id="export">Export backup</button>
        <label class="secondary filebtn">Import backup<input type="file" id="importFile" accept="application/json,.json" hidden></label>
      </div>
    </section>
    <div class="tip" id="tip" hidden></div>`;

  app.querySelector('#back').addEventListener('click', ctx.onBack);
  app.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
    range = b.dataset.range;
    renderInsights(app, ctx);
  }));
  app.querySelector('#sync')?.addEventListener('click', () => importLichess(app, ctx));
  app.querySelector('#export').addEventListener('click', () => exportData(ctx));
  app.querySelector('#importFile').addEventListener('change', (e) => importFile(e.target.files[0], app, ctx));
  drawCharts(app);
  wireTooltips(app);
  window.removeEventListener('resize', onResize);
  window.addEventListener('resize', onResize);
  window.scrollTo(0, 0);
}

let chartData = null;
let resizeTimer = 0;
function onResize() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const app = document.querySelector('#app');
    if (!app?.querySelector('[data-chart]')) {
      window.removeEventListener('resize', onResize);
      return;
    }
    drawCharts(app);
    wireTooltips(app);
  }, 150);
}

const wkLabel = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function perfSummary(wk) {
  const withPerf = wk.map((w, i) => ({ ...w, i })).filter((w) => w.perf4 != null);
  if (!withPerf.length) return 'Your puzzle performance shows up here after a few weeks of puzzles.';
  const last = withPerf.at(-1);
  const earlier = withPerf.filter((w) => w.i <= last.i - 4).at(-1);
  const diff = earlier ? last.perf4 - earlier.perf4 : null;
  const trend = diff == null ? '' : Math.abs(diff) < 15 ? ', about level with a month earlier' : diff > 0 ? `, <b class="tx-good">up ${diff}</b> from a month earlier` : `, <b class="tx-bad">down ${-diff}</b> from a month earlier`;
  return `Puzzle performance <b>≈ ${last.perf4}</b> over the last 4 weeks${trend}. It is the puzzle rating at which your results would be an even score: the average rating of the puzzles you played, plus 400 × (solved − missed) / puzzles.`;
}

function drawCharts(app) {
  if (!chartData) return;
  const { wk, lh } = chartData;
  for (const box of app.querySelectorAll('[data-chart]')) {
    const width = box.clientWidth || 320;
    const kind = box.dataset.chart;
    if (kind === 'perf') {
      box.innerHTML = lineChart(wk.map((w) => ({
        label: wkLabel(w.start),
        y: w.perf4,
        tip: w.n ? `Week of ${wkLabel(w.start)}: ${w.solved}/${w.n} solved, avg puzzle ${w.avgRating ?? '–'}${w.perf4 != null ? ` · performance ${w.perf4} (4-week)` : ''}` : `Week of ${wkLabel(w.start)}: no puzzles`,
      })), { width, aria: 'Puzzle performance by week', cls: 'perf' });
    } else if (kind === 'weekly') {
      box.innerHTML = stackedBars(wk.map((w) => ({
        label: wkLabel(w.start),
        solved: w.solved,
        missed: w.n - w.solved,
        tip: w.n ? `Week of ${wkLabel(w.start)}: ${w.solved}/${w.n} solved (${pct(w.solved / w.n)})${w.medSecs != null ? ` · median ${Math.round(w.medSecs)}s` : ''} · by length ${w.byLen.map((b) => b.n).join('/')}` : `Week of ${wkLabel(w.start)}: no puzzles`,
      })), { width, aria: 'Puzzles per week' });
    } else if (kind.startsWith('lvl:')) {
      const key = kind.slice(4);
      box.innerHTML = stepSpark(lh.map((h, i) => ({
        level: h.levels[key],
        tip: `${h.start ? 'Before your first session' : `Session ${i}, ${new Date(h.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}: ${h.levels[key] != null ? LEVEL_LABELS[h.levels[key]] : '–'}`,
      })), { width, aria: `Level for ${key} over time` });
    }
  }
}

function heatmap(ft) {
  if (!ft.rows.length) return '<p class="empty">Not enough data yet: this needs a few dozen puzzles spread over at least a month.</p>';
  const mlabel = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short' });
  return `<div class="tablewrap"><table class="heat">
    <tr><th></th>${ft.months.map((m) => `<th>${esc(mlabel(m))}</th>`).join('')}</tr>
    ${ft.rows.map((r) => `<tr><td class="hl">${esc(r.label)}</td>${r.cells.map((c, i) => (c
      ? `<td data-tip="${esc(`${r.label}, ${mlabel(ft.months[i])}: ${c.misses} of ${c.n} missed, about ${c.exp.toFixed(1)} expected (${c.lift.toFixed(1)}×)`)}" style="background:${liftColor(c.lift)}">${c.lift.toFixed(1)}×</td>`
      : `<td class="none" data-tip="${esc(`${r.label}, ${mlabel(ft.months[i])}: too few puzzles`)}"></td>`)).join('')}</tr>`).join('')}
  </table></div>`;
}

function spotCard(t, misses) {
  const conf = confidence(t.z);
  const fam = FAMILIES[tagFamily(t.key)]?.label || '';
  const url = themeUrl(t.key);
  const w = (x) => `${Math.min(100, Math.round(100 * x))}%`;
  return `<div class="spot">
    <div class="spot-head"><b>${esc(t.label)}</b><span class="fam">${esc(fam)}</span><span class="conf ${conf}">${conf} evidence</span></div>
    <div class="cmp" data-tip="${esc(`${t.misses} of ${t.n} missed (${pct(t.missRate)}); about ${pct(t.expRate)} expected for these puzzles' difficulty`)}">
      <div class="cmp-row"><span>you</span><div class="track"><i class="obs" style="width:${w(t.missRate)}"></i></div><em>${pct(t.missRate)}</em></div>
      <div class="cmp-row"><span>expected</span><div class="track"><i class="exp" style="width:${w(t.expRate)}"></i></div><em>${pct(t.expRate)}</em></div>
    </div>
    <p class="tiptext">👁 ${esc(tagTip(t.key))}</p>
    <div class="spot-foot">
      <span class="muted">${t.n} puzzles · ${(t.lift).toFixed(1)}× expected misses</span>
      ${misses.length ? `<span class="muted">Recent misses: ${misses.map((m) => `<a href="${lichess.puzzleLink(m.id)}" target="_blank" rel="noopener">#${esc(m.id)}</a>`).join(' ')}</span>` : ''}
      ${url ? `<a class="practice" href="${url}" target="_blank" rel="noopener">Practise this theme on Lichess →</a>` : ''}
    </div>
  </div>`;
}

function dailyChart(series) {
  const max = Math.max(4, ...series.map((d) => d.n));
  const W = 600;
  const H = 150;
  const top = 10;
  const base = H - 20;
  const bw = W / series.length;
  const y = (v) => (v / max) * (base - top);
  const bars = series.map((d, i) => {
    const x = i * bw + 2;
    const w = Math.max(2, bw - 4);
    const hs = y(d.solved);
    const hm = y(d.n - d.solved);
    const gap = hs > 0 && hm > 0 ? 2 : 0;
    const label = new Date(`${d.date}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const tip = d.n ? `${label}: ${d.solved}/${d.n} solved (${pct(d.solved / d.n)})` : `${label}: no puzzles`;
    return `<g data-tip="${esc(tip)}">
      <rect x="${i * bw}" y="0" width="${bw}" height="${H}" fill="transparent"/>
      ${hs ? `<rect class="b-solved" x="${x}" y="${base - hs}" width="${w}" height="${hs}" rx="2"/>` : ''}
      ${hm ? `<rect class="b-missed" x="${x}" y="${base - hs - gap - hm}" width="${w}" height="${hm}" rx="2"/>` : ''}
    </g>`;
  }).join('');
  const first = new Date(`${series[0].date}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const total = series.reduce((s, d) => s + d.n, 0);
  const solved = series.reduce((s, d) => s + d.solved, 0);
  const active = series.filter((d) => d.n).length;
  return `<div class="legend2"><span><i class="sw b-solved"></i>solved</span><span><i class="sw b-missed"></i>missed</span>
      <span class="muted">${total} puzzles on ${active} of 30 days${total ? ` · ${pct(solved / total)} solved` : ''}</span></div>
    <svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Puzzles per day, last 30 days">
      <line x1="0" x2="${W}" y1="${base}" y2="${base}" class="axis"/>
      <line x1="0" x2="${W}" y1="${top}" y2="${top}" class="grid"/>
      <text x="${W}" y="${top - 2}" class="tick" text-anchor="end">${max}</text>
      ${bars}
      <text x="0" y="${H - 4}" class="tick">${first}</text><text x="${W}" y="${H - 4}" class="tick" text-anchor="end">today</text>
    </svg>`;
}

function familyChart(fams) {
  if (!fams.length) return '<p class="empty">Not enough data yet.</p>';
  const lim = Math.max(3, ...fams.map((f) => Math.abs(f.z)));
  return `<div class="div-chart">${fams.map((f) => {
    const w = (Math.abs(f.z) / lim) * 50;
    const side = f.z >= 0 ? `left:50%;width:${w}%` : `left:${50 - w}%;width:${w}%`;
    return `<div class="div-row" data-tip="${esc(`${f.label}: missed ${pct(f.missRate)} vs ${pct(f.expRate)} expected over ${f.n} puzzles (z ${f.z.toFixed(1)})`)}">
      <span class="dl">${esc(f.label)}</span>
      <div class="dtrack"><i class="${f.z >= 0 ? 'b-missed' : 'b-solved'}" style="${side}"></i><b class="mid"></b></div>
      <em>${pct(f.missRate)} <small>vs ${pct(f.expRate)}</small></em>
    </div>`;
  }).join('')}
    <div class="div-axis"><span>← fewer misses than expected</span><span>more misses →</span></div></div>`;
}

function missHtml(m) {
  if (m.n < 3) return '<p class="empty">Needs a few misses made in this app (it records your wrong move). Lichess history doesn’t include it.</p>';
  const line = (k, n, d, text) => (d ? `<div class="mrow" data-tip="${esc(`${n} of ${d}`)}"><div class="mtrack"><i style="width:${Math.round((100 * n) / d)}%"></i></div><b>${pct(n / d)}</b><span>${text}</span></div>` : '');
  return `<p class="sub">From ${m.n} misses where the app recorded your wrong move.</p>
    ${line('first', m.firstMove, m.n, 'of misses happen on your <b>first</b> move (the idea itself), the rest happen deeper in the line (calculation)')}
    ${line('quiet', m.forcingInsteadOfQuiet, m.quietNeeded, 'of the time the answer was a <b>quiet move</b>, you played a check or capture instead')}
    ${line('check', m.captureInsteadOfCheck, m.checkNeeded, 'of the time the answer was a <b>check</b>, you grabbed material instead')}
    ${line('piece', m.rightPieceWrongSquare, m.n, 'you moved the <b>right piece</b> to the wrong square')}
    ${line('wrongpiece', m.wrongPiece, m.n, 'you moved the <b>wrong piece</b>')}`;
}

function wireTooltips(app) {
  const tip = app.querySelector('#tip');
  const show = (el, x, y) => {
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2))}px`;
    tip.style.top = `${y - tip.offsetHeight - 12 + window.scrollY}px`;
  };
  app.querySelectorAll('[data-tip]').forEach((el) => {
    el.addEventListener('pointerenter', (e) => show(el, e.clientX, el.getBoundingClientRect().top));
    el.addEventListener('pointermove', (e) => show(el, e.clientX, el.getBoundingClientRect().top));
    el.addEventListener('pointerleave', () => { tip.hidden = true; });
  });
}

async function importLichess(app, ctx) {
  const btn = app.querySelector('#sync');
  const meta = ctx.store.loadLogMeta();
  btn.disabled = true;
  btn.textContent = 'Downloading from Lichess…';
  try {
    const rows = await lichess.fetchPuzzleActivity(ctx.auth.token, meta.lastImport ? { since: meta.lastImport - DAY } : { max: 3000 });
    btn.textContent = `Analysing ${rows.length} puzzles…`;
    await new Promise((r) => setTimeout(r, 20));
    const recs = [];
    for (const row of rows) {
      try { recs.push(lichessRecord(row)); } catch { /* skip malformed */ }
    }
    const { log, added } = mergeRecords(ctx.store.loadLog(), recs);
    ctx.store.saveLog(log);
    ctx.store.saveLogMeta({ ...meta, lastImport: Date.now() });
    ctx.toast(`Imported ${added} new puzzle${added === 1 ? '' : 's'} from Lichess`, 'up');
  } catch (e) {
    ctx.toast(`Import failed: ${e.message}`, 'down');
  }
  renderInsights(app, ctx);
}

function exportData(ctx) {
  const blob = new Blob([JSON.stringify({ app: 'tactics-ladder', version: 1, exportedAt: Date.now(), state: ctx.store.loadState(), log: ctx.store.loadLog() })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tactics-ladder-${localDate(Date.now())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importFile(file, app, ctx) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'tactics-ladder' || !Array.isArray(data.log)) throw new Error('not a Tactics Ladder backup');
    const { log, added } = mergeRecords(ctx.store.loadLog(), data.log);
    ctx.store.saveLog(log);
    const mine = ctx.store.loadState();
    const count = (s) => CATEGORIES.reduce((n, c) => n + (s?.cats?.[c.key]?.attempts || 0), 0);
    if (data.state && count(data.state) > count(mine) && confirm('The backup has more ladder progress than this device. Use its levels and session history?')) {
      ctx.store.saveState(data.state);
      ctx.reloadState();
    }
    ctx.toast(`Imported ${added} record${added === 1 ? '' : 's'}`, 'up');
  } catch (e) {
    ctx.toast(`Import failed: ${e.message}`, 'down');
  }
  renderInsights(app, ctx);
}
