// Error-pattern analysis over the attempt log. Pure, no DOM.
//
// Raw miss rates mislead: hard themes come on hard puzzles. So each attempt
// gets an *expected* miss probability from attempts of the same length and
// similar rating (200-point buckets, smoothed). For every tag we compare
// observed misses with expected misses:
//     z = (observed - expected) / sqrt(sum p(1-p))
// z > 0 means you miss this motif more than its difficulty explains: a blind
// spot. Only the first attempt at each puzzle counts (reviews are repeats).

export const FAMILIES = {
  geometry: { label: 'Geometry', blurb: 'Which way the pieces move: diagonals, long moves, backward and sideways moves.' },
  alignment: { label: 'Alignments & lines', blurb: 'Pieces lined up on one file, rank or diagonal: pins, skewers, x-rays, discovered attacks.' },
  movetype: { label: 'Move type', blurb: 'What the key move is: a check, a capture, or a quiet move.' },
  transform: { label: 'Material & status changes', blurb: 'Moves that change the material or the kind of position: sacrifices, promotions, deflections, trapping a piece.' },
  king: { label: 'King attacks & mates', blurb: 'Mating patterns and attacks on an exposed king.' },
  tactic: { label: 'Double attacks', blurb: 'One move that does two things: forks, double checks, in-between moves.' },
  context: { label: 'Context', blurb: 'Who is to move, what phase the game is in, and whether you start in check.' },
  piece: { label: 'Key piece', blurb: 'Which piece makes the first move.' },
};

// label, family, and the habit that fixes it.
export const TAG_INFO = {
  'm:diagonal': ['Diagonal key move', 'geometry', 'Before you calculate, run your eye along every diagonal your bishops and queen could use, including the ones that look blocked.'],
  'm:long-diagonal': ['Long diagonal move', 'geometry', 'Long-range moves from one side of the board to the other get missed. Check what each bishop and the queen can reach from across the board.'],
  'm:long-move': ['Long-range move', 'geometry', 'Look at moves that cover 4 or more squares; the solving piece is often far from the action.'],
  'm:backward': ['Backward move', 'geometry', 'Retreats are the classic blind spot. For every piece, ask: what does it do if it goes back?'],
  'm:sideways': ['Sideways move', 'geometry', 'Sideways rook and queen moves along a rank are easy to miss. Scan ranks as well as files.'],
  'm:alignment': ['Creates an alignment', 'alignment', 'Look for two enemy pieces on one line (especially king/queen behind a minor piece) and ask which of your pieces could attack along it.'],
  pin: ['Pin', 'alignment', 'For each enemy piece in front of its king or queen, ask whether you can attack it while it can’t move.'],
  skewer: ['Skewer', 'alignment', 'When the enemy king or queen stands on a line with another piece behind it, check every line through it.'],
  xRayAttack: ['X-ray', 'alignment', 'Count attackers through pieces: a rook behind a rook or a queen behind a bishop still counts.'],
  discoveredAttack: ['Discovered attack', 'alignment', 'Find your pieces that block your own bishop, rook or queen. Moving them, with a threat, can win material.'],
  discoveredCheck: ['Discovered check', 'alignment', 'If one of your pieces sits between your slider and their king, that piece can go anywhere and still give check.'],
  doubleCheck: ['Double check', 'tactic', 'Double check can only be answered by a king move, so look for one even when both checking pieces can be captured.'],
  fork: ['Fork', 'tactic', 'List the undefended enemy pieces and the king; look for a square that attacks two of them.'],
  intermezzo: ['In-between move', 'tactic', 'Before recapturing automatically, look for a check or bigger threat first.'],
  'm:key-quiet': ['Quiet key move', 'movetype', 'The first move gives no check and makes no capture. After checks and captures, list quiet moves that threaten something.'],
  'm:key-check': ['Check first', 'movetype', 'Go through every check, even ones that give up material.'],
  'm:key-capture': ['Capture first', 'movetype', 'Look at every capture, including the ones that look like losing trades.'],
  'm:quiet-later': ['Quiet move mid-line', 'movetype', 'The combination includes a quiet move after the first one. Keep calculating after the forcing moves run out.'],
  quietMove: ['Quiet move (Lichess)', 'movetype', 'A move without check or capture that sets up a threat they can’t meet.'],
  defensiveMove: ['Defensive move', 'movetype', 'Sometimes the best move is to defend. Check what your opponent is threatening before you attack.'],
  'm:sacrifice': ['Sacrifice', 'transform', 'You give up material in the line. Calculate the forcing replies even when a move loses material at first.'],
  sacrifice: ['Sacrifice (Lichess)', 'transform', 'You give up material in the line. Calculate the forcing replies even when a move loses material at first.'],
  'm:promotion': ['Promotion', 'transform', 'Advanced pawns change everything. Count how many moves each pawn needs to queen, and check underpromotions.'],
  promotion: ['Promotion (Lichess)', 'transform', 'Advanced pawns change everything. Count how many moves each pawn needs to queen.'],
  advancedPawn: ['Advanced pawn', 'transform', 'A pawn on the 6th or 7th rank is worth a lot. Look at what you can give up to promote it.'],
  underPromotion: ['Underpromotion', 'transform', 'When you promote, check whether a knight (for a check or fork) or a rook/bishop (to avoid stalemate) is better than a queen.'],
  deflection: ['Deflection', 'transform', 'Ask which enemy piece is doing an important job, and how to pull it away.'],
  attraction: ['Attraction', 'transform', 'Lure the king or a piece onto a bad square, often with a sacrifice.'],
  clearance: ['Clearance', 'transform', 'Sometimes your own piece is in the way. Move it with tempo to open a line or a square.'],
  interference: ['Interference', 'transform', 'Put a piece between an enemy piece and what it defends.'],
  capturingDefender: ['Remove the defender', 'transform', 'Capture or chase away the piece that protects the real target.'],
  trappedPiece: ['Trapped piece', 'transform', 'Look for enemy pieces with no safe squares; you can win them by attacking them.'],
  hangingPiece: ['Hanging piece', 'transform', 'Check every enemy piece: is it defended? Undefended pieces are targets.'],
  zugzwang: ['Zugzwang', 'transform', 'Sometimes the opponent loses only because they must move. Look for waiting moves.'],
  'm:king-move': ['King move in the line', 'king', 'Your own king can be an attacker or a defender, especially in endgames.'],
  exposedKing: ['Exposed king', 'king', 'If their king has no cover, check every check and every move that brings in another attacker.'],
  kingsideAttack: ['Kingside attack', 'king', 'Count attackers against defenders around the castled king.'],
  queensideAttack: ['Queenside attack', 'king', 'Attacks against a king castled on the queenside.'],
  backRankMate: ['Back-rank mate', 'king', 'A king boxed in by its own pawns: look for a rook or queen check on the back rank.'],
  smotheredMate: ['Smothered mate', 'king', 'A king surrounded by its own pieces can be mated by a knight check.'],
  anastasiaMate: ['Anastasia mate', 'king', 'A knight and a rook trapping the king on the edge of the board.'],
  arabianMate: ['Arabian mate', 'king', 'A rook and a knight mating a king in the corner.'],
  bodenMate: ['Boden mate', 'king', 'Two bishops on crossing diagonals mating a king castled on the queenside.'],
  doubleBishopMate: ['Two-bishop mate', 'king', 'Two bishops on neighbouring diagonals.'],
  dovetailMate: ['Dovetail mate', 'king', 'A queen next to the king on a diagonal, with its escape squares blocked.'],
  hookMate: ['Hook mate', 'king', 'A rook, knight and pawn working together.'],
  killBoxMate: ['Kill-box mate', 'king', 'A rook and queen boxing the king in.'],
  vukovicMate: ['Vuković mate', 'king', 'A rook and knight mating on the edge of the board.'],
  attackingF2F7: ['Attack on f2/f7', 'king', 'The weakest squares at the start of the game: those next to the king.'],
  'm:black': ['Playing as Black', 'context', 'The board is flipped. Slow down and re-scan the diagonals and files from Black’s side.'],
  'm:in-check': ['Start in check', 'context', 'You start in check. Look at every way out, not only the first one you see.'],
  opening: ['Opening', 'context', 'Opening tricks: undeveloped pieces and kings that haven’t castled.'],
  middlegame: ['Middlegame', 'context', 'Lots of pieces: list every check, capture and threat before choosing.'],
  endgame: ['Endgame', 'context', 'Count tempi exactly; kings and pawns matter more than in the middlegame.'],
  rookEndgame: ['Rook endgame', 'context', 'Active rooks, checks from behind, and cutting off the king.'],
  pawnEndgame: ['Pawn endgame', 'context', 'Count tempi; look for opposition and breakthrough sacrifices.'],
  bishopEndgame: ['Bishop endgame', 'context', 'Square colours and the opposite-coloured bishop fortress.'],
  knightEndgame: ['Knight endgame', 'context', 'Knight forks and how slowly knights travel.'],
  queenEndgame: ['Queen endgame', 'context', 'Checks everywhere: look for skewers and perpetual check.'],
  queenRookEndgame: ['Queen & rook endgame', 'context', 'Heavy pieces doubling up on files and ranks.'],
  castling: ['Castling', 'context', 'Castling can be the tactic: it brings the rook in with tempo.'],
  enPassant: ['En passant', 'context', 'Don’t forget the en passant capture.'],
  'm:key-p': ['Pawn moves first', 'piece', 'Pawn moves can be strong too: pawn forks, breakthroughs, discovered attacks.'],
  'm:key-n': ['Knight moves first', 'piece', 'Picture every knight jump; knight forks are hard to see.'],
  'm:key-b': ['Bishop moves first', 'piece', 'Check bishop diagonals from both ends.'],
  'm:key-r': ['Rook moves first', 'piece', 'Rook lifts and sideways rook moves along ranks.'],
  'm:key-q': ['Queen moves first', 'piece', 'Queen sacrifices and long queen moves.'],
  'm:key-k': ['King moves first', 'piece', 'A king move can be the solution, especially in endgames.'],
};

export function tagLabel(tag) {
  return TAG_INFO[tag]?.[0] || tag.replace(/^m:/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}
export function tagFamily(tag) {
  return TAG_INFO[tag]?.[1] || (/Mate$/.test(tag) ? 'king' : 'tactic');
}
export function tagTip(tag) {
  return TAG_INFO[tag]?.[2] || '';
}
/** Lichess training theme URL, for tags that are Lichess themes. */
export function themeUrl(tag) {
  return tag.startsWith('m:') ? null : `https://lichess.org/training/${tag}`;
}

const BUCKET = 200;
const PRIOR = 4; // pseudo-attempts when smoothing rates

/** First attempt at each puzzle, oldest first. */
export function firstAttempts(records) {
  const seen = new Set();
  return [...records].sort((a, b) => a.t - b.t).filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
}

/** Expected miss probability per record from same-length, same-rating peers. */
export function expectedMiss(records) {
  const n = records.length;
  if (!n) return [];
  const missAll = records.filter((r) => !r.win).length;
  const pAll = (missAll + 1) / (n + 2);
  const byLen = new Map();
  const byBucket = new Map();
  const bkey = (r) => `${r.len}:${Math.floor((r.rating || 1500) / BUCKET)}`;
  for (const r of records) {
    for (const [m, k] of [[byLen, r.len], [byBucket, bkey(r)]]) {
      const e = m.get(k) || { n: 0, miss: 0 };
      e.n++;
      if (!r.win) e.miss++;
      m.set(k, e);
    }
  }
  return records.map((r) => {
    const L = byLen.get(r.len);
    const pLen = (L.miss + PRIOR * pAll) / (L.n + PRIOR);
    const B = byBucket.get(bkey(r));
    const p = (B.miss + PRIOR * pLen) / (B.n + PRIOR);
    return Math.min(0.98, Math.max(0.02, p));
  });
}

export function confidence(z) {
  if (z >= 2.33) return 'strong';
  if (z >= 1.64) return 'moderate';
  if (z >= 1.28) return 'tentative';
  return null;
}

/**
 * Per-tag and per-family statistics.
 * Returns {n, misses, missRate, tags:[...], families:[...]} where each row is
 * {key, label, n, misses, missRate, expRate, z, lift}.
 */
export function analyze(records, { minN = 5 } = {}) {
  const rs = firstAttempts(records);
  const p = expectedMiss(rs);
  const acc = (map, key, r, pi) => {
    const e = map.get(key) || { n: 0, misses: 0, exp: 0, v: 0 };
    e.n++;
    if (!r.win) e.misses++;
    e.exp += pi;
    e.v += pi * (1 - pi);
    map.set(key, e);
  };
  const tags = new Map();
  const fams = new Map();
  rs.forEach((r, i) => {
    const fs = new Set();
    for (const t of r.tags || []) {
      if (t.startsWith('w:')) continue;
      acc(tags, t, r, p[i]);
      fs.add(tagFamily(t));
    }
    for (const f of fs) acc(fams, f, r, p[i]);
  });
  const rows = (map, label) => [...map.entries()]
    .map(([key, e]) => ({
      key,
      label: label(key),
      n: e.n,
      misses: e.misses,
      missRate: e.misses / e.n,
      expRate: e.exp / e.n,
      z: e.v > 0 ? (e.misses - e.exp) / Math.sqrt(e.v) : 0,
      lift: e.exp > 0 ? e.misses / e.exp : 1,
    }))
    .filter((x) => x.n >= minN)
    .sort((a, b) => b.z - a.z);
  const misses = rs.filter((r) => !r.win).length;
  return {
    n: rs.length,
    misses,
    missRate: rs.length ? misses / rs.length : 0,
    tags: rows(tags, tagLabel),
    families: rows(fams, (f) => FAMILIES[f]?.label || f),
  };
}

export function blindSpots(analysis, max = 6) {
  return analysis.tags.filter((t) => confidence(t.z)).slice(0, max);
}
export function strengths(analysis, max = 5) {
  return analysis.tags.filter((t) => t.z <= -1.64).sort((a, b) => a.z - b.z).slice(0, max);
}

/** How misses happen (app attempts only: those have the wrong move). */
export function missProfile(records) {
  const misses = records.filter((r) => !r.win && r.src === 'app' && r.fail);
  const count = (pred) => misses.filter(pred).length;
  const has = (t) => (r) => (r.fail.tags || []).includes(t);
  const n = misses.length;
  return {
    n,
    firstMove: count((r) => r.fail.at === 1),
    laterMove: count((r) => r.fail.at > 1),
    // "You went for X when the answer was Y"
    forcingInsteadOfQuiet: count((r) => has('w:needed-quiet')(r) && !has('w:played-quiet')(r)),
    quietNeeded: count(has('w:needed-quiet')),
    captureInsteadOfCheck: count((r) => has('w:needed-check')(r) && has('w:played-capture')(r)),
    checkNeeded: count(has('w:needed-check')),
    rightPieceWrongSquare: count((r) => has('w:right-piece')(r) && !has('w:right-square')(r)),
    wrongPiece: count((r) => !has('w:right-piece')(r)),
    rightSquareWrongPiece: count((r) => has('w:right-square')(r) && !has('w:right-piece')(r)),
  };
}

/** Per-day attempts/solved (local dates), oldest first, last `days` days. */
export function dailySeries(records, now, days = 30, toDate) {
  const out = [];
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  const idx = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const x = new Date(d);
    x.setDate(d.getDate() - i);
    const key = toDate(x.getTime());
    idx.set(key, out.length);
    out.push({ date: key, n: 0, solved: 0 });
  }
  for (const r of records) {
    const k = idx.get(toDate(r.t));
    if (k === undefined) continue;
    out[k].n++;
    if (r.win) out[k].solved++;
  }
  return out;
}

/** Accuracy and median time per length (1..4). */
export function byLength(records) {
  return [1, 2, 3, 4].map((len) => {
    const rs = records.filter((r) => r.len === len);
    const times = rs.map((r) => r.secs).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
    return {
      len,
      n: rs.length,
      solved: rs.filter((r) => r.win).length,
      medianSecs: times.length ? times[Math.floor(times.length / 2)] : null,
    };
  });
}
