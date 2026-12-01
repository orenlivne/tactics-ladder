// Analysis overlay: step through a puzzle's solution, see your wrong move next
// to the best one (red vs green arrow), jump to Lichess's engine at any point.

import { Chessground } from 'chessground';
import { buildLine, lichessAnalysisUrl, lineText } from './analysis.js';
import { categoryByKey, LEVEL_LABELS } from './ladder.js';
import { puzzleLink } from './lichess.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sq = (uci) => [uci.slice(0, 2), uci.slice(2, 4)];

/**
 * entry: a session result {data (compact puzzle), wrong?, solved, category, level, review}
 * Returns a close() function. onClose runs after the overlay is removed.
 */
export function openAnalysis(entry, { onClose } = {}) {
  const p = entry.data;
  const line = buildLine(p, entry.wrong);
  // Nodes: 'w' = your wrong move (if any), -1 = start, 0..n-1 = after ply i.
  let node = line.wrong ? 'w' : -1;

  const el = document.createElement('div');
  el.className = 'overlay';
  const cat = categoryByKey(entry.category);
  el.innerHTML = `
    <div class="sheet" role="dialog" aria-label="Puzzle analysis">
      <div class="sheet-head">
        <span class="tag ${entry.solved ? 'okfill' : 'nofill'}">${entry.solved ? '✓ Solved' : '✗ Missed'}</span>
        <span class="tag">${cat.label}</span>
        ${entry.review ? '<span class="tag rv">Review</span>' : Number.isInteger(entry.level) ? `<span class="tag lvl" style="--c:var(--l${entry.level})">${LEVEL_LABELS[entry.level]}</span>` : ''}
        <span class="rating">★ ${p.rating}</span>
        <button class="iconbtn" id="axClose" title="Close">✕</button>
      </div>
      <div class="boardwrap small" id="axBw"><div id="axBoard" class="cg-wrap"></div></div>
      <div class="ax-note" id="axNote"></div>
      <div class="ax-ctl">
        <button class="btn" data-go="first" title="Start">⏮</button>
        <button class="btn" data-go="prev" title="Back (←)">◀</button>
        <button class="btn" data-go="next" title="Forward (→)">▶</button>
        <button class="btn" data-go="last" title="End">⏭</button>
      </div>
      <div class="ax-moves" id="axMoves"></div>
      <div class="ax-links">
        <a class="btn primary" id="axEngine" target="_blank" rel="noopener">Engine analysis on Lichess ↗</a>
        <a class="btn" href="${puzzleLink(p.id)}" target="_blank" rel="noopener">Puzzle #${esc(p.id)} ↗</a>
      </div>
      ${p.themes?.length ? `<div class="ax-themes">${p.themes.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('noscroll');

  const cg = Chessground(el.querySelector('#axBoard'), {
    orientation: line.color,
    coordinates: true,
    viewOnly: true,
    animation: { enabled: true, duration: 200 },
    highlight: { lastMove: true, check: true },
    drawable: { enabled: true, visible: true },
  });

  const order = [...(line.wrong ? ['w'] : []), -1, ...line.plies.map((_, i) => i)];

  function render() {
    let fen;
    let last;
    let shapes = [];
    let note;
    if (node === 'w') {
      const w = line.wrong;
      fen = w.fenBefore;
      last = w.ply === 0 ? (p.lastMove ? sq(p.lastMove) : undefined) : sq(line.plies[w.ply - 1].uci);
      shapes = [
        { orig: w.uci.slice(0, 2), dest: w.uci.slice(2, 4), brush: 'red' },
        { orig: line.plies[w.ply].uci.slice(0, 2), dest: line.plies[w.ply].uci.slice(2, 4), brush: 'green' },
      ];
      note = `<b class="bad">Your move: ${esc(w.san)}</b> &nbsp;·&nbsp; <b class="good">Best: ${esc(w.best)}</b><small>Red arrow = what you played, green = the solution. Step forward to see the whole line.</small>`;
    } else if (node === -1) {
      fen = line.startFen;
      last = p.lastMove ? sq(p.lastMove) : undefined;
      note = `Start: ${line.color} to move after the opponent’s last move.<small>${esc(lineText(line.plies))}</small>`;
    } else {
      const x = line.plies[node];
      fen = x.fen;
      last = sq(x.uci);
      note = `${esc(x.label)} ${esc(x.san)} <small>${x.by === 'you' ? 'Your move in the solution.' : 'Opponent’s best reply.'}${node === line.plies.length - 1 ? ' End of the puzzle.' : ''}</small>`;
    }
    cg.set({ fen, lastMove: last, turnColor: fen.split(' ')[1] === 'w' ? 'white' : 'black', check: false });
    cg.setAutoShapes(shapes);
    el.querySelector('#axNote').innerHTML = note;
    el.querySelector('#axEngine').href = lichessAnalysisUrl(fen, line.color);
    el.querySelector('#axMoves').innerHTML = [
      line.wrong ? `<button class="mv bad ${node === 'w' ? 'on' : ''}" data-node="w">✗ ${esc(line.wrong.san)}</button>` : '',
      `<button class="mv ${node === -1 ? 'on' : ''}" data-node="-1">start</button>`,
      ...line.plies.map((x, i) => `<button class="mv ${x.by} ${node === i ? 'on' : ''}" data-node="${i}">${i === 0 || x.label.endsWith('.') ? `<i>${esc(x.label)}</i>` : ''}${esc(x.san)}</button>`),
    ].join('');
    el.querySelectorAll('.mv').forEach((b) => b.addEventListener('click', () => {
      node = b.dataset.node === 'w' ? 'w' : +b.dataset.node;
      render();
    }));
  }

  function go(where) {
    const k = order.indexOf(node);
    if (where === 'first') node = order[0];
    if (where === 'last') node = order.at(-1);
    if (where === 'prev') node = order[Math.max(0, k - 1)];
    if (where === 'next') node = order[Math.min(order.length - 1, k + 1)];
    render();
  }
  el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
  const onKey = (e) => {
    if (e.key === 'ArrowLeft') go('prev');
    else if (e.key === 'ArrowRight') go('next');
    else if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);

  function close() {
    document.removeEventListener('keydown', onKey);
    cg.destroy();
    el.remove();
    document.body.classList.remove('noscroll');
    onClose?.();
  }
  el.querySelector('#axClose').addEventListener('click', close);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  render();
  return close;
}
