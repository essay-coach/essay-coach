import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MISSES, VERDICTS, UNCHECKED_REASONS, normalizeFix, isExactFix, newAttempt, localVerdict, submitAttempt, showFix,
  decide, reopen, decisionOf, sentenceWithFix, attemptCheckPrompt, parseVerdict, feedbackFor, choicesFor, countDecisions,
  JUDGE_CHECKS, JUDGE_SCHEMA,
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
  assert.ok(prompt.includes('Original sentence, with one grammar error: This work make me happy.'));
  assert.ok(prompt.includes('Reference sentence, with the error fixed: This work makes me happy.'));
  assert.ok(prompt.includes("Learner's sentence: This work made me happy."));
  for (const check of JUDGE_CHECKS) assert.ok(prompt.includes(`"${check}"`));
});

test('the verdict comes from the three checks: correct needs a grammatical sentence with the same meaning', () => {
  const answer = (grammatical, sameMeaning, sameChange) => JSON.stringify({ grammatical, sameMeaning, sameChange });
  assert.equal(parseVerdict(answer(true, true, true)), 'correct');
  assert.equal(parseVerdict(answer(true, true, false)), 'correct'); // other words, for example "used to sell"
  assert.equal(parseVerdict(answer(false, true, true)), 'close');
  assert.equal(parseVerdict(answer(true, false, true)), 'close');
  assert.equal(parseVerdict(answer(false, false, false)), 'wrong');
  assert.equal(parseVerdict(answer(true, false, false)), 'wrong');
  // Anything that is not the three booleans is "wrong".
  assert.equal(parseVerdict('{"grammatical":true,"sameMeaning":true}'), 'wrong');
  assert.equal(parseVerdict('{"grammatical":"true","sameMeaning":true,"sameChange":true}'), 'wrong');
  assert.equal(parseVerdict('{"grammatical":true,'), 'wrong');
  assert.deepEqual(JUDGE_SCHEMA, {
    type: 'object',
    properties: { grammatical: { type: 'boolean' }, sameMeaning: { type: 'boolean' }, sameChange: { type: 'boolean' } },
    required: ['grammatical', 'sameMeaning', 'sameChange'],
    additionalProperties: false,
  });
});

test('a contraction written out is the original words, so plain code calls it unchanged', () => {
  const dont = { original: "don't", corrected: "doesn't" };
  assert.equal(localVerdict('do not', dont), 'unchanged');
  assert.equal(localVerdict('Do not', dont), 'unchanged');
  assert.equal(localVerdict('does not', dont), 'ask');
  assert.equal(localVerdict('cannot', { original: "can't", corrected: 'could not' }), 'unchanged');
  assert.equal(localVerdict("I'm", { original: 'I am', corrected: 'I was' }), 'unchanged');
  assert.equal(localVerdict('did not', dont), 'ask');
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

test('a wording that was not judged: the feedback names the reason and says that nothing was sent', () => {
  const tail = ' Your wording is not marked right or wrong. What you typed is not sent anywhere.';
  assert.deepEqual(Object.keys(UNCHECKED_REASONS), ['unavailable', 'not-ready', 'not-connected', 'failed']);
  for (const [why, reason] of Object.entries(UNCHECKED_REASONS)) {
    const attempt = submitAttempt(newAttempt(), 'had joined', 'unchecked', why);
    assert.deepEqual([attempt.state, attempt.attempts, attempt.lastVerdict, attempt.uncheckedWhy], ['revealed', 0, 'unchecked', why]);
    assert.deepEqual(feedbackFor(attempt), { tone: 'neutral', title: 'Compare with the suggested fix', detail: reason + tail });
    // The reason stays on the card after a decision is changed back.
    assert.equal(feedbackFor(reopen(decide(attempt, 'keep'))).detail, reason + tail);
  }
  // No on-device model on this computer: the sentence the sample-mode card shows.
  assert.equal(
    feedbackFor(submitAttempt(newAttempt(), 'had joined', 'unchecked', 'unavailable')).detail,
    'The on-device model is not available on this computer, so only an exact match can be recognised. Your wording is not marked right or wrong. What you typed is not sent anywhere.',
  );
  // Only the three states without a usable model say "only an exact match". A failed call does not.
  assert.deepEqual(
    Object.keys(UNCHECKED_REASONS).filter((why) => UNCHECKED_REASONS[why].includes('only an exact match can be recognised')),
    ['unavailable', 'not-ready', 'not-connected'],
  );
  // A missing or unknown reason gets a plain sentence, never an object property such as "constructor".
  for (const why of [undefined, null, 'nonsense', 'constructor', 'toString']) {
    assert.equal(
      feedbackFor(submitAttempt(newAttempt(), 'had joined', 'unchecked', why)).detail,
      `Your wording could not be checked on this device.${tail}`,
    );
  }
  // Feedback for the other verdicts is as before.
  assert.equal(feedbackFor(submitAttempt(newAttempt(), 'made', 'wrong')).detail, 'Read the hint and try once more.');
});

test('the check prompt is the measured one, word for word', () => {
  assert.equal(attemptCheckPrompt(slip, 'made'), [
    'You check one fix typed by a learner of English. Be strict.',
    'Original sentence, with one grammar error: This work make me happy.',
    'Reference sentence, with the error fixed: This work makes me happy.',
    "Learner's sentence: This work made me happy.",
    "Answer three checks about the learner's sentence with true or false.",
    '"grammatical": the learner\'s sentence has no grammar or spelling error at all. Check each verb tense against time words such as "yesterday", "last year", "when I was a child" or "since then", check that the verb agrees with its subject, and check articles and singular or plural nouns.',
    '"sameMeaning": the learner\'s sentence means the same as the reference sentence.',
    '"sameChange": the learner changed the wrong words in the same direction as the reference (the same tense, number, article, preposition or word form), even if the spelling is not perfect.',
    'If you are not sure, answer false.',
  ].join('\n'));
  assert.deepEqual(VERDICTS, ['correct', 'close', 'wrong']);
});
