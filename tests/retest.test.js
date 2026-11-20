// Tests for prompt v3, the held-out set and the retest runner. Run with: npm test (Node 20+, no dependencies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROMPTS, ACTIVE_PROMPT, APP_NAME } from '../public/js/config.js';
import { guardCorrection } from '../public/js/guard.js';
import {
  PROMPT_V1, PROMPT_V2, PROMPT_V3, TEST_PROMPTS, runCorrectionTest, runRetest,
} from '../public/test/runner.js';

globalThis.navigator ??= { userAgent: 'node' };

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const MAIN = JSON.parse(read('../public/test/paragraphs.json'));
const HELDOUT = JSON.parse(read('../public/test/heldout.json'));
const TENSE_LINE = 'Check every verb against the time words in its sentence (such as "since", "last year", '
  + '"in 2025", "yesterday", "when I was") and fix the tense when they do not match.';

// Answers with the paragraph unchanged, in the format the prompt asks for.
function echoCorrector(calls) {
  return {
    path: 'fake',
    async correct(promptText, json) {
      const paragraph = promptText.slice(promptText.lastIndexOf('\n\n') + 2);
      calls.push({ promptText, json });
      return { raw: json ? JSON.stringify({ corrected: paragraph }) : paragraph, source: 'on_device' };
    },
  };
}

test('prompt v3 is prompt v2 plus one tense line before the "no errors" line', () => {
  const v2 = PROMPTS.correctV2.split('\n');
  const v3 = PROMPTS.correctV3.split('\n');
  const at = v3.indexOf('If the paragraph has no errors, return it unchanged.');
  assert.equal(v3[at - 1], TENSE_LINE);
  assert.deepEqual(v3.filter((_, index) => index !== at - 1), v2);
  assert.equal(ACTIVE_PROMPT, 'v3');
  assert.equal(APP_NAME, 'Essay Coach');
});

test('the test runner uses the same prompt texts as the app, and stays import-free', () => {
  assert.equal(PROMPT_V1, PROMPTS.correctV1);
  assert.equal(PROMPT_V2, PROMPTS.correctV2);
  assert.equal(PROMPT_V3, PROMPTS.correctV3);
  assert.deepEqual(Object.values(TEST_PROMPTS).map((p) => [p.version, p.json]), [['v1', false], ['v2', true], ['v3', true]]);
  assert.doesNotMatch(read('../public/test/runner.js'), /^\s*import\s/m);
});

test('runCorrectionTest still runs prompts v1 and v2 by default', async () => {
  const calls = [];
  const paragraphs = MAIN.paragraphs.slice(0, 4);
  const data = await runCorrectionTest(paragraphs, echoCorrector(calls), { runs: 2 });
  assert.equal(data.results.length, 16);
  assert.deepEqual(data.prompts, ['v1', 'v2']);
  assert.deepEqual([...new Set(data.results.map((r) => r.prompt))], ['v1', 'v2']);
  assert.ok(data.results.every((r) => !('dataset' in r)));
  assert.ok(data.results.every((r) => r.corrected === paragraphs.find((p) => p.id === r.id).original));
  assert.equal(calls.filter((c) => c.json).length, 8);
});

test('runCorrectionTest accepts its own list of prompts', async () => {
  const calls = [];
  const data = await runCorrectionTest(MAIN.paragraphs.slice(0, 3), echoCorrector(calls), {
    runs: 1, prompts: [TEST_PROMPTS.v3], dataset: 'main',
  });
  assert.deepEqual(data.results.map((r) => [r.prompt, r.dataset]), [['v3', 'main'], ['v3', 'main'], ['v3', 'main']]);
  assert.ok(calls.every((c) => c.json && c.promptText.startsWith(`${PROMPT_V3}\n\n`)));
});

test('the retest makes 135 calls: held-out x [v2, v3] x 3, then main x [v3] x 3', async () => {
  const calls = [];
  const progress = [];
  const data = await runRetest(HELDOUT.paragraphs, MAIN.paragraphs, echoCorrector(calls), {
    onProgress: (done, total) => progress.push([done, total]),
  });
  assert.equal(data.test, 'on-device-correction-retest');
  assert.equal(data.results.length, 135);
  assert.equal(calls.length, 135);
  assert.deepEqual(progress[0], [1, 135]);
  assert.deepEqual(progress[134], [135, 135]);
  const count = (dataset, prompt) => data.results.filter((r) => r.dataset === dataset && r.prompt === prompt).length;
  assert.deepEqual([count('heldout', 'v2'), count('heldout', 'v3'), count('main', 'v3')], [30, 30, 75]);
  assert.ok(data.results.slice(0, 60).every((r) => r.dataset === 'heldout'));
  assert.ok(data.results.slice(60).every((r) => r.dataset === 'main'));
  assert.deepEqual(data.prompts, { heldout: ['v2', 'v3'], main: ['v3'] });
  assert.ok(data.results.every((r) => typeof r.corrected === 'string' && !r.error));
});

test('the held-out set has ten new paragraphs in the same shape as the main set', () => {
  assert.deepEqual(HELDOUT.paragraphs.map((p) => p.id), ['H01', 'H02', 'H03', 'H04', 'H05', 'H06', 'H07', 'H08', 'H09', 'H10']);
  // Same shape as the main set, plus the list of tense traps.
  assert.deepEqual(Object.keys(HELDOUT.paragraphs[0]), [...Object.keys(MAIN.paragraphs[0]), 'traps']);
  const mainTexts = new Set(MAIN.paragraphs.map((p) => p.original));
  const errors = HELDOUT.paragraphs.flatMap((p) => p.errors);
  assert.ok(HELDOUT.paragraphs.every((p) => !mainTexts.has(p.original)));
  assert.equal(HELDOUT.paragraphs.filter((p) => p.errors.length === 0).length, 3);
  assert.ok(errors.length >= 18 && errors.length <= 20);
  assert.ok(errors.filter((e) => e.category === 'verb tense').length >= 8);
  for (const p of HELDOUT.paragraphs) {
    const words = p.original.split(/\s+/).length;
    assert.ok(words >= 40 && words <= 60, `${p.id} has ${words} words`);
  }
});

test('the held-out key marks the time-word group of every tense error and lists seven tense traps', () => {
  const tense = HELDOUT.paragraphs.flatMap((p) => p.errors).filter((e) => e.category === 'verb tense');
  assert.equal(tense.length, 9);
  assert.equal(tense.filter((e) => e.cue_in_prompt === true).length, 6);
  assert.equal(tense.filter((e) => e.cue_in_prompt === false).length, 3);
  const others = HELDOUT.paragraphs.flatMap((p) => p.errors).filter((e) => e.category !== 'verb tense');
  assert.ok(others.every((e) => !('cue_in_prompt' in e)));
  assert.equal(HELDOUT.paragraphs.flatMap((p) => p.traps).length, 7);
  for (const p of HELDOUT.paragraphs) {
    // A trap is correct as written: it is in the original and it stays in the reference.
    for (const trap of p.traps) assert.ok(p.original.includes(trap) && p.reference.includes(trap), `${p.id} ${trap}`);
    if (p.errors.length === 0) assert.deepEqual(p.traps, [], p.id);
  }
  // Accepted alternatives and optional style edits added after the second review.
  const byId = Object.fromEntries(HELDOUT.paragraphs.map((p) => [p.id, p]));
  assert.deepEqual(byId.H09.errors[2].alternatives, [[['', 'be']]]);
  assert.deepEqual(byId.H04.errors[1].alternatives, [[['higher from', '']], [['higher from', 'above']]]);
  assert.deepEqual(byId.H01.optional, [['school books', 'schoolbooks']]);
  assert.ok(byId.H04.optional.some(([from, to]) => from === 'so that' && to === 'so'));
  assert.ok(byId.H08.optional.some(([from, to]) => from === 'a copy' && to === 'copies'));
});

test('the guard accepts every reference of both sets without dropping a fix', () => {
  for (const p of [...MAIN.paragraphs, ...HELDOUT.paragraphs]) {
    const result = guardCorrection(p.original, JSON.stringify({ corrected: p.reference }));
    assert.equal(result.action, 'ok', p.id);
    assert.equal(result.text, p.reference, p.id);
  }
});

test('the test page has the two old buttons, the retest button and both anonymisation buttons', () => {
  const html = read('../public/test/index.html');
  const page = read('../public/test/test-page.js');
  for (const id of ['run-sdk', 'run-direct', 'run-retest', 'run-pii', 'run-pii-v2']) {
    assert.ok(html.includes(`<button id="${id}">`), id);
    assert.ok(page.includes(`'${id}'`), id);
  }
  assert.match(html, /Run retest \(Nov 24\)/);
  // What each button does, with a stand-in model, is in tests/test-page.test.js.
});

test('the runner is still usable as a Console snippet: exports start a line, and nothing is imported', () => {
  // scripts/build_console_snippet.py removes "export " at the start of a line and pastes the rest into
  // one function, so every export has to be a plain declaration.
  const source = read('../public/test/runner.js');
  const exported = source.match(/^export .*$/gm);
  assert.ok(exported.length >= 12);
  for (const line of exported) assert.match(line, /^export (?:const|function|async function) [A-Za-z0-9_]+\b/, line);
  assert.equal(/^[ \t]+export\s|\bexport\s*\{|\bexport default\b/m.test(source), false);
  for (const name of ['runAnonymisationTest', 'sha256Hex', 'fetchSet', 'withSetInfo']) {
    assert.match(source, new RegExp(`^export (?:async )?function ${name}\\(`, 'm'), name);
  }
});
