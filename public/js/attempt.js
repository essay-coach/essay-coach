// Attempt-first fixing (U2): the writer types a fix before the model's fix is shown.
// Plain code, no DOM and no model call. The page asks the on-device model and passes its verdict in.
//
// States of one slip: open -> self_fixed | revealed -> accepted | rejected.
// "Change my decision" takes self_fixed back to open, and accepted or rejected back to revealed.
// Optional style suggestions (punctuation) start as "revealed" and skip the attempt step.

export const MAX_MISSES = 2;
export const VERDICTS = ['correct', 'close', 'wrong'];

export function normalizeFix(text) {
  return String(text ?? '')
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isExactFix(userText, modelFix) {
  const typed = normalizeFix(userText);
  return typed !== '' && typed === normalizeFix(modelFix);
}

// The fix without letter case and without punctuation or quotes around it.
function looseFix(text) {
  return normalizeFix(text).toLowerCase().replace(/^[\s"'([]+|[\s"').,;:!?\]]+$/g, '');
}

export function newAttempt({ optional = false, attemptable = true } = {}) {
  return {
    state: optional || !attemptable ? 'revealed' : 'open',
    attempts: 0,
    userText: '',
    ownWording: false,
    lastVerdict: null,
  };
}

// What plain code can say about a typed fix: 'empty', 'exact', 'unchanged', or 'ask' (a different
// wording that only the on-device model can judge).
export function localVerdict(userText, slip) {
  const typed = normalizeFix(userText);
  if (typed === '') return 'empty';
  if (isExactFix(typed, slip.corrected)) return 'exact';
  if (typed === normalizeFix(slip.original)) return 'unchanged';
  // "Joined" or "joined." for "joined" is the same fix. The essay then gets the suggested spelling.
  const near = looseFix(typed);
  if (near !== '' && near === looseFix(slip.corrected) && near !== looseFix(slip.original)) return 'exact';
  // "do not" for "don't" is the same words written out, so the error is still there. Only when one side
  // has a contraction; other typing goes to the model as before.
  const original = normalizeFix(slip.original);
  const [typedLong, originalLong] = [withoutContractions(typed), withoutContractions(original)];
  if ((typedLong !== typed.toLowerCase() || originalLong !== original.toLowerCase()) && typedLong === originalLong) {
    return 'unchanged';
  }
  return 'ask';
}

// Lower case, with contractions written out: "Don't" -> "do not", "can't" -> "can not". Only the forms that
// have one reading ("'s" and "'d" have two, so they stay).
function withoutContractions(text) {
  return text.toLowerCase()
    .replace(/\bcannot\b/g, 'can not')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/\bcan't\b/g, 'can not')
    .replace(/\bshan't\b/g, 'shall not')
    .replace(/n't\b/g, ' not')
    .replace(/'re\b/g, ' are')
    .replace(/'m\b/g, ' am')
    .replace(/'ve\b/g, ' have')
    .replace(/'ll\b/g, ' will')
    .replace(/\s+/g, ' ');
}

// Why a wording was not judged, in words for the card. The page picks the reason, in own-essay mode and
// in sample mode alike: 'unavailable' (this computer has no on-device model it can use), 'not-ready' (the
// model is not downloaded or not warmed up yet), 'not-connected' (Firebase AI Logic did not start) or
// 'failed' (the on-device call stopped with an error). No reason sends the typed words anywhere.
export const UNCHECKED_REASONS = {
  unavailable: 'The on-device model is not available on this computer, so only an exact match can be recognised.',
  'not-ready': 'The on-device model is not ready on this computer, so only an exact match can be recognised.',
  'not-connected': 'Firebase AI Logic is not connected, so this page cannot call the on-device model and only an exact match can be recognised.',
  failed: 'The on-device model could not check your wording this time.',
};

// verdict: 'exact' (same as the model's fix), 'correct', 'close' or 'wrong' (the on-device model's
// answer), 'unchanged', or 'unchecked' with why (a key of UNCHECKED_REASONS). Returns the next attempt
// state. A miss counts; after MAX_MISSES the fix is shown.
export function submitAttempt(attempt, userText, verdict, why = null) {
  const typed = normalizeFix(userText);
  if (attempt.state !== 'open' || typed === '' || verdict === 'empty') return attempt;
  // 'unchecked': the on-device model did not judge this wording, so the fix is shown without calling it
  // right or wrong.
  if (verdict === 'unchecked') {
    return { ...attempt, state: 'revealed', userText: typed, lastVerdict: 'unchecked', uncheckedWhy: why };
  }
  if (verdict === 'exact' || verdict === 'correct') {
    return { ...attempt, state: 'self_fixed', userText: typed, ownWording: verdict === 'correct', lastVerdict: verdict };
  }
  const attempts = attempt.attempts + 1;
  return {
    ...attempt,
    attempts,
    userText: typed,
    lastVerdict: verdict === 'close' ? 'close' : 'wrong',
    state: attempts >= MAX_MISSES ? 'revealed' : 'open',
  };
}

export function showFix(attempt) {
  return attempt.state === 'open' ? { ...attempt, state: 'revealed' } : attempt;
}

// choice: 'accept' (use the model's fix) or 'keep' (keep the writer's original words). Any other value
// changes nothing, so a decision is never recorded by accident.
export function decide(attempt, choice) {
  if (attempt.state !== 'revealed' || !['accept', 'keep'].includes(choice)) return attempt;
  return { ...attempt, state: choice === 'accept' ? 'accepted' : 'rejected' };
}

// "Change my decision". A fix the writer made can be reopened too, because the on-device model that
// called it correct can be wrong.
export function reopen(attempt) {
  if (attempt.state === 'self_fixed') return { ...attempt, state: 'open', ownWording: false, lastVerdict: null };
  return attempt.state === 'accepted' || attempt.state === 'rejected' ? { ...attempt, state: 'revealed' } : attempt;
}

export function decisionOf(attempt) {
  return ['self_fixed', 'accepted', 'rejected'].includes(attempt?.state) ? attempt.state : 'undecided';
}

// The slip's sentence with the writer's wording in place of the highlighted words.
export function sentenceWithFix(slip, userText) {
  const { sentence } = slip;
  const from = Math.max(0, slip.start - sentence.start);
  const to = Math.max(from, slip.end - sentence.start);
  return sentence.text.slice(0, from) + normalizeFix(userText) + sentence.text.slice(to);
}

// The three checks the on-device model answers with true or false (judge of Nov 21, 2026). Plain code,
// not the model, turns them into a verdict (verdictFromChecks), so "correct" needs every check to pass.
export const JUDGE_CHECKS = ['grammatical', 'sameMeaning', 'sameChange'];

// Response constraint for the on-device judge: an object with the three checks as booleans.
export const JUDGE_SCHEMA = {
  type: 'object',
  properties: Object.fromEntries(JUDGE_CHECKS.map((name) => [name, { type: 'boolean' }])),
  required: JUDGE_CHECKS,
  additionalProperties: false,
};

// Prompt for the on-device check of a wording that differs from the model's fix. The model sees the
// suggested fix as a reference sentence and answers three strict true/false checks (JUDGE_SCHEMA).
export function attemptCheckPrompt(slip, userText) {
  return [
    'You check one fix typed by a learner of English. Be strict.',
    `Original sentence, with one grammar error: ${slip.sentence.text}`,
    `Reference sentence, with the error fixed: ${sentenceWithFix(slip, slip.corrected)}`,
    `Learner's sentence: ${sentenceWithFix(slip, userText)}`,
    'Answer three checks about the learner\'s sentence with true or false.',
    '"grammatical": the learner\'s sentence has no grammar or spelling error at all. Check each verb tense against time words such as "yesterday", "last year", "when I was a child" or "since then", check that the verb agrees with its subject, and check articles and singular or plural nouns.',
    '"sameMeaning": the learner\'s sentence means the same as the reference sentence.',
    '"sameChange": the learner changed the wrong words in the same direction as the reference (the same tense, number, article, preposition or word form), even if the spelling is not perfect.',
    'If you are not sure, answer false.',
  ].join('\n');
}

// The verdict from the three checks: "correct" only when the sentence is grammatical and means the same,
// "close" when the change goes the right way but the sentence is not right yet, otherwise "wrong".
export function verdictFromChecks(checks) {
  if (checks.grammatical && checks.sameMeaning) return 'correct';
  return checks.sameChange ? 'close' : 'wrong';
}

// Reads the model's answer. Anything unreadable counts as "wrong", so a fix is never confirmed by accident.
// The judge answers JSON with the three checks; an answer that is one bare verdict word is still read.
export function parseVerdict(raw) {
  const answer = String(raw ?? '').trim();
  if (answer.startsWith('{')) {
    try {
      const checks = JSON.parse(answer);
      const ok = checks && typeof checks === 'object'
        && JUDGE_CHECKS.every((name) => typeof checks[name] === 'boolean');
      return ok ? verdictFromChecks(checks) : 'wrong';
    } catch {
      return 'wrong';
    }
  }
  // The whole answer must be one of the three words: "This is not correct." is not a verdict.
  const text = answer.toLowerCase().replace(/^[\s"'“”‘’`]+|[\s"'“”‘’`.!]+$/g, '');
  return VERDICTS.includes(text) ? text : 'wrong';
}

// Short feedback for the card, or null when there is nothing to say yet.
export function feedbackFor(attempt) {
  switch (attempt.state) {
    case 'self_fixed':
      return {
        tone: 'good',
        title: 'You fixed it',
        detail: attempt.ownWording ? 'Your own wording is in the essay below.' : 'Your fix is in the essay below.',
      };
    case 'accepted':
      return { tone: 'good', title: 'Accepted', detail: 'The suggested fix is in the essay below.' };
    case 'rejected':
      return { tone: 'neutral', title: 'Kept', detail: 'Your original words stay in the essay.' };
    case 'revealed':
      if (attempt.lastVerdict === 'unchecked') {
        const reason = Object.hasOwn(UNCHECKED_REASONS, attempt.uncheckedWhy ?? '')
          ? UNCHECKED_REASONS[attempt.uncheckedWhy] : 'Your wording could not be checked on this device.';
        return {
          tone: 'neutral',
          title: 'Compare with the suggested fix',
          detail: `${reason} Your wording is not marked right or wrong. What you typed is not sent anywhere.`,
        };
      }
      if (attempt.attempts >= MAX_MISSES) {
        return attempt.lastVerdict === 'close'
          ? { tone: 'warn', title: 'Close', detail: 'Compare your version with the suggested fix, then choose.' }
          : { tone: 'warn', title: 'Not yet, see the fix', detail: 'Compare the suggested fix with your version, then choose.' };
      }
      return { tone: 'neutral', title: 'Suggested fix', detail: 'Accept it or keep your own words.' };
    default:
      if (attempt.attempts === 0 || attempt.lastVerdict === null) return null;
      return attempt.lastVerdict === 'close'
        ? { tone: 'warn', title: 'Close', detail: 'Compare your version with the hint and try once more.' }
        : { tone: 'warn', title: 'Not yet', detail: 'Read the hint and try once more.' };
  }
}

// Which edits go into the essay: fixes the writer made or accepted. overrides holds the writer's own
// wording where it differs from the model's fix.
export function choicesFor(slips) {
  const chosenIds = [];
  const overrides = {};
  for (const slip of slips) {
    const { state, ownWording, userText } = slip.attempt;
    if (state !== 'self_fixed' && state !== 'accepted') continue;
    chosenIds.push(slip.id);
    if (state === 'self_fixed' && ownWording) overrides[slip.id] = userText;
  }
  return { chosenIds, overrides };
}

export function countDecisions(slips) {
  const counts = { fixedByYou: 0, accepted: 0, kept: 0, open: 0, optionalAccepted: 0, optionalTotal: 0 };
  for (const slip of slips) {
    const decision = decisionOf(slip.attempt);
    if (slip.optional) {
      counts.optionalTotal += 1;
      if (decision === 'accepted') counts.optionalAccepted += 1;
    } else if (decision === 'self_fixed') counts.fixedByYou += 1;
    else if (decision === 'accepted') counts.accepted += 1;
    else if (decision === 'rejected') counts.kept += 1;
    else counts.open += 1;
  }
  return counts;
}
