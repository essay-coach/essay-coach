// Fixed on-device correction test (internal test, Nov 21, 2026) and the retest of Nov 24, 2026.
// Runs test paragraphs with the correction prompts, several times, and saves the raw outputs as JSON.
// Scoring happens later from the answer key (scripts/score_test.py), so this file only collects data.
// It also holds the loop of the anonymisation test and the helpers that stamp a result file with the
// set file, its hash and the app version (see the end of the file).
// This file has no imports, so scripts/build_console_snippet.py can turn it into a DevTools Console snippet
// for the fallback path that does not need Firebase. tests/retest.test.js checks that the prompt texts
// below are the same as in js/config.js.

export const PROMPT_V1 = 'Correct the grammar of the following paragraph. Return only the corrected paragraph.';
export const PROMPT_V2 = [
  'Fix only grammar, spelling, and punctuation errors in the paragraph below.',
  'Make the smallest change for each error.',
  'Do not rephrase, reorder, or replace words that are already correct.',
  "Keep the writer's spelling (British or American).",
  'If the paragraph has no errors, return it unchanged.',
  'Return JSON: {"corrected": "<the paragraph>"}',
].join('\n');
export const PROMPT_V3 = [
  'Fix only grammar, spelling, and punctuation errors in the paragraph below.',
  'Make the smallest change for each error.',
  'Do not rephrase, reorder, or replace words that are already correct.',
  "Keep the writer's spelling (British or American).",
  'Check every verb against the time words in its sentence (such as "since", "last year", "in 2025", "yesterday", "when I was") and fix the tense when they do not match.',
  'If the paragraph has no errors, return it unchanged.',
  'Return JSON: {"corrected": "<the paragraph>"}',
].join('\n');

// One entry per prompt version: { version, text, json }. json = the prompt asks for a JSON answer.
export const TEST_PROMPTS = {
  v1: { version: 'v1', text: PROMPT_V1, json: false },
  v2: { version: 'v2', text: PROMPT_V2, json: true },
  v3: { version: 'v3', text: PROMPT_V3, json: true },
};

export const CORRECTED_SCHEMA = {
  type: 'object',
  properties: { corrected: { type: 'string' } },
  required: ['corrected'],
  additionalProperties: false,
};

const ENGLISH = [{ type: 'text', languages: ['en'] }];

// Reads the corrected paragraph from a model answer. Prompts v2 and v3 answer in JSON.
export function readCorrected(raw, json) {
  const text = String(raw ?? '').trim();
  if (!json) return text;
  try {
    return String(JSON.parse(text).corrected ?? '').trim();
  } catch {
    return text;
  }
}

// Corrector that calls Chrome's Prompt API directly (fallback path, no Firebase).
export async function directPromptApiCorrector() {
  if (!('LanguageModel' in self)) throw new Error('LanguageModel is not available in this browser.');
  const availability = await LanguageModel.availability({ expectedInputs: ENGLISH, expectedOutputs: ENGLISH });
  if (availability !== 'available') throw new Error(`On-device model is "${availability}", not "available".`);
  const base = await LanguageModel.create({ expectedInputs: ENGLISH, expectedOutputs: ENGLISH });
  return {
    path: 'prompt-api-direct',
    availability,
    async correct(promptText, json) {
      // A fresh copy of the session for every call, so earlier paragraphs do not influence the next one.
      const session = typeof base.clone === 'function'
        ? await base.clone()
        : await LanguageModel.create({ expectedInputs: ENGLISH, expectedOutputs: ENGLISH });
      try {
        const raw = await session.prompt(promptText, json ? { responseConstraint: CORRECTED_SCHEMA } : undefined);
        return { raw, source: 'on_device' };
      } finally {
        session.destroy?.();
      }
    },
  };
}

// Options: runs, prompts = [{ version, text, json }] (default: v1 and v2), dataset (label written to every
// row, used by the retest), onProgress(done, total, row).
export async function runCorrectionTest(paragraphs, corrector, {
  runs = 3,
  prompts = [TEST_PROMPTS.v1, TEST_PROMPTS.v2],
  dataset = null,
  onProgress = () => {},
} = {}) {
  const total = paragraphs.length * prompts.length * runs;
  const results = [];
  let done = 0;
  for (let run = 1; run <= runs; run += 1) {
    for (const prompt of prompts) {
      for (const p of paragraphs) {
        const started = performance.now();
        const row = { id: p.id, prompt: prompt.version, run };
        if (dataset) row.dataset = dataset;
        try {
          const { raw, source } = await corrector.correct(`${prompt.text}\n\n${p.original}`, prompt.json);
          row.raw = raw;
          row.corrected = readCorrected(raw, prompt.json);
          row.source = source ?? null;
        } catch (error) {
          row.error = String(error?.message ?? error);
        }
        row.ms = Math.round(performance.now() - started);
        results.push(row);
        done += 1;
        onProgress(done, total, row);
      }
    }
  }
  return {
    test: 'on-device-correction',
    path: corrector.path,
    availability: corrector.availability ?? null,
    finishedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    brands: navigator.userAgentData?.brands ?? null,
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    deviceMemoryGB: navigator.deviceMemory ?? null,
    runs,
    prompts: prompts.map((prompt) => prompt.version),
    results,
  };
}

// Retest of Nov 24, 2026: the held-out paragraphs with prompts v2 and v3, then the main set with prompt v3.
// With 10 held-out and 25 main paragraphs and 3 runs this makes 60 + 75 = 135 calls.
// Returns one result object. Every row carries dataset: 'heldout' | 'main'.
export async function runRetest(heldout, main, corrector, { runs = 3, onProgress = () => {} } = {}) {
  const plan = [
    { dataset: 'heldout', paragraphs: heldout, prompts: [TEST_PROMPTS.v2, TEST_PROMPTS.v3] },
    { dataset: 'main', paragraphs: main, prompts: [TEST_PROMPTS.v3] },
  ];
  const total = plan.reduce((sum, part) => sum + part.paragraphs.length * part.prompts.length * runs, 0);
  const results = [];
  let last = null;
  for (const part of plan) {
    const offset = results.length;
    last = await runCorrectionTest(part.paragraphs, corrector, {
      runs,
      prompts: part.prompts,
      dataset: part.dataset,
      onProgress: (done, _partTotal, row) => onProgress(offset + done, total, row),
    });
    results.push(...last.results);
  }
  return {
    ...last,
    test: 'on-device-correction-retest',
    prompts: Object.fromEntries(plan.map((part) => [part.dataset, part.prompts.map((prompt) => prompt.version)])),
    results,
  };
}

// Anonymisation test (claim K16): every sentence goes through the rule-based layer and the on-device
// layer of js/anonymize.js. This file has no imports, so the caller passes those functions in:
// findEntities(text, onSource) resolves to the strings the on-device model found, maskSentence(text,
// strings) returns {text, spans}, leakedEntities(output, entities) returns the labelled details still readable.
// The result lists {id, output, masked, leaked, layer, source, found, ms} per sentence; scripts/score_pii.py
// scores it. masked = the parts of the sentence that were replaced by a tag, in the order of the tags.
export async function runAnonymisationTest(sentences, {
  findEntities, maskSentence, leakedEntities, onProgress = () => {},
}) {
  const startedAt = new Date().toISOString();
  const rows = [];
  for (const sentence of sentences) {
    const started = performance.now();
    const row = { id: sentence.id, output: '', masked: [], leaked: [], layer: 'code+device', source: null, found: [] };
    try {
      row.found = await findEntities(sentence.text, (source) => { row.source = source; });
    } catch (error) {
      // The row is then scored with the rule-based layer alone, and says so.
      row.layer = 'code-only';
      row.error = String(error?.message ?? error);
    }
    const result = maskSentence(sentence.text, row.found);
    row.output = result.text;
    row.masked = (result.spans ?? []).map((span) => sentence.text.slice(span.start, span.end));
    row.leaked = leakedEntities(row.output, sentence.entities).map((entity) => entity.text);
    row.ms = Math.round(performance.now() - started);
    rows.push(row);
    onProgress(rows.length, sentences.length, row);
  }
  return {
    test: 'anonymisation', path: 'firebase-sdk-only-on-device', startedAt, finishedAt: new Date().toISOString(), rows,
  };
}

// SHA-256 of an ArrayBuffer or a typed array, as 64 lowercase hex characters.
export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Downloads one set file that sits next to the test page. Returns { file, sha256, data }: the file name,
// the SHA-256 of the bytes that arrived, and the parsed JSON. The hash goes into the result file, so the
// scoring script can tell whether the page ran the same set as the answer key it scores against.
export async function fetchSet(file) {
  const response = await fetch(`./${file}`);
  if (!response.ok) throw new Error(`Could not load ${file} (HTTP ${response.status}).`);
  const raw = await response.arrayBuffer();
  return { file, sha256: await sha256Hex(raw), data: JSON.parse(new TextDecoder().decode(raw)) };
}

// Puts the set file, its hash and the app version at the top of a result object, right after `test` and
// `path`. The retest reads two set files, so there setFile and setSha256 are objects: { heldout, main }.
export function withSetInfo(data, { setFile, setSha256, appVersion }) {
  const { test, path, ...rest } = data;
  return {
    test, path, setFile, setSha256, appVersion, ...rest,
  };
}

export function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
}
