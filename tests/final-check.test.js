// Tests added after the final check of Nov 19, 2026 (second fix pass). Run with: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardCorrection } from '../public/js/guard.js';
import { finalCheck, isOneSentence, maskSentence } from '../public/js/anonymize.js';

test('G7: a contraction typed without its apostrophe is still a negation, so the fix reaches the writer', () => {
  const cases = [
    ['I dont know the answer to this question yet.', "I don't know the answer to this question yet."],
    ['He dont know the answer to this question yet.', "He doesn't know the answer to this question yet."],
    ['I cant join the class on Monday morning.', 'I cannot join the class on Monday morning.'],
  ];
  for (const [original, corrected] of cases) {
    const result = guardCorrection(original, corrected);
    assert.deepEqual(result.dropped.map((item) => item.reason), [], original);
    assert.equal(result.text, corrected);
  }
  const added = guardCorrection('I know the answer to this question now.', "I don't know the answer to this question now.");
  assert.deepEqual(added.dropped.map((item) => item.reason), ['meaning-change']);
});

test('R3-13: two sentences are never taken for one', () => {
  assert.equal(isOneSentence('we chose plan B. after that we go home.'), false);
  assert.equal(isOneSentence('i came home late.then i go to sleep early.'), false);
  assert.equal(isOneSentence('I met Budi S. Hartono at the office.'), true);
  assert.equal(isOneSentence('My teacher, Dr. Sari, helped me a lot.'), true);
  assert.equal(isOneSentence('I read it on www.example.com last week.'), true);
});

test('R3-06: a name in front of "at" plus a domain is masked with it, and "dot" alone is not a contact', () => {
  for (const text of ['write to budi.santoso at gmail.com today', 'write to budi_santoso{at}yahoo.com today',
    'write to budisantoso(a)gmail.com today']) {
    const masked = maskSentence(text).text;
    assert.ok(!/budi/i.test(masked), masked);
    assert.ok(masked.includes('[CONTACT]'), masked);
  }
  assert.equal(maskSentence('look at the dot on the map').text, 'look at the dot on the map');
});

test('R3-14: a time word in front of a name stays readable', () => {
  assert.equal(maskSentence('Yesterday Budi met me.').text, 'Yesterday [NAME] met me.');
});

test('entities from the on-device model: edge punctuation and extra words do not hide a detail', () => {
  assert.ok(!maskSentence('we moved to wonosobo last year', ['wonosobo.']).text.includes('wonosobo'));
  assert.ok(!maskSentence('we moved to wonosobo last year', ['the town of wonosobo']).text.includes('wonosobo'));
});

test('finalCheck blocks a word in a script the rules cannot read', () => {
  assert.equal(finalCheck('my teacher helped me.').ok, true);
  assert.equal(finalCheck('my teacher 王伟 helped me.').ok, false);
  assert.equal(finalCheck('ustadz محمد helped me.').ok, false);
  assert.equal(finalCheck('my friend Буди helped me.').ok, false);
});

test('a busy cloud model (HTTP 500, "high demand") is worth one more try', async () => {
  const { isRetryable } = await import('../public/js/explain.js');
  assert.equal(isRetryable({ message: 'AI: Error fetching: [500 ] This model is currently experiencing high demand.' }), true);
  assert.equal(isRetryable({ status: 500 }), true);
  assert.equal(isRetryable({ message: 'AI: [400 ] Invalid argument' }), false);
});
