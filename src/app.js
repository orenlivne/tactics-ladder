// UI glue: home screen, training loop with a chessground board, summary.

import { Chessground } from 'chessground';
import {
  CATEGORIES, LEVELS, LEVEL_LABELS, TIME_PRESETS, categoryByKey, isUntimed, planCounts,
  applyResult, nextStep, maxReviews, dayStreak, localDate, summarizeSession, initialState,
  pauseClock, resumeClock, elapsedSec, ensureRatings, targetRating, nearestDifficulty, beginStep, planSession,
  START_LEVEL, CLIMB_FROM, MAX_LEVEL,
} from './ladder.js';
import { scheduleMiss, recordReview, dueReviews } from './review.js';
import { keepBoundsFresh } from './boardInput.js';
import { stairGlyph } from './glyph.js';
import { PuzzleRun } from './puzzle.js';
import * as lichess from './lichess.js';
import { makeStore, memoryStorage } from './store.js';
import { appRecord } from './history.js';
import { classifyMiss } from './motifs.js';
import { renderInsights } from './insightsView.js';
import { poolPuzzleNear, loadPool, decodeRow } from './pool.js';
import { compactPuzzle, buildLine, missShapes, MISS_BRUSHES } from './analysis.js';
import { openAnalysis } from './analysisView.js';
import { pickPromotion } from './promo.js';
import { sharedEngine, evalMoves, evalText } from './engine.js';

let storage;
try {
  localStorage.setItem('tl:probe', '1');
  localStorage.removeItem('tl:probe');
  storage = localStorage;
} catch {
  storage = memoryStorage();
}
const store = makeStore(storage);

const app = document.getElementById('app');
const DEBUG = new URLSearchParams(location.search).has('debug');

const S = {
  state: store.loadState(),
  settings: store.loadSettings(),
  auth: store.loadAuth(), // {token, username}
  session: null,
  levelsBefore: null,
  run: null,
  cg: null,
  t0: 0,
  timer: null,
  busy: false,
  awaitingNext: false,
};

// ---------------------------------------------------------------- helpers

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const levelColor = (l) => `var(--l${l})`;
const fmtClock = (sec) => {
  const s = Math.max(0, Math.ceil(Math.abs(sec)));
  return `${sec < 0 ? '+' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const levels = () => Object.fromEntries(CATEGORIES.map((c) => [c.key, S.state.cats[c.key].level]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ratings = () => Object.fromEntries(CATEGORIES.map((c) => [c.key, S.state.cats[c.key].rating]));
const fmtDelta = (d) => `${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d))}`;

function saveState() {
  store.saveState(S.state);
}

/**
 * Every length needs a rating before it can serve puzzles: start from your
 * Lichess puzzle rating (1500 logged out). `fresh` = the Lichess rating just
 * became known (login), so lengths not played yet take it.
 */
function seedRatings(fresh = false) {
  const next = ensureRatings(S.state, S.auth?.puzzleRating ?? undefined, { reseedUnplayed: fresh && !!S.auth?.puzzleRating });
  if (next !== S.state) {
    S.state = next;
    saveState();
  }
}

function toast(text, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

function stopTimer() {
  if (S.timer) clearInterval(S.timer);
  S.timer = null;
}

// ---------------------------------------------------------------- auth

function redirectUri() {
  return location.origin + location.pathname;
}

async function login() {
  const verifier = lichess.randomString(48);
  const state = lichess.randomString(16);
  store.savePkce({ verifier, state });
  const challenge = await lichess.codeChallenge(verifier);
  location.href = lichess.authorizeUrl({ redirectUri: redirectUri(), challenge, state });
}

async function finishLoginIfReturning() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  const pkce = store.loadPkce();
  const clean = () => history.replaceState(null, '', redirectUri() + (DEBUG ? '?debug' : ''));
  if (q.has('error')) {
    clean();
    toast('Lichess login was cancelled');
    return;
  }
  if (!pkce || pkce.state !== q.get('state')) {
    clean();
    toast('Login failed (state mismatch) - try again', 'down');
    return;
  }
  try {
    const token = await lichess.exchangeCode({ code: q.get('code'), verifier: pkce.verifier, redirectUri: redirectUri() });
    const acct = await lichess.fetchAccount(token);
    S.auth = { token, username: acct.username, puzzleRating: acct.perfs?.puzzle?.rating ?? null };
    store.saveAuth(S.auth);
    seedRatings(true);
    toast(`Logged in as ${acct.username}`, 'up');
  } catch (e) {
    toast(`Login failed: ${e.message}`, 'down');
  } finally {
    store.savePkce(null);
    clean();
  }
}

async function refreshAccount() {
  if (!S.auth) return;
  try {
    const acct = await lichess.fetchAccount(S.auth.token);
    S.auth = { ...S.auth, username: acct.username, puzzleRating: acct.perfs?.puzzle?.rating ?? null };
    store.saveAuth(S.auth);
  } catch (e) {
    if (/ 401 /.test(e.message)) {
      S.auth = null;
      store.saveAuth(null);
    }
  }
}

async function logout() {
  const tok = S.auth?.token;
  S.auth = null;
  store.saveAuth(null);
  renderHome();
  try { await lichess.revokeToken(tok); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- home

/** The climb per length for a session of this many minutes (0 = untimed). */
function sessionPlan(minutes) {
  if (minutes > 0) return planSession(minutes, S.state);
  const up = (from) => Array.from({ length: MAX_LEVEL - from + 1 }, (_, k) => from + k);
  return CATEGORIES.map((_, i) => ({ count: null, start: i ? CLIMB_FROM : START_LEVEL, levels: up(i ? CLIMB_FROM : START_LEVEL) }));
}

/**
 * Depth across, difficulty up. Coloured rungs are this session's climb for
 * each length if nothing is missed; the number under a column is your rating
 * for that length ("Normal").
 */
function ladderHtml(minutes) {
  const plan = sessionPlan(minutes);
  const axis = `<div class="rungcol axis" aria-hidden="true"><div class="name">&nbsp;<small>&nbsp;</small></div><div class="rungs">${
    LEVEL_LABELS.map((l, i) => `<div class="rlabel" style="--c:${levelColor(i)}">${l}</div>`).join('')}</div><div class="meta">rating</div></div>`;
  return axis + CATEGORIES.map((c, ci) => {
    const st = S.state.cats[c.key];
    const p = plan[ci];
    const rungs = LEVELS.map((_, l) => {
      const on = p.levels.includes(l);
      const start = l === p.start;
      const title = `${c.label}, ${LEVEL_LABELS[l]}: puzzles rated about ${targetRating(st, l)}${start ? ' — this session starts here' : on ? ' — on this session’s climb' : ''}`;
      return `<div class="rung ${on ? 'path' : ''}${start ? ' start' : ''}" style="--c:${levelColor(l)}" title="${title}">${start ? 'start' : on ? '▲' : ''}</div>`;
    }).join('');
    const acc = st.attempts ? `, ${Math.round((100 * st.solved) / st.attempts)}% solved all-time` : '';
    return `<div class="rungcol"><div class="name">${c.label}<small>${p.count ? `× ${p.count}` : '&nbsp;'}</small></div><div class="rungs">${rungs}</div>
      <div class="meta" title="Your estimated rating for ${c.label} puzzles${acc}"><b>${Math.round(st.rating)}</b></div></div>`;
  }).join('');
}

function historyHtml() {
  const ss = S.state.sessions.slice(-7).reverse();
  if (!ss.length) return `<p class="empty">No sessions yet. Your first one sets the baseline.</p>`;
  return `<ul class="hist">${ss.map((s) => {
    const d = new Date(s.startedAt);
    const when = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const pct = s.attempts ? Math.round((100 * s.solved) / s.attempts) : 0;
    const reach = CATEGORIES.filter((c) => s.byCat[c.key]?.attempts).length;
    return `<li><span class="when">${esc(when)}</span><span class="bar"><i style="width:${pct}%"></i></span>
      <span class="score">${s.solved}/${s.attempts}</span><span class="when" style="min-width:0">${s.untimed ? '∞' : `${s.minutes}m`} · ${reach}/4</span></li>`;
  }).join('')}</ul>`;
}

function planText(minutes) {
  const due = dueReviews(S.state.reviews, Date.now()).length;
  const rv = Math.min(due, maxReviews(minutes));
  if (!(minutes > 0)) {
    return `No clock: ${rv ? `${rv} review${rv > 1 ? 's' : ''}, then ` : ''}a 1-mover, then mostly 2, 3 and 4+ moves. Stop whenever you like.`;
  }
  const n = planCounts(minutes, S.state);
  return `≈ ${n.join(' · ')} puzzles of 1 · 2 · 3 · 4+ moves${rv ? ` · ${rv} review${rv > 1 ? 's' : ''} first` : ''}`;
}

const minsLabel = (m) => (m ? `${m} min` : 'no clock');
const startLabel = (m) => (m ? `Start ${m}-minute session` : 'Start untimed session');

function statsTeaser() {
  const n = store.loadLog().length;
  return n ? `${n} attempts logged — see where your misses cluster` : 'Your error patterns appear here as you play';
}

function openInsights() {
  stopTimer();
  renderInsights(app, {
    store,
    auth: S.auth,
    toast,
    onBack: renderHome,
    reloadState: () => { S.state = store.loadState(); seedRatings(); },
  });
}

function renderHome() {
  stopTimer();
  S.cg?.destroy?.();
  S.cg = null;
  const now = Date.now();
  const streak = dayStreak(S.state.sessions, now);
  const doneToday = S.state.sessions.some((s) => localDate(s.startedAt) === localDate(now));
  const totalSolved = CATEGORIES.reduce((a, c) => a + S.state.cats[c.key].solved, 0);
  const mins = S.settings.minutes;
  const active = store.loadActive();
  // A session paused on a miss keeps its remaining time, but not for ever.
  const fresh = (t) => now - t < 6 * 3600 * 1000;
  const canResume = active && (isUntimed(active)
    ? fresh(active.startedAt)
    : elapsedSec(active, now) < active.budgetSec && fresh(active.pausedAt || now));
  const isPreset = TIME_PRESETS.some((p) => p.minutes === mins);
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = S.auth?.username ? `, ${esc(S.auth.username)}` : '';

  app.innerHTML = `
    <header class="top">
      <div class="brand"><div class="brand-mark">♞</div>Tactics Ladder</div>
      <div class="spacer"></div>
      ${S.auth
        ? `<button class="chip" id="acct" title="Log out"><span class="dot"></span>${esc(S.auth.username)}${S.auth.puzzleRating ? ` · ${S.auth.puzzleRating}` : ''}</button>`
        : `<button class="chip primary" id="login">Log in<span class="wide"> with Lichess</span></button>`}
    </header>

    <div class="hello">
      <h1>${greet}${name}.</h1>
      <div class="stats">
        ${doneToday ? '<span class="done-today">✓ Done today</span>' : ''}
        <span><b>${streak}</b> day streak</span>
        <span><b>${totalSolved}</b> solved</span>
      </div>
    </div>

    <section class="card session">
      <div class="times">
        ${TIME_PRESETS.map((p) => `<button class="time ${p.minutes === mins ? 'on' : ''}" data-min="${p.minutes}" title="${p.label}">${p.minutes ? `${p.minutes}<small> min</small>` : '∞'}</button>`).join('')}
        <button class="time ${isPreset ? '' : 'on'}" id="customBtn" title="Any length from 3 to 60 minutes">${isPreset ? 'Custom' : `${mins}<small> min</small>`}</button>
      </div>
      <label class="custom" id="customRow" ${isPreset ? 'hidden' : ''}>
        <input type="range" id="mins" min="3" max="60" step="1" value="${mins || 10}" aria-label="Session length in minutes" />
        <output id="minsOut">${minsLabel(mins)}</output>
      </label>
      <button class="go" id="start">${startLabel(mins)}</button>
      <div class="plan" id="plan">${planText(mins)}</div>
      ${canResume ? `<button class="secondary" id="resume">Resume unfinished session</button>` : ''}
    </section>

    <section class="card">
      <h2>Your ladder</h2>
      <div class="ladder" id="ladder">${ladderHtml(mins)}</div>
      <div class="legend">Coloured rungs are this session’s climb: within each length a solve moves you up a level and a miss down, then on to the next length. <b>Normal</b> is your rating for that length (below), updated by what you solve here${S.auth ? '' : '; log in to start from your Lichess rating'}.</div>
    </section>

    <button class="statsbtn" id="stats"><span>📊</span><div><b>Stats &amp; blind spots</b><small>${statsTeaser()}</small></div><span class="chev">›</span></button>

    <section class="card">
      <h2>Recent sessions</h2>
      ${historyHtml()}
      <div class="sub" style="margin:12px 0 0">${S.state.reviews.length ? `${S.state.reviews.length} missed puzzle${S.state.reviews.length > 1 ? 's' : ''} in the review queue (${dueReviews(S.state.reviews, now).length} due).` : 'Missed puzzles come back for review after 1, 3, 7 and 21 days.'}</div>
      ${S.auth ? `<label class="toggle"><input type="checkbox" id="sync" ${S.settings.syncToLichess ? 'checked' : ''}/> Count results on Lichess (rated, updates your puzzle rating & history)</label>` : ''}
    </section>

    <footer class="foot">
      <span>Puzzles from <a href="https://lichess.org/training/themes" target="_blank" rel="noopener">lichess.org</a></span>
      <button id="reset">Reset ladder</button>
    </footer>`;

  const customBtn = app.querySelector('#customBtn');
  const customRow = app.querySelector('#customRow');
  const setMins = (m, custom = false) => {
    S.settings.minutes = m;
    store.saveSettings(S.settings);
    app.querySelectorAll('.time[data-min]').forEach((b) => b.classList.toggle('on', !custom && +b.dataset.min === m));
    customBtn.classList.toggle('on', custom);
    customBtn.innerHTML = custom ? `${m}<small> min</small>` : 'Custom';
    customRow.hidden = !custom;
    if (m) app.querySelector('#mins').value = m;
    app.querySelector('#minsOut').textContent = minsLabel(m);
    app.querySelector('#start').textContent = startLabel(m);
    app.querySelector('#plan').textContent = planText(m);
    app.querySelector('#ladder').innerHTML = ladderHtml(m);
  };
  app.querySelectorAll('.time[data-min]').forEach((b) => b.addEventListener('click', () => setMins(+b.dataset.min)));
  customBtn.addEventListener('click', () => setMins(+app.querySelector('#mins').value, true));
  app.querySelector('#mins').addEventListener('input', (e) => setMins(+e.target.value, true));
  app.querySelector('#start').addEventListener('click', () => startSession(S.settings.minutes));
  app.querySelector('#stats').addEventListener('click', openInsights);
  app.querySelector('#resume')?.addEventListener('click', () => resumeSession(active));
  app.querySelector('#login')?.addEventListener('click', login);
  app.querySelector('#acct')?.addEventListener('click', () => {
    if (confirm(`Log out of Lichess (${S.auth.username})?`)) logout();
  });
  app.querySelector('#sync')?.addEventListener('change', (e) => {
    S.settings.syncToLichess = e.target.checked;
    store.saveSettings(S.settings);
  });
  app.querySelector('#reset').addEventListener('click', () => {
    if (confirm('Reset all levels, history and the review queue on this device?')) {
      S.state = initialState();
      seedRatings();
      saveState();
      store.saveActive(null);
      renderHome();
    }
  });
}

// ---------------------------------------------------------------- session

function startSession(minutes) {
  const now = Date.now();
  const reviewQueue = dueReviews(S.state.reviews, now)
    .slice(0, maxReviews(minutes))
    .map(({ id, category }) => ({ id, category }));
  S.session = { startedAt: now, budgetSec: minutes > 0 ? minutes * 60 : null, minutes, catIndex: 0, results: [], reviewQueue, started: [], levelsBefore: levels(), ratingsBefore: ratings() };
  store.saveActive(S.session);
  renderTrain();
  loadNext();
}

function resumeSession(active) {
  S.session = active; // if it was paused on a miss, loadNext restarts the clock
  renderTrain();
  loadNext();
}

function renderTrain() {
  app.innerHTML = `
    <div class="train">
      <div class="trainbar">
        <button class="endbtn" id="quit" title="End the session now">■ End</button>
        <div class="clock" id="clock">--:--</div>
        <div class="mini" id="mini" title="Where you are: length across (1, 2, 3, 4+ moves), difficulty up"></div>
        <div class="dots" id="dots"></div>
      </div>
      <div class="what" id="what"></div>
      <div class="boardwrap" id="bw"><div id="board" class="cg-wrap"></div><div class="loading" id="loading">Fetching puzzle…</div></div>
      <div class="status" id="status"><div class="msg">…</div></div>
    </div>`;
  app.querySelector('#what').addEventListener('click', (e) => {
    if (e.target.id === 'peekBack') peek(true);
    else if (e.target.id === 'peekFwd') peek(false);
  });
  app.querySelector('#quit').addEventListener('click', () => {
    const midPuzzle = S.run?.status === 'playing';
    if (!S.session.results.length || confirm(`End the session now?${midPuzzle ? ' The puzzle on the board won’t count.' : ''}`)) finishSession();
  });
  S.cg = Chessground(app.querySelector('#board'), {
    coordinates: true,
    animation: { enabled: true, duration: 220 },
    highlight: { lastMove: true, check: true },
    movable: { free: false, showDests: true, events: { after: onUserMove } },
    premovable: { enabled: false },
    draggable: { enabled: true, showGhost: true },
    drawable: { enabled: true, brushes: MISS_BRUSHES },
  });
  keepBoundsFresh(app.querySelector('#bw'), () => S.cg);
  stopTimer();
  S.timer = setInterval(tick, 250);
  tick();
  renderDots();
}

function remainingSec() {
  if (isUntimed(S.session)) return Infinity;
  return S.session.budgetSec - elapsedSec(S.session, Date.now());
}

function tick() {
  const el = app.querySelector('#clock');
  if (!el || !S.session) return;
  // After a miss the clock stands still until Next (see pauseClock).
  const paused = !!S.session.pausedAt;
  el.classList.toggle('paused', paused);
  el.title = paused ? 'Clock paused — it restarts when you tap Next' : '';
  if (isUntimed(S.session)) {
    // No budget: show time spent, counting up.
    el.textContent = fmtClock(elapsedSec(S.session, Date.now()));
    el.classList.add('untimed');
    return;
  }
  const rem = remainingSec();
  el.textContent = fmtClock(rem);
  el.classList.toggle('low', rem > 0 && rem < 60);
  // Time's up: the session ends now, even mid-puzzle (an unfinished puzzle
  // doesn't count). Never while paused on a miss.
  if (rem <= 0 && !paused) {
    toast('Time’s up');
    finishSession(true);
  }
}

function renderDots() {
  const el = app.querySelector('#dots');
  if (!el) return;
  el.innerHTML = S.session.results.map(resultGlyph).join('');
  renderMini();
}

/**
 * Mini map of the session on the two axes: a column per length, a row per
 * level (hardest on top). Cells you have played are green / red by the latest
 * result there; the outlined cell is the puzzle on the board.
 */
function renderMini() {
  const el = app.querySelector('#mini');
  if (!el || !S.session) return;
  const last = new Map();
  for (const r of S.session.results) if (!r.review && Number.isInteger(r.level)) last.set(`${r.category}:${r.level}`, r.solved);
  const here = S.step?.kind === 'new' && S.run?.status === 'playing' ? `${S.step.category}:${S.step.level}` : null;
  el.innerHTML = CATEGORIES.map((c) => `<span>${LEVELS.map((_, l) => {
    const k = `${c.key}:${l}`;
    return `<i class="${last.has(k) ? (last.get(k) ? 'ok' : 'no') : ''}${k === here ? ' here' : ''}"></i>`;
  }).join('')}</span>`).join('');
}

/** Staircase marker: shape = length (one step per move), colour = solved/missed. */
function resultGlyph(r) {
  const steps = CATEGORIES.findIndex((c) => c.key === r.category) + 1;
  const label = `${r.solved ? 'Solved' : 'Missed'} ${categoryByKey(r.category).label}${r.review ? ' (review)' : ''}`;
  return stairGlyph(steps, `${r.solved ? 'ok' : 'no'}${r.review ? ' rv' : ''}`, label);
}

function renderWhat(step, run) {
  const cat = categoryByKey(step.category);
  const isReview = step.kind === 'review';
  const lvl = step.level ?? S.state.cats[step.category].level; // the level this puzzle was served at
  const steps = Array.from({ length: run.playerMoves }, (_, i) => `<i class="${i < Math.floor(run.ply / 2) ? 'done' : ''}"></i>`).join('');
  app.querySelector('#what').innerHTML = `
    <span class="tag">${cat.label}</span>
    ${isReview ? '<span class="tag rv">Review</span>' : `<span class="tag lvl" style="--c:${levelColor(lvl)}">${LEVEL_LABELS[lvl]}</span>`}
    <span class="stepper" title="your moves in this puzzle">${steps}</span>
    <span class="rating">★ ${run.rating}</span>
    <span class="peek"><button id="peekBack" title="Back: the position before the opponent’s last move (←)">◀</button><button id="peekFwd" title="Forward: play the opponent’s move again (→)">▶</button></span>`;
  updatePeek();
}

// ◀ / ▶ while solving: look at the position before the opponent's last move
// (the setup move, or their reply mid-puzzle) and come back. Nothing can be
// played from the earlier position.
function canPeek() {
  return !!S.run && S.run.status === 'playing' && !S.busy && !!S.peekFen && !app.querySelector('.promo');
}

function updatePeek() {
  const back = app.querySelector('#peekBack');
  const fwd = app.querySelector('#peekFwd');
  if (!back || !fwd) return;
  back.disabled = !canPeek() || S.peeking;
  fwd.disabled = !S.peeking;
}

function peek(back) {
  if (back) {
    if (!canPeek() || S.peeking) return;
    S.peeking = true;
    S.cg.setAutoShapes([]);
    S.cg.set({
      fen: S.peekFen,
      turnColor: S.run.color === 'white' ? 'black' : 'white',
      lastMove: undefined,
      check: false,
      movable: { color: undefined, dests: new Map() },
    });
    setStatus(`<span class="turn ${S.run.color === 'white' ? 'black' : 'white'}"></span><div class="msg">Before the opponent’s move<small>Tap ▶ (or →) to play it again and carry on.</small></div>`);
  } else {
    if (!S.peeking) return;
    S.peeking = false;
    syncBoard(true);
    moveStatus();
  }
  updatePeek();
}

function setStatus(html, kind = '') {
  const el = app.querySelector('#status');
  el.className = `status ${kind}`;
  el.innerHTML = html;
  return el;
}

function moveStatus() {
  const run = S.run;
  const over = '';
  setStatus(`<span class="turn ${run.color}"></span><div class="msg">${run.ply === 0 ? `Find the best move for ${run.color}` : 'Keep going…'}${over || `<small>${run.playerMoves === 1 ? 'One move.' : `${run.playerMoves} moves deep.`} Tap or drag a piece.</small>`}</div>
    <a class="lichesslink" href="${lichess.puzzleLink(run.id)}" target="_blank" rel="noopener">#${esc(run.id)}</a>`);
}

// Puzzle source: the Lichess API only when logged in (unseen puzzles, your
// rating, per-account limits). Logged out, or if the API fails / rate-limits,
// use the bundled offline pool - the app never stalls on Lichess.
const COOLDOWN_KEY = 'tactics-ladder:apiCooldown';
const COOLDOWN_MS = 15 * 60 * 1000;
const API_RATING_WINDOW = 120;

function apiAvailable() {
  return !!S.auth && Date.now() > Number(storage.getItem(COOLDOWN_KEY) || 0);
}

function seenIds() {
  const seen = new Set(store.loadLog().map((r) => r.id));
  for (const r of S.session?.results || []) seen.add(r.puzzleId);
  return seen;
}

async function fetchPuzzle(step) {
  const fixture = DEBUG && new URLSearchParams(location.search).get('fixture');
  if (fixture) return (await fetch(`src/fixtures/${encodeURIComponent(step.category === 'oneMove' ? fixture : step.category)}.json`)).json();
  const token = S.auth?.token;
  if (step.kind === 'review') {
    try {
      return await lichess.fetchPuzzleById(step.id, token);
    } catch (e) {
      const rows = await loadPool(step.category);
      const row = rows.find((r) => r[0] === step.id);
      if (row) return decodeRow(row);
      throw e;
    }
  }
  const seen = seenIds();
  // The puzzle rating to serve: your rating for this length, shifted by the level.
  const target = targetRating(S.state.cats[step.category], step.level);
  if (apiAvailable() && S.auth.puzzleRating) {
    // Lichess only offers five difficulties around your Lichess rating: ask
    // for the nearest and keep the puzzle only if it lands close to the target.
    try {
      const difficulty = nearestDifficulty(target, S.auth.puzzleRating);
      for (let i = 0; i < 2; i++) {
        const data = await lichess.fetchNextPuzzle(step.category, difficulty, token);
        if (!seen.has(data.puzzle.id) && Math.abs(data.puzzle.rating - target) <= API_RATING_WINDOW) return data;
      }
    } catch (e) {
      console.warn('Lichess API unavailable, using offline puzzles', e);
      storage.setItem(COOLDOWN_KEY, String(Date.now() + COOLDOWN_MS));
    }
  }
  return poolPuzzleNear(step.category, target, seen);
}

async function loadNext() {
  if (S.busy) return;
  S.busy = true;
  S.awaitingNext = false;
  if (S.session?.pausedAt) { // Next after a miss: the clock runs again
    S.session = resumeClock(S.session, Date.now());
    store.saveActive(S.session);
    tick();
  }
  try {
    const step = nextStep(S.session, S.state, Date.now());
    if (step.kind === 'done') {
      finishSession();
      return;
    }
    ({ session: S.session, state: S.state } = beginStep(S.session, S.state, step));
    if (step.fresh) {
      saveState();
      store.saveActive(S.session);
    }
    app.querySelector('#loading').style.display = 'grid';
    let data;
    try {
      data = await fetchPuzzle(step);
    } catch (e) {
      setStatus(`<div class="msg">Couldn’t load a puzzle<small>${esc(e.message)}</small></div><button class="btn primary" id="retry">Retry</button>`, 'no');
      app.querySelector('#retry').addEventListener('click', () => loadNext());
      return;
    }
    if (!S.session) return; // ended while loading
    S.step = step;
    S.peeking = false;
    S.peekFen = null;
    S.run = new PuzzleRun(data);
    app.querySelector('#loading').style.display = 'none';
    renderWhat(step, S.run);
    renderMini();
    const run = S.run;
    const before = run.fenBeforeSetup();
    S.cg.set({
      fen: before || run.fen(),
      orientation: run.color,
      turnColor: before ? (run.color === 'white' ? 'black' : 'white') : run.color,
      lastMove: undefined,
      check: false,
      movable: { color: undefined, dests: new Map() },
    });
    setStatus(`<span class="turn ${run.color}"></span><div class="msg">You play ${run.color}<small>Watch the last move…</small></div>`);
    await sleep(before ? 450 : 50);
    syncBoard(true);
    moveStatus();
    S.peekFen = before;
    S.t0 = Date.now();
    if (DEBUG) window.__tl = { run, S, move: (o, d, p) => onUserMove(o, d, undefined, p) };
  } finally {
    S.busy = false;
    updatePeek();
  }
}

function syncBoard(interactive) {
  const run = S.run;
  S.cg.setAutoShapes([]);
  const last = run.lastMove ? [run.lastMove.slice(0, 2), run.lastMove.slice(2, 4)] : undefined;
  S.cg.set({
    fen: run.fen(),
    turnColor: run.turnColor(),
    lastMove: last,
    check: run.checkSquare() || false,
    movable: interactive && run.status === 'playing'
      ? { color: run.color, dests: run.dests() }
      : { color: undefined, dests: new Map() },
  });
}

/** Ask which piece to promote to. Resolves 'q'|'r'|'b'|'n', or null if cancelled. */
// Stockfish's verdict on both moves, filled in under the big SANs.
function showMissEvals(run, fen, played, best) {
  if (localStorage.getItem('tl.engineOn') === '0') return;
  const you = app.querySelector('#evYou');
  const bst = app.querySelector('#evBest');
  if (!you || !bst) return;
  you.textContent = '…';
  bst.textContent = '…';
  evalMoves(sharedEngine(), fen, [played, best], 14).then(([a, b]) => {
    if (S.run !== run || !you.isConnected) return;
    you.textContent = a.score ? evalText(a.score) : '';
    bst.textContent = b.score ? evalText(b.score) : '';
  }).catch(() => { you.textContent = ''; bst.textContent = ''; });
}

function flash(kind) {
  const bw = app.querySelector('#bw');
  bw.classList.remove('flash-ok', 'flash-no');
  void bw.offsetWidth;
  bw.classList.add(kind === 'ok' ? 'flash-ok' : 'flash-no');
}

async function onUserMove(orig, dest, _meta, promoArg) {
  const run = S.run;
  if (!run || run.status !== 'playing' || S.peeking) return;
  let promo = promoArg;
  if (run.isPromotion(orig, dest) && !promo) {
    promo = await pickPromotion(app.querySelector('#bw'), run.color);
    if (S.run !== run || run.status !== 'playing') return;
    if (!promo) { // cancelled: take the move back
      syncBoard(true);
      return;
    }
  }
  const fenBefore = run.fen();
  const plyBefore = run.ply;
  const played = run.resolveMove(orig, dest, promo);
  const res = run.tryMove(played);
  if (res.result === 'wrong') {
    S.lastFail = { at: Math.floor(plyBefore / 2) + 1, tags: classifyMiss(fenBefore, res.expected, played), uci: played, ply: plyBefore };
  }
  if (res.result === 'illegal') {
    syncBoard(true);
    return;
  }
  if (res.result === 'wrong') {
    const playedSan = run.sanOf(played);
    S.cg.set({ movable: { color: undefined, dests: new Map() } });
    updatePeek();
    // Stop the clock: studying the miss (solution, analysis) is free, until Next.
    S.session = pauseClock(S.session, Date.now());
    tick();
    flash('no');
    await sleep(450);
    syncBoard(false);
    // Front and centre: both moves as arrows on the board, and in big type.
    S.cg.setAutoShapes(missShapes(played, res.expected));
    recordResult(false);
    const moveNo = plyBefore > 0 ? ` <em>on your move ${Math.floor(plyBefore / 2) + 1}</em>` : '';
    setStatus(`<div class="verdict">
        <div class="vrow you"><i></i><span>You played${moveNo}</span><b>${esc(playedSan)}</b><em class="vev" id="evYou" title="Stockfish, for you"></em></div>
        <div class="vrow best"><i></i><span>Best</span><b>${esc(res.expectedSan)}</b><em class="vev" id="evBest" title="Stockfish, for you"></em></div>
      </div>
      <div class="pausednote">⏸ Clock paused until you tap Next${ratingNote(S.session.results.at(-1), ' · ')}</div>
      <div class="btns"><button class="btn" id="analyse">Analyse</button><button class="btn" id="show">Solution</button><button class="btn primary" id="next">Next →</button></div>`, 'no');
    app.querySelector('#show').addEventListener('click', showSolution);
    app.querySelector('#analyse').addEventListener('click', () => analyseInSession(S.session.results.at(-1)));
    app.querySelector('#next').addEventListener('click', () => loadNext());
    S.awaitingNext = true;
    showMissEvals(run, fenBefore, played, res.expected);
    return;
  }
  if (res.result === 'correct') {
    S.cg.set({ fen: res.fenAfterMove, movable: { color: undefined, dests: new Map() } });
    renderWhat(S.step, run);
    setStatus(`<span class="turn ${run.color}"></span><div class="msg">✓ ${esc(res.san)} — good<small>Opponent replies…</small></div>`, 'ok');
    await sleep(380);
    S.peekFen = res.fenAfterMove; // ◀ now undoes the opponent's reply
    syncBoard(true);
    moveStatus();
    updatePeek();
    return;
  }
  // solved
  syncBoard(false);
  renderWhat(S.step, run);
  flash('ok');
  recordResult(true);
  const timeUp = remainingSec() <= 0;
  setStatus(`<div class="msg">✓ Solved${ratingNote(S.session.results.at(-1), ' · ')}<small>${run.solutionSan()}</small></div><button class="btn primary" id="next">${timeUp ? 'Finish' : 'Next →'}</button>`, 'ok');
  app.querySelector('#next').addEventListener('click', () => loadNext());
  S.awaitingNext = true;
  setTimeout(() => { if (S.awaitingNext && S.run === run) loadNext(); }, 1100);
}

/** "2 moves rating 1652 (+11)" for a result that moved a rating, else ''. */
function ratingNote(entry, lead = '') {
  if (!entry || entry.review || !Number.isFinite(entry.ratingAfter)) return '';
  return `${lead}<span class="rnote">${categoryByKey(entry.category).label} rating ${Math.round(entry.ratingAfter)} <b class="${entry.delta >= 0 ? 'up' : 'down'}">${fmtDelta(entry.delta)}</b></span>`;
}

/** Analysis during a session: only offered after a miss, when the clock is already paused. */
function analyseInSession(entry) {
  if (!entry?.data) return;
  const ax = openAnalysis(entry);
  if (DEBUG) window.__ax = ax.api;
}

async function showSolution() {
  const run = S.run;
  const btn = app.querySelector('#show');
  if (btn) btn.disabled = true;
  while (S.run === run && run.revealStep()) {
    syncBoard(false);
    await sleep(700);
  }
  if (S.run === run) {
    const small = app.querySelector('.status .msg small');
    if (small) small.textContent = run.solutionSan();
  }
}

function recordResult(solved) {
  const run = S.run;
  const step = S.step;
  const secs = Math.max(1, (Date.now() - S.t0) / 1000);
  const now = Date.now();
  const entry = { puzzleId: run.id, category: step.category, review: step.kind === 'review', solved, secs, rating: run.rating, level: S.state.cats[step.category].level, change: 0,
    data: compactPuzzle(run.data), wrong: !solved && S.lastFail ? { ply: S.lastFail.ply, uci: S.lastFail.uci } : null };
  if (entry.review) {
    const { queue, graduated } = recordReview(S.state.reviews, run.id, solved, now);
    S.state.reviews = queue;
    if (graduated) toast('Review mastered — off the list', 'up');
  } else {
    const { cat, change, delta } = applyResult(S.state.cats[step.category], solved, secs, run.rating);
    S.state.cats[step.category] = cat;
    entry.change = change;
    entry.delta = delta;
    entry.ratingAfter = cat.rating;
    if (!solved) S.state.reviews = scheduleMiss(S.state.reviews, { id: run.id, category: step.category }, now);
    syncToLichess(step.category, run.id, solved);
  }
  try {
    store.appendLog(appRecord({
      puzzle: run.data.puzzle, t: now, win: solved, secs, level: entry.level, review: entry.review,
      fail: solved ? undefined : { at: S.lastFail?.at, tags: S.lastFail?.tags || [] },
    }));
  } catch (e) {
    console.warn('log write failed', e);
  }
  S.lastFail = null;
  S.session.results.push(entry);
  saveState();
  store.saveActive(S.session);
  renderDots();
}

function syncToLichess(angle, id, win) {
  if (!S.auth || !S.settings.syncToLichess) return;
  lichess.submitSolutions(angle, [{ id, win, rated: true }], S.auth.token).catch((e) => {
    console.warn('Lichess sync failed', e);
  });
}

// ---------------------------------------------------------------- summary

/**
 * The puzzle on the board when the session ended, if it wasn't finished. It
 * doesn't count (no ladder change, not in the score), but it is kept with the
 * summary so it can be analysed - it was probably a hard one.
 */
function unfinishedEntry() {
  const run = S.run;
  const step = S.step;
  if (!run || !step || run.status !== 'playing') return null;
  return { puzzleId: run.id, category: step.category, review: step.kind === 'review', solved: false, unfinished: true,
    rating: run.rating, level: S.state.cats[step.category].level, change: 0, data: compactPuzzle(run.data), wrong: null };
}

function finishSession(timeUp = false) {
  stopTimer();
  const sess = S.session && resumeClock(S.session, Date.now());
  const unfinished = sess && sess.results.length ? unfinishedEntry() : null;
  if (unfinished) {
    sess.unfinished = unfinished;
    // Cut off by the clock: it comes back as a review, like a miss would.
    if (timeUp && !unfinished.review) {
      S.state.reviews = scheduleMiss(S.state.reviews, { id: unfinished.puzzleId, category: unfinished.category }, Date.now());
      unfinished.queued = true;
    }
  }
  S.session = null;
  S.run = null;
  store.saveActive(null);
  S.cg?.destroy?.();
  S.cg = null;
  if (!sess || !sess.results.length) {
    renderHome();
    return;
  }
  const after = levels();
  const sum = summarizeSession(sess, sess.levelsBefore || after, after, sess.ratingsBefore, ratings());
  S.state.sessions.push(sum);
  saveState();
  renderSummary(sess, sum);
}

function missText(r) {
  if (!r.data) return 'Missed';
  try {
    const w = buildLine(r.data, r.wrong).wrong;
    if (w) return `You played <b>${esc(w.san)}</b> · best was <b>${esc(w.best)}</b>${w.ply > 0 ? ` (move ${Math.floor(w.ply / 2) + 1})` : ''}`;
  } catch { /* fall through */ }
  return 'Missed';
}

function renderSummary(sess, sum) {
  const pct = sum.attempts ? Math.round((100 * sum.solved) / sum.attempts) : 0;
  const mins = Math.round((Date.now() - sess.startedAt) / 60000);
  const rows = CATEGORIES.map((c) => {
    const b = sum.byCat[c.key];
    const d = Number.isFinite(b.rTo) ? b.rTo - b.rFrom : 0;
    const rating = !Number.isFinite(b.rTo) ? '' : `${b.rTo} ${d > 0 ? `<span class="up">▲ ${d}</span>` : d < 0 ? `<span class="down">▼ ${-d}</span>` : '<span style="color:var(--muted)">=</span>'}`;
    const peak = Number.isInteger(b.peak) ? `<span class="tag lvl sm" style="--c:${levelColor(b.peak)}">${LEVEL_LABELS[b.peak]}</span>` : '<span style="color:var(--muted)">–</span>';
    return `<tr><td>${c.label}</td><td class="r">${b.attempts ? `${b.solved}/${b.attempts}` : '–'}</td><td class="r">${b.attempts ? peak : ''}</td><td class="r">${rating}</td></tr>`;
  }).join('');
  const un = sess.unfinished;
  const unTile = un ? `<button class="ptile un" data-i="u" title="Not finished — tap to analyse">
      ${stairGlyph(CATEGORIES.findIndex((c) => c.key === un.category) + 1, 'un', `Unfinished ${categoryByKey(un.category).label}`)}<b>⏱</b><span>${categoryByKey(un.category).label}</span><small>★ ${un.rating ?? ''}</small></button>` : '';
  const unCard = un ? `<section class="card unfinished">
      <h2>Not finished</h2>
      <p class="sub">The puzzle on the board when ${un.queued ? 'the clock ran out' : 'you ended the session'}. It doesn’t count${un.queued ? ', and it’s in your review queue for tomorrow' : ''}.</p>
      <button class="mistake un" data-i="u"><b>⏱</b><div><span>${categoryByKey(un.category).label}${un.review ? ' · review' : ''} · ★ ${un.rating ?? ''}</span>
        <small>Open it on the analysis board to finish it or see the solution.</small></div><em>Analyse ›</em></button>
    </section>` : '';
  const tiles = sess.results.map((r, i) => `<button class="ptile ${r.solved ? 'ok' : 'no'}" data-i="${i}" title="${r.solved ? 'Solved' : 'Missed'} — tap to analyse">
      ${resultGlyph(r)}<b>${r.solved ? '✓' : '✗'}</b><span>${categoryByKey(r.category).label}${r.review ? ' · review' : ''}</span><small>★ ${r.rating ?? ''}</small></button>`).join('');
  const missedList = sess.results.map((r, i) => ({ r, i })).filter(({ r }) => !r.solved);
  const missed = sess.results.filter((r) => !r.solved && !r.review).length;
  app.innerHTML = `
    <header class="top"><div class="brand"><div class="brand-mark">♞</div>Session done</div></header>
    <section class="card">
      <div class="big">
        <div><b>${sum.solved}/${sum.attempts}</b><span>solved</span></div>
        <div><b>${pct}%</b><span>accuracy</span></div>
        <div><b>${mins}</b><span>minutes</span></div>
      </div>
    </section>
    <section class="card">
      <h2>By length</h2>
      <table class="rows"><tr class="th"><td>Length</td><td class="r">Solved</td><td class="r">Top level</td><td class="r">Rating</td></tr>${rows}</table>
    </section>
    ${missedList.length ? `<section class="card misses">
      <h2>Your mistakes</h2>
      <p class="sub">${missed ? `${missed} added to review — you’ll see ${missed > 1 ? 'them' : 'it'} again tomorrow. ` : ''}Tap to see your move next to the best one, step through the line, or open the engine.</p>
      ${missedList.map(({ r, i }) => `<button class="mistake" data-i="${i}"><b>✗</b><div><span>${categoryByKey(r.category).label}${r.review ? ' · review' : ''} · ★ ${r.rating ?? ''}</span>
        <small>${missText(r)}</small></div><em>Analyse ›</em></button>`).join('')}
    </section>` : `<section class="card"><h2>Your mistakes</h2><p class="sub">Clean sheet — nothing to review.</p></section>`}
    ${unCard}
    <section class="card">
      <h2>All puzzles</h2>
      <div class="legend2"><span><i class="sw b-solved"></i>solved</span><span><i class="sw b-missed"></i>missed</span>${un ? '<span><i class="sw b-un"></i>not finished</span>' : ''}<span class="muted">tap any to analyse</span></div>
      <div class="ptiles">${tiles}${unTile}</div>
    </section>
    <button class="go" id="home">Done</button>
    <button class="secondary" id="toStats">📊 Stats &amp; blind spots</button>`;
  app.querySelector('#home').addEventListener('click', renderHome);
  app.querySelector('#toStats').addEventListener('click', openInsights);
  app.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => {
    const r = b.dataset.i === 'u' ? sess.unfinished : sess.results[+b.dataset.i];
    if (r.data) {
      const ax = openAnalysis(r);
      if (DEBUG) window.__ax = ax.api;
    }
    else window.open(lichess.puzzleLink(r.puzzleId), '_blank', 'noopener');
  }));
}

// ---------------------------------------------------------------- boot

// ← / → on the puzzle screen step back before the opponent's move and forward
// again (the analysis board, when open, has its own keys).
document.addEventListener('keydown', (e) => {
  if (!S.session || !S.run || document.querySelector('.overlay') || e.target.closest?.('input, textarea')) return;
  if (e.key === 'ArrowLeft') peek(true);
  else if (e.key === 'ArrowRight') peek(false);
});

async function boot() {
  await finishLoginIfReturning();
  seedRatings();
  renderHome();
  if (S.auth) refreshAccount().then(() => { seedRatings(); if (!S.session) renderHome(); });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !DEBUG) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

boot();
