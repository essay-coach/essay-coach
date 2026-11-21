// Try-first judge test (internal test, Nov 20, 2026).
// Every typed fix of attempt_set.json goes to the on-device judge several times, and the verdicts are saved
// as JSON. Scoring happens later from the answer key (scripts/score_attempts.py), so this file only collects.
//
// The judge is the one the app uses. The prompt and the reading of the answer are imported from
// js/attempt.js, and the page passes in the model that js/firebase.js createAttemptCheckModel() makes:
// ONLY_ON_DEVICE, without cloud settings. This test has no cloud path.
import { localVerdict, attemptCheckPrompt, parseVerdict } from '../js/attempt.js';

export const JUDGE_SET_FILE = 'attempt_set.json';
export const JUDGE_RUNS = 3;

// One item of the set as the slip that js/attempt.js works with. The sentence stands alone, so it begins
// at 0 and item.start is the place of the wrong words in it.
export function slipFromItem(item) {
  return {
    id: item.id,
    start: item.start,
    end: item.start + item.original.length,
    original: item.original,
    corrected: item.corrected,
    sentence: { text: item.sentence, start: 0, end: item.sentence.length },
  };
}

// judge(item) around one model from createAttemptCheckModel(). The same steps as askDevice() in
// js/controller.js: the prompt of attemptCheckPrompt, one generateContent call, then parseVerdict.
// Resolves to { verdict, raw, inferenceSource }. raw is the answer as the model gave it. parseVerdict
// reads anything that is not one of the three words as "wrong", and raw shows when that happened.
export function makeJudge(model) {
  return async function judge(item) {
    const slip = slipFromItem(item);
    // In the app, plain code answers an exact match and an unchanged text, and the model is not asked.
    const local = localVerdict(item.attempt, slip);
    // Plain code answers it the way the app does: an exact match is right, an unchanged text is wrong.
    if (local !== 'ask') return { verdict: local === 'exact' ? 'correct' : 'wrong', raw: null, inferenceSource: 'code' };
    const result = await model.generateContent(attemptCheckPrompt(slip, item.attempt));
    const raw = result.response.text();
    return { verdict: parseVerdict(raw), raw, inferenceSource: result.response.inferenceSource ?? null };
  };
}

// Runs every item `runs` times: the whole set once, then the whole set again. One row per call:
// { id, run, expected, verdict, raw, inferenceSource, ms }. A call that failed has no verdict (null) and
// an `error` instead. `expected` is copied from the set so that a row can be read on its own; the scoring
// script takes the expected label from its own copy of the set.
export async function runJudgeTest(items, judge, { runs = JUDGE_RUNS, onProgress = () => {} } = {}) {
  const startedAt = new Date().toISOString();
  const total = items.length * runs;
  const rows = [];
  for (let run = 1; run <= runs; run += 1) {
    for (const item of items) {
      const started = performance.now();
      const row = {
        id: item.id, run, expected: item.expected, verdict: null, raw: null, inferenceSource: null,
      };
      try {
        const answer = await judge(item);
        row.verdict = answer.verdict;
        row.raw = answer.raw;
        row.inferenceSource = answer.inferenceSource ?? null;
      } catch (error) {
        row.error = String(error?.message ?? error);
      }
      row.ms = Math.round(performance.now() - started);
      rows.push(row);
      onProgress(rows.length, total, row);
    }
  }
  return {
    test: 'attempt-judge',
    path: 'firebase-sdk-only-on-device',
    mode: 'ONLY_ON_DEVICE',
    startedAt,
    finishedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    brands: navigator.userAgentData?.brands ?? null,
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    deviceMemoryGB: navigator.deviceMemory ?? null,
    runs,
    rows,
  };
}

// Counts for the status line of the test page. The full scoring is scripts/score_attempts.py.
// wrongCalledCorrect and closeCalledCorrect count the verdict "correct" for a typed fix whose expected label
// is "wrong" or "close". In the app, "correct" puts the typed words into the essay.
export function summarizeJudgeRows(rows) {
  const judged = rows.filter((row) => !row.error && row.verdict !== null);
  const calledCorrect = (label) => judged.filter((row) => row.expected === label && row.verdict === 'correct').length;
  return {
    calls: rows.length,
    judged: judged.length,
    failed: rows.length - judged.length,
    matched: judged.filter((row) => row.verdict === row.expected).length,
    wrongCalledCorrect: calledCorrect('wrong'),
    closeCalledCorrect: calledCorrect('close'),
    notOnDevice: judged.filter((row) => row.inferenceSource !== 'on_device').length,
  };
}
