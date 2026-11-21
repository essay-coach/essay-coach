// The try-first judge test of the test page: public/test/judge-runner.js and the button
// "Run try-first judge test, new set (Nov 21)". The on-device model is a stand-in, and nothing is downloaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { installFakeDom } from './helpers/fake-dom.js';
import { APP_VERSION } from '../public/js/version.js';
import { VERDICTS, attemptCheckPrompt, sentenceWithFix } from '../public/js/attempt.js';
import {
  JUDGE_SET_FILE, JUDGE_RUNS, slipFromItem, makeJudge, runJudgeTest, summarizeJudgeRows,
} from '../public/test/judge-runner.js';

globalThis.navigator ??= { userAgent: 'node' };

const SET_RAW = readFileSync('public/test/attempt_set_v2.json');
const ITEMS = JSON.parse(SET_RAW.toString('utf8')).items;
const BY_ID = Object.fromEntries(ITEMS.map((item) => [item.id, item]));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// What the stand-in server has. A file that is not listed here answers with HTTP 404.
const served = { './attempt_set_v2.json': SET_RAW };
const fetched = [];
globalThis.fetch = async (url) => {
  fetched.push(url);
  const bytes = served[url];
  if (!bytes) return { ok: false, status: 404 };
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
};

// Stand-in for the model of createAttemptCheckModel. It finds the item by the "Learner's sentence" line of the
// prompt and answers with the expected label of that item, unless `script` says otherwise for that call:
// script(item, run) may return { raw } for another answer, { noSource: true } to leave out the inference
// source, or { fail: 'message' } to make the call fail.
const byNewSentence = new Map(ITEMS.map((item) => [sentenceWithFix(slipFromItem(item), item.attempt), item]));
function standInModel(script = () => null) {
  const seen = new Map();
  const model = {
    prompts: [],
    warmUps: 0,
    async initializeDeviceModel() { model.warmUps += 1; },
    async generateContent(prompt) {
      model.prompts.push(prompt);
      const item = byNewSentence.get(prompt.split('\n')[3].slice("Learner's sentence: ".length));
      const run = (seen.get(item.id) ?? 0) + 1;
      seen.set(item.id, run);
      const plan = script(item, run) ?? {};
      if (plan.fail) throw new Error(plan.fail);
      const response = { text: () => plan.raw ?? item.expected };
      if (!plan.noSource) response.inferenceSource = 'on_device';
      return { response };
    },
  };
  return model;
}

// One run of the page with a few planned deviations. The numbers in the tests below follow from this list.
const DEVIATIONS = {
  B02: () => ({ raw: ' "Correct." ' }), // expected close, called correct in all three runs
  B03: (run) => (run === 2 ? { raw: '{"grammatical":true,"sameMeaning":true,"sameChange":false}' } : null), // expected wrong, called correct once
  B05: (run) => (run === 1 ? { fail: 'stand-in model failure' } : null), // one failed call
  B08: (run) => (run === 3 ? { raw: 'maybe' } : null), // not one of the three words: the app reads "wrong"
  B11: (run) => (run === 1 ? { noSource: true } : null), // the SDK names no inference source
};
const deviate = (item, run) => DEVIATIONS[item.id]?.(run) ?? null;

// Every model maker except the judge's throws, so a second path (a cloud model, the correction model)
// would stop the test.
const firebaseCalls = { init: 0, judgeModels: [] };
let nextModel = standInModel();
const refuse = (name) => () => { throw new Error(`the judge test must not call ${name}`); };
const fakeFirebase = {
  initFirebase: async () => {
    firebaseCalls.init += 1;
    return { ai: { standIn: true } };
  },
  createAttemptCheckModel: (ai, ...rest) => {
    firebaseCalls.judgeModels.push([ai, ...rest]);
    return nextModel;
  },
  createCorrectionModel: refuse('createCorrectionModel'),
  createSampleCorrectionModel: refuse('createSampleCorrectionModel'),
  createEntityModel: refuse('createEntityModel'),
  createExplanationModel: refuse('createExplanationModel'),
};

// test-page.js looks up its buttons when it loads, so the stand-in page has to be there first.
const doc = installFakeDom();
const page = await import('../public/test/test-page.js');
const downloads = [];
page.deps.firebase = async () => fakeFirebase;
page.deps.download = (data, name) => downloads.push({ data, name });

const BUTTON_IDS = ['run-sdk', 'run-direct', 'run-retest', 'run-pii', 'run-pii-v2', 'run-judge', 'run-judge-v2'];
const STAMP = String.raw`\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$`;

async function press(model) {
  nextModel = model;
  downloads.length = 0;
  fetched.length = 0;
  firebaseCalls.init = 0;
  firebaseCalls.judgeModels.length = 0;
  doc.getElementById('log').textContent = '';
  await doc.getElementById('run-judge-v2').click();
  return downloads;
}

test('slipFromItem gives the slip of attempt.js, and the judge sends the prompt of the app, word for word', async () => {
  const item = BY_ID.B01;
  assert.deepEqual(slipFromItem(item), {
    id: 'B01', start: 24, end: 27, original: 'win', corrected: 'won', sentence: { text: item.sentence, start: 0, end: item.sentence.length },
  });
  const model = standInModel(() => ({ raw: '"Close"\n' }));
  const answer = await makeJudge(model)(item);
  assert.deepEqual(answer, { verdict: 'close', raw: '"Close"\n', inferenceSource: 'on_device' });
  assert.deepEqual(model.prompts, [[
    'You check one fix typed by a learner of English. Be strict.',
    'Original sentence, with one grammar error: Last semester, our team win the provincial debate competition after three rounds.',
    'Reference sentence, with the error fixed: Last semester, our team won the provincial debate competition after three rounds.',
    "Learner's sentence: Last semester, our team managed to win the provincial debate competition after three rounds.",
    "Answer three checks about the learner's sentence with true or false.",
    '"grammatical": the learner\'s sentence has no grammar or spelling error at all. Check each verb tense against time words such as "yesterday", "last year", "when I was a child" or "since then", check that the verb agrees with its subject, and check articles and singular or plural nouns.',
    '"sameMeaning": the learner\'s sentence means the same as the reference sentence.',
    '"sameChange": the learner changed the wrong words in the same direction as the reference (the same tense, number, article, preposition or word form), even if the spelling is not perfect.',
    'If you are not sure, answer false.',
  ].join('\n')]);
  // For every item the prompt is the one attempt.js builds, with nothing added.
  const all = standInModel();
  const judge = makeJudge(all);
  for (const each of ITEMS) await judge(each);
  assert.deepEqual(all.prompts, ITEMS.map((each) => attemptCheckPrompt(slipFromItem(each), each.attempt)));
});

test('the judge reads the answer like the app: an unreadable answer is "wrong", and a missing source is null', async () => {
  const unreadable = await makeJudge(standInModel(() => ({ raw: 'It is correct.' })))(BY_ID.B01);
  assert.deepEqual(unreadable, { verdict: 'wrong', raw: 'It is correct.', inferenceSource: 'on_device' });
  const noSource = await makeJudge(standInModel(() => ({ noSource: true })))(BY_ID.B01);
  assert.deepEqual(noSource, { verdict: 'correct', raw: 'correct', inferenceSource: null });
});

test('a typed fix that plain code answers is not sent to the model, and gets the verdict of the app', async () => {
  const model = standInModel();
  const judge = makeJudge(model);
  const item = BY_ID.B01;
  const byCode = (verdict) => ({ verdict, raw: null, inferenceSource: 'code' });
  assert.deepEqual(await judge({ ...item, attempt: 'won' }), byCode('correct'));
  assert.deepEqual(await judge({ ...item, attempt: 'Won.' }), byCode('correct'));
  assert.deepEqual(await judge({ ...item, attempt: ' win ' }), byCode('wrong'));
  assert.deepEqual(await judge({ ...item, attempt: '  ' }), byCode('wrong'));
  // A contraction written out is the original words, as J11 "do not" for "don't" in attempt_set.json.
  const j11 = { ...item, sentence: "My father don't have a job.", start: 10, original: "don't", corrected: "doesn't", attempt: 'do not' };
  assert.deepEqual(await judge(j11), byCode('wrong'));
  assert.deepEqual(model.prompts, []);
});

test('runJudgeTest: the whole set once per run, one row per call, and a failed call has no verdict', async () => {
  const model = standInModel(deviate);
  const progress = [];
  const data = await runJudgeTest(ITEMS, makeJudge(model), { onProgress: (done, total, row) => progress.push([done, total, row.id, row.run]) });
  assert.equal(JUDGE_RUNS, 3);
  assert.deepEqual(Object.keys(data), [
    'test', 'path', 'mode', 'startedAt', 'finishedAt', 'userAgent', 'brands', 'hardwareConcurrency', 'deviceMemoryGB', 'runs', 'rows',
  ]);
  assert.deepEqual([data.test, data.path, data.mode, data.runs], ['attempt-judge', 'firebase-sdk-only-on-device', 'ONLY_ON_DEVICE', 3]);
  assert.ok(data.startedAt <= data.finishedAt);
  assert.equal(data.rows.length, 72);
  assert.equal(model.prompts.length, 72);
  // Run 1 for B01 to B24, then run 2, then run 3.
  const order = [1, 2, 3].flatMap((run) => ITEMS.map((item) => [item.id, run]));
  assert.deepEqual(data.rows.map((row) => [row.id, row.run]), order);
  assert.deepEqual(progress, order.map(([id, run], index) => [index + 1, 72, id, run]));
  for (const row of data.rows) {
    const failed = row.id === 'B05' && row.run === 1;
    assert.deepEqual(Object.keys(row), failed
      ? ['id', 'run', 'expected', 'verdict', 'raw', 'inferenceSource', 'error', 'ms']
      : ['id', 'run', 'expected', 'verdict', 'raw', 'inferenceSource', 'ms'], `${row.id} run ${row.run}`);
    assert.equal(row.expected, BY_ID[row.id].expected);
    assert.ok(Number.isInteger(row.ms) && row.ms >= 0);
    if (failed) assert.deepEqual([row.verdict, row.raw, row.inferenceSource, row.error], [null, null, null, 'stand-in model failure']);
    else assert.ok(VERDICTS.includes(row.verdict) && typeof row.raw === 'string');
  }
  const at = (id, run) => data.rows.find((row) => row.id === id && row.run === run);
  assert.deepEqual([at('B02', 1).verdict, at('B02', 1).raw], ['correct', ' "Correct." ']);
  assert.equal(at('B03', 2).verdict, 'correct');
  assert.deepEqual([at('B08', 3).verdict, at('B08', 3).raw], ['wrong', 'maybe']);
  assert.equal(at('B11', 1).inferenceSource, null);
  assert.equal(at('B11', 2).inferenceSource, 'on_device');

  // Fewer runs when asked, and no calls for an empty set.
  assert.equal((await runJudgeTest(ITEMS.slice(0, 5), makeJudge(standInModel()), { runs: 2 })).rows.length, 10);
  assert.deepEqual((await runJudgeTest([], makeJudge(standInModel()))).rows, []);
});

test('summarizeJudgeRows counts verdicts, failed calls and the two kinds of faulty fix called correct', () => {
  const row = (expected, verdict, extra = {}) => ({ expected, verdict, inferenceSource: 'on_device', ...extra });
  const rows = [
    row('correct', 'correct'), row('correct', 'close'), row('close', 'close'), row('close', 'correct'),
    row('wrong', 'wrong'), row('wrong', 'correct'), row('wrong', 'correct', { inferenceSource: null }),
    row('wrong', null, { error: 'no model', inferenceSource: null }), row('close', null, { inferenceSource: null }),
  ];
  assert.deepEqual(summarizeJudgeRows(rows), {
    calls: 9, judged: 7, failed: 2, matched: 3, wrongCalledCorrect: 2, closeCalledCorrect: 1, notOnDevice: 1,
  });
  assert.deepEqual(summarizeJudgeRows([]), {
    calls: 0, judged: 0, failed: 0, matched: 0, wrongCalledCorrect: 0, closeCalledCorrect: 0, notOnDevice: 0,
  });
});

test('the new-set button runs attempt_set_v2.json three times through the judge model and downloads one result file', async () => {
  assert.deepEqual(['B02', 'B03', 'B05', 'B08', 'B11'].map((id) => BY_ID[id].expected), ['close', 'wrong', 'close', 'close', 'close']);
  const model = standInModel(deviate);
  const [download, ...more] = await press(model);
  assert.deepEqual(more, []);
  assert.equal(JUDGE_SET_FILE, 'attempt_set.json');
  assert.deepEqual(fetched, ['./attempt_set_v2.json']);
  // One model, made by createAttemptCheckModel from the ai of initFirebase, with no options.
  assert.equal(firebaseCalls.init, 1);
  assert.deepEqual(firebaseCalls.judgeModels, [[{ standIn: true }]]);
  assert.equal(model.warmUps, 1);
  assert.equal(model.prompts.length, 72);
  assert.deepEqual(
    model.prompts.slice(0, 24),
    ITEMS.map((item) => attemptCheckPrompt(slipFromItem(item), item.attempt)),
  );

  assert.match(download.name, new RegExp(`^hasil_uji_penilai_${STAMP}`));
  const { data } = download;
  assert.deepEqual(Object.keys(data), [
    'test', 'path', 'setFile', 'setSha256', 'appVersion', 'mode', 'startedAt', 'finishedAt', 'userAgent', 'brands',
    'hardwareConcurrency', 'deviceMemoryGB', 'runs', 'rows',
  ]);
  assert.deepEqual([data.test, data.path, data.mode, data.runs], ['attempt-judge', 'firebase-sdk-only-on-device', 'ONLY_ON_DEVICE', 3]);
  assert.equal(data.setFile, 'attempt_set_v2.json');
  assert.equal(data.setSha256, sha256(SET_RAW));
  assert.equal(data.appVersion, APP_VERSION);
  assert.equal(data.rows.length, 72);
  assert.deepEqual(Object.keys(data.rows[0]), ['id', 'run', 'expected', 'verdict', 'raw', 'inferenceSource', 'ms']);
  // The file can be saved as JSON as it is.
  assert.deepEqual(JSON.parse(JSON.stringify(data)), data);

  // 72 calls, 1 failed. Of the 71 verdicts, 5 are not the expected label: B02 three times, B03 once, B08 once.
  assert.equal(
    doc.getElementById('status').textContent,
    'Done. 66 of 71 verdicts match the expected label. Wrong fixes called correct: 1. Close fixes called correct: 3. '
      + 'Calls that failed: 1 of 72. Verdicts not reported as on_device: 1. The result file was downloaded.',
  );
  assert.deepEqual([doc.getElementById('bar').value, doc.getElementById('bar').max], [72, 72]);
  const log = doc.getElementById('log').textContent.split('\n');
  assert.ok(log.includes('Preparing the on-device model…'));
  assert.ok(log.some((line) => /^B01 run 1: correct \(expected correct\), \d+ ms, on_device$/.test(line)));
  assert.ok(log.includes('B05 run 1: error: stand-in model failure'));
  assert.ok(log.some((line) => /^B03 run 2: correct \(expected wrong\), \d+ ms, on_device$/.test(line)));
  assert.ok(BUTTON_IDS.every((id) => doc.getElementById(id).disabled === false));
});

test('a run in which every verdict is the expected one says so in one short line', async () => {
  const [download] = await press(standInModel());
  assert.equal(download.data.rows.filter((row) => row.verdict === row.expected && row.inferenceSource === 'on_device').length, 72);
  assert.equal(
    doc.getElementById('status').textContent,
    'Done. 72 of 72 verdicts match the expected label. Wrong fixes called correct: 0. Close fixes called correct: 0. '
      + 'The result file was downloaded.',
  );
});

test('when no call gives a verdict, the file is still downloaded and the status says what happened', async () => {
  const [download, ...more] = await press(standInModel(() => ({ fail: 'The on-device model is not available.' })));
  assert.deepEqual(more, []);
  assert.equal(download.data.rows.length, 72);
  assert.ok(download.data.rows.every((row) => row.verdict === null && row.error === 'The on-device model is not available.'));
  assert.equal(
    doc.getElementById('status').textContent,
    'Done, but no call gave a verdict. Calls that failed: 72 of 72. The result file was downloaded.',
  );
});

test('a set file that cannot be loaded, or a model that cannot start, stops the test with a clear message', async () => {
  const kept = served['./attempt_set_v2.json'];
  delete served['./attempt_set_v2.json'];
  try {
    const model = standInModel();
    assert.deepEqual(await press(model), []);
    assert.equal(doc.getElementById('status').textContent, 'Stopped: Could not load attempt_set_v2.json (HTTP 404).');
    // Nothing was made and nothing was asked.
    assert.deepEqual([firebaseCalls.init, firebaseCalls.judgeModels.length, model.prompts.length], [0, 0, 0]);
    assert.ok(BUTTON_IDS.every((id) => doc.getElementById(id).disabled === false));
  } finally {
    served['./attempt_set_v2.json'] = kept;
  }
  const cold = standInModel();
  cold.initializeDeviceModel = async () => { throw new Error('the on-device model could not start'); };
  assert.deepEqual(await press(cold), []);
  assert.equal(doc.getElementById('status').textContent, 'Stopped: the on-device model could not start');
  assert.equal(cold.prompts.length, 0);
  assert.ok(BUTTON_IDS.every((id) => doc.getElementById(id).disabled === false));
});

// A source file as text with LF line ends, also when git checked it out with CR LF.
const source = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

test('the judge test has no cloud path: one on-device model maker and no other model in its code', () => {
  const runner = source('public/test/judge-runner.js');
  const pageSource = source('public/test/test-page.js');
  const other = /ONLY_IN_CLOUD|PREFER_ON_DEVICE|inCloudParams|createSampleCorrectionModel|createExplanationModel|createCorrectionModel|createEntityModel|LanguageModel/;
  // The runner imports the prompt and the reading of the answer from the app, and nothing else.
  assert.deepEqual(runner.match(/^import .*$/gm), ["import { localVerdict, attemptCheckPrompt, parseVerdict } from '../js/attempt.js';"]);
  assert.doesNotMatch(runner, other);
  assert.doesNotMatch(runner, /\bfetch\(|XMLHttpRequest|https?:\/\//);
  const [body] = pageSource.match(/async function startJudgeTest\(buttonId = 'run-judge'\) \{[^]*?\n\}\n/);
  assert.match(body, /const \{ initFirebase, createAttemptCheckModel \} = await deps\.firebase\(\);/);
  assert.match(body, /const model = createAttemptCheckModel\(ai\);/);
  assert.match(body, /runJudgeTest\(set\.data\.items, makeJudge\(model\), \{/);
  assert.doesNotMatch(body, other);
  // One button per judge set. There is no fallback button.
  assert.match(pageSource, /const JUDGE_SETS = \{ 'run-judge': JUDGE_SET_FILE, 'run-judge-v2': 'attempt_set_v2\.json' \};/);
  assert.match(pageSource, /for \(const id of Object\.keys\(JUDGE_SETS\)\) \$\(id\)\.addEventListener\('click', \(\) => startJudgeTest\(id\)\);/);
  assert.equal(pageSource.match(/startJudgeTest/g).length, 2);
  // The model maker of the app: on-device only, no cloud settings, the answer limited to the three checks.
  const [maker] = source('public/js/firebase.js').match(/export function createAttemptCheckModel\(ai\) \{[^]*?\n\}\n/);
  assert.match(maker, /mode: InferenceMode\.ONLY_ON_DEVICE,/);
  assert.match(maker, /responseConstraint: JUDGE_SCHEMA \}/);
  assert.doesNotMatch(maker, /inCloudParams|IN_CLOUD|PREFER/);
});

test('the app asks its judge in the same way: the same model maker, prompt builder and reader', () => {
  // askDevice() in controller.js is not exported, so the test page cannot call it. This check fails when the
  // app changes how it asks the judge, and the test page then has to follow.
  const controller = source('public/js/controller.js');
  assert.match(controller, /state\.models\.attemptCheck = fb\.createAttemptCheckModel\(ai\);/);
  assert.match(controller, /await state\.models\.attemptCheck\.generateContent\(attemptCheckPrompt\(slip, typed\)\);/);
  assert.match(controller, /return parseVerdict\(result\.response\.text\(\)\);/);
  const runner = source('public/test/judge-runner.js');
  assert.match(runner, /await model\.generateContent\(attemptCheckPrompt\(slip, item\.attempt\)\);/);
  assert.match(runner, /verdict: parseVerdict\(raw\)/);
});
