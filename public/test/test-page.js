// Test page controller. The Firebase path uses the same model setup as the app (js/firebase.js).
import { runCorrectionTest, runRetest, directPromptApiCorrector, downloadJson } from './runner.js';

const $ = (id) => document.getElementById(id);
const BUTTONS = ['run-sdk', 'run-direct', 'run-retest', 'run-pii'];

function log(text) {
  $('log').textContent = `${text}\n${$('log').textContent}`;
}

async function firebaseCorrector() {
  const { initFirebase, createCorrectionModel } = await import('../js/firebase.js');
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

async function loadParagraphs(file) {
  return (await (await fetch(file)).json()).paragraphs;
}

// retest = false: the main set with prompts v1 and v2 (150 calls).
// retest = true: the held-out set with prompts v2 and v3, then the main set with prompt v3 (135 calls).
async function start(makeCorrector, { retest = false } = {}) {
  for (const id of BUTTONS) $(id).disabled = true;
  try {
    const main = await loadParagraphs('./paragraphs.json');
    const heldout = retest ? await loadParagraphs('./heldout.json') : null;
    const corrector = await makeCorrector();
    $('status').textContent = `Running (${corrector.path})…`;
    const onProgress = (done, total, row) => {
      $('bar').max = total;
      $('bar').value = done;
      const outcome = row.error ? `error: ${row.error}` : `${row.ms} ms, ${row.source}`;
      log(`${row.dataset ? `${row.dataset} ` : ''}${row.id} ${row.prompt} run ${row.run}: ${outcome}`);
    };
    const data = retest
      ? await runRetest(heldout, main, corrector, { onProgress })
      : await runCorrectionTest(main, corrector, { onProgress });
    const stamp = data.finishedAt.replace(/[:.]/g, '-');
    downloadJson(data, `hasil_uji_${retest ? 'retest_' : ''}${corrector.path}_${stamp}.json`);
    $('status').textContent = 'Done. The result file was downloaded.';
  } catch (error) {
    $('status').textContent = `Stopped: ${error.message}`;
  } finally {
    for (const id of BUTTONS) $(id).disabled = false;
  }
}

// Anonymisation test (claim K16): the 40 fictional sentences of pii_sentences.json go through the
// rule-based layer and the on-device layer of js/anonymize.js. Nothing is sent to the cloud.
// The download lists {id, output, leaked} per sentence; scripts/score_pii.py scores it.
async function runAnonymisationTest() {
  for (const id of BUTTONS) $(id).disabled = true;
  try {
    const { initFirebase, createEntityModel } = await import('../js/firebase.js');
    const { maskSentence, findEntitiesOnDevice, leakedEntities } = await import('../js/anonymize.js');
    const raw = await (await fetch('./pii_sentences.json')).arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', raw);
    const setSha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    const { sentences } = JSON.parse(new TextDecoder().decode(raw));
    const { ai } = await initFirebase();
    const model = createEntityModel(ai);
    log('Preparing the on-device model…');
    await model.initializeDeviceModel?.();
    $('status').textContent = 'Running the anonymisation test…';
    const startedAt = new Date().toISOString();
    const rows = [];
    for (const sentence of sentences) {
      const started = performance.now();
      const row = { id: sentence.id, output: '', leaked: [], layer: 'code+device', source: null, found: [] };
      try {
        row.found = await findEntitiesOnDevice(model, sentence.text, (source) => { row.source = source; });
      } catch (error) {
        // The row is then scored with the rule-based layer alone, and says so.
        row.layer = 'code-only';
        row.error = error.message;
      }
      row.output = maskSentence(sentence.text, row.found).text;
      row.leaked = leakedEntities(row.output, sentence.entities).map((entity) => entity.text);
      row.ms = Math.round(performance.now() - started);
      rows.push(row);
      $('bar').max = sentences.length;
      $('bar').value = rows.length;
      log(`${row.id} (${row.layer}): ${row.leaked.length === 0 ? 'nothing readable' : `still readable: ${row.leaked.join('; ')}`}`);
    }
    const finishedAt = new Date().toISOString();
    downloadJson({
      test: 'anonymisation', path: 'firebase-sdk-only-on-device', setSha256, startedAt, finishedAt, rows,
    }, `hasil_uji_anonimisasi_${finishedAt.replace(/[:.]/g, '-')}.json`);
    const leaks = rows.reduce((sum, row) => sum + row.leaked.length, 0);
    $('status').textContent = `Done. Labelled details still readable: ${leaks}. The result file was downloaded.`;
  } catch (error) {
    $('status').textContent = `Stopped: ${error.message}`;
  } finally {
    for (const id of BUTTONS) $(id).disabled = false;
  }
}

$('run-pii').addEventListener('click', runAnonymisationTest);
$('run-sdk').addEventListener('click', () => start(firebaseCorrector));
$('run-direct').addEventListener('click', () => start(directPromptApiCorrector));
$('run-retest').addEventListener('click', () => start(firebaseCorrector, { retest: true }));
