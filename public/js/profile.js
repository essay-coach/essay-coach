// Recurring-error profile across drafts (U3). Plain code, no DOM and no storage.
// A saved draft holds counts only: {id, date, words, slips: [{category, decision, attempts}]}, plus
// sample: true when the draft came from a bundled fictional essay.
// It never holds essay text: draftRecord() copies nothing but list values and numbers.
import { CATEGORY_LIST, CATEGORY_LABELS } from './categorize.js';

const DECISIONS = ['self_fixed', 'accepted', 'rejected', 'undecided'];

const NEXT_STEPS = {
  article: 'before you submit, stop at every singular noun and ask whether it needs a, an or the.',
  'verb tense': 'before you submit, find the time words in each sentence and check the verb next to them.',
  'subject-verb agreement': 'before you submit, find the subject of each verb and check that the two match.',
  'noun number': 'before you submit, check every noun after a number or after many, several, every and each.',
  'verb form': 'before you submit, check the verb after have, has, had, to, can and will.',
  preposition: 'keep a short list of the verb and preposition pairs you miss, and reread it before you write.',
  spelling: 'reread your draft once for spelling only, slowly, one line at a time.',
  capitalization: 'reread your draft once for capital letters in names, places and months.',
  punctuation: 'read your draft aloud and check that every full sentence ends with a full stop.',
  'word order': 'read each long sentence aloud and check that the subject comes before the verb.',
  other: 'read your draft aloud once before you submit.',
};

function cleanCount(value, max) {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? Math.min(Math.max(number, 0), max) : 0;
}

// slips: [{category, decision, attempts, optional}]. Optional style suggestions are stored only when
// the writer accepted them. Any other field of a slip is ignored.
export function draftRecord({ id, date, words, slips, sample = false }) {
  const stamp = new Date(date ?? Date.now());
  return {
    // Only the value true is kept, so a draft of the writer's own essay has no such field.
    ...(sample === true ? { sample: true } : {}),
    id: String(id ?? `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`).slice(0, 40),
    date: (Number.isNaN(stamp.getTime()) ? new Date() : stamp).toISOString(),
    words: cleanCount(words, 100000),
    slips: (slips ?? [])
      .filter((slip) => !slip.optional || slip.decision === 'accepted')
      .map((slip) => ({
        category: CATEGORY_LIST.includes(slip.category) ? slip.category : 'other',
        decision: DECISIONS.includes(slip.decision) ? slip.decision : 'undecided',
        attempts: cleanCount(slip.attempts, 9),
      })),
  };
}

// Summary for the "Your patterns" panel, from the last `last` drafts (oldest first).
// A slip the writer kept ("rejected") is not counted: the writer judged it was not an error.
// Drafts saved from a bundled fictional essay (sample: true) are never mixed into these counts. They are
// summed up on their own under `sample`, for the label "From sample essays".
export function summarizeDrafts(drafts, { last = 5 } = {}) {
  const own = (drafts ?? []).filter((draft) => draft?.sample !== true);
  const fromSamples = (drafts ?? []).filter((draft) => draft?.sample === true && Array.isArray(draft.slips));
  const recent = own
    .filter((draft) => draft && Array.isArray(draft.slips))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(-last);
  const perDraft = recent.map((draft) => {
    const counts = {};
    for (const slip of draft.slips) {
      if (slip.decision === 'rejected') continue;
      const category = CATEGORY_LIST.includes(slip.category) ? slip.category : 'other';
      counts[category] = (counts[category] ?? 0) + 1;
    }
    return { id: draft.id, date: draft.date, words: draft.words, counts };
  });

  const rows = CATEGORY_LIST.map((category) => {
    const counts = perDraft.map((draft) => draft.counts[category] ?? 0);
    return {
      category,
      label: CATEGORY_LABELS[category],
      counts,
      total: counts.reduce((sum, n) => sum + n, 0),
      draftsWith: counts.filter((n) => n > 0).length,
    };
  }).filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total || b.draftsWith - a.draftsWith);

  // "Recurring" needs at least two drafts. With one draft the list shows the most frequent categories.
  const recurring = rows.filter((row) => row.draftsWith >= 2);
  const top = (recurring.length > 0 ? recurring : rows).slice(0, 3)
    .map((row) => ({ ...row, recurring: row.draftsWith >= 2 }));
  const trends = perDraft.length < 2 ? [] : top.map((row) => ({
    category: row.category,
    line: `${row.label}: ${row.counts.join(' → ')}`,
    direction: Math.sign(row.counts.at(-1) - row.counts[0]),
  }));

  let nextStep = 'Save a draft after a check to start your history.';
  if (perDraft.length > 0) {
    nextStep = top.length > 0
      ? `${top[0].label}: ${NEXT_STEPS[top[0].category]}`
      : 'No slips in your saved drafts. Keep reading your drafts aloud before you submit.';
  }
  const sampleCounts = {};
  for (const slip of fromSamples.flatMap((draft) => draft.slips)) {
    if (slip.decision === 'rejected') continue;
    const category = CATEGORY_LIST.includes(slip.category) ? slip.category : 'other';
    sampleCounts[category] = (sampleCounts[category] ?? 0) + 1;
  }
  const sample = {
    totalDrafts: fromSamples.length,
    rows: CATEGORY_LIST.filter((category) => sampleCounts[category] > 0)
      .map((category) => ({ category, label: CATEGORY_LABELS[category], total: sampleCounts[category] }))
      .sort((a, b) => b.total - a.total),
  };
  return { totalDrafts: own.length, drafts: perDraft, rows, top, trends, nextStep, sample };
}
