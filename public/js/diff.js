// Word-level diff that turns "original paragraph" + "corrected paragraph" into an error list.
// Pure functions, no AI: the list comes from code, so an error the model forgets to explain still shows up.
//
// Processing rules (from the team's QC on Nov 19, 2026):
//   1. Normalize curly apostrophes and quotes before comparing.
//   2. Split a replace group into word-by-word edits when both sides have the same number of tokens.
//   3. Give punctuation-only edits their own type, so the UI can hide them.
//   4. Keep one token of context on each side of an edit.

// A word is a run of letters in any script, so "résumé" is one word and not four tokens. The Python twin
// of this pattern is TOKEN_RE in scripts/build_test_set.py.
export const TOKEN_RE = /\p{L}+(?:'\p{L}+)?|\d+|[^\s\p{L}\d]/gu;
export const PUNCTUATION_RE = /^[^\s\p{L}\d]$/u;

export function normalize(text) {
  return text
    .replace(/\*\*|__/g, '') // Markdown emphasis from the model is formatting, not a correction.
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"');
}

export function tokenize(text) {
  return normalize(text).match(TOKEN_RE) ?? [];
}

// Longest common subsequence on tokens, grouped into opcodes like Python's difflib:
// { tag: 'equal' | 'replace' | 'delete' | 'insert', i1, i2, j1, j2 }
export function opcodes(a, b) {
  const n = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const steps = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      steps.push({ kind: 'equal', i, j });
      i += 1;
      j += 1;
    } else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      steps.push({ kind: 'insert', i, j });
      j += 1;
    } else {
      steps.push({ kind: 'delete', i, j });
      i += 1;
    }
  }

  const ops = [];
  let k = 0;
  while (k < steps.length) {
    const start = steps[k];
    let iEnd = start.i;
    let jEnd = start.j;
    if (start.kind === 'equal') {
      while (k < steps.length && steps[k].kind === 'equal') {
        iEnd += 1;
        jEnd += 1;
        k += 1;
      }
      ops.push({ tag: 'equal', i1: start.i, i2: iEnd, j1: start.j, j2: jEnd });
    } else {
      while (k < steps.length && steps[k].kind !== 'equal') {
        if (steps[k].kind === 'delete') iEnd += 1;
        else jEnd += 1;
        k += 1;
      }
      let tag = 'replace';
      if (iEnd === start.i) tag = 'insert';
      else if (jEnd === start.j) tag = 'delete';
      ops.push({ tag, i1: start.i, i2: iEnd, j1: start.j, j2: jEnd });
    }
  }
  return ops;
}

function makeEdit(a, i1, i2, from, to) {
  const tokens = [...from, ...to];
  const punctuationOnly = tokens.length > 0 && tokens.every((t) => PUNCTUATION_RE.test(t));
  return {
    from: from.join(' '),
    to: to.join(' '),
    before: a[i1 - 1] ?? '',
    after: a[i2] ?? '',
    type: punctuationOnly ? 'punctuation' : 'word',
  };
}

export function editList(original, corrected) {
  const a = tokenize(original);
  const b = tokenize(corrected);
  const edits = [];
  for (const op of opcodes(a, b)) {
    if (op.tag === 'equal') continue;
    const from = a.slice(op.i1, op.i2);
    const to = b.slice(op.j1, op.j2);
    if (op.tag === 'replace' && from.length === to.length && from.length > 1) {
      from.forEach((token, offset) => {
        if (token !== to[offset]) {
          edits.push(makeEdit(a, op.i1 + offset, op.i1 + offset + 1, [token], [to[offset]]));
        }
      });
    } else {
      edits.push(makeEdit(a, op.i1, op.i2, from, to));
    }
  }
  return edits;
}

export function joinTokens(tokens) {
  return tokens
    .filter((t) => t !== '')
    .join(' ')
    .replace(/\s+([,.;:!?)])/g, '$1')
    .replace(/([(])\s+/g, '$1');
}

// Human-readable pair for the UI, for example { original: 'I have joined', corrected: 'I joined' }.
export function describeEdit(edit) {
  const split = (s) => (s === '' ? [] : s.split(' '));
  return {
    original: joinTokens([edit.before, ...split(edit.from), edit.after]),
    corrected: joinTokens([edit.before, ...split(edit.to), edit.after]),
  };
}

// "Your own words kept" (team decision, Nov 21, 2026): how many words of the writer's text are still in
// the final text, in the same order. Words only, punctuation is not counted. Plain code, no AI.
export function wordsKept(original, final) {
  const words = (text) => tokenize(text).filter((token) => !PUNCTUATION_RE.test(token));
  const a = words(original);
  const b = words(final);
  let kept = 0;
  for (const op of opcodes(a, b)) if (op.tag === 'equal') kept += op.i2 - op.i1;
  return { kept, total: a.length, share: a.length === 0 ? 1 : kept / a.length };
}
