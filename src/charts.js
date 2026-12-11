// Small SVG chart builders (strings, no DOM), drawn at the real pixel width
// of their container so text stays readable on a phone and a laptop alike.
// Every mark carries data-tip for the shared hover/tap tooltip.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const f1 = (x) => Math.round(x * 10) / 10;

/** "Nice" round tick values covering [lo, hi]. */
export function niceTicks(lo, hi, count = 4) {
  if (!(hi > lo)) {
    const pad = Math.max(1, Math.abs(lo) * 0.05);
    return niceTicks(lo - pad, hi + pad, count);
  }
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
  return out;
}

/**
 * Line with dots over evenly spaced columns. points: [{label, y (number|null), tip}].
 * Gaps (null) break the line. Returns an SVG string.
 */
export function lineChart(points, { width, height = 170, yFmt = (v) => v, aria = 'Line chart', cls = 'ln' } = {}) {
  const W = Math.max(240, Math.round(width));
  const padL = 40;
  const padR = 10;
  const top = 12;
  const base = height - 24;
  const ys = points.map((p) => p.y).filter(Number.isFinite);
  if (!ys.length) return `<p class="empty">Not enough data yet.</p>`;
  const ticks = niceTicks(Math.min(...ys), Math.max(...ys), 3);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const n = points.length;
  const colW = (W - padL - padR) / n;
  const x = (i) => padL + colW * (i + 0.5);
  const y = (v) => base - ((v - lo) / (hi - lo || 1)) * (base - top);
  let d = '';
  let pen = false;
  points.forEach((p, i) => {
    if (!Number.isFinite(p.y)) { pen = false; return; }
    d += `${pen ? 'L' : 'M'}${f1(x(i))},${f1(y(p.y))}`;
    pen = true;
  });
  const grid = ticks.map((t) => `<line class="grid" x1="${padL}" x2="${W - padR}" y1="${f1(y(t))}" y2="${f1(y(t))}"/><text class="tick" x="${padL - 6}" y="${f1(y(t) + 4)}" text-anchor="end">${esc(yFmt(t))}</text>`).join('');
  const marks = points.map((p, i) => `<g data-tip="${esc(p.tip)}"><rect x="${f1(padL + colW * i)}" y="0" width="${f1(colW)}" height="${height}" fill="transparent"/>${Number.isFinite(p.y) ? `<circle class="dot" cx="${f1(x(i))}" cy="${f1(y(p.y))}" r="4"/>` : ''}</g>`).join('');
  const lbl = (i, anchor) => `<text class="tick" x="${f1(x(i))}" y="${height - 6}" text-anchor="${anchor}">${esc(points[i].label)}</text>`;
  return `<svg class="chart2 ${cls}" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(aria)}">
    ${grid}<line class="axis" x1="${padL}" x2="${W - padR}" y1="${base}" y2="${base}"/>
    <path class="line" d="${d}"/>${marks}${lbl(0, 'start')}${n > 1 ? lbl(n - 1, 'end') : ''}</svg>`;
}

/** Stacked solved/missed bars per column. cols: [{label, solved, missed, tip}]. */
export function stackedBars(cols, { width, height = 130, aria = 'Bar chart' } = {}) {
  const W = Math.max(240, Math.round(width));
  const padL = 30;
  const top = 10;
  const base = height - 22;
  const max = Math.max(4, ...cols.map((c) => c.solved + c.missed));
  const tick = niceTicks(0, max, 2);
  const hi = tick[tick.length - 1];
  const bw = (W - padL) / cols.length;
  const h = (v) => (v / hi) * (base - top);
  const bars = cols.map((c, i) => {
    const x = padL + i * bw + Math.min(3, bw * 0.15);
    const w = Math.max(2, bw - 2 * Math.min(3, bw * 0.15));
    const hs = h(c.solved);
    const hm = h(c.missed);
    const gap = hs > 0 && hm > 0 ? 2 : 0;
    return `<g data-tip="${esc(c.tip)}"><rect x="${f1(padL + i * bw)}" y="0" width="${f1(bw)}" height="${height}" fill="transparent"/>
      ${hs ? `<rect class="b-solved" x="${f1(x)}" y="${f1(base - hs)}" width="${f1(w)}" height="${f1(hs)}" rx="2"/>` : ''}
      ${hm ? `<rect class="b-missed" x="${f1(x)}" y="${f1(base - hs - gap - hm)}" width="${f1(w)}" height="${f1(hm)}" rx="2"/>` : ''}</g>`;
  }).join('');
  return `<svg class="chart2" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(aria)}">
    <line class="grid" x1="${padL}" x2="${W}" y1="${top}" y2="${top}"/><text class="tick" x="${padL - 6}" y="${top + 4}" text-anchor="end">${hi}</text>
    <line class="axis" x1="${padL}" x2="${W}" y1="${base}" y2="${base}"/>${bars}
    <text class="tick" x="${padL}" y="${height - 5}">${esc(cols[0]?.label ?? '')}</text>
    <text class="tick" x="${W}" y="${height - 5}" text-anchor="end">${esc(cols.at(-1)?.label ?? '')}</text></svg>`;
}

/**
 * One small step chart (levels 0..maxLevel over sessions).
 * values: [{level, tip}] (level null = unknown yet).
 */
export function stepSpark(values, { width, height = 44, maxLevel = 4, aria = 'Level over time' } = {}) {
  const W = Math.max(120, Math.round(width));
  const top = 6;
  const base = height - 6;
  const n = values.length;
  const x = (i) => (n === 1 ? W / 2 : 6 + ((W - 12) * i) / (n - 1));
  const y = (v) => base - (v / maxLevel) * (base - top);
  let d = '';
  let prev = null;
  values.forEach((p, i) => {
    if (!Number.isFinite(p.level)) return;
    if (prev === null) d += `M${f1(x(i))},${f1(y(p.level))}`;
    else d += `H${f1(x(i))}V${f1(y(p.level))}`;
    prev = p.level;
  });
  const hit = n > 1 ? (W - 12) / (n - 1) : W;
  const marks = values.map((p, i) => (Number.isFinite(p.level)
    ? `<g data-tip="${esc(p.tip)}"><rect x="${f1(x(i) - hit / 2)}" y="0" width="${f1(hit)}" height="${height}" fill="transparent"/>${i === n - 1 ? `<circle cx="${f1(x(i))}" cy="${f1(y(p.level))}" r="4.5" style="fill:var(--l${p.level})"/>` : ''}</g>`
    : '')).join('');
  const guides = [0, maxLevel].map((v) => `<line class="grid" x1="0" x2="${W}" y1="${f1(y(v))}" y2="${f1(y(v))}"/>`).join('');
  return `<svg class="chart2 step" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(aria)}">${guides}<path class="line" d="${d}"/>${marks}</svg>`;
}

/**
 * Diverging heat cell colour for a miss-rate lift (observed/expected):
 * blue below 1 (fewer misses than expected), red above, grey at 1.
 * Returns a CSS colour expression.
 */
export function liftColor(lift) {
  const t = Math.max(-1, Math.min(1, Math.log2(lift))); // full colour at 2x / 0.5x
  const pct = Math.round(Math.abs(t) * 90);
  return `color-mix(in oklab, ${t >= 0 ? 'var(--missed)' : 'var(--solved)'} ${pct}%, #343a46)`;
}
