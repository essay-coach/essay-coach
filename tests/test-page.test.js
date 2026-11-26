// The test page (public/test): the anonymisation buttons for both sets, and the set file, set hash and
// app version that every result file records. The on-device model is a stand-in, and nothing is downloaded.
//
// The new set (public/test/pii_sentences_v2.json) is a blind set, so this file never opens it. The page
// asks for it by name, and the stand-in fetch below answers with a few sentences of the first set instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { installFakeDom } from './helpers/fake-dom.js';
import { APP_VERSION } from '../public/js/version.js';
import {
  sha256Hex, fetchSet, withSetInfo, runAnonymisationTest,
} from '../public/test/runner.js';
import { maskSentence, leakedEntities } from '../public/js/anonymize.js';

globalThis.navigator ??= { userAgent: 'node' };

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const FIRST_SET_RAW = readFileSync('public/test/pii_sentences.json');
const FIRST_SET = JSON.parse(FIRST_SET_RAW.toString('utf8'));
const STAND_IN_NEW_SET = {
  ...FIRST_SET,
  set: 'stand-in for the new set, used by tests/test-page.test.js only',
  sentences: FIRST_SET.sentences.slice(0, 6).map((sentence, index) => ({ ...sentence, id: `T0${index + 1}` })),
};
const STAND_IN_NEW_SET_RAW = Buffer.from(JSON.stringify(STAND_IN_NEW_SET), 'utf8');

// What the stand-in server has. A file that is not listed here answers with HTTP 404.
const served = {
  './pii_sentences.json': FIRST_SET_RAW,
  './pii_sentences_v2.json': STAND_IN_NEW_SET_RAW,
  './paragraphs.json': readFileSync('public/test/paragraphs.json'),
  './heldout.json': readFileSync('public/test/heldout.json'),
  './mt_paragraphs.json': readFileSync('public/test/mt_paragraphs.json'),
};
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

// Stand-in for the on-device entity model: it returns the first labelled detail of the sentence, and it
// fails on the third sentence of each set, so one row takes the "rule-based layer only" path.
const bySentence = new Map(FIRST_SET.sentences.map((sentence, index) => [sentence.text, { sentence, index }]));
const entityPrompts = [];
const fakeFirebase = {
  initFirebase: async () => ({ ai: { standIn: true } }),
  createEntityModel: () => ({
    async generateContent(prompt) {
      entityPrompts.push(prompt);
      const { sentence, index } = bySentence.get(prompt.slice(prompt.lastIndexOf('Sentence: ') + 'Sentence: '.length));
      if (index === 2) throw new Error('stand-in model failure');
      const entities = sentence.entities.slice(0, 1).map((entity) => entity.text);
      return { response: { text: () => JSON.stringify({ entities }), inferenceSource: 'on_device' } };
    },
  }),
  // Answers with the paragraph unchanged, in the format the prompt asks for.
  createCorrectionModel: (ai, { json = false } = {}) => ({
    async generateContent(promptText) {
      const paragraph = promptText.slice(promptText.lastIndexOf('\n\n') + 2);
      return {
        response: { text: () => (json ? JSON.stringify({ corrected: paragraph }) : paragraph), inferenceSource: 'on_device' },
      };
    },
  }),
};

// test-page.js looks up its buttons when it loads, so the stand-in page has to be there first.
const doc = installFakeDom();
const page = await import('../public/test/test-page.js');
const downloads = [];
page.deps.firebase = async () => fakeFirebase;
page.deps.download = (data, name) => downloads.push({ data, name });

const BUTTON_IDS = ['run-sdk', 'run-retest', 'run-mt', 'run-pii', 'run-pii-v2'];
const STAMP = String.raw`\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$`;

async function press(id) {
  downloads.length = 0;
  fetched.length = 0;
  await doc.getElementById(id).click();
  return downloads;
}

test('sha256Hex gives the SHA-256 of the bytes it gets', async () => {
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const bytes = served['./paragraphs.json'];
  assert.equal(await sha256Hex(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), sha256(bytes));
});

test('fetchSet returns the file name, the hash of the downloaded bytes and the parsed set', async () => {
  const set = await fetchSet('pii_sentences.json');
  assert.equal(set.file, 'pii_sentences.json');
  assert.equal(set.sha256, sha256(FIRST_SET_RAW));
  assert.deepEqual(set.data, FIRST_SET);
  await assert.rejects(fetchSet('missing.json'), /Could not load missing\.json \(HTTP 404\)\./);
});

test('withSetInfo puts the three columns right after test and path and keeps the rest', () => {
  const data = { test: 'anonymisation', path: 'p', startedAt: 'a', finishedAt: 'b', rows: [1] };
  const stamped = withSetInfo(data, { setFile: 'f.json', setSha256: 'abc', appVersion: 'v' });
  assert.deepEqual(Object.keys(stamped), ['test', 'path', 'setFile', 'setSha256', 'appVersion', 'startedAt', 'finishedAt', 'rows']);
  assert.deepEqual(stamped, { ...data, setFile: 'f.json', setSha256: 'abc', appVersion: 'v' });
});

test('runAnonymisationTest masks every sentence and marks a row whose model call failed', async () => {
  const sentences = FIRST_SET.sentences.slice(0, 4);
  const progress = [];
  const data = await runAnonymisationTest(sentences, {
    async findEntities(text, onSource) {
      if (text === sentences[1].text) throw new Error('no model');
      onSource('on_device');
      return ['school'];
    },
    maskSentence,
    leakedEntities,
    onProgress: (done, total, row) => progress.push([done, total, row.id]),
  });
  assert.equal(data.test, 'anonymisation');
  assert.equal(data.path, 'firebase-sdk-only-on-device');
  assert.ok(data.startedAt <= data.finishedAt);
  assert.deepEqual(data.rows.map((row) => row.id), sentences.map((sentence) => sentence.id));
  assert.deepEqual(progress, sentences.map((sentence, index) => [index + 1, 4, sentence.id]));
  for (const [index, row] of data.rows.entries()) {
    const failed = index === 1;
    assert.equal(row.layer, failed ? 'code-only' : 'code+device');
    assert.equal(row.error, failed ? 'no model' : undefined);
    assert.equal(row.source, failed ? null : 'on_device');
    assert.deepEqual(row.found, failed ? [] : ['school']);
    const { text, spans } = maskSentence(sentences[index].text, row.found);
    assert.equal(row.output, text);
    // masked: the parts of the sentence behind the tags, in order. Put back, they give the sentence again.
    assert.deepEqual(row.masked, spans.map((span) => sentences[index].text.slice(span.start, span.end)));
    assert.equal(row.masked.length, (row.output.match(/\[[A-Z]+\]/g) ?? []).length);
    const parts = [...row.masked];
    assert.equal(row.output.replace(/\[[A-Z]+\]/g, () => parts.shift()), sentences[index].text);
    assert.deepEqual(row.leaked, leakedEntities(row.output, sentences[index].entities).map((entity) => entity.text));
    assert.equal(typeof row.ms, 'number');
  }
  assert.ok(data.rows.some((row) => row.masked.length > 0));
});

test('the page shows the app version, and the version has the form date.counter', () => {
  assert.match(APP_VERSION, /^\d{4}-\d{2}-\d{2}\.\d+$/);
  assert.equal(doc.getElementById('app-version').textContent, APP_VERSION);
  // The stand-in page creates any id it is asked for, so the real page is checked here.
  const html = readFileSync('public/test/index.html', 'utf8');
  assert.match(html, /App version: <b id="app-version">not loaded yet<\/b>/);
  for (const id of BUTTON_IDS) assert.ok(html.includes(`<button id="${id}">`), id);
});

test('the old anonymisation button runs the first set and keeps its file name', async () => {
  const [download, ...more] = await press('run-pii');
  assert.deepEqual(more, []);
  assert.deepEqual(fetched, ['./pii_sentences.json']);
  assert.match(download.name, new RegExp(`^hasil_uji_anonimisasi_${STAMP}`));
  const { data } = download;
  assert.deepEqual(Object.keys(data), ['test', 'path', 'setFile', 'setSha256', 'appVersion', 'startedAt', 'finishedAt', 'rows']);
  assert.equal(data.test, 'anonymisation');
  assert.equal(data.setFile, 'pii_sentences.json');
  assert.equal(data.setSha256, sha256(FIRST_SET_RAW));
  assert.equal(data.appVersion, APP_VERSION);
  assert.deepEqual(data.rows.map((row) => row.id), FIRST_SET.sentences.map((sentence) => sentence.id));
  for (const [index, row] of data.rows.entries()) {
    const sentence = FIRST_SET.sentences[index];
    assert.equal(row.layer, index === 2 ? 'code-only' : 'code+device', row.id);
    assert.deepEqual(row.found, index === 2 ? [] : sentence.entities.slice(0, 1).map((entity) => entity.text), row.id);
    assert.equal(row.output, maskSentence(sentence.text, row.found).text, row.id);
  }
  const leaks = data.rows.reduce((sum, row) => sum + row.leaked.length, 0);
  assert.equal(doc.getElementById('status').textContent, `Done. Labelled details still readable: ${leaks}. The result file was downloaded.`);
  assert.equal(doc.getElementById('bar').value, 40);
  assert.ok(BUTTON_IDS.every((id) => doc.getElementById(id).disabled === false));
});

test('the new button runs pii_sentences_v2.json and its file name has v2', async () => {
  entityPrompts.length = 0;
  const [download, ...more] = await press('run-pii-v2');
  assert.deepEqual(more, []);
  assert.deepEqual(fetched, ['./pii_sentences_v2.json']);
  assert.match(download.name, new RegExp(`^hasil_uji_anonimisasi_v2_${STAMP}`));
  const { data } = download;
  assert.deepEqual(Object.keys(data).slice(0, 5), ['test', 'path', 'setFile', 'setSha256', 'appVersion']);
  assert.equal(data.setFile, 'pii_sentences_v2.json');
  assert.equal(data.setSha256, sha256(STAND_IN_NEW_SET_RAW));
  assert.notEqual(data.setSha256, sha256(FIRST_SET_RAW));
  assert.equal(data.appVersion, APP_VERSION);
  // The same test as the old button: every sentence of the set, one model call each, the same row shape.
  assert.deepEqual(data.rows.map((row) => row.id), ['T01', 'T02', 'T03', 'T04', 'T05', 'T06']);
  assert.equal(entityPrompts.length, 6);
  assert.deepEqual(Object.keys(data.rows[0]), ['id', 'output', 'masked', 'leaked', 'layer', 'source', 'found', 'ms']);
  assert.equal(data.rows[2].layer, 'code-only');
  assert.equal(data.rows[0].output, maskSentence(STAND_IN_NEW_SET.sentences[0].text, data.rows[0].found).text);
});

test('a set file that cannot be loaded stops the test with a clear message', async () => {
  const kept = served['./pii_sentences_v2.json'];
  delete served['./pii_sentences_v2.json'];
  try {
    assert.deepEqual(await press('run-pii-v2'), []);
    assert.equal(doc.getElementById('status').textContent, 'Stopped: Could not load pii_sentences_v2.json (HTTP 404).');
    assert.ok(BUTTON_IDS.every((id) => doc.getElementById(id).disabled === false));
  } finally {
    served['./pii_sentences_v2.json'] = kept;
  }
});

test('the main test records paragraphs.json, its hash and the app version', async () => {
  const [download, ...more] = await press('run-sdk');
  assert.deepEqual(more, []);
  assert.deepEqual(fetched, ['./paragraphs.json']);
  assert.match(download.name, new RegExp(`^hasil_uji_firebase-sdk-only-on-device_${STAMP}`));
  const { data } = download;
  assert.deepEqual(Object.keys(data).slice(0, 5), ['test', 'path', 'setFile', 'setSha256', 'appVersion']);
  assert.equal(data.test, 'on-device-correction');
  assert.equal(data.setFile, 'paragraphs.json');
  assert.equal(data.setSha256, sha256(served['./paragraphs.json']));
  assert.equal(data.appVersion, APP_VERSION);
  assert.deepEqual(data.prompts, ['v1', 'v2']);
  assert.equal(data.results.length, 150);
  assert.ok(data.results.every((row) => typeof row.corrected === 'string' && !row.error));
});

test('the retest records both set files, keyed like its prompts: heldout and main', async () => {
  const [download, ...more] = await press('run-retest');
  assert.deepEqual(more, []);
  assert.deepEqual(fetched, ['./paragraphs.json', './heldout.json']);
  assert.match(download.name, new RegExp(`^hasil_uji_retest_firebase-sdk-only-on-device_${STAMP}`));
  const { data } = download;
  assert.deepEqual(Object.keys(data).slice(0, 5), ['test', 'path', 'setFile', 'setSha256', 'appVersion']);
  assert.equal(data.test, 'on-device-correction-retest');
  assert.deepEqual(data.setFile, { heldout: 'heldout.json', main: 'paragraphs.json' });
  assert.deepEqual(data.setSha256, { heldout: sha256(served['./heldout.json']), main: sha256(served['./paragraphs.json']) });
  assert.equal(data.appVersion, APP_VERSION);
  assert.deepEqual(Object.keys(data.setFile), Object.keys(data.prompts));
  assert.equal(data.results.length, 135);
});

test('the machine-translation test runs its own set with prompt v3 only and marks every row mt', async () => {
  const [download, ...more] = await press('run-mt');
  assert.deepEqual(more, []);
  assert.deepEqual(fetched, ['./mt_paragraphs.json']);
  assert.match(download.name, new RegExp(`^hasil_uji_mt_firebase-sdk-only-on-device_${STAMP}`));
  const { data } = download;
  assert.equal(data.setFile, 'mt_paragraphs.json');
  assert.equal(data.setSha256, sha256(served['./mt_paragraphs.json']));
  assert.equal(data.appVersion, APP_VERSION);
  assert.deepEqual(data.prompts, ['v3']);
  assert.equal(data.results.length, 30);
  assert.ok(data.results.every((row) => row.dataset === 'mt' && row.prompt === 'v3'));
});

test('the public test page has no button that bypasses Firebase AI Logic', () => {
  const html = readFileSync('public/test/index.html', 'utf8');
  const page = readFileSync('public/test/test-page.js', 'utf8');
  assert.ok(!html.includes('run-direct'));
  assert.ok(!html.includes('Prompt API (fallback)'));
  assert.ok(!page.includes('directPromptApiCorrector'));
});

test('no file served from public/ calls the browser Prompt API directly', () => {
  // Every model call goes through the Firebase AI Logic SDK, as the README says. A direct call to
  // LanguageModel would bypass it, so no served file may hold one, and the old Console snippets are gone.
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (
    e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  const served = walk('public').filter((f) => /\.(?:js|html)$/.test(f));
  assert.ok(served.length > 10);
  for (const file of served) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /directPromptApiCorrector|prompt-api-direct/, file);
    // The one allowed use is the status check in controller.js (api.availability), which reads no model output.
    if (file === 'public/js/controller.js') {
      assert.equal(source.match(/\bLanguageModel\b/g).length, 1, file);
      assert.doesNotMatch(source, /\bapi\.(?:create|prompt|promptStreaming|clone)\b/, file);
    } else {
      assert.doesNotMatch(source, /\bLanguageModel\b/, file);
    }
  }
  assert.ok(!existsSync('public/test/console_snippet.js'));
  assert.ok(!existsSync('public/test/console_snippet_retest.js'));
});
