import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HINTS, hintFor } from '../public/js/hints.js';
import { CATEGORY_LIST } from '../public/js/categorize.js';

const sentences = (text) => (text.match(/[.!?]["”)]?(?=\s|$)/g) ?? []).length;

test('every category has a hint of one or two sentences in both languages', () => {
  assert.deepEqual(Object.keys(HINTS).sort(), [...CATEGORY_LIST].sort());
  for (const category of CATEGORY_LIST) {
    for (const lang of ['en', 'id']) {
      const hint = hintFor(category, lang);
      assert.ok(hint.length > 20, `${category} ${lang}`);
      assert.ok(sentences(hint) >= 1 && sentences(hint) <= 2, `${category} ${lang}: ${sentences(hint)} sentences`);
    }
    assert.notEqual(hintFor(category, 'en'), hintFor(category, 'id'));
  }
  assert.equal(hintFor('no such category', 'id'), HINTS.other.id);
});

test('Indonesian hints avoid stiff words', () => {
  for (const category of CATEGORY_LIST) {
    assert.doesNotMatch(hintFor(category, 'id'), /\b(kini|kian|yakni|adapun|merupakan|senantiasa)\b/i, category);
  }
});

test('exactly three places compare English with Indonesian grammar, each marked "claim K15"', () => {
  const source = readFileSync('public/js/hints.js', 'utf8');
  const code = source.split('\n').filter((line) => !line.trimStart().startsWith('//')).join('\n');
  assert.equal((code.match(/\/\/ claim K15/g) ?? []).length, 3);
  // The hints that mention Indonesian are exactly the ones built from a marked statement.
  const mentioning = CATEGORY_LIST.filter((category) => /Indonesia/.test(HINTS[category].en + HINTS[category].id));
  assert.deepEqual(mentioning.sort(), ['article', 'noun number', 'verb tense']);
  // Each marked statement names its source.
  assert.equal((code.match(/\/\/ claim K15, source: WALS Online, Indonesian, features 66A, 34A, 37A, 38A\./g) ?? []).length, 3);
});

test('review R2-09: the three comparisons use the wording taken from WALS', () => {
  assert.ok(HINTS.article.en.startsWith('Indonesian nouns do not need a word like a, an or the.'));
  assert.ok(HINTS.article.id.startsWith('Kata benda bahasa Indonesia tidak wajib diberi kata seperti a, an, atau the.'));
  assert.ok(HINTS['verb tense'].en.startsWith('Indonesian verbs do not change form for past time'));
  assert.ok(HINTS['noun number'].en.startsWith('Indonesian nouns do not have to be marked as plural'));
  for (const category of CATEGORY_LIST) {
    assert.doesNotMatch(HINTS[category].en + HINTS[category].id, /no articles|tidak punya artikel|stays the same for any time/, category);
  }
  assert.equal(HINTS.spelling.en, 'This word may be misspelled. Check it letter by letter.');
});

test('review R2-26: Indonesian hints use standard forms and no semicolon', () => {
  for (const category of CATEGORY_LIST) {
    assert.doesNotMatch(hintFor(category, 'id'), /\b(tapi|gampang|pas|pakai|namun|soal|terkait)\b|\bdi mana\b|;/i, category);
  }
});
