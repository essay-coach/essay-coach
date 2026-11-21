// Tests for public/js/diff.js. Run with: npm test (Node 20+, no dependencies).
// The fictional paragraphs were written by the team for testing. They are not anyone's real essay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, opcodes, editList, describeEdit, wordsKept } from '../public/js/diff.js';

const P1_ORIGINAL = 'Last year I have joined a volunteer program in my city. I teached children how to read and I am '
  + 'learning many things about patience. This experience make me want to study education, because I believe '
  + 'every children deserve a good teacher.';
const P1_MODEL = 'Last year I joined a volunteer program in my city. I taught children how to read, and I am learning '
  + 'many things about patience. This experience makes me want to study education because I believe every child '
  + 'deserves a good teacher.';
const S2_ORIGINAL = 'She dont likes to wrote essays, but she have a scholarship interview tomorrow.';
const S2_REFERENCE = "She doesn't like to write essays, but she has a scholarship interview tomorrow.";
const BRITISH = 'I want to study a programme that helps me organise community centres.';
const AMERICAN = 'I want to study a program that helps me organize community centers.';

const pairs = (edits) => edits.map((e) => [e.from, e.to]);

test('paragraph 1 gives six edit groups before splitting (same as the Python check)', () => {
  const groups = opcodes(tokenize(P1_ORIGINAL), tokenize(P1_MODEL)).filter((op) => op.tag !== 'equal');
  assert.equal(groups.length, 6);
});

test('rule 2 splits "children deserve" into two edits, so paragraph 1 lists seven edits', () => {
  const edits = editList(P1_ORIGINAL, P1_MODEL);
  assert.equal(edits.length, 7);
  assert.deepEqual(pairs(edits), [
    ['have', ''], ['teached', 'taught'], ['', ','], ['make', 'makes'], [',', ''],
    ['children', 'child'], ['deserve', 'deserves'],
  ]);
});

test('rule 3 marks the two comma edits as punctuation', () => {
  const punctuation = editList(P1_ORIGINAL, P1_MODEL).filter((e) => e.type === 'punctuation');
  assert.deepEqual(pairs(punctuation), [['', ','], [',', '']]);
});

test('rule 4 keeps one token of context around each edit', () => {
  const edits = editList(P1_ORIGINAL, P1_MODEL);
  assert.deepEqual(describeEdit(edits[0]), { original: 'I have joined', corrected: 'I joined' });
  assert.deepEqual(describeEdit(edits[2]), { original: 'read and', corrected: 'read, and' });
  assert.deepEqual(describeEdit(edits[4]), { original: 'education, because', corrected: 'education because' });
});

test('sentence 2 gives four edits, so "likes -> like" can no longer be missed', () => {
  assert.deepEqual(pairs(editList(S2_ORIGINAL, S2_REFERENCE)), [
    ['dont', "doesn't"], ['likes', 'like'], ['wrote', 'write'], ['have', 'has'],
  ]);
});

test('rule 1 treats straight and curly apostrophes as the same character', () => {
  assert.equal(editList(S2_REFERENCE, S2_REFERENCE.replace("'", '’')).length, 0);
});

test('British to American spelling shows up as three false edits (risk the prompt must prevent)', () => {
  assert.deepEqual(pairs(editList(BRITISH, AMERICAN)), [
    ['programme', 'program'], ['organise', 'organize'], ['centres', 'centers'],
  ]);
});

test('an unchanged paragraph gives no edits', () => {
  assert.deepEqual(editList(P1_MODEL, P1_MODEL), []);
});

test('markdown emphasis from the model is not an edit', async () => {
  const { editList } = await import('../public/js/diff.js');
  const original = 'This experience make me happy.';
  assert.equal(editList(original, 'This experience **makes** me happy.').length, 1);
});

test('wordsKept counts the words of the writer that are still there, not punctuation', () => {
  const kept = wordsKept(P1_ORIGINAL, P1_MODEL);
  // 42 words in the original. Not kept: "have" (removed), "teached", "make", "children", "deserve".
  assert.equal(kept.total, 42);
  assert.equal(kept.kept, 37);
  assert.equal(wordsKept('I like it.', 'I like it').share, 1, 'punctuation does not count');
  assert.deepEqual(wordsKept('', 'Anything here.'), { kept: 0, total: 0, share: 1 });
  assert.equal(wordsKept('One two three four.', 'Totally different text now.').kept, 0);
});
