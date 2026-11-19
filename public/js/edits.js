// Positioned edits for the essay view. Pure functions, no AI.
// Same word-level diff as diff.js (word-by-word split, 'punctuation' type), but every edit carries character
// offsets on the ORIGINAL text, so the page can underline the exact words and apply only the fixes the writer
// accepts. The essay is never rewritten as a whole: applyEdits changes nothing unless an edit id is chosen.
import { TOKEN_RE, PUNCTUATION_RE, normalize, opcodes } from './diff.js';

const CLOSING_PUNCTUATION = /[,.;:!?)\]}]/;
const OPENING_PUNCTUATION = /[(\[{"'“‘]/;
const ALPHANUMERIC = /[\p{L}\d]/u;
const isSpace = (ch) => ch !== undefined && /\s/.test(ch);

// Same length as the input, so offsets stay valid.
function straightQuotes(text) {
  return text.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"');
}

// Tokens with character offsets: [{ text, start, end }]. `text` is the form used for comparing
// (straight quotes); text.slice(start, end) gives the characters the writer typed.
export function tokenizeWithOffsets(text) {
  const source = straightQuotes(String(text ?? ''));
  return Array.from(source.matchAll(TOKEN_RE), (m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
}

// Edits that turn `original` into `corrected`, positioned on the original text:
//   [{ id, start, end, original, corrected, type, joinLeft, joinRight }]
// - A replacement or deletion covers original.slice(start, end). An insertion has start === end.
// - type is 'punctuation' when only punctuation changes, otherwise 'word'.
// - joinLeft / joinRight say whether the corrected text has no space on that side of the change
//   (a comma joins to the left, an opening bracket to the right, a hyphen on both sides).
export function diffEdits(original, corrected) {
  const source = String(original ?? '');
  const model = String(corrected ?? '');
  // Markdown emphasis from the model is formatting, not a correction, unless the writer used it too.
  const target = /\*\*|__/.test(source) ? straightQuotes(model) : normalize(model);
  const a = tokenizeWithOffsets(source);
  const b = tokenizeWithOffsets(target);
  const touching = (left, right) => left !== undefined && right !== undefined && left.end === right.start;
  const edits = [];

  const add = (i1, i2, j1, j2) => {
    const inserts = j2 > j1;
    const joinLeft = touching(b[j1 - 1], b[j1]);
    const joinRight = inserts ? touching(b[j2 - 1], b[j2]) : joinLeft;
    let start;
    let end;
    if (i2 > i1) {
      start = a[i1].start;
      end = a[i2 - 1].end;
    } else {
      // Insertion point: right after the previous word, or right before the next word when the new text
      // attaches to it or when there is no previous word.
      const beforeNext = i1 === 0 || (joinRight && !joinLeft && i1 < a.length);
      start = beforeNext ? (a[i1]?.start ?? source.length) : a[i1 - 1].end;
      end = start;
    }
    const changed = [...a.slice(i1, i2), ...b.slice(j1, j2)];
    edits.push({
      id: `e${edits.length + 1}`,
      start,
      end,
      original: source.slice(start, end),
      corrected: inserts ? target.slice(b[j1].start, b[j2 - 1].end) : '',
      type: changed.every((t) => PUNCTUATION_RE.test(t.text)) ? 'punctuation' : 'word',
      joinLeft,
      joinRight,
    });
  };

  for (const op of opcodes(a.map((t) => t.text), b.map((t) => t.text))) {
    if (op.tag === 'equal') continue;
    const length = op.i2 - op.i1;
    if (op.tag === 'replace' && length === op.j2 - op.j1 && length > 1) {
      for (let k = 0; k < length; k += 1) {
        if (a[op.i1 + k].text !== b[op.j1 + k].text) add(op.i1 + k, op.i1 + k + 1, op.j1 + k, op.j1 + k + 1);
      }
    } else {
      add(op.i1, op.i2, op.j1, op.j2);
    }
  }
  return edits;
}

function spaceBefore(text, index) {
  let n = 0;
  while (index - n > 0 && isSpace(text[index - n - 1])) n += 1;
  return n;
}

function spaceAfter(text, index) {
  let n = 0;
  while (index + n < text.length && isSpace(text[index + n])) n += 1;
  return n;
}

// Removing a word must not leave a double space or a space before a full stop.
function deletionPatch(source, start, end, join) {
  const left = spaceBefore(source, start);
  const right = spaceAfter(source, end);
  if (start - left === 0) return { from: start, to: end + right, text: '' };
  if (end + right === source.length) return { from: start - left, to: end, text: '' };
  if (join || (right === 0 && CLOSING_PUNCTUATION.test(source[end]))) {
    return { from: start - left, to: end + right, text: '' };
  }
  if (left === 0 && right === 0) return { from: start, to: end, text: ' ' };
  if (left === 0 || right === 0) return { from: start, to: end, text: '' };
  // Whitespace on both sides: keep one of the two gaps, and prefer the one with a line break.
  return /\n/.test(source.slice(end, end + right))
    ? { from: start - left, to: end, text: '' }
    : { from: start, to: end + right, text: '' };
}

// Adding a word needs one space; adding a comma needs none before it.
function insertionPatch(source, at, text, joinLeft, joinRight) {
  const before = spaceBefore(source, at);
  const after = spaceAfter(source, at);
  if (before > 0 || at === 0) {
    // Right before the next word (or at the very start).
    return { from: at, to: at, text: text + (joinRight || at === source.length ? '' : ' ') };
  }
  if (at + after === source.length) return { from: at, to: at, text: (joinLeft ? '' : ' ') + text };
  const gap = source.slice(at, at + after);
  return { from: at, to: at + after, text: (joinLeft ? '' : ' ') + text + (joinRight ? '' : gap || ' ') };
}

function toPatch(source, edit, override) {
  const { start, end } = edit ?? {};
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > source.length) {
    return null;
  }
  const own = typeof override === 'string';
  const text = own ? override.trim() : String(edit.corrected ?? '');
  // An empty answer of the writer is not a wish to delete: the writer's words stay as they are.
  if (own && text === '' && String(edit.corrected ?? '') !== '') return null;
  if (end > start) {
    if (text !== '') {
      // A word replaced by a comma or a full stop: the space before it goes too ("tea and coffee" ->
      // "tea, coffee", not "tea , coffee"). Same for the space after an opening bracket or quote.
      const from = edit.joinLeft && CLOSING_PUNCTUATION.test(text[0]) ? start - spaceBefore(source, start) : start;
      const to = edit.joinRight && OPENING_PUNCTUATION.test(text[text.length - 1]) ? end + spaceAfter(source, end) : end;
      return { from, to, text };
    }
    return deletionPatch(source, start, end, edit.corrected === '' && Boolean(edit.joinLeft && edit.joinRight));
  }
  if (text === '') return null;
  // The writer's own wording is spaced like a word unless it starts or ends with punctuation.
  const joinLeft = Boolean(edit.joinLeft) && !(own && ALPHANUMERIC.test(text[0]));
  const joinRight = Boolean(edit.joinRight) && !(own && ALPHANUMERIC.test(text[text.length - 1]));
  return insertionPatch(source, start, text, joinLeft, joinRight);
}

// True when writing `left` and `right` next to each other would fuse two tokens into one
// (for example "5" + "0", or letters on both sides of an apostrophe).
function fuses(left, right) {
  let i = left.length;
  while (i > 0 && !isSpace(left[i - 1])) i -= 1;
  let j = 0;
  while (j < right.length && !isSpace(right[j])) j += 1;
  const l = left.slice(i);
  const r = right.slice(0, j);
  if (l === '' || r === '') return false;
  const texts = (s) => tokenizeWithOffsets(s).map((t) => t.text);
  return texts(l + r).join('\n') !== [...texts(l), ...texts(r)].join('\n');
}

// Returns the original text with only the chosen edits applied.
// - chosenIds: array or Set of edit ids. overrides[id] = the writer's own wording for that edit.
// - No chosen edit -> the original text, character for character.
// - All edits chosen -> the same tokens as the corrected text. Whitespace outside the edits is kept.
export function applyEdits(original, edits, chosenIds, overrides = {}) {
  const source = String(original ?? '');
  const chosen = new Set(chosenIds ?? []);
  const patches = [];
  for (const edit of edits ?? []) {
    if (!edit || !chosen.has(edit.id)) continue;
    const override = overrides && Object.hasOwn(overrides, edit.id) ? overrides[edit.id] : undefined;
    const patch = toPatch(source, edit, override);
    if (patch) patches.push(patch);
  }
  patches.sort((x, y) => x.from - y.from || x.to - y.to);

  let out = '';
  let cursor = 0;
  const append = (piece) => {
    if (piece !== '') out += fuses(out, piece) ? ` ${piece}` : piece;
  };
  for (const patch of patches) {
    if (patch.from < cursor) continue; // Overlapping edits: the earlier one wins.
    append(source.slice(cursor, patch.from));
    append(patch.text);
    cursor = patch.to;
  }
  append(source.slice(cursor));
  return out;
}
