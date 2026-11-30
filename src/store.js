// Persistence in localStorage (per device). Injectable storage for tests.

import { normalizeState } from './ladder.js';

const KEY_STATE = 'tactics-ladder:state:v1';
const KEY_AUTH = 'tactics-ladder:auth:v1';
const KEY_SETTINGS = 'tactics-ladder:settings:v1';
const KEY_ACTIVE = 'tactics-ladder:active:v1';
const KEY_PKCE = 'tactics-ladder:pkce:v1';
const KEY_LOG = 'tactics-ladder:log:v1';
const KEY_LOG_META = 'tactics-ladder:logmeta:v1';
export const MAX_HISTORY = 90;

export const DEFAULT_SETTINGS = { minutes: 12, syncToLichess: true };

function read(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}
function write(storage, key, value) {
  if (value == null) storage.removeItem(key);
  else storage.setItem(key, JSON.stringify(value));
}

export function makeStore(storage = globalThis.localStorage) {
  return {
    loadState: () => normalizeState(read(storage, KEY_STATE, null)),
    saveState: (s) => write(storage, KEY_STATE, { ...s, sessions: s.sessions.slice(-MAX_HISTORY) }),
    loadAuth: () => read(storage, KEY_AUTH, null),
    saveAuth: (a) => write(storage, KEY_AUTH, a),
    loadSettings: () => ({ ...DEFAULT_SETTINGS, ...read(storage, KEY_SETTINGS, {}) }),
    saveSettings: (s) => write(storage, KEY_SETTINGS, s),
    loadActive: () => read(storage, KEY_ACTIVE, null),
    saveActive: (s) => write(storage, KEY_ACTIVE, s),
    loadPkce: () => read(storage, KEY_PKCE, null),
    savePkce: (p) => write(storage, KEY_PKCE, p),
    loadLog: () => {
      const l = read(storage, KEY_LOG, []);
      return Array.isArray(l) ? l : [];
    },
    saveLog: (l) => write(storage, KEY_LOG, l),
    loadLogMeta: () => ({ lastImport: 0, ...read(storage, KEY_LOG_META, {}) }),
    saveLogMeta: (m) => write(storage, KEY_LOG_META, m),
    /** Append one attempt (keeps the newest `max`). */
    appendLog: (rec, max = 8000) => {
      const l = read(storage, KEY_LOG, []);
      const next = (Array.isArray(l) ? l : []).concat([rec]).slice(-max);
      write(storage, KEY_LOG, next);
    },
  };
}

/** In-memory Storage stand-in (tests, or if localStorage is blocked). */
export function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
