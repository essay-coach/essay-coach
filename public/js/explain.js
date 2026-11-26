// "Explain this slip" (U1). One sentence is anonymised on the device, shown to the writer, and sent to
// the cloud only after the writer taps "Send this sentence" in the consent dialog.
//
// Flow of one request: anonymising on this device -> preview (consent dialog) -> sending -> answer check
// -> shown, or the bundled hint when the slip is blocked, the writer says no, the cloud call fails or the
// answer fails the check. Consent is asked for every request and is never stored. One request runs at a
// time on the whole page.
//
// One cloud call returns the explanation in Indonesian and in English. The button under the answer
// switches between them without a new request.
import { h } from './dom.js';
import { hintFor } from './hints.js';
import { CATEGORY_LIST, CATEGORY_LABELS } from './categorize.js';
import {
  anonymizeSlip, finalCheck, findEntitiesOnDevice, isOneSentence, sentenceWithFix, MAX_SENTENCE_CHARS,
} from './anonymize.js';
import { openExplanationCache } from './store.js';

export const CONSENT_TITLE = 'Send this one sentence to the cloud?';
export const CONSENT_NOTICE = "Only what you see here, plus a fixed instruction written by the team, is sent to Google's Gemini API through Firebase AI Logic. "
  + 'This project uses the free tier: Google may use what is sent to improve its products, and human reviewers may read it. '
  + 'Do not send personal details.';
// Read in the Firebase console on Nov 20, 2026: AI monitoring is switched on for this project and its
// sampling rate is 100%, so every request is stored (claim K28). While monitoring is on, the text must say
// that the team can read what is sent (writing rule K32).
// Change this sentence in the same commit as any change to that setting or to the sampling rate.
// Wording chosen by the team on Nov 20, 2026: the point the writer needs comes first.
export const MONITORING_NOTICE = 'The app team can also read what you send. Firebase AI monitoring is on for this project and stores requests and answers in the project logs.';
export const CACHED_LABEL = 'From your saved explanations';
// Shown above every explanation that came from the cloud model.
export const AI_LABEL = 'AI explanation, may be wrong';
export const RETRY_DELAY_MS = 2000;
// An answer that repeats this many words in a row of the sentence is treated as a rewrite and not shown.
export const REPEAT_WORDS = 6;
const MAX_FIX_CHARS = 80;
const LANGUAGES = { id: 'Indonesian', en: 'English' };
const ANSWER_FIELDS = ['explanation_id', 'explanation_en', 'contrast_id', 'contrast_en', 'example_wrong', 'example_right'];

const BLOCKED_REASONS = {
  'slip-personal': 'The highlighted words look like a personal detail, so this sentence is not offered for sending.',
  'fix-personal': 'The fix looks like a personal detail, so this sentence is not offered for sending.',
  'too-long': `This is more than one sentence, or longer than ${MAX_SENTENCE_CHARS} characters, so it is not offered for sending.`,
  'final-check': 'This sentence still looks personal after anonymising, so it is not offered for sending.',
  range: 'The slip could not be located in its sentence.',
};
const ANSWER_REASONS = {
  'answer-rewrite': 'The cloud answer repeated a long part of the sentence instead of explaining the slip, so it is not shown.',
  'answer-fix': 'The cloud answer gave away the fix before you tried it, so it is not shown.',
};

// Indonesian for a browser set to Indonesian ("id", "id-ID"), English for every other language.
export function defaultLanguage(nav = globalThis.navigator) {
  return /^id(?:-|$)/i.test(String(nav?.language ?? '')) ? 'id' : 'en';
}

// ---- Payload ---------------------------------------------------------------------------------------

// Letters and digits of any script, so a name typed in Cyrillic, Arabic or Chinese also counts as added text.
const PAYLOAD_WORD_RE = /\[(?:NAME|INSTITUTION|PLACE|NUMBER|YEAR|CONTACT)\]|[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;

// True when `edited` only removes words of `original` or puts a tag in their place: the words that are
// left must appear in `original` in the same order. Punctuation is not compared.
function onlyRemovesOrTags(edited, original) {
  const words = (text) => (text.match(PAYLOAD_WORD_RE) ?? []).filter((token) => !token.startsWith('['));
  const allowed = words(original);
  let at = 0;
  for (const word of words(edited)) {
    while (at < allowed.length && allowed[at] !== word) at += 1;
    if (at === allowed.length) return false;
    at += 1;
  }
  return true;
}

// Checks the sentence the writer sees in the preview (and may have edited). Returns {ok, message}.
// fix: the suggested fix that would be sent with it, or '' when the writer has not seen the fix yet.
// original: the anonymised sentence the preview started from. When it is given, the writer may remove
// words or replace them with a tag, but new words are refused, so the payload stays one masked sentence.
export function checkPayloadText(sentence, fix = '', original = null) {
  const text = String(sentence ?? '').replace(/\s+/g, ' ').trim();
  if (text === '') return { ok: false, message: 'The sentence is empty.' };
  if (text.length > MAX_SENTENCE_CHARS) return { ok: false, message: `Keep it to one sentence of at most ${MAX_SENTENCE_CHARS} characters.` };
  if (!/^[^<>]*<<[^<>]*>>[^<>]*$/.test(text)) {
    return { ok: false, message: 'Keep the <<marked>> words in place, so the explanation is about the right words.' };
  }
  const withFix = fix ? text.replace(/<<[^<>]*>>/, () => fix) : text;
  const problem = [...finalCheck(text).problems, ...finalCheck(withFix).problems][0];
  if (problem) {
    return { ok: false, message: `This part looks personal: "${problem.text}". Remove it or replace it with a tag such as [NAME].` };
  }
  if (original !== null && !onlyRemovesOrTags(text, String(original))) {
    return { ok: false, message: 'You can remove words or replace them with a tag, but not add new text.' };
  }
  if (!isOneSentence(text.replace(/<<|>>/g, ''))) {
    return { ok: false, message: 'This is more than one sentence. Only one sentence can be sent.' };
  }
  return { ok: true, message: '' };
}

// The only thing that is ever sent: {sentence, category, fix, note}. Throws when the sentence fails the
// final check, so text with a name, a number or a contact detail cannot become a payload.
// note is the team's bundled hint for the category in both languages (hints.js). It is looked up here from
// the category, so a caller cannot put other text in it. The cloud model words its answer from this note.
export function buildExplanationPayload({ sentence, category, fix = '', original = null } = {}) {
  const text = String(sentence ?? '').replace(/\s+/g, ' ').trim();
  const fixText = String(fix ?? '').replace(/\s+/g, ' ').trim();
  if (!CATEGORY_LIST.includes(category)) throw new Error('Unknown error category.');
  if (fixText.length > MAX_FIX_CHARS) throw new Error('The fix is too long to send.');
  const checked = checkPayloadText(text, fixText, original);
  if (!checked.ok) throw new Error(checked.message);
  return {
    sentence: text, category, fix: fixText, note: { en: hintFor(category, 'en'), id: hintFor(category, 'id') },
  };
}

// SHA-256 of the payload as hex, or null when the browser has no Web Crypto (then nothing is cached).
export async function payloadKey(payload) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// ---- Cloud call ------------------------------------------------------------------------------------

// The answer of one call: explanation and contrast in Indonesian and in English, and one example pair.
export function parseExplanation(raw) {
  const data = JSON.parse(String(raw ?? ''));
  const answer = {};
  for (const field of ANSWER_FIELDS) {
    if (typeof data?.[field] !== 'string') throw new Error('The answer is not in the expected form.');
    answer[field] = data[field].trim().slice(0, 600);
  }
  if (answer.explanation_id === '' || answer.explanation_en === '') throw new Error('The answer is empty.');
  return answer;
}

// Curly and straight apostrophes are the same word: "don’t" in the answer must match the hidden fix "don't".
const lowerWords = (text) => (String(text ?? '').replace(/[‘’ʼ]/g, "'").match(PAYLOAD_WORD_RE) ?? [])
  .map((word) => word.toLowerCase());
function hasRun(words, run) {
  for (let i = 0; i + run.length <= words.length; i += 1) {
    if (run.every((word, k) => words[i + k] === word)) return true;
  }
  return false;
}

// Checks a cloud answer in plain code before it is shown or saved. The system instruction asks for the
// same things, but an instruction alone is not a guarantee. Returns null, or the reason the answer is not shown:
//   'answer-rewrite': a field repeats REPEAT_WORDS words in a row of the sentence, as sent or with the fix in place;
//   'answer-fix': the writer has not seen the fix, and a field has it between its neighbouring words.
// payload: what was sent. hiddenFix: the fix when the writer has not seen it (it stayed on the device), else null.
export function answerProblem(answer, payload, hiddenFix = null) {
  const parts = String(payload?.sentence ?? '').match(/^([^<>]*)<<([^<>]*)>>([^<>]*)$/);
  if (!parts) return null;
  const [before, marked, after] = parts.slice(1).map(lowerWords);
  const fixWords = lowerWords(hiddenFix ?? payload.fix);
  const asSent = [...before, ...marked, ...after];
  const asFixed = [...before, ...fixWords, ...after];
  const fields = ANSWER_FIELDS.map((field) => lowerWords(answer?.[field]));
  for (const words of [asSent, asFixed]) {
    for (let i = 0; i + REPEAT_WORDS <= words.length; i += 1) {
      const run = words.slice(i, i + REPEAT_WORDS);
      if (fields.some((field) => hasRun(field, run))) return 'answer-rewrite';
    }
  }
  if (hiddenFix !== null) {
    // The fix with the word before and the word after it. A run that is also in the sentence as written
    // (a change of punctuation only) cannot tell the two apart and is skipped.
    const run = [...before.slice(-1), ...fixWords, ...after.slice(0, 1)];
    if (run.length >= 2 && !hasRun(asSent, run) && fields.some((field) => hasRun(field, run))) return 'answer-fix';
  }
  return null;
}

// Too many requests, service busy, or an App Check failure: worth one more try.
export function isRetryable(error) {
  const status = error?.customErrorData?.status ?? error?.status;
  // 500 with "high demand" was seen in a live call on Nov 19, 2026: the model was busy, and the next call worked.
  if (status === 429 || status === 500 || status === 503) return true;
  return /\b(?:429|500|503)\b|app[\s-]?check|resource[\s_-]?exhausted|unavailable|high demand|overloaded/i.test(`${error?.code ?? ''} ${error?.message ?? ''}`);
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const clock = () => globalThis.performance?.now() ?? Date.now();

// Sends one payload to the cloud model. consented must be exactly true; the only place that sets it is
// the "Send this sentence" button of the consent dialog below. One retry after two seconds for 429, 503
// and App Check errors. Every try is a request of its own, so every try is listed under "Data sent to the
// cloud" before it leaves; the second one carries the note "second try".
export async function sendExplanation(payload, {
  consented, model, recordCloudPayload, logInference = null, wait = sleep,
} = {}) {
  if (consented !== true) throw new Error('Nothing is sent without your consent.');
  if (typeof recordCloudPayload !== 'function') throw new Error('The request must be recorded before it is sent.');
  if (!model) throw new Error('The cloud model is not connected.');
  const clean = buildExplanationPayload(payload);
  for (let attempt = 1; ; attempt += 1) {
    const started = clock();
    try {
      recordCloudPayload('explanation', clean, attempt > 1 ? { note: 'second try' } : undefined);
      const result = await model.generateContent(JSON.stringify(clean));
      const answer = parseExplanation(result.response.text());
      logInference?.({
        feature: 'explanation', mode: 'ONLY_IN_CLOUD', source: result.response.inferenceSource, ms: Math.round(clock() - started), ok: true, note: attempt > 1 ? 'second try' : '',
      });
      return answer;
    } catch (error) {
      logInference?.({ feature: 'explanation', mode: 'ONLY_IN_CLOUD', ms: Math.round(clock() - started), ok: false, note: error.message });
      if (attempt >= 2 || !isRetryable(error)) throw error;
      await wait(RETRY_DELAY_MS);
    }
  }
}

// ---- Consent dialog --------------------------------------------------------------------------------

// Opens the native dialog and resolves with the writer's decision {consented, sentence}. consented is
// true only after "Send this sentence"; it is false after "Don't send", Esc, or when dialogs are not
// supported.
// request: {payload, deviceLayer, sampleMode}.
export function openConsentDialog({ payload, deviceLayer = true, sampleMode = false }) {
  return new Promise((resolve) => {
    let decision = { consented: false };
    const textarea = h('textarea', {
      id: 'consent-sentence', rows: 4, maxLength: MAX_SENTENCE_CHARS, spellcheck: false, value: payload.sentence, 'aria-describedby': 'consent-problem consent-notice',
    });
    const problem = h('p', { id: 'consent-problem', class: 'consent-problem', role: 'status', hidden: true });
    const cancel = h('button', { type: 'button', class: 'secondary', autofocus: true }, "Don't send");
    const send = h('button', { type: 'button' }, 'Send this sentence');
    const fixLine = payload.fix
      ? h('li', {}, 'Suggested fix: ', h('q', {}, payload.fix))
      : h('li', {}, 'Suggested fix: not sent, because you have not seen the fix yet');
    const dialog = h('dialog', { class: 'consent', 'aria-labelledby': 'consent-title' },
      h('h2', { id: 'consent-title' }, CONSENT_TITLE),
      h('label', { for: 'consent-sentence' }, sampleMode
        ? 'A sentence from the fictional sample, with the details the app detected replaced by tags. You can edit it.'
        : 'Your sentence, with the details the app detected replaced by tags on this device. You can edit it.'),
      textarea,
      problem,
      deviceLayer ? null : h('p', { class: 'label' }, 'The on-device name check did not run for this sample sentence. Only the rule-based check did.'),
      h('p', { class: 'label' }, 'Sent together with the sentence:'),
      h('ul', { class: 'consent-meta' },
        h('li', {}, `Error type: ${CATEGORY_LABELS[payload.category] ?? payload.category}`),
        fixLine,
        h('li', {}, 'Grammar note written by the team for this error type (not your text): ',
          h('q', { lang: 'en' }, payload.note?.en ?? ''), ' ', h('q', { lang: 'id' }, payload.note?.id ?? '')),
        h('li', {}, 'The answer comes back in Indonesian and in English from this one request.')),
      h('p', { id: 'consent-notice', class: 'consent-notice' }, `${CONSENT_NOTICE} ${MONITORING_NOTICE}`),
      h('p', { class: 'actions' }, cancel, send));

    function recheck() {
      const checked = checkPayloadText(textarea.value, payload.fix, payload.sentence);
      send.disabled = !checked.ok;
      problem.hidden = checked.ok;
      problem.textContent = checked.message;
      return checked.ok;
    }
    textarea.addEventListener('input', recheck);
    cancel.addEventListener('click', () => dialog.close());
    send.addEventListener('click', () => {
      if (!recheck()) return;
      decision = { consented: true, sentence: textarea.value };
      dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(decision);
    });

    if (typeof dialog.showModal !== 'function' || !document.body) {
      resolve(decision);
      return;
    }
    document.body.append(dialog);
    recheck();
    dialog.showModal();
    cancel.focus();
  });
}

// ---- Panel -----------------------------------------------------------------------------------------

function panelView(panel, slip, language) {
  const put = (...nodes) => {
    if (!panel) return;
    panel.hidden = false;
    panel.replaceChildren(...nodes.filter(Boolean));
  };
  // A button that switches the shown text between Indonesian and English. It makes no request.
  const languageToggle = (paint) => {
    let lang = language;
    const toggle = h('button', {
      type: 'button',
      class: 'secondary',
      onclick: () => {
        lang = lang === 'id' ? 'en' : 'id';
        show();
      },
    });
    function show() {
      paint(lang);
      toggle.textContent = lang === 'id' ? 'Show in English' : 'Show in Indonesian';
    }
    show();
    return toggle;
  };
  return {
    status(text) {
      put(h('p', { class: 'label' }, text));
    },
    // The bundled hint with the reason why no cloud explanation is shown. sent: true when a request for
    // this sentence did go to the cloud before the hint was chosen.
    bundled(reason, sent = false) {
      const text = h('p', {});
      const toggle = languageToggle((lang) => {
        text.textContent = hintFor(slip.category, lang);
        text.lang = lang;
      });
      const sentNote = sent ? 'The sentence you approved was sent to the cloud.' : 'Nothing was sent.';
      put(h('p', { class: 'label' }, `${reason} Bundled hint, not an AI answer. ${sentNote}`), text, toggle);
    },
    // Both languages are in the one answer; the button only changes which one is shown.
    answer(answer, { cached }) {
      const explanation = h('p', {});
      const contrast = h('p', {});
      const toggle = languageToggle((lang) => {
        explanation.textContent = answer[`explanation_${lang}`];
        explanation.lang = lang;
        contrast.textContent = answer[`contrast_${lang}`];
        contrast.lang = lang;
        contrast.hidden = contrast.textContent === '';
      });
      put(
        h('p', { class: 'label' }, cached
          ? `${CACHED_LABEL}. ${AI_LABEL}. Nothing was sent this time.`
          : `${AI_LABEL}. Gemini in the cloud wrote it from the team's grammar note, in both languages in one request.`),
        explanation,
        contrast,
        answer.example_wrong || answer.example_right ? h('p', { class: 'example', lang: 'en' },
          'Another example: ', h('del', {}, answer.example_wrong), ' ', h('ins', {}, answer.example_right)) : null,
        toggle,
      );
    },
  };
}

// ---- One request -----------------------------------------------------------------------------------

const modelsByAi = new WeakMap();
function modelFor(ai, fb, maker) {
  if (!ai || typeof fb?.[maker] !== 'function') return null;
  if (!modelsByAi.has(ai)) modelsByAi.set(ai, {});
  const models = modelsByAi.get(ai);
  models[maker] ??= fb[maker](ai);
  return models[maker];
}

let sharedCache = null;
// One request at a time on the whole page, so two consent dialogs can never be open together.
let requestRunning = false;

// Deletes every saved explanation on this computer (used by "Delete my history").
export async function clearSavedExplanations(cache = null) {
  sharedCache ??= openExplanationCache();
  await (cache ?? await sharedCache).clear();
}

// slip: one slip from slips.js buildSlips(). context: {panel, language, sampleMode, deviceReady, ai, fb,
// recordCloudPayload, logInference} plus, for tests, {askConsent, cache, wait}. panel is the card's own
// region for the explanation; it stays in place when the card is redrawn. language ('id' or 'en') is the
// language shown first; without it the browser language decides (defaultLanguage).
// Returns {source: 'cloud' | 'cache' | 'bundled' | 'busy', category, reason?}. 'busy' means another
// request is still running, on this card or on another one.
export async function requestExplanation(slip, context = {}) {
  const {
    panel, sampleMode = false, deviceReady = true, ai, fb, recordCloudPayload, logInference = null,
    askConsent = openConsentDialog, wait,
  } = context;
  const language = Object.hasOwn(LANGUAGES, context.language ?? '') ? context.language : defaultLanguage();
  const view = panelView(panel, slip, language);
  const bundled = (reason, why, sent = false) => {
    view.bundled(why, sent);
    return { source: 'bundled', category: slip.category, reason };
  };
  if (requestRunning) {
    // A card that shows nothing yet says why nothing happens. A card that shows something keeps it.
    if (panel?.hidden) view.status('Another explanation is still in progress. Try this one again when it is done.');
    return { source: 'busy', category: slip.category };
  }
  requestRunning = true;
  try {
    // The fix is part of the payload only after the writer has seen it (attempt-first, U2). Until then it
    // stays on the device as hiddenFix and is used only to check the answer.
    const hiddenFix = slip.attempt?.state === 'open' ? String(slip.corrected ?? '') : null;
    const fix = hiddenFix === null ? String(slip.corrected ?? '') : '';

    // 1. Anonymise on this device. The on-device model reads the sentence as written and, when the fix
    // would be sent with it, the sentence with the fix in place. Both readings must succeed.
    view.status('Anonymising this sentence on this device.');
    const entities = [];
    let deviceLayer = false;
    const entityModel = deviceReady ? modelFor(ai, fb, 'createEntityModel') : null;
    if (entityModel) {
      const withFix = fix === '' ? null : sentenceWithFix(slip);
      const texts = withFix === null || withFix === slip.sentence.text ? [slip.sentence.text] : [slip.sentence.text, withFix];
      let done = 0;
      for (const text of texts) {
        const started = clock();
        let source = null;
        try {
          entities.push(...await findEntitiesOnDevice(entityModel, text, (reported) => { source = reported; }));
          done += 1;
          logInference?.({
            feature: 'anonymisation', mode: 'ONLY_ON_DEVICE', source, ms: Math.round(clock() - started), ok: true, note: done > 1 ? 'sentence with the fix' : '',
          });
        } catch (error) {
          logInference?.({ feature: 'anonymisation', mode: 'ONLY_ON_DEVICE', ms: Math.round(clock() - started), ok: false, note: error.message });
          break;
        }
      }
      deviceLayer = done === texts.length;
    }
    // The writer's own sentence is offered only when both layers ran. A bundled fictional sample may
    // go on with the rule-based layer alone, and the preview says so.
    if (!deviceLayer && !sampleMode) return bundled('no-device-layer', 'The name check on this device could not run, so this sentence is not offered for sending.');
    const anonymised = anonymizeSlip(slip, entities);
    if (anonymised.blocked) return bundled(anonymised.reason, BLOCKED_REASONS[anonymised.reason] ?? BLOCKED_REASONS['final-check']);

    const model = modelFor(ai, fb, 'createExplanationModel');
    if (!model) return bundled('no-cloud', 'The cloud model is not connected.');
    let payload;
    try {
      payload = buildExplanationPayload({ sentence: anonymised.sentence, category: slip.category, fix });
    } catch (error) {
      return bundled('final-check', `${error.message}`);
    }

    // 2. A saved answer for exactly this payload needs no request.
    const cache = context.cache ?? await (sharedCache ??= openExplanationCache());
    const saved = async (key) => (key ? (await cache.get(key).catch(() => null))?.answer ?? null : null);
    let key = await payloadKey(payload);
    let answer = await saved(key);
    if (answer) {
      view.answer(answer, { cached: true });
      return { source: 'cache', category: slip.category };
    }

    // 3. Preview and consent, asked every time.
    view.status('Waiting for your choice in the preview.');
    const decision = await askConsent({ payload, deviceLayer, sampleMode });
    if (decision?.consented !== true) return bundled('declined', 'You chose not to send this sentence.');
    try {
      payload = buildExplanationPayload({ ...payload, sentence: decision.sentence, original: payload.sentence });
    } catch (error) {
      return bundled('final-check', `${error.message}`);
    }
    key = await payloadKey(payload);
    answer = await saved(key);
    if (answer) {
      view.answer(answer, { cached: true });
      return { source: 'cache', category: slip.category };
    }

    // 4. Send. `sent` turns true when a request is listed, which happens just before it leaves.
    view.status('Sending the sentence you approved.');
    let sent = false;
    const record = typeof recordCloudPayload === 'function'
      ? (...args) => {
        sent = true;
        return recordCloudPayload(...args);
      }
      : recordCloudPayload;
    try {
      answer = await sendExplanation(payload, {
        consented: decision.consented, model, recordCloudPayload: record, logInference, wait,
      });
    } catch {
      return bundled('cloud-error', 'The cloud explanation is not available right now. Please try again in a moment.', sent);
    }

    // 5. Check the answer in code. An answer that fails is not shown and not saved.
    const problem = answerProblem(answer, payload, hiddenFix);
    if (problem) {
      logInference?.({ feature: 'explanation', mode: 'ONLY_IN_CLOUD', ms: 0, ok: false, note: `answer not shown: ${problem}` });
      return bundled(problem, ANSWER_REASONS[problem], true);
    }
    if (key) await cache.put({ id: key, saved: new Date().toISOString(), answer }).catch(() => {});
    view.answer(answer, { cached: false });
    return { source: 'cloud', category: slip.category };
  } finally {
    requestRunning = false;
  }
}
