// Page controller: connects the buttons to the pure modules and to the models made in firebase.js.
// It imports no SDK itself. app.js passes the firebase.js module in as `fb`, so this file also runs
// under node with a stand-in (see tests/controller.test.js).
import { $, h } from './dom.js';
import {
  APP_NAME, ACTIVE_PROMPT, activePrompt, SAMPLE_CLOUD_INSTRUCTION,
} from './config.js';
import { guardCorrection } from './guard.js';
import { splitParagraphs, countWords } from './paragraphs.js';
import { buildSlips, essayWithDecisions } from './slips.js';
import { wordsKept } from './diff.js';
import {
  localVerdict, submitAttempt, showFix, decide, reopen, decisionOf, attemptCheckPrompt, parseVerdict,
  countDecisions, feedbackFor,
} from './attempt.js';
import { draftRecord, summarizeDrafts } from './profile.js';
import { openStore } from './store.js';
import { SAMPLE_ESSAYS, correctSampleInCloud, storedResultForSample } from './sample-mode.js';
import { requestExplanation, clearSavedExplanations } from './explain.js';
import { logInference, recordCloudPayload } from './panels.js';
import { setChip, renderMarkedEssay, fillCard, renderCounts, renderPatterns } from './view.js';

// An app limit, not a measured limit of the model: the team's test paragraphs have at most 46 words.
export const MAX_PARAGRAPH_WORDS = 300;

export const QUOTA_MESSAGE = 'Cloud quota reached. Try again later.';

// HTTP 429 or RESOURCE_EXHAUSTED from the cloud: the quota of the free tier ran out.
export function isQuotaError(error) {
  const status = error?.customErrorData?.status ?? error?.status;
  if (status === 429) return true;
  return /\b429\b|resource[\s_-]?exhausted|quota/i.test(`${error?.code ?? ''} ${error?.message ?? ''}`);
}

// The review's source line. modeLabel is the mode the app asked for. source is what the SDK reported in
// response.inferenceSource and nothing else: when the SDK reports no source, the line says "nothing".
export function sourceLabel(modeLabel, source) {
  if (source === 'stored') return 'Stored example result';
  return `Mode asked: ${modeLabel}. SDK reported: ${source ?? 'nothing'}.`;
}

export async function startApp(fb, options = {}) {
  const state = {
    mode: 'own', // 'own' | 'sample'
    device: 'checking', // 'checking' | 'available' | 'downloadable' | 'downloading' | 'unavailable'
    deviceReady: false,
    preparing: false,
    firebaseFailed: false,
    ai: null,
    models: { correction: null, attemptCheck: null },
    running: false,
    fixChecks: 0,
    cancelled: false,
    review: null,
    sampleId: Object.keys(SAMPLE_ESSAYS)[0],
    store: null,
  };
  const cards = new Map(); // slip id -> {li, number, total}
  const panels = new Map(); // slip id -> explanation panel
  const sampleModels = new Map(); // mode name -> sample model
  const sampleRadios = [];
  // Results of this visit, kept in memory only and never stored: a second check of unchanged text shows
  // the same slips. Own essay: prompt with paragraph -> {raw, source}. Samples: sample id -> {raw, source, modeLabel}.
  const earlierOwn = new Map();
  const earlierSample = new Map();
  let shownBlockedNote = null;
  const now = () => globalThis.performance?.now() ?? Date.now();
  const elapsed = (started) => Math.round(now() - started);
  const say = (id, text) => { $(id).textContent = text; };

  // ---- Device card -------------------------------------------------------------------------------

  function ownBlockedReason() {
    if (state.firebaseFailed) return 'Firebase AI Logic is not connected, so this page cannot call the on-device model.';
    if (state.device === 'unavailable') return 'The on-device model is not available on this computer.';
    if (state.device === 'checking') return 'Still checking this computer.';
    if (state.preparing) return 'The on-device model is getting ready. This button switches on when it is done.';
    if (!state.deviceReady) return 'Prepare the on-device model first (the button under "This computer").';
    return null;
  }

  function updateControls() {
    const sample = state.mode === 'sample';
    const blocked = ownBlockedReason();
    const noDevice = state.device === 'unavailable' || state.firebaseFailed;
    $('sample-banner').hidden = !sample;
    $('sample-picker').hidden = !sample;
    $('leave-sample').hidden = !(sample && !blocked);
    $('essay').disabled = sample || noDevice;
    $('enable-link').hidden = !noDevice;
    $('device-help').hidden = !noDevice;
    if (sample) say('essay-note', 'Your own essay is switched off in sample mode. Nothing typed in this box is sent.');
    else if (noDevice) say('essay-note', 'Your own essay is only ever checked on your device, so this box is switched off on this computer.');
    else say('essay-note', 'Checked paragraph by paragraph on this computer. Your essay text is not uploaded.');
    say('check', sample ? 'Check this sample' : 'Check my essay');
    $('check').disabled = state.running || state.fixChecks > 0 || (!sample && Boolean(blocked));
    $('cancel').hidden = !state.running;
    $('prepare-model').disabled = !state.models.correction || state.deviceReady || state.preparing
      || !['available', 'downloadable', 'downloading'].includes(state.device);
    // The mode cannot change while a check runs, so the banner always matches the result on the screen.
    for (const id of ['go-own', 'go-sample', 'try-sample', 'leave-sample']) $(id).disabled = state.running;
    for (const radio of sampleRadios) radio.disabled = state.running;
    // Why "Check my essay" is switched off, written next to the button (the button is described by it).
    const note = !sample && blocked && !state.running ? `${blocked} You can try a sample essay instead.` : null;
    if (note) {
      if ($('check-status').textContent !== note) say('check-status', note);
    } else if (shownBlockedNote && $('check-status').textContent === shownBlockedNote) {
      say('check-status', '');
    }
    shownBlockedNote = note;
  }

  function setDevice(status, message = null, percent = null) {
    state.device = status;
    setChip($('model-chip'), status, percent);
    if (message) say('model-status', message);
    $('model-progress').hidden = status !== 'downloading';
    if (percent !== null) $('model-progress').value = percent;
    updateControls();
  }

  function onDownloadProgress(fraction) {
    if (state.deviceReady || !['downloadable', 'downloading'].includes(state.device)) return;
    const percent = Math.max(0, Math.min(100, Math.round(Number(fraction) * 100)));
    setDevice('downloading', null, Number.isFinite(percent) ? percent : null);
  }

  async function checkDevice() {
    const chrome = globalThis.navigator?.userAgentData?.brands?.find((brand) => brand.brand === 'Google Chrome');
    say('env-chrome', chrome ? `version ${chrome.version}` : 'not detected');
    const api = globalThis.LanguageModel;
    if (!api) {
      setDevice('unavailable', 'This browser does not offer the on-device model.');
      return;
    }
    try {
      const availability = await api.availability(fb.ON_DEVICE_CREATE ?? {});
      if (availability === 'available') setDevice('available', 'The on-device model is on this computer.');
      else if (availability === 'downloadable') setDevice('downloadable', 'The on-device model can be downloaded to this computer. Choose "Prepare on-device model". The download is large and happens once.');
      else if (availability === 'downloading') setDevice('downloading', 'The on-device model is downloading. Choose "Prepare on-device model" to follow it.');
      else setDevice('unavailable', 'This computer cannot run the on-device model.');
    } catch (error) {
      setDevice('unavailable', `The check for the on-device model failed (${error.message}).`);
    }
  }

  async function connectFirebase() {
    try {
      if (fb.loadError) throw new Error('the Firebase SDK did not load');
      const { ai } = await fb.initFirebase();
      state.ai = ai;
      state.models.correction = fb.createCorrectionModel(ai, { json: ACTIVE_PROMPT !== 'v1', onDownloadProgress });
      state.models.attemptCheck = fb.createAttemptCheckModel(ai);
      say('env-firebase', 'connected');
    } catch (error) {
      state.firebaseFailed = true;
      say('env-firebase', `not connected (${error.message})`);
      say('model-status', 'Firebase AI Logic is not connected, so your own essay cannot be checked here. Sample mode still works with stored example results.');
    }
    updateControls();
  }

  // Sample mode: the model for the current status of the on-device model, or null without Firebase.
  // firebase.js picks the mode: on-device first with the cloud as fallback when the model is on this
  // computer, cloud only for any other status.
  function samplePlan() {
    if (!state.ai || typeof fb.createSampleCorrectionModel !== 'function') return null;
    const mode = fb.sampleModeFor(state.device);
    if (!sampleModels.has(mode.name)) {
      sampleModels.set(mode.name, fb.createSampleCorrectionModel(state.ai, { deviceStatus: state.device, json: ACTIVE_PROMPT !== 'v1' }));
    }
    return { mode, model: sampleModels.get(mode.name) };
  }

  // Runs on a click ("Prepare on-device model") and once at page load when the model is already there.
  async function prepareModel() {
    const model = state.models.correction;
    if (!model || state.deviceReady || state.preparing) return;
    state.preparing = true;
    updateControls();
    if (state.device === 'available') say('model-status', 'Warming up the on-device model. The first check can take longer than the next ones.');
    else setDevice('downloading', 'Downloading the on-device model. Keep this tab open.');
    try {
      if (typeof model.initializeDeviceModel === 'function') await model.initializeDeviceModel();
      state.deviceReady = true;
      setDevice('available', 'The on-device model is ready. The first check can take longer than the next ones.');
    } catch (error) {
      setDevice('unavailable', `The on-device model could not start (${error.message}).`);
    } finally {
      state.preparing = false;
      updateControls();
    }
  }

  // ---- Modes ---------------------------------------------------------------------------------------

  function showSamplePreview() {
    say('sample-preview', SAMPLE_ESSAYS[state.sampleId].text);
  }

  function renderSamplePicker() {
    sampleRadios.length = 0;
    $('sample-options').replaceChildren(...Object.entries(SAMPLE_ESSAYS).map(([id, sample]) => {
      const inputId = `pick-${id}`;
      const radio = h('input', {
        type: 'radio',
        name: 'sample',
        id: inputId,
        value: id,
        checked: id === state.sampleId,
        onchange: () => {
          if (state.running) return;
          state.sampleId = id;
          showSamplePreview();
        },
      });
      sampleRadios.push(radio);
      return h('p', { class: 'radio' }, radio, h('label', { for: inputId }, sample.label));
    }));
    showSamplePreview();
  }

  function setMode(mode) {
    if (state.running) return;
    state.mode = mode;
    updateControls();
    if (mode === 'sample') say('check-status', 'Sample mode is on. Pick a sample, then choose "Check this sample".');
    (mode === 'sample' ? $('check') : $('essay-title')).focus();
  }

  function goOwn() {
    if (state.running) return;
    if (state.mode === 'sample' && !ownBlockedReason()) setMode('own');
    const blocked = ownBlockedReason();
    if (blocked) {
      say('check-status', state.mode === 'sample' ? `${blocked} Sample mode stays on.` : `${blocked} You can try a sample essay instead.`);
    }
    ($('essay').disabled ? $('essay-title') : $('essay')).focus();
  }

  function updateWordCount() {
    const words = countWords($('essay').value);
    say('word-count', `${words} ${words === 1 ? 'word' : 'words'}`);
  }

  // ---- Check ---------------------------------------------------------------------------------------

  // A paragraph whose every suggested change was dropped by the guard was not really checked.
  const leftUnchecked = (guarded) => guarded.edits.length === 0
    && guarded.dropped.some((item) => item.reason !== 'spelling-variant' && item.reason !== 'model-note');

  // What the review says about changes the guard left out. Null when there is nothing worth saying.
  function droppedNote(number, guarded) {
    const style = guarded.dropped.filter((item) => item.reason === 'spelling-variant').length;
    const other = guarded.dropped.filter((item) => item.reason !== 'spelling-variant' && item.reason !== 'model-note').length;
    const parts = [];
    if (other > 0) {
      parts.push(`${other} ${other === 1 ? 'change' : 'changes'} from the model broke the app's safety rules and ${other === 1 ? 'was' : 'were'} left out, so this paragraph may still have slips`);
    }
    if (style > 0) parts.push(`${style} British or American spelling ${style === 1 ? 'change was' : 'changes were'} ignored`);
    return parts.length > 0 ? `Paragraph ${number}: ${parts.join('; ')}.` : null;
  }

  async function checkOwnEssay() {
    const text = $('essay').value;
    const paragraphs = splitParagraphs(text);
    if (paragraphs.length === 0) {
      say('check-status', 'Paste or type your essay first.');
      return;
    }
    const slips = [];
    const notes = [];
    let checked = 0;
    let reused = 0;
    let source = null;
    let failure = null;
    let unusable = 0;
    $('check-progress').max = paragraphs.length;
    $('check-progress').hidden = false;
    for (const paragraph of paragraphs) {
      if (state.cancelled) break;
      const number = paragraph.index + 1;
      say('check-status', `Paragraph ${number} of ${paragraphs.length}`);
      $('check-progress').value = paragraph.index;
      const words = countWords(paragraph.text);
      if (words > MAX_PARAGRAPH_WORDS) {
        unusable += 1;
        notes.push(`Paragraph ${number} has ${words} words. This app checks paragraphs of up to ${MAX_PARAGRAPH_WORDS} words, so it was not checked. Split it into shorter paragraphs and check again.`);
        continue;
      }
      const prompt = `${activePrompt()}\n\n${paragraph.text}`;
      const earlier = earlierOwn.get(prompt);
      let raw;
      let reported = null;
      if (earlier) {
        raw = earlier.raw;
        source = earlier.source ?? source;
        reused += 1;
      } else {
        const started = now();
        try {
          const result = await state.models.correction.generateContent(prompt);
          raw = result.response.text();
          reported = result.response.inferenceSource ?? null;
          source = reported ?? source;
          logInference({
            feature: 'correction', mode: 'ONLY_ON_DEVICE', source: result.response.inferenceSource, ms: elapsed(started), ok: true,
            note: `paragraph ${number}`,
          });
        } catch (error) {
          logInference({ feature: 'correction', mode: 'ONLY_ON_DEVICE', ms: elapsed(started), ok: false, note: error.message });
          failure = error;
          break;
        }
      }
      const guarded = guardCorrection(paragraph.text, raw);
      if (guarded.action === 'rejected') {
        unusable += 1;
        notes.push(`Paragraph ${number}: the model's answer was not usable, so no slips are listed for it.`);
      } else {
        if (leftUnchecked(guarded)) unusable += 1;
        else if (!earlier) earlierOwn.set(prompt, { raw, source: reported });
        const note = droppedNote(number, guarded);
        if (note) notes.push(note);
      }
      slips.push(...buildSlips(paragraph, guarded.edits));
      checked += 1;
    }
    if (checked === 0) {
      if (failure) say('check-status', `This device cannot run the on-device model right now (${failure.message}). Your text was not sent anywhere.`);
      else if (notes.length > 0) say('check-status', notes.join(' '));
      else say('check-status', 'Cancelled. Nothing was checked.');
      return;
    }
    if (reused > 0) {
      notes.push(`${reused === 1 ? '1 paragraph was' : `${reused} paragraphs were`} unchanged since your last check in this visit, so the same result is shown and no model was called for ${reused === 1 ? 'it' : 'them'}.`);
    }
    if (checked < paragraphs.length) {
      let why = '';
      if (failure) why = ` before the on-device model stopped with an error (${failure.message})`;
      else if (state.cancelled) why = ' before you cancelled';
      notes.push(`Checked ${checked} of ${paragraphs.length} paragraphs${why}. The rest is unchanged.`);
    }
    showReview({
      text, paragraphs, slips, notes, source, modeLabel: 'on-device only', sample: false, unusable,
    });
  }

  async function checkSample() {
    const id = state.sampleId;
    const text = SAMPLE_ESSAYS[id].text;
    const paragraph = { index: 0, text, start: 0, end: text.length };
    const notes = [];
    const plan = samplePlan();
    const earlier = earlierSample.get(id);
    let raw = null;
    let source = null;
    let modeLabel = plan?.mode.label ?? 'none';
    let alert = '';
    // Why the stored example is shown, when it is. "No model was called" is said only when that is true.
    let fallback = null;
    if (earlier) {
      ({ raw, source, modeLabel } = earlier);
      notes.push('This sample is unchanged since your last check in this visit, so the same result is shown and no model was called.');
    } else if (!plan) {
      fallback = 'The cloud model is not connected, so this is a result stored with the app. No model was called.';
    } else {
      say('check-status', plan.mode.preferOnDevice
        ? 'Checking the fictional sample essay. The SDK uses the on-device model when it is ready and the cloud when it is not.'
        : 'Sending the fictional sample essay to the cloud.');
      const started = now();
      try {
        // correctSampleInCloud takes a sample id only and lists the payload under "Data sent to the cloud" first.
        const result = await correctSampleInCloud(id, {
          model: plan.model, prompt: activePrompt(), instruction: SAMPLE_CLOUD_INSTRUCTION, record: recordCloudPayload, mayStayOnDevice: plan.mode.preferOnDevice,
        });
        logInference({ feature: 'sample correction', mode: plan.mode.name, source: result.inferenceSource, ms: elapsed(started), ok: true });
        raw = result.text;
        source = result.inferenceSource ?? null;
      } catch (error) {
        logInference({ feature: 'sample correction', mode: plan.mode.name, ms: elapsed(started), ok: false, note: error.message });
        if (isQuotaError(error)) {
          alert = QUOTA_MESSAGE;
          fallback = `${QUOTA_MESSAGE} Shown below is a result stored with the app.`;
        } else {
          fallback = `The model request failed (${error.message}), so this is a result stored with the app.`;
        }
      }
    }
    if (state.cancelled) {
      say('check-status', 'Cancelled. Nothing was changed.');
      return;
    }
    let guarded = raw === null ? null : guardCorrection(text, raw);
    if (guarded?.action === 'rejected') fallback = "The model's answer was not usable, so this is a result stored with the app.";
    if (fallback) {
      guarded = guardCorrection(text, storedResultForSample(id));
      source = 'stored';
      notes.push(fallback);
    } else if (!earlier && !leftUnchecked(guarded)) {
      earlierSample.set(id, { raw, source, modeLabel });
    }
    const note = droppedNote(1, guarded);
    if (note) notes.push(note);
    const unusable = guarded.action === 'rejected' || leftUnchecked(guarded) ? 1 : 0;
    showReview({
      text, paragraphs: [paragraph], slips: buildSlips(paragraph, guarded.edits), notes, source, modeLabel, sample: true, unusable, alert,
    });
  }

  async function runCheck() {
    if (state.running || state.fixChecks > 0) return;
    const blocked = state.mode === 'sample' ? null : ownBlockedReason();
    if (blocked) {
      say('check-status', blocked);
      return;
    }
    state.running = true;
    state.cancelled = false;
    updateControls();
    try {
      await (state.mode === 'sample' ? checkSample() : checkOwnEssay());
    } finally {
      state.running = false;
      $('check-progress').hidden = true;
      updateControls();
    }
  }

  // ---- Review --------------------------------------------------------------------------------------

  function currentEssay() {
    const { review } = state;
    return review ? essayWithDecisions(review.text, review.paragraphs, review.slips) : '';
  }

  function refreshOutputs() {
    renderMarkedEssay($('marked-essay'), state.review, { onSlipLink });
    say('result-text', currentEssay());
    renderCounts($('counts'), countDecisions(state.review.slips), wordsKept(state.review.text, currentEssay()));
  }

  // A link in the marked essay. An optional suggestion sits in a closed <details>, which has to open
  // before its card can be shown and focused.
  function onSlipLink(slip) {
    if (slip.optional) $('optional').open = true;
    cards.get(slip.id)?.li.focus();
  }

  // True when keyboard focus is on another part of the page than this card.
  function focusElsewhere(card) {
    const active = globalThis.document?.activeElement ?? null;
    return Boolean(active) && active !== globalThis.document.body
      && typeof card.li.contains === 'function' && !card.li.contains(active);
  }

  function panelFor(slip) {
    if (!panels.has(slip.id)) panels.set(slip.id, h('div', { class: 'explain', 'aria-live': 'polite', hidden: true }));
    return panels.get(slip.id);
  }

  function paint(slip, extra = {}) {
    const card = cards.get(slip.id);
    return fillCard(card.li, slip, {
      number: card.number, total: card.total, panel: panelFor(slip), onSubmit, onShowFix, onDecide, onReopen, onExplain, ...extra,
    });
  }

  function changed(slip) {
    const card = cards.get(slip.id);
    // Focus goes to the card's next control, unless the writer has already moved to another part of the page.
    const elsewhere = focusElsewhere(card);
    const focusEl = paint(slip);
    refreshOutputs();
    const feedback = feedbackFor(slip.attempt);
    say('review-status', `${slip.optional ? 'Suggestion' : 'Slip'} ${card.number}. ${feedback ? `${feedback.title}. ${feedback.detail}` : ''}`);
    if (!elsewhere) focusEl.focus();
  }

  // Why a typed wording cannot be judged on this device right now (a key of attempt.js UNCHECKED_REASONS),
  // or null when it can. The judge needs what "Check my essay" needs: the model made through Firebase AI
  // Logic and an on-device model that is ready. A model that is only downloadable is not asked, so
  // typing a fix never starts a download.
  function judgeBlocked() {
    if (state.models.attemptCheck && state.deviceReady) return null;
    if (state.device === 'unavailable') return 'unavailable';
    return state.firebaseFailed ? 'not-connected' : 'not-ready';
  }

  // The only place where typed words go to a model: the attempt check model, which firebase.js makes
  // with ONLY_ON_DEVICE and without cloud settings. Own essay and sample mode share this one path.
  async function askDevice(slip, typed) {
    const started = now();
    try {
      const result = await state.models.attemptCheck.generateContent(attemptCheckPrompt(slip, typed));
      logInference({ feature: 'attempt check', mode: 'ONLY_ON_DEVICE', source: result.response.inferenceSource, ms: elapsed(started), ok: true });
      return parseVerdict(result.response.text());
    } catch (error) {
      logInference({ feature: 'attempt check', mode: 'ONLY_ON_DEVICE', ms: elapsed(started), ok: false, note: error.message });
      return 'unchecked';
    }
  }

  async function onSubmit(slip, typed) {
    if (slip.attempt.state !== 'open' || slip.busy) return;
    let verdict = localVerdict(typed, slip);
    if (verdict === 'empty') {
      say('review-status', 'Type your fix first.');
      return;
    }
    let why = null; // why the wording was not judged, when it was not
    if (verdict === 'ask') {
      // A wording that differs from the model's fix is judged by the on-device model, for the writer's
      // own essay and for a sample essay alike. Typed words are never sent to the cloud, in either mode.
      // When the on-device model is not ready, only the exact fix can be recognised: any other wording
      // is shown next to the suggested fix, is not called right or wrong, and the card says why.
      why = judgeBlocked();
      if (why) {
        verdict = 'unchecked';
      } else {
        const { review } = state;
        slip.busy = true;
        state.fixChecks += 1;
        updateControls();
        // The card is redrawn with a read-only box. Focus goes back into that box, so it is not lost
        // while the device works.
        const elsewhere = focusElsewhere(cards.get(slip.id));
        const box = paint(slip, { busy: true, draft: typed });
        if (!elsewhere) box.focus();
        say('review-status', 'Checking your fix on this device.');
        try {
          verdict = await askDevice(slip, typed);
        } finally {
          slip.busy = false;
          state.fixChecks -= 1;
          updateControls();
        }
        // A new check replaced this review while the device was busy: the old slip must not be painted
        // onto a card of the new review.
        if (state.review !== review) return;
        if (verdict === 'unchecked') why = 'failed';
      }
    }
    slip.attempt = submitAttempt(slip.attempt, verdict === 'exact' && slip.corrected ? slip.corrected : typed, verdict, why);
    changed(slip);
  }

  function onShowFix(slip) {
    slip.attempt = showFix(slip.attempt);
    changed(slip);
  }

  function onDecide(slip, choice) {
    slip.attempt = decide(slip.attempt, choice);
    changed(slip);
  }

  function onReopen(slip) {
    slip.attempt = reopen(slip.attempt);
    changed(slip);
  }

  async function onExplain(slip, language) {
    const panel = panelFor(slip);
    // explain.js logs every failed cloud call. A quota error is noted here, so the panel can name it.
    let quota = false;
    const log = (entry) => {
      if (entry.feature === 'explanation') quota = !entry.ok && isQuotaError({ message: entry.note });
      logInference(entry);
    };
    try {
      const outcome = await requestExplanation(slip, {
        panel, language, sampleMode: state.review.sample, deviceReady: state.deviceReady, ai: state.ai, fb, recordCloudPayload, logInference: log,
        askConsent: options.askConsent, cache: options.explanationCache, wait: options.wait,
      });
      if (quota && outcome?.reason === 'cloud-error') panel.prepend(h('p', { class: 'label' }, h('strong', {}, QUOTA_MESSAGE)));
    } catch (error) {
      panel.hidden = false;
      panel.textContent = `The explanation could not be shown (${error.message}).`;
    }
  }

  function makeCards(slips) {
    return slips.map((slip, i) => {
      const li = h('li', { class: 'card', id: `card-${slip.id}`, tabIndex: -1 });
      cards.set(slip.id, { li, number: i + 1, total: slips.length });
      paint(slip);
      return li;
    });
  }

  function showReview(review) {
    state.review = {
      ...review,
      id: `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      words: countWords(review.text),
    };
    cards.clear();
    panels.clear();
    const main = review.slips.filter((slip) => !slip.optional);
    const optional = review.slips.filter((slip) => slip.optional);
    say('review-origin', review.sample ? 'Fictional sample' : 'Your essay');
    say('review-source', sourceLabel(review.modeLabel, review.source));
    $('review-notes').replaceChildren(...review.notes.map((note) => h('li', {}, note)));
    $('review-notes').hidden = review.notes.length === 0;
    // "No slips" is not shown when a paragraph could not be checked: the notes above say so instead.
    $('no-slips').hidden = main.length > 0 || review.unusable > 0;
    $('cards').replaceChildren(...makeCards(main));
    $('optional').hidden = optional.length === 0;
    say('optional-count', String(optional.length));
    $('optional-cards').replaceChildren(...makeCards(optional));
    $('review').hidden = false;
    $('result').hidden = false;
    say('copy-status', '');
    say('save-status', 'Saving stores the date, the word count and, for each slip, its category, your decision and your number of tries. No essay text is stored.');
    refreshOutputs();
    say('check-status', `${review.alert ? `${review.alert} ` : ''}Done. ${main.length} ${main.length === 1 ? 'slip' : 'slips'} to review. Nothing in ${review.sample ? 'the' : 'your'} essay was changed.`);
    $('review-title').focus();
  }

  // ---- Result and patterns -------------------------------------------------------------------------

  async function copyResult() {
    try {
      await globalThis.navigator.clipboard.writeText(currentEssay());
      say('copy-status', 'Copied.');
    } catch {
      say('copy-status', 'Copying is blocked in this browser. Select the text above and press Ctrl+C.');
    }
  }

  async function refreshPatterns() {
    const drafts = await state.store.list();
    renderPatterns($('patterns-body'), summarizeDrafts(drafts));
    $('delete-history').disabled = drafts.length === 0;
  }

  async function saveDraft() {
    const { review } = state;
    if (!review) return;
    // Only list values and numbers go into the record. draftRecord() drops every other field.
    const record = draftRecord({
      id: review.id,
      date: new Date().toISOString(),
      words: review.words,
      // A check of a bundled fictional essay is saved apart, under "From sample essays".
      sample: review.sample === true,
      slips: review.slips.map((slip) => ({
        category: slip.category, decision: decisionOf(slip.attempt), attempts: slip.attempt.attempts, optional: slip.optional,
      })),
    });
    try {
      await state.store.save(record);
      const where = review.sample ? ' It is listed under "From sample essays" and is not counted in your patterns.' : '';
      say('save-status', (state.store.kind === 'memory'
        ? 'Saved for this visit only, because this browser blocks local storage. No essay text was stored.'
        : 'Saved on this computer: the date, the word count and your slip counts. No essay text was stored.') + where);
      await refreshPatterns();
    } catch (error) {
      say('save-status', `The draft could not be saved (${error.message}).`);
    }
  }

  async function deleteHistory() {
    $('delete-confirm').hidden = true;
    try {
      await state.store.clear();
      await clearSavedExplanations(options.explanationCache);
      earlierOwn.clear();
      earlierSample.clear();
      await refreshPatterns();
      say('patterns-status', 'Your history and saved explanations were deleted from this computer.');
    } catch (error) {
      say('patterns-status', `The history could not be deleted (${error.message}).`);
    }
    $('delete-history').focus();
  }

  // ---- Start ---------------------------------------------------------------------------------------

  say('app-name', APP_NAME);
  $('go-own').addEventListener('click', goOwn);
  $('go-sample').addEventListener('click', () => setMode('sample'));
  $('try-sample').addEventListener('click', () => setMode('sample'));
  $('leave-sample').addEventListener('click', () => setMode('own'));
  $('prepare-model').addEventListener('click', prepareModel);
  $('essay').addEventListener('input', updateWordCount);
  $('check').addEventListener('click', runCheck);
  $('cancel').addEventListener('click', () => {
    state.cancelled = true;
    say('check-status', 'Stopping after the current paragraph.');
  });
  $('copy').addEventListener('click', copyResult);
  $('save-draft').addEventListener('click', saveDraft);
  $('delete-history').addEventListener('click', () => {
    $('delete-confirm').hidden = false;
    $('delete-no').focus();
  });
  $('delete-yes').addEventListener('click', deleteHistory);
  $('delete-no').addEventListener('click', () => {
    $('delete-confirm').hidden = true;
    $('delete-history').focus();
  });

  renderSamplePicker();
  updateWordCount();
  updateControls();
  state.store = options.store ?? await openStore();
  await refreshPatterns();
  await checkDevice();
  await connectFirebase();
  // The model is already on this computer: warm it up now so the first check is not slow.
  if (state.device === 'available' && !state.firebaseFailed) await prepareModel();
  return { state, runCheck };
}
