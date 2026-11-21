// Rendering for the review, result and patterns panels. No app state in here: the controller passes
// data in and gets events back through the handler functions.
import { h } from './dom.js';
import { CATEGORY_LABELS } from './categorize.js';
import { hintFor } from './hints.js';
import { feedbackFor } from './attempt.js';

// state: 'checking' | 'available' | 'downloadable' | 'downloading' | 'unavailable'
export function setChip(el, state, percent = null) {
  el.textContent = state === 'downloading' && percent !== null ? `downloading ${percent}%` : state;
  el.setAttribute('data-state', state);
}

function slipTone(slip) {
  const { state } = slip.attempt;
  if (state === 'self_fixed' || state === 'accepted') return 'done';
  if (slip.optional) return 'optional';
  return state === 'rejected' ? 'kept' : 'open';
}

const TONE_WORDS = { open: 'open', done: 'fixed', kept: 'kept as written', optional: 'optional, open' };
const MISSING_WORD = 'missing word here';

// The essay as written, with each slip underlined and linked to its card. Nothing is corrected here.
// Each link says its number, category and state in words, so the state does not depend on colour.
// onSlipLink(slip) runs on a click or Enter, so the controller can open the card's section and focus it.
export function renderMarkedEssay(container, review, { onSlipLink = null } = {}) {
  const numbers = new Map();
  let main = 0;
  let extra = 0;
  for (const slip of review.slips) {
    if (slip.optional) extra += 1;
    else main += 1;
    numbers.set(slip.id, slip.optional ? extra : main);
  }
  container.replaceChildren(...review.paragraphs.map((paragraph) => {
    const slips = review.slips
      .filter((slip) => slip.paragraphIndex === paragraph.index && (slip.end > slip.start || !slip.optional))
      .sort((a, b) => a.start - b.start);
    const parts = [];
    let cursor = 0;
    for (const slip of slips) {
      if (slip.start < cursor) continue;
      parts.push(paragraph.text.slice(cursor, slip.start));
      const tone = slipTone(slip);
      const label = CATEGORY_LABELS[slip.category] ?? 'Other';
      const words = slip.end > slip.start ? paragraph.text.slice(slip.start, slip.end) : null;
      parts.push(h('a', {
        class: `slip slip-${tone}`,
        href: `#card-${slip.id}`,
        title: label,
        'data-tone': tone,
        'aria-label': `${slip.optional ? 'Suggestion' : 'Slip'} ${numbers.get(slip.id)}, ${label.toLowerCase()}, ${TONE_WORDS[tone]}: ${words ?? MISSING_WORD}`,
        onclick: onSlipLink ? () => onSlipLink(slip) : null,
      }, words ?? ['^', h('span', { class: 'visually-hidden' }, ` ${MISSING_WORD}`)]));
      cursor = slip.end;
    }
    parts.push(paragraph.text.slice(cursor));
    return h('p', {}, ...parts);
  }));
}

function sentenceNode(slip) {
  const { sentence } = slip;
  const from = Math.max(0, slip.start - sentence.start);
  const to = Math.max(from, slip.end - sentence.start);
  return h('p', { class: 'sentence' },
    sentence.text.slice(0, from),
    h('mark', {}, sentence.text.slice(from, to) || ['^', h('span', { class: 'visually-hidden' }, ` ${MISSING_WORD}`)]),
    sentence.text.slice(to));
}

function fixNode(slip) {
  if (slip.original === '') {
    return h('p', { class: 'suggestion' }, 'Suggested fix: add ', h('ins', {}, slip.corrected), ' at the mark.');
  }
  if (slip.corrected === '') {
    return h('p', { class: 'suggestion' }, 'Suggested fix: remove ', h('del', {}, slip.original), '.');
  }
  return h('p', { class: 'suggestion' },
    'Suggested fix: ', h('del', {}, slip.original), ' becomes ', h('ins', {}, slip.corrected), '.');
}

// feedback: from attempt.js feedbackFor(). When a wording was not judged, its detail already says why
// and that the typed words were not sent.
function feedbackNode(feedback) {
  return h('p', { class: 'feedback', 'data-tone': feedback.tone },
    h('strong', {}, `${feedback.title}. `), feedback.detail);
}

// Fills one card (<li>) for a slip. Returns the element that should get keyboard focus after a change.
// options: {number, total, panel, busy, draft, onSubmit, onShowFix, onDecide, onReopen, onExplain}
export function fillCard(li, slip, options) {
  const { number, total, panel, busy = false, draft = null } = options;
  const { attempt } = slip;
  const headId = `head-${slip.id}`;
  const feedback = feedbackFor(attempt);
  // Both buttons start the same flow in explain.js; only the answer language differs.
  // The browser language decides which button comes first; the other language is one tap away in the answer.
  const languages = [['id', 'Explain this in Indonesian'], ['en', 'Explain in English']];
  if (!String(globalThis.navigator?.language ?? '').toLowerCase().startsWith('id')) languages.reverse();
  const explain = languages.map(([language, label]) => h('button', {
    type: 'button', class: 'secondary', 'aria-describedby': headId, onclick: () => options.onExplain(slip, language),
  }, label));
  const nodes = [
    h('p', { class: 'card-head', id: headId },
      h('span', { class: 'card-title' }, `${slip.optional ? 'Suggestion' : 'Slip'} ${number} of ${total}`),
      ' ',
      h('span', { class: 'chip' }, CATEGORY_LABELS[slip.category] ?? 'Other')),
    sentenceNode(slip),
  ];
  let focusEl = li;

  if (attempt.state === 'open') {
    const inputId = `fix-${slip.id}`;
    const input = h('input', {
      // While the device judges the wording the box is read-only, not disabled, so it keeps keyboard focus.
      id: inputId, type: 'text', autocomplete: 'off', spellcheck: false, value: draft ?? attempt.userText, readOnly: busy,
    });
    input.setAttribute('autocapitalize', 'off');
    if (feedback) {
      nodes.push(feedbackNode(feedback));
      nodes.push(h('p', { class: 'hint-box' }, h('strong', {}, 'Hint: '), hintFor(slip.category, 'en')));
    }
    nodes.push(h('form', {
      onsubmit: (event) => {
        event.preventDefault();
        return options.onSubmit(slip, input.value);
      },
    },
    h('label', { for: inputId }, 'Type your fix for the highlighted words'),
    input,
    h('p', { class: 'actions' },
      h('button', { type: 'submit', disabled: busy, 'aria-describedby': headId }, busy ? 'Checking on this device' : 'Check my fix'),
      h('button', {
        type: 'button', class: 'secondary', disabled: busy, 'aria-describedby': headId, onclick: () => options.onShowFix(slip),
      }, 'Show the fix'),
      explain)));
    focusEl = input;
  } else if (attempt.state === 'revealed') {
    const accept = h('button', { type: 'button', 'aria-describedby': headId, onclick: () => options.onDecide(slip, 'accept') }, 'Accept');
    if (feedback) nodes.push(feedbackNode(feedback));
    nodes.push(fixNode(slip));
    if (attempt.userText) nodes.push(h('p', { class: 'suggestion' }, 'Your version: ', h('q', {}, attempt.userText)));
    nodes.push(h('p', { class: 'actions' },
      accept,
      h('button', {
        type: 'button', class: 'secondary', 'aria-describedby': headId, onclick: () => options.onDecide(slip, 'keep'),
      }, 'Keep mine'),
      explain));
    focusEl = accept;
  } else {
    if (feedback) nodes.push(feedbackNode(feedback));
    if (attempt.state === 'self_fixed') {
      nodes.push(h('p', { class: 'suggestion' }, 'Your fix: ', h('ins', {}, attempt.userText)));
    } else {
      nodes.push(fixNode(slip));
    }
    nodes.push(h('p', { class: 'actions' },
      h('button', {
        type: 'button', class: 'secondary', 'aria-describedby': headId, onclick: () => options.onReopen(slip),
      }, 'Change my decision'),
      explain));
  }
  if (panel) nodes.push(panel);
  li.setAttribute('data-state', attempt.state);
  li.setAttribute('aria-busy', busy ? 'true' : 'false');
  li.replaceChildren(...nodes);
  return focusEl;
}

// words: the result of diff.js wordsKept(), or null. The share is rounded down, so 100% means every word.
export function renderCounts(el, counts, words = null) {
  const parts = [
    `Fixed by you: ${counts.fixedByYou}`,
    `Accepted: ${counts.accepted}`,
    `Kept: ${counts.kept}`,
    `Optional accepted: ${counts.optionalAccepted} of ${counts.optionalTotal}`,
    `Still open: ${counts.open}`,
  ];
  if (words && words.total > 0) {
    parts.push(`Your own words kept: ${Math.floor(words.share * 100)}% (${words.kept} of ${words.total})`);
  }
  el.replaceChildren(...parts.map((text) => h('span', { class: 'count' }, text)));
}

function shortDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// Counts from saved checks of the bundled fictional essays, kept apart from the writer's own counts.
function samplePatternNodes(sample) {
  if (!sample || sample.totalDrafts === 0) return [];
  return [
    h('h3', {}, 'From sample essays'),
    h('p', { class: 'hint' }, `${sample.totalDrafts} saved ${sample.totalDrafts === 1 ? 'check' : 'checks'} of a fictional sample essay. These slips are not yours, so they are not counted in your patterns.`),
    sample.rows.length > 0
      ? h('ul', {}, ...sample.rows.map((row) => h('li', {}, `${row.label}: ${row.total} ${row.total === 1 ? 'slip' : 'slips'}`)))
      : null,
  ];
}

// summary: the result of profile.js summarizeDrafts().
export function renderPatterns(container, summary) {
  const sampleNodes = samplePatternNodes(summary.sample);
  if (summary.drafts.length === 0) {
    container.replaceChildren(
      h('p', {}, sampleNodes.length > 0
        ? 'No saved drafts of your own essay yet. After a check of your own essay, choose "Save this draft". Only counts are stored on this computer, never your essay.'
        : 'No saved drafts yet. After a check, choose "Save this draft". Only counts are stored on this computer, never your essay.'),
      ...sampleNodes,
    );
    return;
  }
  const nodes = [
    h('p', { class: 'hint' }, `${summary.totalDrafts} saved ${summary.totalDrafts === 1 ? 'draft' : 'drafts'}. The table shows the last ${summary.drafts.length}, oldest first.`),
  ];
  if (summary.rows.length > 0) {
    nodes.push(h('div', { class: 'table-wrap' }, h('table', {},
      h('caption', {}, 'Slips per category'),
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, 'Category'),
        ...summary.drafts.map((draft, i) => h('th', { scope: 'col' }, `Draft ${i + 1}`, h('span', { class: 'hint' }, ` ${shortDate(draft.date)}`))))),
      h('tbody', {}, ...summary.rows.map((row) => h('tr', {},
        h('th', { scope: 'row' }, row.label),
        ...row.counts.map((count) => h('td', {}, String(count)))))))));
    nodes.push(h('h3', {}, summary.top.some((row) => row.recurring) ? 'Top recurring categories' : 'Most frequent so far'));
    nodes.push(h('ol', {}, ...summary.top.map((row) => h('li', {},
      `${row.label}: ${row.total} ${row.total === 1 ? 'slip' : 'slips'} in ${row.draftsWith} ${row.draftsWith === 1 ? 'draft' : 'drafts'}`))));
  }
  if (summary.trends.length > 0) {
    nodes.push(h('h3', {}, 'Trend'));
    nodes.push(h('ul', {}, ...summary.trends.map((trend) => h('li', {}, trend.line))));
  }
  nodes.push(h('p', { class: 'next-step' }, h('strong', {}, 'Next step. '), summary.nextStep));
  nodes.push(...sampleNodes);
  container.replaceChildren(...nodes);
}
