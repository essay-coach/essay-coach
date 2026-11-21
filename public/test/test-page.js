// Test page controller. The Firebase path uses the same model setup as the app (js/firebase.js).
import {
  runCorrectionTest, runRetest, runAnonymisationTest, directPromptApiCorrector, downloadJson, fetchSet, withSetInfo,
  TEST_PROMPTS,
} from './runner.js';
import {
  JUDGE_SET_FILE, makeJudge, runJudgeTest, summarizeJudgeRows,
} from './judge-runner.js';
import { APP_VERSION } from '../js/version.js';

// The two things a node test cannot use as they are: the Firebase module is loaded from the Firebase CDN,
// and a download needs a real page. tests/test-page.test.js replaces both.
export const deps = {
  firebase: () => import('../js/firebase.js'),
  download: downloadJson,
};

const $ = (id) => document.getElementById(id);
const BUTTONS = ['run-sdk', 'run-direct', 'run-retest', 'run-mt', 'run-pii', 'run-pii-v2', 'run-judge', 'run-judge-v2'];
// Machine-translation test (Nov 22): 10 Indonesian paragraphs translated by a team member with a machine
// translator, prompt v3 only, 3 runs (30 calls). Rows carry dataset 'mt'.
export const MT_SET_FILE = 'mt_paragraphs.json';
// The judge test buttons and the set file each one runs.
const JUDGE_SETS = { 'run-judge': JUDGE_SET_FILE, 'run-judge-v2': 'attempt_set_v2.json' };

// Anonymisation test: the set file each button runs, and how the name of its result file starts.
// 'run-pii' is the first set (40 sentences, Nov 19). 'run-pii-v2' is the new set of Nov 20.
const PII_SETS = {
  'run-pii': { file: 'pii_sentences.json', prefix: 'hasil_uji_anonimisasi_' },
  'run-pii-v2': { file: 'pii_sentences_v2.json', prefix: 'hasil_uji_anonimisasi_v2_' },
};

function log(text) {
  $('log').textContent = `${text}\n${$('log').textContent}`;
}

async function firebaseCorrector() {
  const { initFirebase, createCorrectionModel } = await deps.firebase();
  const { ai } = await initFirebase();
  const plain = createCorrectionModel(ai);
  const json = createCorrectionModel(ai, { json: true });
  log('Preparing the on-device model…');
  await plain.initializeDeviceModel?.();
  return {
    path: 'firebase-sdk-only-on-device',
    async correct(promptText, wantJson) {
      const result = await (wantJson ? json : plain).generateContent(promptText);
      return { raw: result.response.text(), source: result.response.inferenceSource ?? null };
    },
  };
}

// retest = false: the main set with prompts v1 and v2 (150 calls).
// retest = true: the held-out set with prompts v2 and v3, then the main set with prompt v3 (135 calls).
// The result file names the set file, its SHA-256 and the app version. The retest reads two set files,
// so there setFile and setSha256 are objects: { heldout, main }.
async function start(makeCorrector, { retest = false, mt = false } = {}) {
  for (const id of BUTTONS) $(id).disabled = true;
  try {
    const main = await fetchSet(mt ? MT_SET_FILE : 'paragraphs.json');
    const heldout = retest ? await fetchSet('heldout.json') : null;
    const corrector = await makeCorrector();
    $('status').textContent = `Running (${corrector.path})…`;
    const onProgress = (done, total, row) => {
      $('bar').max = total;
      $('bar').value = done;
      const outcome = row.error ? `error: ${row.error}` : `${row.ms} ms, ${row.source}`;
      log(`${row.dataset ? `${row.dataset} ` : ''}${row.id} ${row.prompt} run ${row.run}: ${outcome}`);
    };
    let data;
    if (retest) data = await runRetest(heldout.data.paragraphs, main.data.paragraphs, corrector, { onProgress });
    else if (mt) {
      data = await runCorrectionTest(main.data.paragraphs, corrector, { onProgress, prompts: [TEST_PROMPTS.v3], dataset: 'mt' });
    } else data = await runCorrectionTest(main.data.paragraphs, corrector, { onProgress });
    const set = retest
      ? { setFile: { heldout: heldout.file, main: main.file }, setSha256: { heldout: heldout.sha256, main: main.sha256 } }
      : { setFile: main.file, setSha256: main.sha256 };
    const stamp = data.finishedAt.replace(/[:.]/g, '-');
    deps.download(
      withSetInfo(data, { ...set, appVersion: APP_VERSION }),
      `hasil_uji_${retest ? 'retest_' : ''}${mt ? 'mt_' : ''}${corrector.path}_${stamp}.json`,
    );
    $('status').textContent = 'Done. The result file was downloaded.';
  } catch (error) {
    $('status').textContent = `Stopped: ${error.message}`;
  } finally {
    for (const id of BUTTONS) $(id).disabled = false;
  }
}

// Anonymisation test (claim K16): the fictional sentences of one set file go through the rule-based
// layer and the on-device layer of js/anonymize.js. Nothing is sent to the cloud.
// The download lists {id, output, leaked} per sentence; scripts/score_pii.py scores it and picks the
// answer key from the setFile written here.
async function startAnonymisationTest(buttonId) {
  const { file, prefix } = PII_SETS[buttonId];
  for (const id of BUTTONS) $(id).disabled = true;
  try {
    const { initFirebase, createEntityModel } = await deps.firebase();
    const { maskSentence, findEntitiesOnDevice, leakedEntities } = await import('../js/anonymize.js');
    const set = await fetchSet(file);
    const { ai } = await initFirebase();
    const model = createEntityModel(ai);
    log('Preparing the on-device model…');
    await model.initializeDeviceModel?.();
    $('status').textContent = `Running the anonymisation test (${file})…`;
    const data = await runAnonymisationTest(set.data.sentences, {
      findEntities: (text, onSource) => findEntitiesOnDevice(model, text, onSource),
      maskSentence,
      leakedEntities,
      onProgress: (done, total, row) => {
        $('bar').max = total;
        $('bar').value = done;
        log(`${row.id} (${row.layer}): ${row.leaked.length === 0 ? 'nothing readable' : `still readable: ${row.leaked.join('; ')}`}`);
      },
    });
    deps.download(
      withSetInfo(data, { setFile: set.file, setSha256: set.sha256, appVersion: APP_VERSION }),
      `${prefix}${data.finishedAt.replace(/[:.]/g, '-')}.json`,
    );
    const leaks = data.rows.reduce((sum, row) => sum + row.leaked.length, 0);
    $('status').textContent = `Done. Labelled details still readable: ${leaks}. The result file was downloaded.`;
  } catch (error) {
    $('status').textContent = `Stopped: ${error.message}`;
  } finally {
    for (const id of BUTTONS) $(id).disabled = false;
  }
}

// Try-first judge test: every typed fix of attempt_set.json goes three times to the judge of the app
// (24 typed fixes, 72 calls). judge-runner.js takes the prompt and the reading of the answer from
// js/attempt.js, and the model here is the one the app makes with createAttemptCheckModel: ONLY_ON_DEVICE,
// without cloud settings. This test has no cloud path and no fallback button.
// The download lists {id, run, expected, verdict, raw, inferenceSource, ms} per call;
// scripts/score_attempts.py scores it.
async function startJudgeTest(buttonId = 'run-judge') {
  for (const id of BUTTONS) $(id).disabled = true;
  try {
    const { initFirebase, createAttemptCheckModel } = await deps.firebase();
    const set = await fetchSet(JUDGE_SETS[buttonId]);
    const { ai } = await initFirebase();
    const model = createAttemptCheckModel(ai);
    log('Preparing the on-device model…');
    await model.initializeDeviceModel?.();
    $('status').textContent = `Running the try-first judge test (${set.file})…`;
    const data = await runJudgeTest(set.data.items, makeJudge(model), {
      onProgress: (done, total, row) => {
        $('bar').max = total;
        $('bar').value = done;
        const outcome = row.error
          ? `error: ${row.error}`
          : `${row.verdict} (expected ${row.expected}), ${row.ms} ms, ${row.inferenceSource}`;
        log(`${row.id} run ${row.run}: ${outcome}`);
      },
    });
    deps.download(
      withSetInfo(data, { setFile: set.file, setSha256: set.sha256, appVersion: APP_VERSION }),
      `hasil_uji_penilai_${data.finishedAt.replace(/[:.]/g, '-')}.json`,
    );
    const sum = summarizeJudgeRows(data.rows);
    const parts = sum.judged === 0 ? ['Done, but no call gave a verdict.'] : [
      `Done. ${sum.matched} of ${sum.judged} verdicts match the expected label.`,
      `Wrong fixes called correct: ${sum.wrongCalledCorrect}.`,
      `Close fixes called correct: ${sum.closeCalledCorrect}.`,
    ];
    if (sum.failed > 0) parts.push(`Calls that failed: ${sum.failed} of ${sum.calls}.`);
    if (sum.notOnDevice > 0) parts.push(`Verdicts not reported as on_device: ${sum.notOnDevice}.`);
    parts.push('The result file was downloaded.');
    $('status').textContent = parts.join(' ');
  } catch (error) {
    $('status').textContent = `Stopped: ${error.message}`;
  } finally {
    for (const id of BUTTONS) $(id).disabled = false;
  }
}

$('app-version').textContent = APP_VERSION;
for (const id of Object.keys(JUDGE_SETS)) $(id).addEventListener('click', () => startJudgeTest(id));
for (const id of Object.keys(PII_SETS)) $(id).addEventListener('click', () => startAnonymisationTest(id));
$('run-sdk').addEventListener('click', () => start(firebaseCorrector));
$('run-direct').addEventListener('click', () => start(directPromptApiCorrector));
$('run-retest').addEventListener('click', () => start(firebaseCorrector, { retest: true }));
$('run-mt').addEventListener('click', () => start(firebaseCorrector, { mt: true }));
