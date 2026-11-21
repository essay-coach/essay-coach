// The set of the try-first judge test (public/test/attempt_set.json): its shape, its labels, and that every
// item is an input the app itself would hand to the judge. The model is not called here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  VERDICTS, localVerdict, sentenceWithFix, attemptCheckPrompt,
} from '../public/js/attempt.js';
import { guardCorrection } from '../public/js/guard.js';
import { buildSlips } from '../public/js/slips.js';
import { CATEGORY_LIST } from '../public/js/categorize.js';
import { slipFromItem } from '../public/test/judge-runner.js';

const RAW = readFileSync('public/test/attempt_set.json');
const SET = JSON.parse(RAW.toString('utf8'));
const ITEMS = SET.items;
const GROUPS = Map.groupBy(ITEMS, (item) => item.group);

// Written to 01_WIP\uji\hash_attempt_set_2026-11-20.txt before the runner existed. The set is measured as
// it was hashed: a change to the file needs a new hash note, and old result files then belong to the old set.
const HASHED_ON_NOV_20 = 'cc6c9ace9fb39664ccf41fb3f8dbab4ace9aee3c09beb4d00499e66ebd735acd';

test('the set file is the one that was hashed on Nov 20, byte for byte', () => {
  assert.equal(createHash('sha256').update(RAW).digest('hex'), HASHED_ON_NOV_20);
  // Plain ASCII with LF line ends, so the hash is the same on every system (.gitattributes: public/test/** -text).
  assert.ok(RAW.every((byte) => byte === 10 || (byte >= 32 && byte <= 126)));
  assert.equal(RAW[RAW.length - 1], 10);
});

test('24 items: 8 per label, in 8 sentences with one item per label each', () => {
  assert.equal(SET.set, 'attempt-judge');
  assert.deepEqual(SET.labels, VERDICTS);
  assert.deepEqual(Object.keys(SET.labelRules), VERDICTS);
  assert.equal(ITEMS.length, 24);
  assert.deepEqual(ITEMS.map((item) => item.id), Array.from({ length: 24 }, (_, index) => `J${String(index + 1).padStart(2, '0')}`));
  for (const label of VERDICTS) assert.equal(ITEMS.filter((item) => item.expected === label).length, 8, label);
  assert.deepEqual([...GROUPS.keys()], [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const [group, members] of GROUPS) {
    assert.deepEqual(members.map((item) => item.expected).sort(), [...VERDICTS].sort(), `group ${group}`);
    // One sentence and one slip per group, and three different typed fixes.
    for (const key of ['category', 'sentence', 'start', 'original', 'corrected']) {
      assert.equal(new Set(members.map((item) => item[key])).size, 1, `group ${group} ${key}`);
    }
    assert.equal(new Set(members.map((item) => item.attempt)).size, 3, `group ${group}`);
  }
  assert.equal(new Set([...GROUPS.values()].map((members) => members[0].sentence)).size, 8);
  // The label order changes from sentence to sentence, so the ids do not give the label away.
  assert.ok(new Set([...GROUPS.values()].map((members) => members.map((item) => item.expected).join(' '))).size >= 4);
});

test('every item has the columns the judge needs, and the wrong words sit where "start" says', () => {
  for (const item of ITEMS) {
    assert.deepEqual(Object.keys(item), ['id', 'group', 'category', 'sentence', 'start', 'original', 'corrected', 'attempt', 'expected', 'note'], item.id);
    for (const key of ['category', 'sentence', 'original', 'corrected', 'attempt', 'note']) {
      assert.ok(typeof item[key] === 'string' && item[key].trim() === item[key] && item[key] !== '', `${item.id} ${key}`);
    }
    assert.ok(Number.isInteger(item.start) && item.start >= 0, item.id);
    assert.equal(item.sentence.slice(item.start, item.start + item.original.length), item.original, item.id);
    assert.ok(VERDICTS.includes(item.expected), item.id);
    // One sentence: one full stop, at the end.
    assert.match(item.sentence, /^[A-Z][^.!?]*\.$/, item.id);
  }
});

test('the six kinds of error are all there, named like the categories of the app', () => {
  const kinds = [...new Set(ITEMS.map((item) => item.category))];
  assert.deepEqual(kinds, ['verb tense', 'verb form', 'subject-verb agreement', 'article', 'preposition', 'noun number']);
  for (const kind of kinds) assert.ok(CATEGORY_LIST.includes(kind), kind);
  // Verb tense comes with a time word: one sentence with a past time clause, one with "Since" and a year.
  const tense = [...GROUPS.values()].map((members) => members[0]).filter((item) => item.category === 'verb tense');
  assert.equal(tense.length, 2);
  assert.ok(tense.some((item) => item.sentence.startsWith('When I was ')));
  assert.ok(tense.some((item) => /^Since \d{4} /.test(item.sentence)));
});

test('no typed fix is one that plain code answers, except J11: the other 23 reach the model', () => {
  // Since Nov 21 plain code reads "do not" for "don't" as the original words, so J11 is answered as
  // unchanged ("wrong", its label) without the model. The set itself is unchanged.
  for (const item of ITEMS) {
    const slip = slipFromItem(item);
    if (item.id === 'J11') {
      assert.deepEqual([localVerdict(item.attempt, slip), item.expected], ['unchanged', 'wrong']);
      continue;
    }
    assert.equal(localVerdict(item.attempt, slip), 'ask', item.id);
    // Not the suggested fix and not the original, also when letter case and outer punctuation are ignored.
    const bare = (text) => text.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
    assert.notEqual(bare(item.attempt), bare(item.corrected), item.id);
    assert.notEqual(bare(item.attempt), bare(item.original), item.id);
    assert.notEqual(sentenceWithFix(slip, item.attempt), item.sentence, item.id);
    assert.notEqual(sentenceWithFix(slip, item.attempt), sentenceWithFix(slip, item.corrected), item.id);
  }
});

test('the app itself would make the same slip: guard, then slip list, give the same words and the same prompt', () => {
  for (const item of ITEMS) {
    const mine = slipFromItem(item);
    const reference = sentenceWithFix(mine, item.corrected);
    const guarded = guardCorrection(item.sentence, JSON.stringify({ corrected: reference }));
    assert.equal(guarded.action, 'ok', item.id);
    const slips = buildSlips({ index: 0, text: item.sentence }, guarded.edits);
    assert.equal(slips.length, 1, item.id);
    const [app] = slips;
    assert.deepEqual(
      [app.start, app.end, app.original, app.corrected, app.sentence.text, app.sentence.start],
      [mine.start, mine.end, mine.original, mine.corrected, mine.sentence.text, 0],
      item.id,
    );
    assert.deepEqual([app.optional, app.attemptable, app.attempt.state, app.category], [false, true, 'open', item.category], item.id);
    assert.equal(attemptCheckPrompt(mine, item.attempt), attemptCheckPrompt(app, item.attempt), item.id);
  }
});

test('the judge sees three full sentences per item, and the last two differ only in the fixed words', () => {
  for (const item of ITEMS) {
    const lines = attemptCheckPrompt(slipFromItem(item), item.attempt).split('\n');
    assert.equal(lines.length, 9, item.id);
    assert.equal(lines[1], `Original sentence, with one grammar error: ${item.sentence}`, item.id);
    const before = item.sentence.slice(0, item.start);
    const after = item.sentence.slice(item.start + item.original.length);
    assert.equal(lines[2], `Reference sentence, with the error fixed: ${before}${item.corrected}${after}`, item.id);
    assert.equal(lines[3], `Learner's sentence: ${before}${item.attempt}${after}`, item.id);
  }
});

test('the sentences are new: none is in the two paragraph sets, and no six words in a row are shared', () => {
  const words = (text) => text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  const runsOfSix = (text) => {
    const list = words(text);
    return Array.from({ length: Math.max(0, list.length - 5) }, (_, index) => list.slice(index, index + 6).join(' '));
  };
  for (const file of ['paragraphs.json', 'heldout.json']) {
    const { paragraphs } = JSON.parse(readFileSync(`public/test/${file}`, 'utf8'));
    const texts = paragraphs.flatMap((paragraph) => [paragraph.original, paragraph.reference]);
    const known = new Set(texts.flatMap(runsOfSix));
    for (const item of ITEMS) {
      const slip = slipFromItem(item);
      for (const sentence of [item.sentence, sentenceWithFix(slip, item.corrected), sentenceWithFix(slip, item.attempt)]) {
        assert.ok(!texts.some((text) => text.includes(sentence)), `${item.id} is in ${file}`);
        assert.ok(!runsOfSix(sentence).some((run) => known.has(run)), `${item.id} shares six words with ${file}`);
      }
    }
  }
});

test('the notes of the set file are plain English without the words the team avoids', () => {
  const text = [SET.note, ...Object.values(SET.labelRules), ...ITEMS.map((item) => item.note)].join(' ');
  assert.doesNotMatch(text, /\b(?:delve|leverage|robust|seamless|pivotal|showcase|foster|empower|unlock)/i);
  assert.match(SET.note, /'original' is the wrong part/);
  assert.match(SET.note, /'corrected' is the suggested fix/);
});
