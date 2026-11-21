// "Bring back your own words" (team decision, Nov 21, 2026): the writer pastes a paragraph they wrote
// and the same paragraph after a tool rewrote it, then picks, part by part, whose words to keep.
// Plain code on this computer: no AI, no network, nothing stored. It writes no words of its own: every
// word of the result comes from one of the two texts. It does not check or predict any AI detector.
import { $, h } from './dom.js';
import { tokenize, opcodes, joinTokens, PUNCTUATION_RE } from './diff.js';

export const MAX_COMPARE_WORDS = 400;

const countWordTokens = (tokens) => tokens.filter((token) => !PUNCTUATION_RE.test(token)).length;

// Parts in reading order: { kind: 'same', tokens } or { kind: 'changed', own, tool } (token arrays).
export function compareDrafts(own, rewritten) {
  const a = tokenize(own);
  const b = tokenize(rewritten);
  return opcodes(a, b).map((op) => (op.tag === 'equal'
    ? { kind: 'same', tokens: a.slice(op.i1, op.i2) }
    : { kind: 'changed', own: a.slice(op.i1, op.i2), tool: b.slice(op.j1, op.j2) }));
}

// useOwn: the indexes of the changed parts where the writer chose their own words. Default: the tool's.
export function mergeDrafts(parts, useOwn = new Set()) {
  return joinTokens(parts.flatMap((part, index) => {
    if (part.kind === 'same') return part.tokens;
    return useOwn.has(index) ? part.own : part.tool;
  }));
}

// Words of the merged text that come from the writer's own paragraph, and all words of the merged text.
export function ownWordShare(parts, useOwn = new Set()) {
  let own = 0;
  let total = 0;
  parts.forEach((part, index) => {
    if (part.kind === 'same') {
      const n = countWordTokens(part.tokens);
      own += n;
      total += n;
    } else if (useOwn.has(index)) {
      const n = countWordTokens(part.own);
      own += n;
      total += n;
    } else {
      total += countWordTokens(part.tool);
    }
  });
  return { own, total };
}

// Returns a message when the two texts cannot be compared, otherwise null.
export function compareInputProblem(own, rewritten) {
  if (own.trim() === '' || rewritten.trim() === '') return 'Paste both versions first.';
  const tooLong = [own, rewritten].some((text) => countWordTokens(tokenize(text)) > MAX_COMPARE_WORDS);
  if (tooLong) return `Compare one paragraph at a time, up to ${MAX_COMPARE_WORDS} words in each box.`;
  return null;
}

const shown = (tokens) => (tokens.length === 0 ? '(nothing)' : joinTokens(tokens));

export function startCompare() {
  let parts = [];
  const useOwn = new Set();

  function refresh() {
    const { own, total } = ownWordShare(parts, useOwn);
    const share = total === 0 ? 0 : Math.floor((own / total) * 100);
    const changed = parts.filter((part) => part.kind === 'changed').length;
    $('compare-share').textContent = `Changed parts: ${changed}. Words from your own paragraph: ${own} of ${total} (${share}%).`;
    $('compare-text').textContent = mergeDrafts(parts, useOwn);
  }

  function partCard(part, index) {
    const toggle = h('button', { type: 'button', class: 'secondary' });
    const label = () => {
      toggle.textContent = useOwn.has(index) ? "Use the tool's words" : 'Use my words';
      toggle.setAttribute('aria-pressed', useOwn.has(index) ? 'true' : 'false');
    };
    toggle.addEventListener('click', () => {
      if (useOwn.has(index)) useOwn.delete(index);
      else useOwn.add(index);
      label();
      refresh();
    });
    label();
    return h('li', { class: 'card' },
      h('p', {}, h('strong', {}, 'Yours: '), shown(part.own)),
      h('p', {}, h('strong', {}, 'Tool: '), shown(part.tool)),
      h('p', { class: 'actions' }, toggle));
  }

  $('compare-run').addEventListener('click', () => {
    const problem = compareInputProblem($('compare-own').value, $('compare-tool').value);
    useOwn.clear();
    if (problem) {
      parts = [];
      $('compare-result').hidden = true;
      $('compare-status').textContent = problem;
      return;
    }
    parts = compareDrafts($('compare-own').value, $('compare-tool').value);
    const cards = parts.map((part, index) => (part.kind === 'changed' ? partCard(part, index) : null)).filter(Boolean);
    $('compare-parts').replaceChildren(...cards);
    $('compare-status').textContent = cards.length === 0
      ? 'The two versions have the same words.'
      : 'Below, every part the tool changed. Choose whose words to keep.';
    $('compare-result').hidden = false;
    refresh();
  });

  $('compare-copy').addEventListener('click', async () => {
    try {
      await globalThis.navigator.clipboard.writeText($('compare-text').textContent);
      $('compare-status').textContent = 'Copied.';
    } catch {
      $('compare-status').textContent = 'Copying is blocked in this browser. Select the text and press Ctrl+C.';
    }
  });
}
