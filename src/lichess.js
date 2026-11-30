// Lichess API + OAuth2 PKCE login (no client secret, no registration needed).
// Works in the browser and in Node >= 20 (global fetch + WebCrypto).

export const LICHESS = 'https://lichess.org';
export const CLIENT_ID = 'tactics-ladder';
export const SCOPES = ['puzzle:read', 'puzzle:write'];

export function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomString(nBytes = 32) {
  const a = new Uint8Array(nBytes);
  crypto.getRandomValues(a);
  return base64url(a);
}

export async function codeChallenge(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export function authorizeUrl({ redirectUri, challenge, state, clientId = CLIENT_ID, scopes = SCOPES }) {
  const p = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: scopes.join(' '),
    state,
  });
  return `${LICHESS}/oauth?${p}`;
}

export async function exchangeCode({ code, verifier, redirectUri, clientId = CLIENT_ID, fetchImpl = fetch }) {
  const res = await fetchImpl(`${LICHESS}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      client_id: clientId,
    }),
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  const j = await res.json();
  return j.access_token;
}

function headers(token) {
  const h = { Accept: 'application/json' };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function getJson(url, token, fetchImpl) {
  const res = await fetchImpl(url, { headers: headers(token) });
  if (res.status === 429) throw new Error('Lichess rate limit hit - wait a minute and retry.');
  if (!res.ok) throw new Error(`Lichess ${res.status} for ${url}`);
  return res.json();
}

export function nextPuzzleUrl(angle, difficulty) {
  const p = new URLSearchParams({ angle });
  if (difficulty) p.set('difficulty', difficulty);
  return `${LICHESS}/api/puzzle/next?${p}`;
}

/** A random puzzle of this length/difficulty (unseen by you, if logged in). */
export function fetchNextPuzzle(angle, difficulty, token, fetchImpl = fetch) {
  return getJson(nextPuzzleUrl(angle, difficulty), token, fetchImpl);
}

export function fetchPuzzleById(id, token, fetchImpl = fetch) {
  return getJson(`${LICHESS}/api/puzzle/${encodeURIComponent(id)}`, token, fetchImpl);
}

export function fetchAccount(token, fetchImpl = fetch) {
  return getJson(`${LICHESS}/api/account`, token, fetchImpl);
}

/** Report results so they count toward your Lichess puzzle rating/history. */
export async function submitSolutions(angle, solutions, token, fetchImpl = fetch) {
  if (!token || solutions.length === 0) return null;
  const res = await fetchImpl(`${LICHESS}/api/puzzle/batch/${encodeURIComponent(angle)}`, {
    method: 'POST',
    headers: { ...headers(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ solutions }),
  });
  if (!res.ok) throw new Error(`submit failed: ${res.status}`);
  return res.json();
}

/** Your puzzle history (newest first), parsed from ndjson. */
export async function fetchPuzzleActivity(token, { max, since } = {}, fetchImpl = fetch) {
  const q = new URLSearchParams();
  if (max) q.set('max', String(max));
  if (since) q.set('since', String(Math.round(since)));
  const res = await fetchImpl(`${LICHESS}/api/puzzle/activity?${q}`, { headers: { ...headers(token), Accept: 'application/x-ndjson' } });
  if (res.status === 429) throw new Error('Lichess rate limit hit - wait a minute and retry.');
  if (!res.ok) throw new Error(`Lichess ${res.status} for puzzle activity`);
  const text = await res.text();
  return text.split('\n').filter((l) => l.trim()).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
}

export async function revokeToken(token, fetchImpl = fetch) {
  if (!token) return;
  await fetchImpl(`${LICHESS}/api/token`, { method: 'DELETE', headers: headers(token) });
}

export function puzzleLink(id) {
  return `${LICHESS}/training/${id}`;
}
