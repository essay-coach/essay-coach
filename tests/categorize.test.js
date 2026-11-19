import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { diffEdits } from '../public/js/edits.js';
import { categorizeEdit, CATEGORY_LIST, CATEGORY_LABELS } from '../public/js/categorize.js';

// The edit that `text` -> `fixed` produces, categorised with `text` as context.
function categoryOf(text, fixed) {
  const edits = diffEdits(text, fixed);
  assert.equal(edits.length, 1, `${text} -> ${fixed} should be one edit`);
  return categorizeEdit(edits[0], text);
}

test('every category has a label', () => {
  assert.equal(CATEGORY_LIST.length, 11);
  for (const category of CATEGORY_LIST) assert.ok(CATEGORY_LABELS[category], category);
});

test('rules on typical single edits', () => {
  const cases = [
    ['I am student.', 'I am a student.', 'article'],
    ['I am interested on science.', 'I am interested in science.', 'preposition'],
    ['I live in indonesia.', 'I live in Indonesia.', 'capitalization'],
    ['I will recieve the letter.', 'I will receive the letter.', 'spelling'],
    ['Last year I go to Bandung.', 'Last year I went to Bandung.', 'verb tense'],
    ['I have learn a lot.', 'I have learned a lot.', 'verb form'],
    ['I goed there.', 'I went there.', 'verb form'],
    ['I read many book.', 'I read many books.', 'noun number'],
    ['She work hard.', 'She works hard.', 'subject-verb agreement'],
    ['The students is ready.', 'The students are ready.', 'subject-verb agreement'],
    ['Last year I have joined a club.', 'Last year I joined a club.', 'verb tense'],
    ['It is a beautiful plan.', 'It is a detailed plan.', 'other'],
  ];
  for (const [text, fixed, expected] of cases) {
    assert.equal(categoryOf(text, fixed), expected, `${text} -> ${fixed}`);
  }
});

test('the same words in another order are a word-order slip', () => {
  const edit = { original: 'only can', corrected: 'can only', type: 'word', start: 2, end: 10 };
  assert.equal(categorizeEdit(edit, 'I only can come on Monday.'), 'word order');
});

test('punctuation edits, also when a joining word goes with them', () => {
  assert.equal(categorizeEdit({ original: '', corrected: ',', type: 'punctuation', start: 3, end: 3 }, 'Yes I do.'), 'punctuation');
  assert.equal(categorizeEdit({ original: ', and', corrected: '.', type: 'word', start: 9, end: 14 }, 'I like it, and I stay.'), 'punctuation');
});

// Agreement with the answer keys. An error counts as agreed when the category of its first edit is
// the key's category. The rules were written before looking at the keys and are not tuned to them.
function agreement(file) {
  const { paragraphs } = JSON.parse(readFileSync(`public/test/${file}`, 'utf8'));
  let total = 0;
  let agreed = 0;
  for (const paragraph of paragraphs) {
    const edits = diffEdits(paragraph.original, paragraph.reference);
    for (const error of paragraph.errors) {
      total += 1;
      const [original, corrected] = error.edits[0];
      const edit = edits.find((e) => e.original === original && e.corrected === corrected)
        ?? edits.find((e) => original !== '' && e.original.includes(original) && e.corrected.includes(corrected));
      if (edit && categorizeEdit(edit, paragraph.original) === error.category) agreed += 1;
    }
  }
  return { total, agreed };
}

test('agreement with the 52 key errors of the main test set', (t) => {
  const { total, agreed } = agreement('paragraphs.json');
  t.diagnostic(`categorize agreement, main set: ${agreed}/${total}`);
  assert.equal(total, 52);
  assert.ok(agreed / total >= 0.85, `agreement ${agreed}/${total}`);
});

test('agreement with the 20 planted errors of the held-out set', (t) => {
  const { total, agreed } = agreement('heldout.json');
  t.diagnostic(`categorize agreement, held-out set: ${agreed}/${total}`);
  assert.equal(total, 20);
  assert.ok(agreed / total >= 0.85, `agreement ${agreed}/${total}`);
});
