// Analysis board for a puzzle, inside the app: Stockfish (WASM, on your
// device) with an eval bar and its top lines, the solution as the main line,
// your wrong move as a variation, and any moves you try on the board added as
// new variations. Step back and forward, jump anywhere in the move list.

import { Chessground } from 'chessground';
import { Chess } from 'chess.js';
import { lichessAnalysisUrl, missShapes, MISS_BRUSHES } from './analysis.js';
import { puzzleTree } from './tree.js';
import { sharedEngine, evalText, whiteShare, pvSan, terminal } from './engine.js';
import { pickPromotion } from './promo.js';
import { categoryByKey, LEVEL_LABELS } from './ladder.js';
import { puzzleLink } from './lichess.js';
import { keepBoundsFresh } from './boardInput.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sq = (uci) => [uci.slice(0, 2), uci.slice(2, 4)];
const ENGINE_KEY = 'tl.engineOn';
const BRUSHES = { ...MISS_BRUSHES, engine: { key: 'en', color: '#4f8fe8', opacity: 0.6, lineWidth: 10 }, engine2: { key: 'e2', color: '#4f8fe8', opacity: 0.3, lineWidth: 7 } };

/** Legal destinations for Chessground: Map(from -> [to...]). */
export function legalDests(fen) {
  const c = new Chess(fen);
  const d = new Map();
  for (const m of c.moves({ verbose: true })) {
    if (!d.has(m.from)) d.set(m.from, []);
    d.get(m.from).push(m.to);
  }
  return d;
}

/**
 * entry: a session result {data (compact puzzle), wrong?, solved, category, level, review}
 * Returns {close, api}. onClose runs after the overlay is removed. api is for
 * tests / debugging (window.__tl.ax): {tree, at(), go(id), play(uci), ...}.
 */
export function openAnalysis(entry, { onClose, engine = sharedEngine() } = {}) {
  const p = entry.data;
  const { tree, start, wrongId, wrongParent } = puzzleTree(p, entry.wrong);
  const solverColor = p.fen.split(' ')[1] === 'w' ? 'white' : 'black';
  let cur = start;
  // One step left of the start: the position before the opponent's last move
  // (not a tree node - nothing can be played from it).
  const canStepBefore = !!(p.fenBefore && p.lastMove);
  let before = false;
  let orientation = solverColor;
  let engineOn = localStorage.getItem(ENGINE_KEY) !== '0';
  let ev = null; // latest engine update for the current position
  let closed = false;

  const el = document.createElement('div');
  el.className = 'overlay';
  const cat = categoryByKey(entry.category);
  el.innerHTML = `
    <div class="sheet ax" role="dialog" aria-label="Puzzle analysis">
      <div class="sheet-head">
        <span class="tag ${entry.solved ? 'okfill' : entry.unfinished ? 'unfill' : 'nofill'}">${entry.solved ? '✓ Solved' : entry.unfinished ? '⏱ Unfinished' : '✗ Missed'}</span>
        <span class="tag">${cat.label}</span>
        ${entry.review ? '<span class="tag rv">Review</span>' : Number.isInteger(entry.level) ? `<span class="tag lvl" style="--c:var(--l${entry.level})">${LEVEL_LABELS[entry.level]}</span>` : ''}
        <span class="rating">★ ${p.rating}</span>
        <button class="iconbtn" id="axClose" title="Close (Esc)">✕</button>
      </div>
      <div class="ax-boardrow">
        <div class="evalbar" id="axBar" aria-hidden="true"><i></i></div>
        <div class="boardwrap small" id="axBw"><div id="axBoard" class="cg-wrap"></div></div>
      </div>
      <div class="ax-engine" id="axEngine">
        <div class="ax-eh">
          <label class="switch"><input type="checkbox" id="axEng" ${engineOn ? 'checked' : ''}><i></i></label>
          <b class="ax-ev" id="axEval"></b><b>Stockfish 19</b><span class="muted" id="axDepth"></span>
        </div>
        <div class="ax-lines" id="axLines"></div>
      </div>
      <div class="ax-note" id="axNote"></div>
      <div class="ax-ctl">
        <button class="btn" data-go="first" title="Start (Home / ↑)">⏮</button>
        <button class="btn" data-go="prev" title="Back (←). From the start, one more step back shows the position before the opponent's move.">◀</button>
        <button class="btn" data-go="next" title="Forward (→)">▶</button>
        <button class="btn" data-go="last" title="End of line (End / ↓)">⏭</button>
        <button class="btn" data-go="flip" title="Flip board (f)">⇅</button>
      </div>
      <div class="ax-moves" id="axMoves"></div>
      <div class="ax-links">
        <a class="link" href="${puzzleLink(p.id)}" target="_blank" rel="noopener">Puzzle #${esc(p.id)} on Lichess ↗</a>
        <a class="link" id="axLichess" target="_blank" rel="noopener">This position on Lichess ↗</a>
      </div>
      ${p.themes?.length ? `<div class="ax-themes">${p.themes.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('noscroll');

  const cg = Chessground(el.querySelector('#axBoard'), {
    orientation,
    coordinates: true,
    animation: { enabled: true, duration: 180 },
    highlight: { lastMove: true, check: true },
    movable: { free: false, showDests: true, events: { after: onBoardMove } },
    premovable: { enabled: false },
    draggable: { showGhost: true },
    drawable: { enabled: true, visible: true, brushes: BRUSHES },
  });

  // The sheet scrolls and reflows under the board; re-measure on every press.
  const unbind = keepBoundsFresh(el.querySelector('#axBw'), () => cg);

  async function onBoardMove(orig, dest) {
    const node = tree.get(cur);
    const c = new Chess(node.fen);
    const m = c.moves({ verbose: true }).find((x) => x.from === orig && x.to === dest);
    if (!m) return render();
    let promo = '';
    if (m.promotion) {
      promo = await pickPromotion(el.querySelector('#axBw'), c.turn() === 'w' ? 'white' : 'black');
      if (!promo) return render(); // taken back
    }
    play(orig + dest + promo);
  }

  function play(uci) {
    if (before) return null;
    const next = tree.play(cur, uci);
    if (next) cur = next;
    render();
    return next;
  }

  function go(where) {
    if (where === 'flip') {
      orientation = orientation === 'white' ? 'black' : 'white';
      cg.set({ orientation });
      drawBar();
      return;
    }
    if (before) {
      // at the "before" stop: ◀ stays, everything else moves into the line again
      before = where === 'prev';
      if (where === 'last') cur = tree.lineEnd(cur);
      else if (tree.get(where)) cur = where;
    } else if (where === 'first') cur = tree.root;
    else if (where === 'prev') {
      if (cur === tree.root) before = canStepBefore;
      else cur = tree.parent(cur);
    } else if (where === 'next') cur = tree.next(cur) ?? cur;
    else if (where === 'last') cur = tree.lineEnd(cur);
    else if (tree.get(where)) cur = where;
    render();
  }

  function renderBefore() {
    const opp = solverColor === 'white' ? 'black' : 'white';
    const c = new Chess(p.fenBefore);
    cg.set({
      fen: p.fenBefore,
      turnColor: opp,
      lastMove: undefined,
      check: c.inCheck() ? opp : false,
      movable: { color: undefined, dests: new Map() },
    });
    let san = '';
    try { san = c.move({ from: p.lastMove.slice(0, 2), to: p.lastMove.slice(2, 4), promotion: p.lastMove[4] }).san; } catch { /* keep blank */ }
    el.querySelector('#axLichess').href = lichessAnalysisUrl(p.fenBefore, orientation);
    el.querySelector('#axNote').innerHTML = `Before the opponent’s move${san ? ` <b>${esc(san)}</b>` : ''}<small>▶ plays it and takes you to the start of the puzzle.</small>`;
    renderMoves();
    engine.stop();
    ev = null;
    el.querySelector('#axDepth').textContent = '';
    el.querySelector('#axLines').innerHTML = '';
    drawBar();
    cg.setAutoShapes([{ orig: p.lastMove.slice(0, 2), dest: p.lastMove.slice(2, 4), brush: 'engine2' }]);
  }

  function render() {
    if (before) return renderBefore();
    const node = tree.get(cur);
    const c = new Chess(node.fen);
    const turn = c.turn() === 'w' ? 'white' : 'black';
    const over = terminal(node.fen);
    const last = node.uci ? sq(node.uci) : p.lastMove ? sq(p.lastMove) : undefined;
    cg.set({
      fen: node.fen,
      turnColor: turn,
      lastMove: last,
      check: c.inCheck() ? turn : false,
      movable: { color: over ? undefined : turn, dests: over ? new Map() : legalDests(node.fen) },
    });
    el.querySelector('#axLichess').href = lichessAnalysisUrl(node.fen, orientation);
    el.querySelector('#axNote').innerHTML = noteFor(node);
    renderMoves();
    ev = null;
    if (over) {
      engine.stop();
      ev = { over };
    } else if (engineOn) {
      const fen = node.fen;
      engine.analyse(fen, {}, (u) => {
        if (closed || tree.get(cur)?.fen !== fen) return; // closed, or moved on since
        ev = u;
        drawEngine();
      });
    } else {
      engine.stop();
    }
    drawEngine();
  }

  function noteFor(node) {
    const kids = node.children.map((id) => tree.get(id));
    if (cur === wrongParent && wrongId) {
      const w = tree.get(wrongId);
      const best = kids.find((k) => k.kind === 'solution');
      return `<b class="bad">You played ${esc(w.san)}</b> &nbsp;·&nbsp; <b class="good">Best: ${esc(best?.san ?? '?')}</b>
        <small>Red arrow = yours, blue = best. Tap <b>✗ ${esc(w.san)}</b> below to see how it’s refuted, or try any move on the board.</small>`;
    }
    if (node.kind === 'wrong') return `<b class="bad">Your move ${esc(node.san)}</b><small>The engine lines below show the punishment. ◀ goes back to compare with the best move.</small>`;
    if (node.kind === 'root') return `Start · ${solverColor} to move<small>Play any move on the board to explore it, or use ▶ to step through the solution.</small>`;
    if (node.kind === 'solution') {
      const mine = tree.mover(cur) === solverColor[0];
      const end = !node.children.some((k) => tree.get(k).kind === 'solution');
      return `${esc(node.san)} <small>${mine ? 'Your move in the solution.' : 'Opponent’s best reply.'}${end ? ' End of the puzzle.' : ''}</small>`;
    }
    return `${esc(node.san)} <small>Your exploration. <button class="linkbtn" id="axDel">Delete this variation</button></small>`;
  }

  function drawBar() {
    const bar = el.querySelector('#axBar');
    let share = 0.5;
    let text = '';
    if (ev?.over) {
      share = ev.over.share;
      text = ev.over.eval;
    } else if (ev?.lines?.length) {
      share = whiteShare(ev.lines[0].score);
      text = evalText(ev.lines[0].score);
    }
    // the bar's bottom part is the side at the bottom of the board
    const bottom = orientation === 'white' ? share : 1 - share;
    bar.querySelector('i').style.height = `${(100 * bottom).toFixed(1)}%`;
    bar.classList.toggle('flipped', orientation === 'black');
    bar.classList.toggle('off', !engineOn && !ev?.over);
    const lbl = el.querySelector('#axEval');
    lbl.textContent = engineOn || ev?.over ? text : '';
    lbl.hidden = !lbl.textContent;
  }

  function drawEngine() {
    drawBar();
    const node = tree.get(cur);
    const depth = el.querySelector('#axDepth');
    const box = el.querySelector('#axLines');
    let shapes = [];
    if (cur === wrongParent && wrongId) {
      const best = node.children.map((id) => tree.get(id)).find((k) => k.kind === 'solution');
      shapes = missShapes(tree.get(wrongId).uci, best?.uci);
    }
    if (ev?.over) {
      depth.textContent = '';
      box.innerHTML = `<div class="pvl over">${esc(ev.over.text)}</div>`;
    } else if (!engineOn) {
      depth.textContent = 'off';
      box.innerHTML = '';
    } else if (!ev || !ev.lines.length) {
      depth.textContent = 'thinking…';
      box.innerHTML = '<div class="pvl wait"><span class="spin"></span>Loading engine…</div>';
    } else {
      depth.textContent = `depth ${ev.depth}${ev.done ? '' : ' …'}`;
      box.innerHTML = ev.lines.map((l, li) => {
        const { moves } = pvSan(node.fen, l.pv, 10);
        return `<div class="pvl"><b class="ev ${'mate' in l.score ? (l.score.mate > 0 ? 'w' : 'b') : l.score.cp >= 0 ? 'w' : 'b'}">${evalText(l.score)}</b><span class="pvm">${
          moves.map((m, k) => `${m.label ? `<i>${m.label}</i>` : ''}<button data-line="${li}" data-k="${k}">${esc(m.san)}</button>`).join(' ')
        }</span></div>`;
      }).join('');
      if (!shapes.length) {
        shapes = ev.lines.slice(0, 2).map((l, i) => ({ orig: l.pv[0].slice(0, 2), dest: l.pv[0].slice(2, 4), brush: i ? 'engine2' : 'engine' }));
        if (shapes[1] && shapes[1].orig === shapes[0].orig && shapes[1].dest === shapes[0].dest) shapes.pop();
      }
    }
    cg.setAutoShapes(shapes);
  }

  function renderMoves() {
    const box = el.querySelector('#axMoves');
    const toks = tree.tokens();
    box.innerHTML = toks.map((x) => {
      if (x.t === 'open') return '<span class="paren">(</span>';
      if (x.t === 'close') return '<span class="paren">)</span>';
      const mine = tree.mover(x.id) === solverColor[0];
      const cls = ['mv', x.kind === 'wrong' ? 'bad' : x.kind === 'solution' ? (mine ? 'you' : 'opp') : 'user', x.depth ? 'var' : '', x.id === cur && !before ? 'on' : ''].join(' ');
      return `<button class="${cls}" data-node="${x.id}">${x.label ? `<i>${x.label}</i>` : ''}${x.kind === 'wrong' ? '✗ ' : ''}${esc(x.san)}</button>`;
    }).join('') || '<span class="muted">No moves yet.</span>';
    box.querySelector('.mv.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  el.addEventListener('click', (e) => {
    if (e.target === el) return close();
    const mv = e.target.closest('[data-node]');
    if (mv) return go(mv.dataset.node);
    const pv = e.target.closest('[data-line]');
    if (pv && ev?.lines && !before) {
      const line = ev.lines[+pv.dataset.line];
      if (!line) return undefined;
      cur = tree.playLine(cur, line.pv.slice(0, +pv.dataset.k + 1));
      return render();
    }
    const g = e.target.closest('[data-go]');
    if (g) return go(g.dataset.go);
    if (e.target.id === 'axDel') {
      cur = tree.remove(cur);
      return render();
    }
    if (e.target.id === 'axClose') return close();
    return undefined;
  });
  el.querySelector('#axEng').addEventListener('change', (e) => {
    engineOn = e.target.checked;
    localStorage.setItem(ENGINE_KEY, engineOn ? '1' : '0');
    render();
  });

  const onKey = (e) => {
    if (e.target.closest?.('input, textarea')) return;
    const k = { ArrowLeft: 'prev', ArrowRight: 'next', ArrowUp: 'first', Home: 'first', ArrowDown: 'last', End: 'last', f: 'flip' }[e.key];
    if (k) {
      e.preventDefault();
      go(k);
    } else if (e.key === 'Escape') {
      if (!el.querySelector('.promo')) close();
    }
  };
  document.addEventListener('keydown', onKey);

  function close() {
    if (closed) return;
    closed = true;
    engine.stop();
    document.removeEventListener('keydown', onKey);
    unbind();
    cg.destroy();
    el.remove();
    document.body.classList.remove('noscroll');
    onClose?.();
  }

  render();
  const api = {
    tree,
    at: () => cur,
    before: () => before,
    node: () => tree.get(cur),
    go,
    play,
    eval: () => ev,
    close,
  };
  return { close, api };
}
