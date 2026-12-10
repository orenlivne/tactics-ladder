// A result marker whose shape says how long the puzzle was: a staircase with
// one step per move (1-mover = a block, 4+ mover = four steps). Colour still
// says solved / missed. Same 16x16 box for every length, so they line up.

/** SVG polygon points for an n-step staircase rising left to right. */
export function stairPoints(n, size = 16) {
  const k = Math.max(1, Math.min(4, Math.round(n) || 1));
  const u = size / k;
  const pts = [[0, size]];
  for (let i = 0; i < k; i++) {
    pts.push([i * u, size - (i + 1) * u], [(i + 1) * u, size - (i + 1) * u]);
  }
  pts.push([size, size]);
  const r = (v) => +v.toFixed(2);
  return pts.map(([x, y]) => `${r(x)},${r(y)}`).join(' ');
}

/** Inline SVG marker. steps: 1..4; cls: extra classes (e.g. 'ok', 'no', 'rv'). */
export function stairGlyph(steps, cls = '', title = '') {
  return `<svg class="stair ${cls}" viewBox="-1 -1 18 18" role="img" aria-label="${title || `${steps}-move puzzle`}">${title ? `<title>${title}</title>` : ''}<polygon points="${stairPoints(steps)}"/></svg>`;
}
