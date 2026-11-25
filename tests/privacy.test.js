import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { guardCorrection } from '../public/js/guard.js';
import { finalCheck } from '../public/js/anonymize.js';
import { buildExplanationPayload, sendExplanation } from '../public/js/explain.js';
import {
  SAMPLE_ESSAYS, STORED_SAMPLE_RESULTS, correctSampleInCloud, storedResultForSample,
} from '../public/js/sample-mode.js';

// The Firebase project has Google Analytics linked (console default), but the app must never load the
// Analytics SDK: no usage data about essays or users is collected.
function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const webFiles = () => files('public').filter((f) => /\.(js|html)$/.test(f));
const isFirebaseModule = (file) => file.replaceAll('\\', '/') === 'public/js/firebase.js';

test('no Firebase Analytics or Google tag in the web app', () => {
  for (const file of webFiles()) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /firebase-analytics|getAnalytics|googletagmanager|gtag\(/, file);
  }
});

// Every model is created in public/js/firebase.js. No other file imports the AI SDK, names an
// inference mode or calls getGenerativeModel, so no cloud or "prefer" model can appear elsewhere.
test('no ONLY_IN_CLOUD or PREFER_* model is created outside public/js/firebase.js', () => {
  for (const file of webFiles().filter((f) => !isFirebaseModule(f))) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /getGenerativeModel|\bInferenceMode\b|firebase-ai\.js|PREFER_ON_DEVICE|PREFER_IN_CLOUD/, file);
    // The SDK's own values for those modes, written out as strings.
    assert.doesNotMatch(text, /['"`](only_in_cloud|prefer_on_device|prefer_in_cloud)['"`]/, file);
  }
});

test('firebase.js: the modes are a fixed short list, and "on-device first" is for bundled samples only', () => {
  const source = readFileSync('public/js/firebase.js', 'utf8');
  assert.doesNotMatch(source, /PREFER_IN_CLOUD/);
  const makers = [...source.matchAll(/export function (\w+)\([^]*?\r?\n}\r?\n/g)];
  const using = (mode) => makers.filter((m) => m[0].includes(`InferenceMode.${mode}`)).map((m) => m[1]).sort();
  assert.deepEqual(using('ONLY_IN_CLOUD'), ['createExplanationModel', 'createSampleCorrectionModel']);
  // "On-device first, cloud as fallback" exists once, in the model for bundled fictional essays.
  assert.deepEqual(using('PREFER_ON_DEVICE'), ['createSampleCorrectionModel']);
  assert.equal(source.match(/InferenceMode\.PREFER_ON_DEVICE/g).length, 1);
  // The models that see the writer's essay run on the device only.
  assert.deepEqual(using('ONLY_ON_DEVICE'), ['createAttemptCheckModel', 'createCorrectionModel', 'createEntityModel']);
  assert.doesNotMatch(source, /createRubricModel|createLabelModel|urlContext/);
});

// ---- U1: the cloud explanation of one anonymised sentence ----------------------------------------------

const CLEAN_PAYLOAD = buildExplanationPayload({ sentence: 'Since [YEAR], I <<work>> at [INSTITUTION].', category: 'verb tense', fix: 'have worked' });
const norm = (file) => file.replaceAll('\\', '/');

test('only explain.js and firebase.js touch the explanation model', () => {
  const users = webFiles().filter((file) => readFileSync(file, 'utf8').includes('createExplanationModel')).map(norm).sort();
  assert.deepEqual(users, ['public/js/explain.js', 'public/js/firebase.js']);

  // explain.js names the model once and calls it in one place: inside sendExplanation, after the consent
  // check, the final check of the payload and the entry under "Data sent to the cloud", in this order.
  const source = readFileSync('public/js/explain.js', 'utf8');
  assert.equal(source.match(/createExplanationModel/g).length, 1);
  assert.equal(source.match(/\.generateContent\(/g).length, 1);
  const send = source.slice(source.indexOf('export async function sendExplanation'), source.indexOf('// ---- Consent dialog'));
  const steps = [
    'if (consented !== true) throw',
    'const clean = buildExplanationPayload(payload);',
    "recordCloudPayload('explanation', clean,",
    'model.generateContent(JSON.stringify(clean))',
  ].map((step) => send.indexOf(step));
  assert.ok(steps.every((at, i) => at > (steps[i - 1] ?? -1)), `order of the steps in sendExplanation: ${steps}`);

  // The model itself: cloud only, JSON output with six string fields, a cap on the answer length, fixed system instruction.
  const firebase = readFileSync('public/js/firebase.js', 'utf8');
  const maker = firebase.match(/export function createExplanationModel\([^]*?\r?\n}\r?\n/)[0];
  for (const part of [
    'InferenceMode.ONLY_IN_CLOUD', "responseMimeType: 'application/json'", 'systemInstruction: EXPLAIN_SYSTEM_INSTRUCTION',
    'explanation_id: Schema.string()', 'explanation_en: Schema.string()', 'contrast_id: Schema.string()', 'contrast_en: Schema.string()',
    'example_wrong: Schema.string()', 'example_right: Schema.string()', 'maxOutputTokens: 400',
  ]) assert.ok(maker.includes(part), part);
});

test('the send function needs consented === true, and only the dialog handler sets it', async () => {
  const events = [];
  const model = { generateContent: async (prompt) => { events.push(['send', prompt]); return { response: { text: () => '{}' } }; } };
  const record = (feature, payload) => events.push(['record', feature, payload]);
  for (const consented of [undefined, false, null, 'true', 1, {}]) {
    await assert.rejects(() => sendExplanation(CLEAN_PAYLOAD, { consented, model, recordCloudPayload: record }), /consent/);
  }
  assert.deepEqual(events, []);

  // In the whole web app, "consented: true" is written once: in the click handler of "Send this sentence".
  const hits = webFiles().flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/consented\s*[:=]\s*true/g)].map(() => norm(file)));
  assert.deepEqual(hits, ['public/js/explain.js']);
  const source = readFileSync('public/js/explain.js', 'utf8');
  assert.match(source, /send\.addEventListener\('click', \(\) => \{\s*if \(!recheck\(\)\) return;\s*decision = \{ consented: true, sentence: textarea\.value \};\s*dialog\.close\(\);\s*\}\);/);
  assert.match(source, /let decision = \{ consented: false \};/);
  // The request passes on what the dialog returned, and consent is never stored.
  assert.match(source, /consented: decision\.consented,/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|document\.cookie/);
});

test('the payload builder refuses text that fails the final check', () => {
  assert.deepEqual(buildExplanationPayload(CLEAN_PAYLOAD), CLEAN_PAYLOAD);
  for (const sentence of [
    'Since 2021, I <<work>> at [INSTITUTION].',
    'Since [YEAR], I <<work>> with Budi Santoso.',
    'Since [YEAR], I <<work>> at Universitas Cakra Nusantara.',
    'Since [YEAR], I <<work>> in Makassar.',
    'Since [YEAR], I <<work>> here, my email is rina@example.org.',
    'Since [YEAR], I <<work>> here, find me as @rina.',
  ]) {
    assert.equal(finalCheck(sentence).ok, false, sentence);
    assert.throws(() => buildExplanationPayload({ ...CLEAN_PAYLOAD, sentence }), /looks personal/, sentence);
  }
  assert.throws(() => buildExplanationPayload({ ...CLEAN_PAYLOAD, fix: 'worked with Budi' }), /looks personal/);
});

test('the cloud sample path takes bundled sample ids only and lists the payload first', async () => {
  const events = [];
  const model = {
    async generateContent(prompt) {
      events.push(['send', prompt]);
      return { response: { text: () => '{"corrected":"x"}', inferenceSource: 'in_cloud' } };
    },
  };
  const record = (feature, payload) => events.push(['record', payload]);
  const sample = SAMPLE_ESSAYS['sample-volunteer'].text;

  for (const notAnId of ['My own essay text.', sample, '', null, undefined, 42, {}, '__proto__', 'constructor', 'toString']) {
    await assert.rejects(() => correctSampleInCloud(notAnId, { model, prompt: 'P', record }), /bundled fictional essays/);
    assert.throws(() => storedResultForSample(notAnId), /bundled fictional essays/);
  }
  assert.deepEqual(events, []);

  // Without a function that lists the payload, nothing is sent.
  await assert.rejects(() => correctSampleInCloud('sample-volunteer', { model, prompt: 'P' }), /recorded/);
  assert.deepEqual(events, []);

  const result = await correctSampleInCloud('sample-volunteer', { model, prompt: 'P', record });
  assert.deepEqual(events.map((event) => event[0]), ['record', 'send']);
  assert.deepEqual(events[0][1], { sampleId: 'sample-volunteer', prompt: 'P', text: sample });
  assert.equal(events[1][1], `P\n\n${sample}`);
  assert.deepEqual(result, { text: '{"corrected":"x"}', inferenceSource: 'in_cloud' });
});

test('the page reaches the cloud model only through correctSampleInCloud', () => {
  const source = readFileSync('public/js/controller.js', 'utf8');
  const direct = [...source.matchAll(/models\.(\w+)\.generateContent/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(direct)].sort(), ['attemptCheck', 'correction']);
  assert.match(source, /correctSampleInCloud\(id, \{/);
  // The page never reads the textarea on the sample path.
  const samplePath = source.slice(source.indexOf('async function checkSample'), source.indexOf('async function runCheck'));
  assert.doesNotMatch(samplePath, /\$\('essay'\)|\.value/);
});

test('each bundled sample is one paragraph with a stored result the guard accepts', () => {
  assert.deepEqual(Object.keys(STORED_SAMPLE_RESULTS).sort(), Object.keys(SAMPLE_ESSAYS).sort());
  for (const [id, sample] of Object.entries(SAMPLE_ESSAYS)) {
    assert.doesNotMatch(sample.text, /\n/, id);
    const guarded = guardCorrection(sample.text, storedResultForSample(id));
    assert.equal(guarded.action, 'ok', id);
    assert.ok(guarded.edits.length >= 3, id);
  }
});

// ---- Second review round (Nov 19, 2026) ----------------------------------------------------------------

test('review R3-10: only the consent dialog gives consent, and only controller.js can pass another dialog in', () => {
  // "consented: true" is written once in the whole web app.
  const hits = webFiles().flatMap((file) => readFileSync(file, 'utf8').match(/consented\s*[:=]\s*true/g) ?? []);
  assert.equal(hits.length, 1);
  // The dialog can be replaced through the test options of controller.js and nowhere else: no other file
  // under public/ writes an "askConsent:" property, and controller.js only passes its own option on.
  const writers = webFiles().filter((file) => /askConsent\s*:/.test(readFileSync(file, 'utf8'))).map(norm);
  assert.deepEqual(writers, ['public/js/controller.js']);
  const controller = readFileSync('public/js/controller.js', 'utf8');
  assert.deepEqual(controller.match(/askConsent\s*:[^,\n]*/g), ['askConsent: options.askConsent']);
  // Without that option explain.js falls back to its own dialog.
  assert.match(readFileSync('public/js/explain.js', 'utf8'), /askConsent = openConsentDialog,/);
});

test('review R3-15: no rubric or label model is left in the web app', () => {
  for (const file of webFiles()) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /createRubricModel|createLabelModel|rubric drafts/, norm(file));
  }
});
