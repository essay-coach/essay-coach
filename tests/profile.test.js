import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftRecord, summarizeDrafts } from '../public/js/profile.js';
import { createMemoryStore, openStore, DB_NAME, STORE_NAME } from '../public/js/store.js';

const slips = (category, count, decision = 'self_fixed') => Array.from({ length: count }, () => ({ category, decision, attempts: 1 }));
const draft = (day, list) => ({ id: `d${day}`, date: `2026-11-${String(day).padStart(2, '0')}T08:00:00.000Z`, words: 300, slips: list });

test('draftRecord keeps counts only and never essay text', () => {
  const record = draftRecord({
    id: 'd-1',
    date: '2026-11-19T10:00:00.000Z',
    words: 412.7,
    text: 'My secret essay.',
    slips: [
      { category: 'article', decision: 'self_fixed', attempts: 1, original: 'student', corrected: 'a student', sentence: { text: 'I am student.' } },
      { category: 'made-up', decision: 'whatever', attempts: -3 },
      { category: 'punctuation', decision: 'accepted', attempts: 0, optional: true },
      { category: 'punctuation', decision: 'undecided', attempts: 0, optional: true },
    ],
  });
  assert.deepEqual(record, {
    id: 'd-1',
    date: '2026-11-19T10:00:00.000Z',
    words: 412,
    slips: [
      { category: 'article', decision: 'self_fixed', attempts: 1 },
      { category: 'other', decision: 'undecided', attempts: 0 },
      { category: 'punctuation', decision: 'accepted', attempts: 0 },
    ],
  });
  assert.doesNotMatch(JSON.stringify(record), /student|secret/);
  assert.match(draftRecord({ words: 1, slips: [] }).id, /^d-/);
});

test('summary: counts per category, top three recurring, trend line and next step', () => {
  const drafts = [
    draft(3, [...slips('article', 3), ...slips('verb tense', 2), ...slips('spelling', 1)]),
    draft(1, [...slips('article', 9), ...slips('verb tense', 4), ...slips('noun number', 2), ...slips('preposition', 1)]),
    draft(2, [...slips('article', 5), ...slips('noun number', 2), ...slips('article', 4, 'rejected')]),
  ];
  const summary = summarizeDrafts(drafts);
  assert.deepEqual(summary.drafts.map((d) => d.id), ['d1', 'd2', 'd3']);
  assert.deepEqual(summary.rows.find((row) => row.category === 'article').counts, [9, 5, 3]);
  assert.deepEqual(summary.top.map((row) => row.category), ['article', 'verb tense', 'noun number']);
  assert.ok(summary.top.every((row) => row.recurring));
  assert.equal(summary.trends[0].line, 'Articles: 9 → 5 → 3');
  assert.equal(summary.trends[0].direction, -1);
  assert.match(summary.nextStep, /^Articles: before you submit/);
});

test('summary uses the last five drafts and copes with little data', () => {
  const many = [1, 2, 3, 4, 5, 6, 7].map((day) => draft(day, slips('spelling', day)));
  const summary = summarizeDrafts(many);
  assert.equal(summary.totalDrafts, 7);
  assert.deepEqual(summary.rows[0].counts, [3, 4, 5, 6, 7]);

  const one = summarizeDrafts([draft(1, slips('verb form', 2))]);
  assert.deepEqual([one.top[0].category, one.top[0].recurring, one.trends.length], ['verb form', false, 0]);

  const none = summarizeDrafts([]);
  assert.deepEqual([none.drafts.length, none.top.length], [0, 0]);
  assert.match(none.nextStep, /Save a draft/);
  assert.match(summarizeDrafts([draft(1, [])]).nextStep, /No slips/);
});

test('memory store: save, list, clear', async () => {
  const store = createMemoryStore();
  await store.save({ id: 'a', words: 1, slips: [] });
  await store.save({ id: 'a', words: 2, slips: [] });
  await store.save({ id: 'b', words: 3, slips: [] });
  assert.deepEqual((await store.list()).map((r) => [r.id, r.words]), [['a', 2], ['b', 3]]);
  await store.clear();
  assert.deepEqual(await store.list(), []);
});

// A stand-in for IndexedDB with the few calls store.js makes.
function fakeIndexedDb(log) {
  const rows = new Map();
  let created = false;
  const request = (result) => {
    const req = { result };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const db = {
    objectStoreNames: { contains: () => created },
    createObjectStore(name, options) {
      created = true;
      log.push(['createObjectStore', name, options.keyPath]);
    },
    transaction: (name, mode) => ({
      objectStore: () => ({
        put(record) {
          log.push(['put', name, mode]);
          rows.set(record.id, record);
          return request(record.id);
        },
        getAll: () => request([...rows.values()]),
        clear() {
          rows.clear();
          return request(undefined);
        },
      }),
    }),
  };
  return {
    open(name, version) {
      log.push(['open', name, version]);
      const req = { result: db };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

test('IndexedDB store "essay-coach" / "drafts", with the in-memory fallback', async () => {
  assert.deepEqual([DB_NAME, STORE_NAME], ['essay-coach', 'drafts']);
  const log = [];
  const store = await openStore(fakeIndexedDb(log));
  assert.equal(store.kind, 'indexeddb');
  await store.save({ id: 'a', words: 5, slips: [] });
  assert.deepEqual(await store.list(), [{ id: 'a', words: 5, slips: [] }]);
  await store.clear();
  assert.deepEqual(await store.list(), []);
  assert.deepEqual(log, [
    ['open', 'essay-coach', 1], ['createObjectStore', 'drafts', 'id'], ['put', 'drafts', 'readwrite'],
  ]);

  assert.equal((await openStore(undefined)).kind, 'memory');
  const broken = {
    open() {
      const req = {};
      queueMicrotask(() => req.onerror?.());
      return req;
    },
  };
  assert.equal((await openStore(broken)).kind, 'memory');
});

test("review R2-12: drafts from sample essays are kept apart from the writer's own counts", () => {
  const record = draftRecord({
    id: 's-1', date: '2026-11-19T10:00:00.000Z', words: 40, sample: true, slips: slips('article', 2),
  });
  assert.equal(record.sample, true);
  assert.deepEqual(Object.keys(record).sort(), ['date', 'id', 'sample', 'slips', 'words']);
  // Only the value true marks a sample. A draft of the writer's own essay has no such field.
  assert.equal('sample' in draftRecord({ words: 1, slips: [] }), false);
  assert.equal('sample' in draftRecord({ words: 1, slips: [], sample: 'yes' }), false);

  const summary = summarizeDrafts([
    draft(1, slips('verb tense', 2)),
    { ...draft(2, [...slips('article', 3), ...slips('article', 1, 'rejected'), ...slips('spelling', 1)]), sample: true },
  ]);
  assert.equal(summary.totalDrafts, 1);
  assert.deepEqual(summary.drafts.map((d) => d.id), ['d1']);
  assert.deepEqual(summary.rows.map((row) => row.category), ['verb tense']);
  assert.match(summary.nextStep, /time words/);
  assert.equal(summary.sample.totalDrafts, 1);
  assert.deepEqual(summary.sample.rows.map((row) => [row.category, row.total]), [['article', 3], ['spelling', 1]]);
  assert.deepEqual(summarizeDrafts([]).sample, { totalDrafts: 0, rows: [] });
});
