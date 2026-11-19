import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MISSES, VERDICTS, normalizeFix, isExactFix, newAttempt, localVerdict, submitAttempt, showFix, decide,
  reopen, decisionOf, sentenceWithFix, attemptCheckPrompt, parseVerdict, feedbackFor, choicesFor, countDecisions,
} from '../public/js/attempt.js';

const slip = {
  id: 'p1-e1',
  start: 10,
  end: 14,
  original: 'make',
  corrected: 'makes',
  sentence: { text: 'This work make me happy.', start: 0, end: 24 },
};

test('exact match ignores outer spaces, repeated spaces and curly quotes, but not capitals', () => {
  assert.equal(normalizeFix('  don’t   stop '), "don't stop");
  assert.ok(isExactFix(' makes ', 'makes'));
  assert.ok(isExactFix('“Yes”', '"Yes"'));
  assert.ok(!isExactFix('Makes', 'makes'));
  assert.ok(!isExactFix('', ''));
});

test('localVerdict: what plain code can decide', () => {
  assert.equal(localVerdict('   ', slip), 'empty');
  assert.equal(localVerdict('makes', slip), 'exact');
  assert.equal(localVerdict(' make ', slip), 'unchanged');
  assert.equal(localVerdict('made', slip), 'ask');
});

test('an exact fix or a fix the model calls correct ends as self_fixed', () => {
  const exact = submitAttempt(newAttempt(), 'makes', 'exact');
  assert.deepEqual([exact.state, exact.ownWording, exact.attempts], ['self_fixed', false, 0]);
  const own = submitAttempt(newAttempt(), ' has made ', 'correct');
  assert.deepEqual([own.state, own.ownWording, own.userText], ['self_fixed', true, 'has made']);
  assert.equal(decisionOf(own), 'self_fixed');
});

test('a miss counts, and the fix is shown after two misses', () => {
  assert.equal(MAX_MISSES, 2);
  let attempt = submitAttempt(newAttempt(), 'made', 'close');
  assert.deepEqual([attempt.state, attempt.attempts, attempt.lastVerdict], ['open', 1, 'close']);
  assert.equal(feedbackFor(attempt).title, 'Close');
  attempt = submitAttempt(attempt, 'making', 'wrong');
  assert.deepEqual([attempt.state, attempt.attempts], ['revealed', 2]);
  assert.equal(feedbackFor(attempt).title, 'Not yet, see the fix');
  assert.equal(decisionOf(attempt), 'undecided');
  // "unchanged" and unknown verdicts are misses too. An empty attempt is ignored.
  assert.equal(submitAttempt(newAttempt(), 'make', 'unchanged').attempts, 1);
  assert.equal(submitAttempt(newAttempt(), 'x', 'nonsense').lastVerdict, 'wrong');
  assert.equal(submitAttempt(newAttempt(), '  ', 'wrong').attempts, 0);
});

test('"Show the fix", then Accept or Keep mine; a decision can be reopened', () => {
  const shown = showFix(newAttempt());
  assert.equal(shown.state, 'revealed');
  assert.equal(feedbackFor(shown).title, 'Suggested fix');
  assert.equal(decide(shown, 'accept').state, 'accepted');
  assert.equal(decide(shown, 'keep').state, 'rejected');
  assert.equal(reopen(decide(shown, 'keep')).state, 'revealed');
  // Nothing is decided before the fix is shown, and a self-made fix is not overwritten.
  assert.equal(decide(newAttempt(), 'accept').state, 'open');
  // Review R2-27: only 'accept' and 'keep' are decisions. Any other value changes nothing.
  for (const choice of [undefined, null, '', 'reject', 'ACCEPT', true]) assert.equal(decide(shown, choice), shown);
  const own = submitAttempt(newAttempt(), 'makes', 'exact');
  assert.equal(showFix(own).state, 'self_fixed');
  assert.equal(submitAttempt(shown, 'makes', 'exact').state, 'revealed');
});

test('optional suggestions and slips with nothing to retype skip the attempt step', () => {
  assert.equal(newAttempt({ optional: true }).state, 'revealed');
  assert.equal(newAttempt({ attemptable: false }).state, 'revealed');
  assert.equal(feedbackFor(newAttempt()), null);
});

test('the check prompt holds one sentence, with the writer\'s wording in place', () => {
  assert.equal(sentenceWithFix(slip, ' has made '), 'This work has made me happy.');
  const prompt = attemptCheckPrompt(slip, 'made');
  assert.ok(prompt.includes('Original sentence: This work make me happy.'));
  assert.ok(prompt.includes('New sentence: This work made me happy.'));
  for (const verdict of VERDICTS) assert.ok(prompt.includes(`"${verdict}"`));
});

test('parseVerdict reads the constrained answer and treats anything else as wrong', () => {
  assert.equal(parseVerdict('"correct"'), 'correct');
  assert.equal(parseVerdict(' Close\n'), 'close');
  assert.equal(parseVerdict('wrong'), 'wrong');
  assert.equal(parseVerdict('incorrect'), 'wrong');
  assert.equal(parseVerdict('correct or close'), 'wrong');
  // Review R2-04: the whole answer must be the verdict.
  assert.equal(parseVerdict('This is not correct.'), 'wrong');
  assert.equal(parseVerdict('Correct.'), 'correct');
  assert.equal(parseVerdict(undefined), 'wrong');
});

test('choicesFor and countDecisions follow the writer\'s decisions', () => {
  const make = (id, attempt, optional = false) => ({ id, optional, attempt });
  const slips = [
    make('a', submitAttempt(newAttempt(), 'makes', 'exact')),
    make('b', submitAttempt(newAttempt(), 'my words', 'correct')),
    make('c', decide(showFix(newAttempt()), 'accept')),
    make('d', decide(showFix(newAttempt()), 'keep')),
    make('e', newAttempt()),
    make('f', decide(newAttempt({ optional: true }), 'accept'), true),
    make('g', newAttempt({ optional: true }), true),
  ];
  assert.deepEqual(choicesFor(slips), { chosenIds: ['a', 'b', 'c', 'f'], overrides: { b: 'my words' } });
  assert.deepEqual(countDecisions(slips), {
    fixedByYou: 2, accepted: 1, kept: 1, open: 1, optionalAccepted: 1, optionalTotal: 2,
  });
});

test('review fixes: near-exact typing, unchecked wordings and reopening a fix the writer made', () => {
  const join = { original: 'join', corrected: 'joined' };
  // R2-05: a capital letter or a full stop does not turn the exact fix into a miss.
  assert.equal(localVerdict('joined.', join), 'exact');
  assert.equal(localVerdict('Joined', join), 'exact');
  assert.equal(localVerdict('join.', join), 'ask');
  assert.equal(localVerdict('indonesia.', { original: 'indonesia', corrected: 'Indonesia' }), 'ask');

  // R2-05: a wording nobody could judge is shown next to the fix. It is not a miss.
  const unchecked = submitAttempt(newAttempt(), 'had joined', 'unchecked');
  assert.deepEqual([unchecked.state, unchecked.attempts, unchecked.userText], ['revealed', 0, 'had joined']);
  assert.equal(feedbackFor(unchecked).title, 'Compare with the suggested fix');
  assert.equal(decide(unchecked, 'accept').state, 'accepted');

  // R2-02: "Change my decision" also works for a fix the writer made.
  const own = submitAttempt(newAttempt(), 'has made', 'correct');
  const again = reopen(own);
  assert.deepEqual([again.state, again.ownWording, again.attempts], ['open', false, 0]);
  assert.equal(feedbackFor(again), null);
  assert.equal(decisionOf(again), 'undecided');
  assert.deepEqual(choicesFor([{ id: 'p1-e1', attempt: again }]), { chosenIds: [], overrides: {} });
  assert.equal(submitAttempt(again, 'makes', 'exact').state, 'self_fixed');
});
