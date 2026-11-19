// Turns the guarded edits of one paragraph into "slips" for the review screen, and builds the essay
// from the writer's decisions. Plain code, no DOM.
import { tokenizeWithOffsets, applyEdits } from './edits.js';
import { categorizeEdit } from './categorize.js';
import { sentenceAround, rebuildEssay } from './paragraphs.js';
import { newAttempt, choicesFor } from './attempt.js';

const isWord = (token) => /^[A-Za-z0-9]/.test(token.text);

// A missing or extra word leaves nothing to retype, so the slip is widened by one neighbouring word:
// "have joined" -> "joined", "student" -> "a student". Returns null when both neighbours belong to
// another edit or to another sentence.
function widen(edit, text, tokens, taken) {
  const free = (token) => Boolean(token) && isWord(token)
    && !taken.some(([from, to]) => token.start < to && from < token.end);
  const right = tokens.find((token) => token.start >= edit.end);
  let left = null;
  for (const token of tokens) {
    if (token.end > edit.start) break;
    left = token;
  }
  const insertion = edit.start === edit.end;
  if (free(right)) {
    return insertion
      ? { start: right.start, end: right.end, original: right.text, corrected: `${edit.corrected} ${right.text}` }
      : { start: edit.start, end: right.end, original: text.slice(edit.start, right.end), corrected: right.text };
  }
  if (free(left)) {
    return insertion
      ? { start: left.start, end: left.end, original: left.text, corrected: `${left.text} ${edit.corrected}` }
      : { start: left.start, end: edit.end, original: text.slice(left.start, edit.end), corrected: left.text };
  }
  return null;
}

// paragraph: {index, text} from splitParagraphs. edits: guardCorrection(paragraph.text, raw).edits.
// Each slip:
//   id            unique in the essay, for example "p2-e3"
//   paragraphIndex, start, end   position in paragraph.text (widened when a word is missing or extra)
//   original, corrected          the highlighted words and the model's fix for them
//   type          'word' | 'punctuation' (from the diff)
//   category      one entry of CATEGORY_LIST
//   optional      true for punctuation: shown under "Optional style suggestions", no attempt step
//   attemptable   false when there is nothing to retype (the fix is then shown at once)
//   sentence      {text, start, end}: the sentence around the slip, positions in paragraph.text
//   edit          the edit passed to applyEdits, with the slip's id
//   attempt       state from attempt.js
export function buildSlips(paragraph, edits) {
  const { text } = paragraph;
  const tokens = tokenizeWithOffsets(text);
  const taken = edits.map((edit) => [edit.start, edit.end]);
  return edits.map((raw) => {
    const id = `p${paragraph.index + 1}-${raw.id}`;
    const optional = raw.type === 'punctuation';
    let edit = { ...raw, id };
    let attemptable = !optional;
    if (!optional && (raw.start === raw.end || raw.corrected === '')) {
      const wide = widen(raw, text, tokens, taken);
      if (wide) {
        taken.push([wide.start, wide.end]);
        edit = { id, ...wide, type: raw.type, joinLeft: false, joinRight: false };
      } else {
        attemptable = false;
      }
    }
    return {
      id,
      paragraphIndex: paragraph.index,
      start: edit.start,
      end: edit.end,
      original: edit.original,
      corrected: edit.corrected,
      type: raw.type,
      category: categorizeEdit(raw, text),
      optional,
      attemptable,
      sentence: sentenceAround(text, edit.start, edit.end),
      edit,
      attempt: newAttempt({ optional, attemptable }),
    };
  });
}

// The essay with only the fixes the writer made or accepted. With no decision it is the original
// text, character for character.
export function essayWithDecisions(text, paragraphs, slips) {
  const replacements = paragraphs.map((paragraph) => {
    const mine = slips.filter((slip) => slip.paragraphIndex === paragraph.index);
    const { chosenIds, overrides } = choicesFor(mine);
    return applyEdits(paragraph.text, mine.map((slip) => slip.edit), chosenIds, overrides);
  });
  return rebuildEssay(text, paragraphs, replacements);
}
