// End-to-end runs of the page controller under node, with a stand-in DOM and stand-in models.
// The real Firebase module is not loaded here: controller.js gets it as a parameter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDom } from './helpers/fake-dom.js';
import {
  startApp, isQuotaError, sourceLabel, MAX_PARAGRAPH_WORDS,
} from '../public/js/controller.js';
import { createMemoryCache, createMemoryStore } from '../public/js/store.js';
import { countWords } from '../public/js/paragraphs.js';
import { SAMPLE_ESSAYS, STORED_SAMPLE_RESULTS } from '../public/js/sample-mode.js';

// The two bundled fictional essays double as "the writer's own essay" in these tests.
const VOLUNTEER = SAMPLE_ESSAYS['sample-volunteer'].text;
const ENGINEER = SAMPLE_ESSAYS['sample-engineer'].text;
const ESSAY = `${VOLUNTEER}\n\n${ENGINEER}\n`;
const FIXES = new Map([
  [VOLUNTEER, STORED_SAMPLE_RESULTS['sample-volunteer']],
  [ENGINEER, STORED_SAMPLE_RESULTS['sample-engineer']],
]);

const reply = (text, inferenceSource) => ({ response: { text: () => text, inferenceSource } });

// cloud: 'error' | 'quota' | 'unusable' | 'ok'. sampleSource: what the sample model reports as inferenceSource.
function fakeFirebase({
  verdict = () => 'wrong', cloud = 'error', sampleSource = 'in_cloud', onDeviceCall = null, onInit = null, explain = null,
} = {}) {
  const calls = {
    device: [], check: [], cloud: [], sampleOptions: [], sentBeforeCloud: null, entity: [], explain: [], sentBeforeExplain: null,
  };
  return {
    calls,
    ON_DEVICE_CREATE: {},
    initFirebase: async () => ({ ai: {} }),
    createCorrectionModel: (ai, options) => ({
      async initializeDeviceModel() {
        if (onInit) await onInit(options);
      },
      async generateContent(prompt) {
        calls.device.push(prompt);
        if (onDeviceCall) await onDeviceCall(calls.device.length);
        const paragraph = prompt.split('\n\n').at(-1);
        return reply(JSON.stringify({ corrected: FIXES.get(paragraph) ?? paragraph }), 'on_device');
      },
    }),
    createAttemptCheckModel: () => ({
      async generateContent(prompt) {
        calls.check.push(prompt);
        return reply(JSON.stringify(verdict(prompt)), 'on_device');
      },
    }),
    // Stand-in for firebase.js sampleModeFor. The real choice is tested in tests/firebase-modes.test.js.
    sampleModeFor: (status) => (status === 'available'
      ? { name: 'PREFER_ON_DEVICE', label: 'on-device first, cloud as fallback', preferOnDevice: true }
      : { name: 'ONLY_IN_CLOUD', label: 'cloud only', preferOnDevice: false }),
    createSampleCorrectionModel: (ai, options) => {
      calls.sampleOptions.push(options);
      return {
        async generateContent(prompt) {
          calls.sentBeforeCloud = document.getElementById('sent-list').children.length;
          calls.cloud.push(prompt);
          if (cloud === 'error') throw new Error('network down');
          if (cloud === 'quota') throw new Error('AI: Error fetching from the server: [429 ] Resource has been exhausted (e.g. check quota). (AI/fetch-error)');
          if (cloud === 'unusable') return reply('', sampleSource); // an empty answer, which the guard rejects
          return reply(JSON.stringify({ corrected: FIXES.get(prompt.split('\n\n').at(-1)) }), sampleSource);
        },
      };
    },
    // U1 stand-ins, only when a test asks for them: {entities, answer}.
    ...(explain ? {
      createEntityModel: () => ({
        async generateContent(prompt) {
          calls.entity.push(prompt);
          return reply(JSON.stringify({ entities: explain.entities ?? [] }), 'on_device');
        },
      }),
      createExplanationModel: () => ({
        async generateContent(prompt) {
          calls.sentBeforeExplain = document.getElementById('sent-list').children.length;
          calls.explain.push(prompt);
          if (explain.error) throw explain.error;
          return reply(JSON.stringify(explain.answer), 'in_cloud');
        },
      }),
    } : {}),
  };
}

function setup({ availability = 'available', ...options } = {}) {
  const doc = installFakeDom();
  if (availability === null) delete globalThis.LanguageModel;
  else globalThis.LanguageModel = { availability: async () => availability };
  const fb = options.fb ?? fakeFirebase(options);
  const store = createMemoryStore();
  return { doc, fb, store, $: (id) => doc.getElementById(id) };
}

const cardsOf = ($) => $('cards').children;
async function typeFix(card, text) {
  card.tag('input')[0].value = text;
  await card.tag('form')[0].fire('submit');
}
// Every prompt the stand-in models received, as one text. `except` leaves one list of calls out.
const allPrompts = (fb, except = null) => ['device', 'check', 'cloud', 'entity', 'explain']
  .filter((name) => name !== except).flatMap((name) => fb.calls[name]).join('\n');

test('every element id the scripts use is in index.html', () => {
  const html = readFileSync('public/index.html', 'utf8');
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
  for (const file of ['controller.js', 'panels.js', 'app.js', 'compare.js']) {
    const source = readFileSync(`public/js/${file}`, 'utf8');
    for (const match of source.matchAll(/(?:\$|say|getElementById)\('([a-z-]+)'/g)) {
      assert.ok(ids.has(match[1]), `${file} uses #${match[1]}, which is not in index.html`);
    }
  }
});

test('own essay: checked on the device, and nothing changes until the writer decides', async () => {
  const { $, fb, store } = setup({
    verdict: (prompt) => {
      if (prompt.includes("Learner's sentence: I tutored children")) return 'correct';
      return prompt.includes('experience made me') ? 'close' : 'wrong';
    },
  });
  await startApp(fb, { store });
  assert.equal($('model-chip').textContent, 'available');
  assert.match($('model-status').textContent, /The first check can take longer than the next ones\./);
  assert.equal($('check-status').textContent, '');
  assert.equal($('essay').disabled, false);
  assert.equal($('sample-banner').hidden, true);

  $('essay').value = ESSAY;
  await $('essay').fire('input');
  assert.equal($('word-count').textContent, `${countWords(ESSAY)} words`);
  await $('check').click();

  // Two paragraphs, two on-device calls, no cloud call, nothing listed as sent.
  assert.equal(fb.calls.device.length, 2);
  assert.ok(fb.calls.device[0].endsWith(`\n\n${VOLUNTEER}`));
  assert.equal(fb.calls.cloud.length, 0);
  assert.equal($('sent-list').children.length, 0);
  assert.equal($('log-list').children.length, 2);
  assert.match($('log-list').textContent, /correction · mode ONLY_ON_DEVICE · source on_device/);
  assert.equal($('review-source').textContent, 'Mode asked: on-device only. SDK reported: on_device.');
  assert.equal($('review-origin').textContent, 'Your essay');
  assert.equal($('review').hidden, false);

  const cards = cardsOf($);
  assert.equal(cards.length, 8);
  assert.equal($('result-text').textContent, ESSAY);
  assert.match($('counts').textContent, /Still open: 8/);
  assert.doesNotMatch($('marked-essay').textContent, /taught|makes/);
  // Review R2-21: each link in the essay says its number, category and state in words.
  assert.equal($('marked-essay').tag('a')[0].getAttribute('aria-label'), 'Slip 1, verb tense, open: have joined');

  // Slip 1: the writer types the same fix as the model. The fix was not shown before.
  assert.match(cards[0].textContent, /Slip 1 of 8.*Verb tense/);
  assert.equal(cards[0].button('Accept'), undefined);
  await typeFix(cards[0], ' joined ');
  assert.match(cards[0].textContent, /You fixed it/);
  assert.equal($('marked-essay').tag('a')[0].getAttribute('aria-label'), 'Slip 1, verb tense, fixed: have joined');
  assert.ok($('result-text').textContent.startsWith('Last year I joined a volunteer program'));
  assert.equal(fb.calls.check.length, 0);

  // Slip 2: other words, judged on the device from one sentence only. The writer's wording is used.
  assert.doesNotMatch(cards[1].textContent, /taught/);
  await typeFix(cards[1], 'tutored');
  assert.equal(fb.calls.check.length, 1);
  assert.ok(fb.calls.check[0].includes('Original sentence, with one grammar error: I teached children how to read'));
  assert.doesNotMatch(fb.calls.check[0], /volunteer program|civil engineering/);
  assert.match(cards[1].textContent, /You fixed it.*own wording/);
  assert.ok($('result-text').textContent.includes('I tutored children how to read'));

  // Slip 3: close, then wrong. Only after the second miss is the model's fix shown.
  await typeFix(cards[2], 'made');
  assert.match(cards[2].textContent, /Close\. Compare.*Hint: /);
  assert.doesNotMatch(cards[2].textContent, /makes/);
  await typeFix(cards[2], 'making');
  assert.match(cards[2].textContent, /Not yet, see the fix.*makes/);
  assert.ok($('result-text').textContent.includes('This experience make me'));
  await cards[2].button('Accept').click();
  assert.ok($('result-text').textContent.includes('This experience makes me'));

  // Slip 4: "Show the fix", then "Keep mine".
  await cards[3].button('Show the fix').click();
  await cards[3].button('Keep mine').click();
  assert.ok($('result-text').textContent.includes('every children'));
  assert.match($('counts').textContent, /Fixed by you: 2.*Accepted: 1.*Kept: 1.*Still open: 4/);
  assert.ok($('result-text').textContent.includes(`\n\n${ENGINEER}\n`));
  assert.equal($('log-list').children.length, 5);

  // The explanation button shows the bundled hint and sends nothing.
  await cards[4].button('Explain this in Indonesian').click();
  assert.match(cards[4].textContent, /Bundled hint, not an AI answer.*Kalau subjeknya he, she, it, atau satu benda/);
  await cards[4].button('Show in English').click();
  assert.match(cards[4].textContent, /With he, she, it or one thing, a present-tense verb takes -s/);
  assert.equal(fb.calls.cloud.length, 0);

  // Saving stores counts only.
  await $('save-draft').click();
  const saved = await store.list();
  assert.equal(saved.length, 1);
  assert.deepEqual(Object.keys(saved[0]).sort(), ['date', 'id', 'slips', 'words']);
  assert.equal(saved[0].slips.length, 8);
  assert.deepEqual(saved[0].slips[1], { category: 'verb form', decision: 'self_fixed', attempts: 0 });
  assert.deepEqual(saved[0].slips[2], { category: 'subject-verb agreement', decision: 'accepted', attempts: 2 });
  assert.doesNotMatch(JSON.stringify(saved), /volunteer|tutored|children|bridges/);
  assert.match($('save-status').textContent, /No essay text was stored/);
  assert.match($('patterns-body').textContent, /1 saved draft.*Next step\. /);
  await $('save-draft').click();
  assert.equal((await store.list()).length, 1);

  // Delete my history asks first.
  await $('delete-history').click();
  assert.equal($('delete-confirm').hidden, false);
  await $('delete-yes').click();
  assert.deepEqual(await store.list(), []);
  assert.match($('patterns-body').textContent, /No saved drafts yet/);
});

test('Cancel stops after the current paragraph and keeps what was checked', async () => {
  const context = setup();
  const { $ } = context;
  const fb = fakeFirebase({
    onDeviceCall: async (count) => {
      if (count === 1) await $('cancel').click();
    },
  });
  await startApp(fb, { store: context.store });
  $('essay').value = ESSAY;
  await $('check').click();
  assert.equal(fb.calls.device.length, 1);
  assert.equal(cardsOf($).length, 5);
  assert.match($('review-notes').textContent, /Checked 1 of 2 paragraphs before you cancelled/);
  assert.equal($('cancel').hidden, true);
  assert.equal($('result-text').textContent, ESSAY);
});

test('no on-device model: clear reason, own essay switched off, sample mode with a stored result', async () => {
  const { $, fb, store } = setup({ availability: null, cloud: 'error' });
  await startApp(fb, { store });
  assert.equal($('model-chip').textContent, 'unavailable');
  assert.match($('model-status').textContent, /does not offer the on-device model/);
  assert.equal($('device-help').hidden, false);
  assert.equal($('enable-link').hidden, false);
  assert.equal($('essay').disabled, true);
  assert.equal($('check').disabled, true);
  // Review R2-23: the reason is written next to the switched-off button.
  assert.equal($('check-status').textContent, 'The on-device model is not available on this computer. You can try a sample essay instead.');

  await $('try-sample').click();
  assert.equal($('sample-banner').hidden, false);
  assert.equal($('sample-picker').hidden, false);
  assert.equal($('essay').disabled, true);
  assert.equal($('check').textContent, 'Check this sample');
  assert.equal($('leave-sample').hidden, true);

  $('essay').value = 'My private essay about my family.';
  await $('check').click();
  // The cloud got the bundled sample and nothing else, and the payload was listed before the call.
  assert.equal(fb.calls.cloud.length, 1);
  assert.ok(fb.calls.cloud[0].endsWith(`\n\n${VOLUNTEER}`));
  assert.doesNotMatch(fb.calls.cloud[0], /private essay/);
  assert.equal(fb.calls.sentBeforeCloud, 1);
  assert.match($('sent-list').textContent, /sample correction.*"sampleId":"sample-volunteer"/);
  assert.doesNotMatch($('sent-list').textContent, /private essay/);
  assert.equal($('review-source').textContent, 'Stored example result');
  assert.equal($('review-origin').textContent, 'Fictional sample');
  assert.match($('log-list').textContent, /sample correction · mode ONLY_IN_CLOUD.*failed/);
  // Review R2-10: the request left and failed, so the note names the error and does not say "no model was called".
  assert.match($('review-notes').textContent, /The model request failed \(network down\), so this is a result stored with the app/);
  assert.doesNotMatch($('review-notes').textContent, /No model was called/);
  assert.deepEqual(fb.calls.sampleOptions.map((options) => options.deviceStatus), ['unavailable']);

  // Attempts without an on-device model: exact match only, and no model call for what was typed.
  const cards = cardsOf($);
  assert.equal(cards.length, 5);
  // The exact fix with a capital letter and a full stop is still the exact fix.
  await typeFix(cards[1], 'Taught.');
  assert.match(cards[1].textContent, /You fixed it/);
  assert.match($('result-text').textContent, /I taught children/);
  // "Change my decision" reopens a fix the writer made. Another wording cannot be judged on this computer,
  // so the suggested fix is shown next to it, nothing is called wrong, and the card says why.
  await cards[1].button('Change my decision').click();
  await typeFix(cards[1], 'tutored');
  assert.match(cards[1].textContent, /Compare with the suggested fix\. The on-device model is not available on this computer, so only an exact match can be recognised\. Your wording is not marked right or wrong\. What you typed is not sent anywhere\./);
  assert.doesNotMatch(cards[1].textContent, /Not yet/);
  // The status line for screen readers says the same.
  assert.match($('review-status').textContent, /^Slip 2\. Compare with the suggested fix\. The on-device model is not available.*What you typed is not sent anywhere\.$/);
  assert.doesNotMatch($('result-text').textContent, /I taught children/);
  await cards[1].button('Accept').click();
  assert.match(cards[1].textContent, /Accepted/);
  assert.match($('result-text').textContent, /I taught children/);
  // No model of any kind was called for the typed words: the only call is the sample correction from before.
  assert.equal(fb.calls.check.length, 0);
  assert.equal(fb.calls.device.length, 0);
  assert.equal(fb.calls.cloud.length, 1);
  assert.doesNotMatch(allPrompts(fb), /tutored/);
  assert.equal($('sent-list').children.length, 1);
  assert.doesNotMatch($('sent-list').textContent, /tutored/);
  assert.doesNotMatch($('log-list').textContent, /attempt check/);
  await $('save-draft').click();
  // Review R2-12: a saved sample check is marked and shown apart from the writer's own patterns.
  const saved = await store.list();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].sample, true);
  assert.match($('save-status').textContent, /No essay text was stored\. It is listed under "From sample essays"/);
  assert.match($('patterns-body').textContent, /No saved drafts of your own essay yet.*From sample essays.*1 saved check of a fictional sample essay/);
  assert.doesNotMatch($('patterns-body').textContent, /Next step|Slips per category/);
});

test('sample mode with a working cloud: labelled from the source the SDK reports', async () => {
  const { $, fb, store } = setup({ availability: null, cloud: 'ok' });
  await startApp(fb, { store });
  await $('go-sample').click();
  await $('sample-options').tag('input')[1].fire('change');
  assert.equal($('sample-preview').textContent, ENGINEER);
  await $('check').click();
  assert.ok(fb.calls.cloud[0].endsWith(`\n\n${ENGINEER}`));
  assert.equal($('review-source').textContent, 'Mode asked: cloud only. SDK reported: in_cloud.');
  assert.doesNotMatch($('sent-list').textContent, /may send|stayed on this device/);
  assert.equal(cardsOf($).length, 3);
  assert.equal($('result-text').textContent, ENGINEER);
  // J18: a second check of the same sample shows the same result without another request.
  await $('check').click();
  assert.equal(fb.calls.cloud.length, 1);
  assert.equal(cardsOf($).length, 3);
  assert.match($('review-notes').textContent, /unchanged since your last check in this visit.*no model was called/);
  assert.equal($('review-source').textContent, 'Mode asked: cloud only. SDK reported: in_cloud.');
});

test('Firebase not reachable: the page still starts and sample mode shows the stored result', async () => {
  const { $, fb, store } = setup({ fb: { loadError: new Error('offline') } });
  await startApp(fb, { store });
  assert.match($('env-firebase').textContent, /not connected/);
  assert.equal($('device-help').hidden, false);
  assert.equal($('check').disabled, true);
  await $('go-sample').click();
  await $('check').click();
  assert.equal($('review-source').textContent, 'Stored example result');
  assert.equal($('sent-list').children.length, 0);
  assert.equal(cardsOf($).length, 5);
  assert.match($('review-notes').textContent, /The cloud model is not connected.*No model was called\./);
});

test('downloadable model: prepared on a click, with the download share on the chip', async () => {
  const seen = [];
  const context = setup({ availability: 'downloadable' });
  const { $ } = context;
  const fb = fakeFirebase({
    onInit: async ({ onDownloadProgress }) => {
      onDownloadProgress(0.42);
      assert.match($('check-status').textContent, /^The on-device model is getting ready\./);
      seen.push($('model-chip').textContent, $('model-progress').hidden);
    },
  });
  await startApp(fb, { store: context.store });
  assert.equal($('model-chip').textContent, 'downloadable');
  assert.equal($('prepare-model').disabled, false);
  assert.equal($('check').disabled, true);
  assert.match($('check-status').textContent, /^Prepare the on-device model first/);
  await $('check').click();
  assert.equal(fb.calls.device.length, 0);

  await $('prepare-model').click();
  assert.deepEqual(seen, ['downloading 42%', false]);
  assert.equal($('model-chip').textContent, 'available');
  assert.equal($('check').disabled, false);
  assert.equal($('check-status').textContent, '');
  assert.equal($('prepare-model').disabled, true);
});

test('own essay: one anonymised sentence is sent only after the consent preview', async () => {
  const answer = {
    explanation_id: 'Dengan "last year" kamu perlu simple past.',
    explanation_en: 'With "last year" you need the simple past.',
    contrast_id: '',
    contrast_en: '',
    example_wrong: 'Yesterday I have seen it.',
    example_right: 'Yesterday I saw it.',
  };
  const { hintFor } = await import('../public/js/hints.js');
  const { $, fb, store } = setup({ explain: { entities: [], answer } });
  const previews = [];
  let consent = () => ({ consented: false });
  await startApp(fb, {
    store,
    explanationCache: createMemoryCache(),
    wait: async () => {},
    askConsent: async (request) => {
      previews.push(request);
      return consent(request);
    },
  });
  $('essay').value = ESSAY;
  await $('check').click();
  const card = cardsOf($)[0];
  const logged = $('log-list').children.length;

  // "Don't send": the sentence was anonymised on the device, and nothing is listed or sent.
  await card.button('Explain this in Indonesian').click();
  assert.equal(fb.calls.entity.length, 1);
  assert.ok(fb.calls.entity[0].endsWith('Sentence: Last year I have joined a volunteer program in my city.'));
  // The slip is still open, so the fix is not part of the payload.
  const payload = { sentence: 'Last year I <<have joined>> a volunteer program in my city.', category: 'verb tense', fix: '', note: { en: hintFor('verb tense', 'en'), id: hintFor('verb tense', 'id') } };
  assert.deepEqual(previews[0], { payload, deviceLayer: true, sampleMode: false });
  assert.equal(fb.calls.explain.length, 0);
  assert.equal($('sent-list').children.length, 0);
  assert.match(card.textContent, /You chose not to send this sentence\. Bundled hint, not an AI answer/);

  // "Send this sentence", this time with the English button.
  consent = (request) => ({ consented: true, sentence: request.payload.sentence });
  await card.button('Explain in English').click();
  assert.equal(previews.length, 2);
  assert.equal(fb.calls.sentBeforeExplain, 1); // listed under "Data sent to the cloud" before the request
  assert.deepEqual(JSON.parse(fb.calls.explain[0]), payload);
  assert.match($('sent-list').textContent, /explanation · \{"sentence":"Last year I <<have joined>>/);
  // The English button shows the English half of the one answer.
  assert.match(card.textContent, /AI explanation, may be wrong.*With "last year"/);
  assert.match($('log-list').textContent, /explanation · mode ONLY_IN_CLOUD · source in_cloud/);
  assert.match($('log-list').textContent, /anonymisation · mode ONLY_ON_DEVICE · source on_device/);
  assert.equal($('log-list').children.length, logged + 3);

  // The explanation changed nothing in the essay, and the sample cloud path was not used.
  assert.equal(fb.calls.cloud.length, 0);
  assert.equal($('result-text').textContent, ESSAY);
});

test('review R2-01: when the guard drops every change, the review says so and does not claim "no slips"', async () => {
  const fb = fakeFirebase();
  fb.createCorrectionModel = () => ({
    async initializeDeviceModel() {},
    async generateContent(prompt) {
      // A cut-off answer: the second half of the paragraph is missing.
      const paragraph = prompt.split('\n\n').at(-1);
      return reply(JSON.stringify({ corrected: paragraph.slice(0, Math.floor(paragraph.length / 2)) }), 'on_device');
    },
  });
  const { $, store } = setup({ fb });
  await startApp(fb, { store });
  $('essay').value = VOLUNTEER;
  await $('essay').fire('input');
  await $('check').click();
  assert.equal(cardsOf($).length, 0);
  assert.equal($('no-slips').hidden, true);
  assert.equal($('review-notes').hidden, false);
  assert.match($('review-notes').textContent, /Paragraph 1: \d+ changes? from the model broke the app's safety rules/);
  assert.equal($('result-text').textContent, VOLUNTEER);
});

test('review R2-01: an answer without changes shows the "no slips" line and no note', async () => {
  const fb = fakeFirebase();
  fb.createCorrectionModel = () => ({
    async initializeDeviceModel() {},
    generateContent: async (prompt) => reply(JSON.stringify({ corrected: prompt.split('\n\n').at(-1) }), 'on_device'),
  });
  const { $, store } = setup({ fb });
  await startApp(fb, { store });
  $('essay').value = VOLUNTEER;
  await $('essay').fire('input');
  await $('check').click();
  assert.equal($('no-slips').hidden, false);
  assert.equal($('review-notes').hidden, true);
});

test('review R2-03: "Check" is switched off while a typed fix is being checked on the device', async () => {
  const fb = fakeFirebase();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  fb.createAttemptCheckModel = () => ({
    async generateContent() {
      await gate;
      return reply('"correct"', 'on_device');
    },
  });
  const { $, store } = setup({ fb });
  await startApp(fb, { store });
  $('essay').value = ESSAY;
  await $('essay').fire('input');
  await $('check').click();
  const cards = cardsOf($);
  assert.equal($('check').disabled, false);
  const pending = typeFix(cards[0], 'some other wording');
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  assert.equal($('check').disabled, true);
  assert.match(cards[0].textContent, /Checking on this device/);
  // Review R2-20: the fix box is read-only, not disabled, and keeps keyboard focus while the device works.
  const box = cards[0].tag('input')[0];
  assert.equal(box.readOnly, true);
  assert.equal(box.disabled, false);
  assert.equal(box.value, 'some other wording');
  assert.equal(cards[0].getAttribute('aria-busy'), 'true');
  assert.equal(document.activeElement, box);
  release();
  await pending;
  assert.equal(cards[0].getAttribute('aria-busy'), 'false');
  assert.equal($('check').disabled, false);
  assert.match(cards[0].textContent, /You fixed it/);
});

// ---- Round 2, lane Y1a ---------------------------------------------------------------------------------

const sampleRun = async (options) => {
  const context = setup(options);
  await startApp(context.fb, { store: context.store });
  await context.$('go-sample').click();
  await context.$('check').click();
  return context;
};

test('J4: sample mode asks for on-device first when the model is on this computer', async () => {
  const { $, fb } = await sampleRun({ availability: 'available', cloud: 'ok', sampleSource: 'on_device' });
  assert.equal(fb.calls.sampleOptions.length, 1);
  assert.equal(fb.calls.sampleOptions[0].deviceStatus, 'available');
  // The payload is listed before the request, with the remark that the SDK may send it.
  assert.equal(fb.calls.sentBeforeCloud, 1);
  assert.match($('sent-list').textContent, /sample correction · fictional sample paragraph, the SDK may send it to the cloud · \{"sampleId":"sample-volunteer"/);
  // The SDK reported on_device, so the entry is marked and the label repeats what the SDK reported.
  assert.match($('sent-list').textContent, /Result: stayed on this device/);
  assert.match($('log-list').textContent, /sample correction · mode PREFER_ON_DEVICE · source on_device/);
  assert.equal($('review-source').textContent, 'Mode asked: on-device first, cloud as fallback. SDK reported: on_device.');
  assert.equal($('review-origin').textContent, 'Fictional sample');
  assert.equal(fb.calls.device.length, 0);
  assert.equal(cardsOf($).length, 5);
});

test('J4: the label comes from the reported source only, and the stored example stays as the last fallback', async () => {
  // The SDK fell back to the cloud.
  const cloud = await sampleRun({ availability: 'available', cloud: 'ok', sampleSource: 'in_cloud' });
  assert.doesNotMatch(cloud.$('sent-list').textContent, /stayed on this device/);
  assert.equal(cloud.$('review-source').textContent, 'Mode asked: on-device first, cloud as fallback. SDK reported: in_cloud.');
  // The SDK reported no source: the label does not guess one.
  const silent = await sampleRun({ availability: 'available', cloud: 'ok', sampleSource: null });
  assert.doesNotMatch(silent.$('sent-list').textContent, /stayed on this device/);
  assert.equal(silent.$('review-source').textContent, 'Mode asked: on-device first, cloud as fallback. SDK reported: nothing.');
  assert.match(silent.$('log-list').textContent, /mode PREFER_ON_DEVICE · source not reported/);
  // Both paths failed.
  const failed = await sampleRun({ availability: 'available', cloud: 'error' });
  assert.equal(failed.$('review-source').textContent, 'Stored example result');
  assert.match(failed.$('log-list').textContent, /sample correction · mode PREFER_ON_DEVICE.*failed/);
  assert.equal(cardsOf(failed.$).length, 5);
  // A model that can be downloaded but is not here yet: cloud only, so no download starts.
  const downloadable = await sampleRun({ availability: 'downloadable', cloud: 'ok' });
  assert.equal(downloadable.fb.calls.sampleOptions[0].deviceStatus, 'downloadable');
  assert.match(downloadable.$('log-list').textContent, /sample correction · mode ONLY_IN_CLOUD · source in_cloud/);
  assert.equal(sourceLabel('on-device only', undefined), 'Mode asked: on-device only. SDK reported: nothing.');
});

test('J11: a quota error in sample mode is named, and the stored example is shown', async () => {
  const { $ } = await sampleRun({ availability: null, cloud: 'quota' });
  assert.match($('check-status').textContent, /^Cloud quota reached\. Try again later\. Done\. 5 slips/);
  assert.match($('review-notes').textContent, /Cloud quota reached\. Try again later\. Shown below is a result stored with the app\./);
  assert.doesNotMatch($('review-notes').textContent, /No model was called/);
  assert.equal($('review-source').textContent, 'Stored example result');
  assert.equal(cardsOf($).length, 5);

  assert.equal(isQuotaError({ customErrorData: { status: 429 } }), true);
  assert.equal(isQuotaError({ status: 429 }), true);
  assert.equal(isQuotaError(new Error('RESOURCE_EXHAUSTED')), true);
  assert.equal(isQuotaError(new Error('network down')), false);
  assert.equal(isQuotaError({ customErrorData: { status: 503 }, message: 'The service is unavailable' }), false);
  assert.equal(isQuotaError(null), false);
});

test('J11: a quota error is named in the explanation panel, and another error is not called a quota error', async () => {
  const consent = async (request) => ({ consented: true, sentence: request.payload.sentence });
  for (const [error, named] of [[new Error('[429 ] Resource has been exhausted (e.g. check quota).'), true], [new Error('network down'), false]]) {
    const { $, fb, store } = setup({ explain: { entities: [], error } });
    await startApp(fb, {
      store, explanationCache: createMemoryCache(), wait: async () => {}, askConsent: consent,
    });
    $('essay').value = VOLUNTEER;
    await $('check').click();
    const card = cardsOf($)[0];
    await card.button('Explain in English').click();
    assert.equal(fb.calls.explain.length, named ? 2 : 1); // explain.js tries a quota error once more
    assert.equal(/Cloud quota reached\. Try again later\./.test(card.textContent), named);
    assert.match(card.textContent, /Bundled hint, not an AI answer/);
  }
});

test('review R2-10: an unusable cloud answer is not described as "no model was called"', async () => {
  const { $ } = await sampleRun({ availability: null, cloud: 'unusable' });
  assert.equal($('review-source').textContent, 'Stored example result');
  assert.match($('review-notes').textContent, /The model's answer was not usable, so this is a result stored with the app\./);
  assert.doesNotMatch($('review-notes').textContent, /No model was called|request failed/);
  assert.equal($('sent-list').children.length, 1);
});

test('review R2-13: the mode cannot change while a check runs', async () => {
  const context = setup();
  const { $ } = context;
  const seen = [];
  const fb = fakeFirebase({
    onDeviceCall: async () => {
      seen.push(...['go-own', 'go-sample', 'try-sample', 'leave-sample'].map((id) => $(id).disabled));
      seen.push($('sample-options').tag('input').every((radio) => radio.disabled));
      await $('go-sample').click();
    },
  });
  await startApp(fb, { store: context.store });
  $('essay').value = VOLUNTEER;
  await $('check').click();
  assert.deepEqual(seen, [true, true, true, true, true]);
  assert.equal($('sample-banner').hidden, true);
  assert.equal($('go-sample').disabled, false);
  assert.equal($('sample-options').tag('input').some((radio) => radio.disabled), false);
  assert.equal($('review-origin').textContent, 'Your essay');
});

test('review R2-19: a link to an optional suggestion opens its section and focuses the card', async () => {
  const fb = fakeFirebase();
  fb.createCorrectionModel = () => ({
    async initializeDeviceModel() {},
    generateContent: async () => reply(JSON.stringify({ corrected: 'After that I went home.' }), 'on_device'),
  });
  const { $, doc, store } = setup({ fb });
  await startApp(fb, { store });
  $('essay').value = 'After, that I went home.';
  await $('check').click();
  assert.equal($('optional').hidden, false);
  assert.notEqual($('optional').open, true);
  const link = $('marked-essay').tag('a').find((a) => a.className.includes('slip-optional'));
  assert.ok(link, 'the optional suggestion has a link in the essay');
  assert.equal(link.getAttribute('aria-label'), 'Suggestion 1, punctuation, optional, open: ,');
  await link.click();
  assert.equal($('optional').open, true);
  assert.equal(doc.activeElement, $('optional-cards').children[0]);
});

test('review R2-23: a partial check says that the model stopped with an error', async () => {
  const context = setup();
  const { $ } = context;
  const fb = fakeFirebase({
    onDeviceCall: async (count) => {
      if (count === 2) throw new Error('session lost');
    },
  });
  await startApp(fb, { store: context.store });
  $('essay').value = ESSAY;
  await $('check').click();
  assert.equal(cardsOf($).length, 5);
  assert.match($('review-notes').textContent, /Checked 1 of 2 paragraphs before the on-device model stopped with an error \(session lost\)\. The rest is unchanged\./);
});

test('J18: unchanged paragraphs keep their result, and a paragraph over the limit is not sent', async () => {
  const { $, fb, store } = setup();
  await startApp(fb, { store });
  $('essay').value = ESSAY;
  await $('check').click();
  assert.equal(fb.calls.device.length, 2);
  assert.doesNotMatch($('review-notes').textContent, /unchanged since/);
  const first = cardsOf($).map((card) => card.textContent);
  await $('check').click();
  assert.equal(fb.calls.device.length, 2);
  assert.deepEqual(cardsOf($).map((card) => card.textContent), first);
  assert.match($('review-notes').textContent, /2 paragraphs were unchanged since your last check in this visit.*no model was called for them/);
  assert.equal($('review-source').textContent, 'Mode asked: on-device only. SDK reported: on_device.');

  // Only the paragraph that changed is sent to the model again.
  $('essay').value = `${VOLUNTEER}\n\nI has two cat.\n`;
  await $('check').click();
  assert.equal(fb.calls.device.length, 3);
  assert.ok(fb.calls.device[2].endsWith('\n\nI has two cat.'));
  assert.match($('review-notes').textContent, /1 paragraph was unchanged/);

  // Over the limit: a clear note, no model call for that paragraph, and no "no slips" line.
  const long = Array.from({ length: MAX_PARAGRAPH_WORDS + 1 }, () => 'word').join(' ');
  const tooLong = new RegExp(`Paragraph 1 has ${MAX_PARAGRAPH_WORDS + 1} words\\. This app checks paragraphs of up to ${MAX_PARAGRAPH_WORDS} words, so it was not checked\\.`);
  $('essay').value = `${long}\n\n${ENGINEER}`;
  await $('check').click();
  assert.equal(fb.calls.device.length, 3);
  assert.match($('review-notes').textContent, tooLong);
  assert.match($('review-notes').textContent, /Checked 1 of 2 paragraphs\. The rest is unchanged\./);
  assert.equal($('no-slips').hidden, true);
  $('essay').value = long;
  await $('check').click();
  assert.equal(fb.calls.device.length, 3);
  assert.match($('check-status').textContent, tooLong);

  // "Delete my history" also clears the results kept for this visit.
  await $('delete-history').click();
  await $('delete-yes').click();
  $('essay').value = ESSAY;
  await $('check').click();
  assert.equal(fb.calls.device.length, 5);
});

// ---- 20 Nov: attempt-first (U2) in sample mode ---------------------------------------------------------

test('U2 in sample mode: another wording is judged by the on-device model, and nothing typed is sent', async () => {
  const fb = fakeFirebase({
    cloud: 'ok',
    sampleSource: 'on_device',
    verdict: (prompt) => {
      if (prompt.includes("Learner's sentence: I tutored children")) return 'correct';
      return prompt.includes("Learner's sentence: Last year I have join a volunteer") ? 'close' : 'wrong';
    },
  });
  // The page makes the judge once, from the ai object alone: it cannot pass a mode.
  const made = [];
  const makeJudge = fb.createAttemptCheckModel;
  fb.createAttemptCheckModel = (...args) => {
    made.push(args);
    return makeJudge(...args);
  };
  const { $ } = await sampleRun({ availability: 'available', fb });
  assert.equal($('review-origin').textContent, 'Fictional sample');
  assert.equal(made.length, 1);
  assert.equal(made[0].length, 1);
  const cards = cardsOf($);
  assert.equal(cards.length, 5);

  // Slip 2: other words than the suggested fix. The on-device model gets one sentence and calls it correct.
  await typeFix(cards[1], 'tutored');
  assert.equal(fb.calls.check.length, 1);
  assert.ok(fb.calls.check[0].includes('Original sentence, with one grammar error: I teached children how to read'));
  assert.ok(fb.calls.check[0].includes("Learner's sentence: I tutored children how to read"));
  assert.doesNotMatch(fb.calls.check[0], /volunteer program/);
  assert.match(cards[1].textContent, /You fixed it.*own wording/);
  assert.doesNotMatch(cards[1].textContent, /only an exact match|could not be checked/);
  assert.ok($('result-text').textContent.includes('I tutored children how to read'));

  // Slip 1: close, then wrong. The suggested fix stays hidden until the second miss, as in an own essay.
  await typeFix(cards[0], 'have join');
  assert.match(cards[0].textContent, /Close\. Compare.*Hint: /);
  assert.equal(cards[0].button('Accept'), undefined);
  await typeFix(cards[0], 'joining');
  assert.match(cards[0].textContent, /Not yet, see the fix/);
  assert.notEqual(cards[0].button('Accept'), undefined);
  assert.equal(fb.calls.check.length, 3);

  // Each check is logged with the mode of the judge. The page's own log shows one entry per call.
  assert.match($('log-list').textContent, /attempt check · mode ONLY_ON_DEVICE · source on_device/);
  assert.equal($('log-list').children.length, 4);

  // Nothing typed went anywhere else: the sample model was called once, before any typing, and the
  // "Data sent to the cloud" panel still lists that one fictional paragraph.
  assert.equal(fb.calls.cloud.length, 1);
  assert.equal(fb.calls.device.length, 0);
  assert.doesNotMatch(allPrompts(fb, 'check'), /tutored|have join\b|joining/);
  assert.equal($('sent-list').children.length, 1);
  assert.doesNotMatch($('sent-list').textContent, /tutored|have join\b|joining/);
});

test('U2 without a ready on-device model: no model is called for typed words, and the card says why', async () => {
  // A model that could be downloaded but is not on this computer yet. Typing a fix must not start a download.
  const { $, fb } = await sampleRun({ availability: 'downloadable', cloud: 'ok', verdict: () => 'correct' });
  const cards = cardsOf($);
  await typeFix(cards[1], 'tutored');
  assert.match(cards[1].textContent, /Compare with the suggested fix\. The on-device model is not ready on this computer, so only an exact match can be recognised\. Your wording is not marked right or wrong\. What you typed is not sent anywhere\./);
  assert.doesNotMatch(cards[1].textContent, /You fixed it|Not yet/);
  assert.notEqual(cards[1].button('Accept'), undefined);
  assert.equal(fb.calls.check.length, 0);
  assert.equal(fb.calls.cloud.length, 1);
  assert.doesNotMatch(allPrompts(fb), /tutored/);
  assert.equal($('sent-list').children.length, 1);
  assert.doesNotMatch($('sent-list').textContent, /tutored/);
  assert.doesNotMatch($('log-list').textContent, /attempt check/);
  assert.equal($('model-chip').textContent, 'downloadable');
  // The exact fix is still recognised by plain code.
  await typeFix(cards[2], 'makes');
  assert.match(cards[2].textContent, /You fixed it/);
  assert.equal(fb.calls.check.length, 0);

  // Firebase AI Logic did not start: there is no model object at all, and the card names that reason.
  const offline = setup({ fb: { loadError: new Error('offline') } });
  await startApp(offline.fb, { store: offline.store });
  await offline.$('go-sample').click();
  await offline.$('check').click();
  const card = cardsOf(offline.$)[1];
  await typeFix(card, 'tutored');
  assert.match(card.textContent, /Compare with the suggested fix\. Firebase AI Logic is not connected, so this page cannot call the on-device model and only an exact match can be recognised\. Your wording is not marked right or wrong\. What you typed is not sent anywhere\./);
  assert.equal(offline.$('sent-list').children.length, 0);
  assert.equal(offline.$('log-list').children.length, 0);
});

test('U2: an on-device check that fails is named as a failed check, in sample mode too', async () => {
  const fb = fakeFirebase({ cloud: 'ok', sampleSource: 'on_device' });
  fb.createAttemptCheckModel = () => ({
    async generateContent(prompt) {
      fb.calls.check.push(prompt);
      throw new Error('session lost');
    },
  });
  const { $ } = await sampleRun({ availability: 'available', fb });
  const cards = cardsOf($);
  await typeFix(cards[1], 'tutored');
  assert.match(cards[1].textContent, /Compare with the suggested fix\. The on-device model could not check your wording this time\. Your wording is not marked right or wrong\. What you typed is not sent anywhere\./);
  // The model is there, so the card does not say that it is missing.
  assert.doesNotMatch(cards[1].textContent, /not available on this computer|not ready|only an exact match|Not yet/);
  assert.match($('log-list').textContent, /attempt check · mode ONLY_ON_DEVICE · source not reported · \d+ ms · failed · session lost/);
  assert.equal($('check').disabled, false);
  // The next slip is sent to the on-device model again: one failed call does not switch the judge off.
  await typeFix(cards[2], 'made');
  assert.equal(fb.calls.check.length, 2);
  assert.equal(fb.calls.cloud.length, 1);
  assert.equal($('sent-list').children.length, 1);
  assert.doesNotMatch(allPrompts(fb, 'check'), /tutored/);
});

test('U2: typed words reach a model in one place only, the on-device attempt check', () => {
  const source = readFileSync('public/js/controller.js', 'utf8');
  assert.deepEqual(source.match(/\S*generateContent\(attemptCheckPrompt\([^)]*\)\)/g), ['state.models.attemptCheck.generateContent(attemptCheckPrompt(slip, typed))']);
  assert.equal(source.match(/attemptCheckPrompt\(/g).length, 1);
  assert.equal(source.match(/createAttemptCheckModel\(/g).length, 1);
  // Sample mode is not a reason to skip the judge any more.
  assert.doesNotMatch(source, /state\.review\.sample \|\|/);
});
