import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  fetchPuzzleActivity, base64url, randomString, codeChallenge, authorizeUrl, exchangeCode, nextPuzzleUrl,
  fetchNextPuzzle, submitSolutions, puzzleLink,
} from './lichess.js';

test('base64url has no padding or +/', () => {
  assert.equal(base64url(new Uint8Array([251, 255, 191])), '-_-_');
  assert.equal(base64url(new Uint8Array([1])), 'AQ');
});

test('randomString is URL-safe and long enough for PKCE', () => {
  const s = randomString();
  assert.match(s, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(s, randomString());
});

test('PKCE S256 challenge = base64url(sha256(verifier))', async () => {
  // Expected value computed independently with: printf %s V | openssl dgst -sha256 -binary | base64
  const v = 'dBjftJeZ4CVP-mJ92K9qkTpgIqQ2MkhFqvKcOMN5JvQ';
  assert.equal(await codeChallenge(v), 'taQ76hqCpZ9ZkQTyebwii_Qyol-IeAAt9zPajcZH0WQ');
  const r = randomString();
  assert.equal(await codeChallenge(r), createHash('sha256').update(r).digest('base64url'));
});

test('authorizeUrl carries PKCE + scopes', () => {
  const u = new URL(authorizeUrl({ redirectUri: 'https://x.test/app/', challenge: 'CH', state: 'ST' }));
  assert.equal(u.origin + u.pathname, 'https://lichess.org/oauth');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('code_challenge'), 'CH');
  assert.equal(u.searchParams.get('state'), 'ST');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://x.test/app/');
  assert.equal(u.searchParams.get('scope'), 'puzzle:read puzzle:write');
  assert.equal(u.searchParams.get('response_type'), 'code');
});

test('nextPuzzleUrl', () => {
  assert.equal(nextPuzzleUrl('veryLong', 'hardest'), 'https://lichess.org/api/puzzle/next?angle=veryLong&difficulty=hardest');
  assert.equal(puzzleLink('abc'), 'https://lichess.org/training/abc');
});

function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, opts = {}) => {
    calls.push({ url, opts });
    const r = responses.shift();
    return { ok: r.status === 200, status: r.status, json: async () => r.body, text: async () => r.text ?? '' };
  };
  return { impl, calls };
}

test('fetchNextPuzzle sends the bearer token when logged in', async () => {
  const f = fakeFetch([{ status: 200, body: { ok: 1 } }, { status: 200, body: {} }]);
  await fetchNextPuzzle('short', 'normal', 'TOK', f.impl);
  assert.equal(f.calls[0].opts.headers.Authorization, 'Bearer TOK');
  await fetchNextPuzzle('short', 'normal', null, f.impl);
  assert.equal(f.calls[1].opts.headers.Authorization, undefined);
});

test('rate limit becomes a readable error', async () => {
  const f = fakeFetch([{ status: 429, body: {} }]);
  await assert.rejects(fetchNextPuzzle('short', 'normal', null, f.impl), /rate limit/);
});

test('exchangeCode posts the verifier and returns the token', async () => {
  const f = fakeFetch([{ status: 200, body: { access_token: 'lio_x' } }]);
  const tok = await exchangeCode({ code: 'C', verifier: 'V', redirectUri: 'https://x.test/', fetchImpl: f.impl });
  assert.equal(tok, 'lio_x');
  const body = f.calls[0].opts.body;
  assert.equal(body.get('code_verifier'), 'V');
  assert.equal(body.get('grant_type'), 'authorization_code');
});

test('submitSolutions posts JSON to the batch endpoint, no-op when logged out', async () => {
  const f = fakeFetch([{ status: 200, body: { rounds: [] } }]);
  assert.equal(await submitSolutions('long', [{ id: 'a', win: true, rated: true }], null, f.impl), null);
  assert.equal(f.calls.length, 0);
  await submitSolutions('long', [{ id: 'a', win: true, rated: true }], 'T', f.impl);
  assert.equal(f.calls[0].url, 'https://lichess.org/api/puzzle/batch/long');
  assert.deepEqual(JSON.parse(f.calls[0].opts.body), { solutions: [{ id: 'a', win: true, rated: true }] });
});

test('fetchPuzzleActivity parses ndjson and passes max/since', async () => {
  const f = fakeFetch([{ status: 200, text: '{"date":1,"win":true}\n\n{"date":2,"win":false}\nnot json\n' }]);
  const rows = await fetchPuzzleActivity('T', { max: 50, since: 1234.5 }, f.impl);
  assert.deepEqual(rows, [{ date: 1, win: true }, { date: 2, win: false }]);
  const u = new URL(f.calls[0].url);
  assert.equal(u.pathname, '/api/puzzle/activity');
  assert.equal(u.searchParams.get('max'), '50');
  assert.equal(u.searchParams.get('since'), '1235');
  assert.equal(f.calls[0].opts.headers.Authorization, 'Bearer T');
  const g = fakeFetch([{ status: 401 }]);
  await assert.rejects(fetchPuzzleActivity('bad', {}, g.impl), /401/);
});
