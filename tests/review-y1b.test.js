// Second review round of Nov 19, 2026, lane Y1b: what may leave the device, and what a cloud answer may show.
// Stand-in models only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fake-dom.js';
import {
  maskSentence, anonymizeSlip, finalCheck, isOneSentence, sentenceWithFix,
} from '../public/js/anonymize.js';
import {
  answerProblem, buildExplanationPayload, checkPayloadText, defaultLanguage, requestExplanation, sendExplanation,
  AI_LABEL, CACHED_LABEL, REPEAT_WORDS,
} from '../public/js/explain.js';
import { CATEGORY_LIST } from '../public/js/categorize.js';
import { createMemoryCache } from '../public/js/store.js';
import { hintFor } from '../public/js/hints.js';
import { EXPLAIN_SYSTEM_INSTRUCTION } from '../public/js/config.js';
import { splitSentences, sentenceAround } from '../public/js/paragraphs.js';

const ANSWER = {
  explanation_id: 'Setelah "since" kamu perlu present perfect.',
  explanation_en: 'After "since" you need the present perfect.',
  contrast_id: 'Kata kerja bahasa Indonesia tidak berubah bentuk.',
  contrast_en: 'Indonesian verbs do not change form.',
  example_wrong: 'Since last month, she lives here.',
  example_right: 'Since last month, she has lived here.',
};
const SENTENCE = 'Since 2021, my friend dewi and I work at PT Sinar Laut in Makassar.';
const SENT = { sentence: 'Since [YEAR], my friend [NAME] and I <<work>> at [INSTITUTION] in [PLACE].', category: 'verb tense', fix: 'have worked' };
const reply = (text) => ({ response: { text: () => text, inferenceSource: 'stand-in' } });
const mask = (text) => maskSentence(text).text;

function slipIn(sentence, original, corrected, state = 'revealed') {
  const at = sentence.indexOf(original);
  return {
    id: 'p1-e1',
    start: at,
    end: at + original.length,
    original,
    corrected,
    category: 'verb tense',
    sentence: { text: sentence, start: 0, end: sentence.length },
    attempt: { state },
  };
}

// One request with stand-ins for the page, the two models, the consent dialog and the cache.
function setup({ entities = () => ['dewi'], answer = ANSWER } = {}) {
  const doc = installFakeDom();
  const events = [];
  const fb = {
    createEntityModel: () => ({
      async generateContent(prompt) {
        events.push(['device', prompt]);
        return reply(JSON.stringify({ entities: entities(prompt) }));
      },
    }),
    createExplanationModel: () => ({
      async generateContent(prompt) {
        events.push(['cloud', prompt]);
        return reply(JSON.stringify(answer));
      },
    }),
  };
  const context = {
    panel: doc.createElement('div'),
    language: 'id',
    ai: {},
    fb,
    cache: createMemoryCache(),
    recordCloudPayload: (feature, payload) => events.push(['record', feature, payload]),
    logInference: (entry) => events.push(['log', entry]),
    wait: async () => {},
    askConsent: async (request) => {
      events.push(['preview', request]);
      return { consented: true, sentence: request.payload.sentence };
    },
  };
  const kinds = () => events.map((event) => event[0]).filter((kind) => kind !== 'log');
  const count = (kind) => events.filter((event) => event[0] === kind).length;
  return { doc, events, context, kinds, count };
}

test('R3-06: a disguised email becomes [CONTACT], with the part in front of the sign', () => {
  assert.equal(mask('Write to budi.santoso(at)gmail.com for a reference.'), 'Write to [CONTACT] for a reference.');
  assert.equal(mask('my email is budi dot santoso at ugm dot ac dot id.'), 'my email is [CONTACT].');
  assert.equal(mask('You can find me as budi [at] gmail [dot] com today.'), 'You can find me as [CONTACT] today.');
  assert.equal(mask('Reach me at siti.nur.aini@student.ui.ac.id please.'), 'Reach me at [CONTACT] please.');
  assert.equal(finalCheck('write to budi(at)mail.com').ok, false);
  assert.equal(finalCheck('write to budi dot santoso at mail dot com').ok, false);
  // Ordinary uses of "at" and of brackets stay.
  const plain = 'I looked at him, and one point was missing (at the end).';
  assert.equal(mask(plain), plain);
});

test('R3-14: a time word or an imperative at the start of a sentence is not a name', () => {
  for (const word of ['Yesterday', 'Tomorrow', 'Tonight', 'Lately', 'Already', 'Write', 'Reach', 'Contact']) {
    const text = `${word} I met my teacher at the library.`;
    assert.equal(mask(text), text, word);
  }
  // A name right after such a word is still masked.
  assert.doesNotMatch(mask('Yesterday Budi helped me.'), /Budi/);
});

test('R3-13: a run of sentences is never offered as one sentence', () => {
  assert.equal(isOneSentence('i came home late.'), true);
  assert.equal(isOneSentence('i came home late. then i studied until midnight.'), false);
  assert.equal(isOneSentence('is it fair? i do not think so'), false);
  assert.equal(isOneSentence('So did I. then we left.'), false);
  assert.equal(isOneSentence('My supervisor, Dr. Sari, and B. J. Santoso came (e.g. on Monday).'), true);

  // paragraphs.js does not split before a lowercase letter, so the slip arrives with both sentences.
  const paragraph = 'i come home late yesterday. then i studied until midnight.';
  assert.equal(splitSentences(paragraph).length, 1);
  const at = paragraph.indexOf('come');
  const slip = {
    start: at, end: at + 4, original: 'come', corrected: 'came', category: 'verb tense', sentence: sentenceAround(paragraph, at, at + 4),
  };
  const result = anonymizeSlip(slip);
  assert.deepEqual([result.blocked, result.reason], [true, 'too-long']);
  assert.doesNotMatch(result.sentence, /<<|>>/);
  // The payload builder refuses such a text too, whoever calls it.
  assert.equal(checkPayloadText('i <<come>> home late. then i studied until midnight.').ok, false);
  assert.throws(() => buildExplanationPayload({ sentence: 'i <<come>> home late. then i studied.', category: 'verb tense' }), /more than one sentence/);
  // The first sentence alone is fine.
  const one = anonymizeSlip({ ...slip, sentence: { text: 'i come home late yesterday.', start: 0, end: 27 } });
  assert.deepEqual([one.blocked, one.sentence], [false, 'i <<come>> home late yesterday.']);
});

test('R3-23: a fix that will be sent is read by the on-device layer too', async () => {
  // The misspelt place is nothing the rules or the model know; the corrected one is a place name.
  const sentence = 'Last month I went to wonsobo with my class.';
  const slip = slipIn(sentence, 'wonsobo', 'wonosobo');
  assert.equal(sentenceWithFix(slip), 'Last month I went to wonosobo with my class.');
  assert.equal(sentenceWithFix({}), null);
  // The rules alone let the fix through; with the string from the on-device layer it is blocked.
  assert.equal(anonymizeSlip(slip, []).blocked, false);
  assert.equal(anonymizeSlip(slip, ['wonosobo']).reason, 'fix-personal');

  const entities = (prompt) => (prompt.includes('wonosobo') ? ['wonosobo'] : []);
  const seen = setup({ entities });
  const result = await requestExplanation(slip, seen.context);
  assert.deepEqual([result.source, result.reason], ['bundled', 'fix-personal']);
  assert.deepEqual(seen.kinds(), ['device', 'device']);
  const readings = seen.events.filter((event) => event[0] === 'device').map((event) => event[1]);
  assert.ok(readings[0].endsWith(`Sentence: ${sentence}`));
  assert.ok(readings[1].endsWith('Sentence: Last month I went to wonosobo with my class.'));
  assert.match(seen.context.panel.textContent, /The fix looks like a personal detail.*Nothing was sent\./);
  const logs = seen.events.filter((event) => event[0] === 'log').map((event) => event[1].note);
  assert.deepEqual(logs, ['', 'sentence with the fix']);

  // While the writer has not seen the fix it is not sent, so one reading is enough.
  const open = setup({ entities });
  assert.equal((await requestExplanation(slipIn(sentence, 'wonsobo', 'wonosobo', 'open'), open.context)).source, 'cloud');
  assert.deepEqual(open.kinds(), ['device', 'preview', 'record', 'cloud']);
  assert.equal(JSON.parse(open.events.find((event) => event[0] === 'cloud')[1]).fix, '');

  // When the second reading fails, the writer's own sentence is not offered.
  let calls = 0;
  const failing = setup({ entities: () => { calls += 1; if (calls === 2) throw new Error('model crashed'); return []; } });
  assert.equal((await requestExplanation(slip, failing.context)).reason, 'no-device-layer');
  assert.deepEqual(failing.kinds(), ['device', 'device']);
});

test('R3-11: an answer that repeats the sentence or gives away an unseen fix is not shown', async () => {
  assert.equal(REPEAT_WORDS, 6);
  assert.equal(answerProblem(ANSWER, SENT), null);
  // Six words in a row of the sentence, as sent or with the fix in place, in any field and any letter case.
  assert.equal(answerProblem({ ...ANSWER, explanation_en: 'Write: since [YEAR], my friend [NAME] and I have worked there.' }, SENT), 'answer-rewrite');
  assert.equal(answerProblem({ ...ANSWER, example_right: 'My friend [NAME] and I work at home.' }, SENT), 'answer-rewrite');
  assert.equal(answerProblem({ ...ANSWER, contrast_id: 'Tulis: I have worked at [INSTITUTION] in [PLACE].' }, SENT), 'answer-rewrite');
  // Five words in a row are a quotation, not a rewrite.
  assert.equal(answerProblem({ ...ANSWER, explanation_en: 'In "my friend [NAME] and I" the subject is plural.' }, SENT), null);

  // The writer has not seen the fix: the fix between its neighbouring words is refused in every field.
  const unseen = { ...SENT, fix: '' };
  const gaveAway = { ...ANSWER, explanation_id: 'Tulis "I have worked at" karena ada "since".' };
  assert.equal(answerProblem(gaveAway, unseen, 'have worked'), 'answer-fix');
  assert.equal(answerProblem(ANSWER, unseen, 'have worked'), null);
  // After the writer has seen the fix the same answer is fine.
  assert.equal(answerProblem(gaveAway, SENT), null);
  // A change of punctuation only cannot be told apart by words, so it is not judged.
  const comma = { sentence: 'However<<>> I stayed at home.', category: 'punctuation', fix: '' };
  assert.equal(answerProblem({ ...ANSWER, explanation_en: 'After "However" a comma is needed, as in "However I".' }, comma, ','), null);

  // In a request: the bundled hint is shown instead, the panel says that the sentence was sent, and the
  // answer is not saved.
  const rewrite = setup({ answer: { ...ANSWER, explanation_en: 'Since [YEAR], my friend [NAME] and I have worked at [INSTITUTION].' } });
  const slip = slipIn(SENTENCE, 'work', 'have worked');
  const result = await requestExplanation(slip, rewrite.context);
  assert.deepEqual([result.source, result.reason], ['bundled', 'answer-rewrite']);
  const shown = rewrite.context.panel.textContent;
  assert.match(shown, /repeated a long part of the sentence.*Bundled hint, not an AI answer\. The sentence you approved was sent to the cloud\./);
  assert.doesNotMatch(shown, /have worked at|Nothing was sent/);
  assert.equal(rewrite.events.filter((event) => event[0] === 'log').at(-1)[1].note, 'answer not shown: answer-rewrite');
  await requestExplanation(slip, rewrite.context);
  assert.equal(rewrite.count('preview'), 2);

  const early = setup({ answer: { ...ANSWER, explanation_id: 'Bentuk yang benar di sini: "I have worked at".' } });
  const openSlip = slipIn(SENTENCE, 'work', 'have worked', 'open');
  assert.equal((await requestExplanation(openSlip, early.context)).reason, 'answer-fix');
  assert.equal(JSON.parse(early.events.find((event) => event[0] === 'cloud')[1]).fix, '');
  assert.match(early.context.panel.textContent, /gave away the fix before you tried it/);
  assert.doesNotMatch(early.context.panel.textContent, /have worked/);
});

test('R3-22: one request at a time on the whole page', async () => {
  const { doc, context, count } = setup();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const waiting = { ...context, askConsent: async (request) => { await gate; return { consented: true, sentence: request.payload.sentence }; } };
  const slip = slipIn(SENTENCE, 'work', 'have worked');
  const running = requestExplanation(slip, waiting);

  // Another card, and the same card again: both are turned away, and no second dialog is asked for.
  const other = { ...context, panel: doc.createElement('div') };
  other.panel.hidden = true;
  assert.deepEqual(await requestExplanation(slip, other), { source: 'busy', category: 'verb tense' });
  assert.match(other.panel.textContent, /Another explanation is still in progress/);
  assert.equal(other.panel.hidden, false);
  assert.deepEqual(await requestExplanation(slip, waiting), { source: 'busy', category: 'verb tense' });
  assert.equal(count('preview'), 0);

  release();
  assert.equal((await running).source, 'cloud');
  assert.equal(count('cloud'), 1);
  // Free again afterwards.
  assert.equal((await requestExplanation(slip, other)).source, 'cache');
});

test('J8: the request carries the team note for the category, and the model is told to stay inside it', async () => {
  for (const category of CATEGORY_LIST) {
    const payload = buildExplanationPayload({ sentence: 'I <<go>> there.', category });
    assert.deepEqual(payload.note, { en: hintFor(category, 'en'), id: hintFor(category, 'id') }, category);
    assert.ok(payload.note.en.length > 20 && payload.note.id.length > 20, category);
  }
  const prompts = [];
  const model = { generateContent: async (prompt) => { prompts.push(prompt); return reply(JSON.stringify(ANSWER)); } };
  await sendExplanation({ ...SENT, note: { en: 'Indonesian has twelve tenses.', id: 'x' } }, { consented: true, model, recordCloudPayload: () => {} });
  assert.deepEqual(JSON.parse(prompts[0]).note, { en: hintFor('verb tense', 'en'), id: hintFor('verb tense', 'id') });
  for (const part of ['"note" is the grammar note the team wrote', 'only source of grammar facts', 'do not add a rule, a comparison or a claim', 'only when the note makes that comparison']) {
    assert.ok(EXPLAIN_SYSTEM_INSTRUCTION.includes(part), part);
  }
});

test('J6: both languages come from one cloud call, and the browser language picks the one shown first', async () => {
  for (const [language, expected] of [['id', 'id'], ['id-ID', 'id'], ['ID', 'id'], ['en-US', 'en'], ['ms-MY', 'en'], ['idx', 'en'], ['', 'en'], [undefined, 'en']]) {
    assert.equal(defaultLanguage({ language }), expected, String(language));
  }
  assert.equal(defaultLanguage(null), 'en');
  assert.equal(AI_LABEL, 'AI explanation, may be wrong');

  const { context, count } = setup();
  const { panel } = context;
  const slip = slipIn(SENTENCE, 'work', 'have worked');
  await requestExplanation(slip, context);
  assert.ok(panel.textContent.startsWith(`${AI_LABEL}.`));
  assert.ok(panel.textContent.includes(ANSWER.explanation_id) && panel.textContent.includes(ANSWER.contrast_id));
  assert.equal(panel.textContent.includes(ANSWER.explanation_en), false);

  // The button switches the language of the same answer. No request is made.
  await panel.button('Show in English').click();
  assert.ok(panel.textContent.includes(ANSWER.explanation_en) && panel.textContent.includes(ANSWER.contrast_en));
  assert.equal(panel.textContent.includes(ANSWER.explanation_id), false);
  await panel.button('Show in Indonesian').click();
  assert.ok(panel.textContent.includes(ANSWER.explanation_id));
  assert.equal(count('cloud'), 1);

  // The English button of the card asks for the same payload, so the saved answer is shown in English.
  assert.equal((await requestExplanation(slip, { ...context, language: 'en' })).source, 'cache');
  assert.ok(panel.textContent.startsWith(`${CACHED_LABEL}. ${AI_LABEL}.`));
  assert.ok(panel.textContent.includes(ANSWER.explanation_en));
  assert.equal(count('cloud'), 1);

  // Without a language from the page, the browser language decides.
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    for (const [language, field] of [['id-ID', 'explanation_id'], ['en-GB', 'explanation_en']]) {
      Object.defineProperty(globalThis, 'navigator', { value: { language }, configurable: true, writable: true });
      await requestExplanation(slip, { ...context, language: undefined });
      assert.ok(panel.textContent.includes(ANSWER[field]), language);
    }
  } finally {
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else delete globalThis.navigator;
  }
});
