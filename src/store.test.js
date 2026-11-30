import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStore, memoryStorage, DEFAULT_SETTINGS, MAX_HISTORY } from './store.js';
import { initialState } from './ladder.js';

test('fresh store returns defaults', () => {
  const s = makeStore(memoryStorage());
  assert.deepEqual(s.loadState(), initialState());
  assert.deepEqual(s.loadSettings(), DEFAULT_SETTINGS);
  assert.equal(s.loadAuth(), null);
  assert.equal(s.loadActive(), null);
});

test('state round-trips and history is capped', () => {
  const s = makeStore(memoryStorage());
  const st = initialState();
  st.cats.long.level = 4;
  st.sessions = Array.from({ length: MAX_HISTORY + 10 }, (_, i) => ({ startedAt: i }));
  s.saveState(st);
  const back = s.loadState();
  assert.equal(back.cats.long.level, 4);
  assert.equal(back.sessions.length, MAX_HISTORY);
  assert.equal(back.sessions[0].startedAt, 10, 'keeps the most recent');
});

test('corrupt JSON falls back instead of throwing', () => {
  const mem = memoryStorage();
  mem.setItem('tactics-ladder:state:v1', '{not json');
  assert.deepEqual(makeStore(mem).loadState(), initialState());
});

test('saving null removes the key', () => {
  const mem = memoryStorage();
  const s = makeStore(mem);
  s.saveAuth({ token: 't', username: 'u' });
  assert.equal(s.loadAuth().username, 'u');
  s.saveAuth(null);
  assert.equal(s.loadAuth(), null);
});

test('settings merge over defaults', () => {
  const s = makeStore(memoryStorage());
  s.saveSettings({ minutes: 5 });
  assert.deepEqual(s.loadSettings(), { ...DEFAULT_SETTINGS, minutes: 5 });
});

test('attempt log append, cap and meta', () => {
  const mem = memoryStorage();
  const s = makeStore(mem);
  assert.deepEqual(s.loadLog(), []);
  for (let i = 0; i < 5; i++) s.appendLog({ id: `p${i}` }, 3);
  assert.deepEqual(s.loadLog().map((r) => r.id), ['p2', 'p3', 'p4']);
  assert.deepEqual(s.loadLogMeta(), { lastImport: 0 });
  s.saveLogMeta({ lastImport: 42 });
  assert.equal(s.loadLogMeta().lastImport, 42);
  mem.setItem('tactics-ladder:log:v1', '{"not":"array"}');
  assert.deepEqual(s.loadLog(), []);
});
