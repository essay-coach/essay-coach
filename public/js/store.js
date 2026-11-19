// Local storage for saved drafts (U3): IndexedDB database "essay-coach", object store "drafts".
// Records come from profile.js draftRecord() and hold counts only, never essay text.
// When IndexedDB is missing or blocked (private windows, old browsers), drafts are kept in memory
// for the current visit.

export const DB_NAME = 'essay-coach';
export const STORE_NAME = 'drafts';

const copy = (value) => JSON.parse(JSON.stringify(value));

export function createMemoryStore() {
  const rows = new Map();
  return {
    kind: 'memory',
    async save(record) { rows.set(record.id, copy(record)); },
    async list() { return [...rows.values()].map(copy); },
    async clear() { rows.clear(); },
  };
}

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function openDatabase(idb, name = DB_NAME, storeName = STORE_NAME) {
  return new Promise((resolve, reject) => {
    const request = idb.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB could not be opened'));
    request.onblocked = () => reject(new Error('IndexedDB is blocked'));
  });
}

// Returns {kind: 'indexeddb' | 'memory', save(record), list(), clear()}. All three return promises.
export async function openStore(idb = globalThis.indexedDB) {
  if (!idb) return createMemoryStore();
  try {
    const db = await openDatabase(idb);
    const run = (mode, action) => done(action(db.transaction(STORE_NAME, mode).objectStore(STORE_NAME)));
    return {
      kind: 'indexeddb',
      save: (record) => run('readwrite', (store) => store.put(copy(record))),
      list: () => run('readonly', (store) => store.getAll()),
      clear: () => run('readwrite', (store) => store.clear()),
    };
  } catch {
    return createMemoryStore();
  }
}

// Saved cloud explanations (U1): database "essay-coach-explanations", object store "answers".
// A record is {id, saved, answer}: id is the SHA-256 of the payload that was sent, answer is the
// explanation that came back. The sentence itself is not stored.
export const EXPLANATION_DB_NAME = 'essay-coach-explanations';
export const EXPLANATION_STORE_NAME = 'answers';

export function createMemoryCache() {
  const rows = new Map();
  return {
    kind: 'memory',
    async get(id) { return rows.has(id) ? copy(rows.get(id)) : null; },
    async put(record) { rows.set(record.id, copy(record)); },
    async clear() { rows.clear(); },
  };
}

// Returns {kind: 'indexeddb' | 'memory', get(id), put(record), clear()}. All three return promises.
export async function openExplanationCache(idb = globalThis.indexedDB) {
  if (!idb) return createMemoryCache();
  try {
    const db = await openDatabase(idb, EXPLANATION_DB_NAME, EXPLANATION_STORE_NAME);
    const run = (mode, action) => done(action(db.transaction(EXPLANATION_STORE_NAME, mode).objectStore(EXPLANATION_STORE_NAME)));
    return {
      kind: 'indexeddb',
      get: async (id) => (await run('readonly', (store) => store.get(id))) ?? null,
      put: (record) => run('readwrite', (store) => store.put(copy(record))),
      clear: () => run('readwrite', (store) => store.clear()),
    };
  } catch {
    return createMemoryCache();
  }
}
