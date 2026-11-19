// Tests for public/js/edits.js. Run with: npm test (Node 20+, no dependencies).
// Every paragraph here is fictional and was written for testing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tokenize, editList } from '../public/js/diff.js';
import { tokenizeWithOffsets, diffEdits, applyEdits } from '../public/js/edits.js';

const P1_ORIGINAL = 'Last year I have joined a volunteer program in my city. I teached children how to read and I am '
  + 'learning many things about patience. This experience make me want to study education, because I believe '
  + 'every children deserve a good teacher.';
const P1_MODEL = 'Last year I joined a volunteer program in my city. I taught children how to read, and I am learning '
  + 'many things about patience. This experience makes me want to study education because I believe every child '
  + 'deserves a good teacher.';

const ids = (edits) => edits.map((e) => e.id);
const pairs = (edits) => edits.map((e) => [e.original, e.corrected]);
const applyAll = (original, corrected) => {
  const edits = diffEdits(original, corrected);
  return applyEdits(original, edits, ids(edits));
};
const KEY = JSON.parse(readFileSync(new URL('../public/test/paragraphs.json', import.meta.url), 'utf8'));

test('tokens carry offsets that point back into the text, also with curly apostrophes', () => {
  const text = 'I don’t  know,\nyet.';
  const tokens = tokenizeWithOffsets(text);
  assert.deepEqual(tokens.map((t) => t.text), ['I', "don't", 'know', ',', 'yet', '.']);
  assert.equal(text.slice(tokens[1].start, tokens[1].end), 'don’t');
  assert.deepEqual(tokens.map((t) => t.text), tokenize(text));
});

test('diffEdits lists the same changes as editList, each with a position on the original', () => {
  const edits = diffEdits(P1_ORIGINAL, P1_MODEL);
  assert.deepEqual(pairs(edits), editList(P1_ORIGINAL, P1_MODEL).map((e) => [e.from, e.to]));
  assert.deepEqual(ids(edits), ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']);
  for (const edit of edits) assert.equal(P1_ORIGINAL.slice(edit.start, edit.end), edit.original);
  assert.deepEqual(edits.filter((e) => e.type === 'punctuation').map((e) => e.id), ['e3', 'e5']);
  // The comma is inserted right after "read".
  assert.equal(edits[2].start, edits[2].end);
  assert.equal(P1_ORIGINAL.slice(edits[2].start - 4, edits[2].start), 'read');
});

test('no chosen edit gives the original text exactly', () => {
  const messy = '  Last year  I have joined.\n\nI teached children ,and I learn .  ';
  const edits = diffEdits(messy, 'Last year I joined. I taught children, and I learned.');
  assert.ok(edits.length > 0);
  assert.equal(applyEdits(messy, edits, []), messy);
  assert.equal(applyEdits(messy, edits, new Set()), messy);
  assert.equal(applyEdits(messy, edits, undefined), messy);
  assert.equal(applyEdits(messy, edits, ['no-such-id']), messy);
});

test('all edits chosen gives the corrected text', () => {
  assert.equal(applyAll(P1_ORIGINAL, P1_MODEL), P1_MODEL);
});

test('the 25 test paragraphs: all edits give the reference, no edits give the original', () => {
  for (const p of KEY.paragraphs) {
    const edits = diffEdits(p.original, p.reference);
    assert.equal(applyEdits(p.original, edits, ids(edits)), p.reference, p.id);
    assert.equal(applyEdits(p.original, edits, []), p.original, p.id);
    for (const edit of edits) {
      const one = applyEdits(p.original, edits, [edit.id]);
      assert.deepEqual(pairs(diffEdits(p.original, one)), [[edit.original, edit.corrected]], `${p.id} ${edit.id}`);
    }
  }
});

test('only the chosen edits are applied', () => {
  const edits = diffEdits(P1_ORIGINAL, P1_MODEL);
  const text = applyEdits(P1_ORIGINAL, edits, ['e2', 'e4']);
  assert.equal(text, P1_ORIGINAL.replace('teached', 'taught').replace('make', 'makes'));
});

test("the writer's own wording replaces the model's fix", () => {
  const edits = diffEdits(P1_ORIGINAL, P1_MODEL);
  const text = applyEdits(P1_ORIGINAL, edits, new Set(['e2', 'e6']), { e2: ' showed ', e6: 'kid', e4: 'ignored' });
  assert.equal(text, P1_ORIGINAL.replace('teached', 'showed').replace('every children', 'every kid'));
  const inserted = diffEdits('It sends simple message.', 'It sends a simple message.');
  assert.equal(applyEdits('It sends simple message.', inserted, ['e1'], { e1: 'the' }), 'It sends the simple message.');
  assert.equal(applyEdits('It sends simple message.', inserted, ['e1'], { e1: '' }), 'It sends simple message.');
});

test('a deleted word leaves no double space and no space before a full stop', () => {
  assert.equal(applyAll('Last year I have joined a club.', 'Last year I joined a club.'), 'Last year I joined a club.');
  assert.equal(applyAll('I went there yesterday.', 'I went there.'), 'I went there.');
  assert.equal(applyAll('Actually I agree.', 'I agree.'), 'I agree.');
  assert.equal(applyAll('We discussed about the plan.', 'We discussed the plan.'), 'We discussed the plan.');
});

test('inserted words and punctuation get the right spacing', () => {
  assert.equal(applyAll('I am student', 'I am a student.'), 'I am a student.');
  assert.equal(applyAll('students books', "students' books"), "students' books");
  assert.equal(applyAll('He said hello) to me', 'He said (hello) to me'), 'He said (hello) to me');
  assert.equal(applyAll('village is small', 'My village is small'), 'My village is small');
  assert.equal(applyAll('a long term goal', 'a long-term goal'), 'a long-term goal');
  assert.equal(applyAll('a long-term goal', 'a long term goal'), 'a long term goal');
  assert.equal(applyAll('on the 5 floor', 'on the 5th floor'), 'on the 5th floor');
});

test('whitespace outside the edits is kept', () => {
  const original = 'First  line have two spaces.\n\n\tSecond paragraph are here .';
  const corrected = 'First line has two spaces. Second paragraph is here.';
  assert.equal(applyAll(original, corrected), 'First  line has two spaces.\n\n\tSecond paragraph is here .');
});

test('changes never fuse two words into one', () => {
  assert.deepEqual(tokenize(applyAll('a well-known fact', 'a well known fact')), tokenize('a well known fact'));
  assert.deepEqual(tokenize(applyAll('a-b c', 'a x c')), ['a', 'x', 'c']);
  assert.deepEqual(tokenize(applyAll("rock' roll", "rock ' n roll")), ['rock', "'", 'n', 'roll']);
});

test('broken or overlapping edits are skipped instead of damaging the text', () => {
  const text = 'One two three.';
  const edits = [
    { id: 'a', start: 4, end: 7, original: 'two', corrected: '2' },
    { id: 'b', start: 5, end: 9, original: 'wo t', corrected: 'X' },
    { id: 'c', start: 50, end: 60, original: '', corrected: 'Y' },
    { id: 'd', start: 3, end: 1, original: '', corrected: 'Z' },
    null,
  ];
  assert.equal(applyEdits(text, edits, ['a', 'b', 'c', 'd']), 'One 2 three.');
});

test('random changes: none chosen gives the original, all chosen gives the corrected tokens', () => {
  let seed = 20261119;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const words = ['the', 'a', 'have', 'been', 'study', 'studies', 'in', 'on', '2023', '7', 'since', "don't",
    'teachers', ',', '.', '-', "'", '(', ')', '"', 'I', 'village'];
  const gaps = [' ', ' ', ' ', ' ', '', '  ', '\n'];
  const write = (tokens) => tokens.map((t) => t + pick(gaps)).join('');
  for (let round = 0; round < 400; round += 1) {
    const base = Array.from({ length: 4 + Math.floor(random() * 12) }, () => pick(words));
    const changed = [];
    for (const token of base) {
      const roll = random();
      if (roll < 0.12) continue;
      if (roll < 0.24) changed.push(pick(words));
      else changed.push(token);
      if (random() < 0.12) changed.push(pick(words));
    }
    const original = write(base);
    const corrected = write(changed);
    const edits = diffEdits(original, corrected);
    assert.equal(applyEdits(original, edits, []), original, `round ${round}`);
    assert.deepEqual(tokenize(applyEdits(original, edits, ids(edits))), tokenize(corrected),
      `round ${round}: ${JSON.stringify([original, corrected])}`);
    const half = ids(edits).filter(() => random() < 0.5);
    assert.equal(typeof applyEdits(original, edits, half), 'string');
  }
});

test('a word replaced by punctuation leaves no space before it (review R1-08)', () => {
  assert.equal(applyAll('I like tea and coffee and milk.', 'I like tea, coffee and milk.'), 'I like tea, coffee and milk.');
  assert.equal(applyAll('I am a student - but I work.', 'I am a student, but I work.'), 'I am a student, but I work.');
  assert.equal(applyAll('I was tired so I slept.', 'I was tired; I slept.'), 'I was tired; I slept.');
  assert.equal(applyAll('I went to school yesterday', 'I went to school.'), 'I went to school.');
  // The same on the other side: no space after an opening bracket.
  assert.equal(applyAll('He said x hello) to me', 'He said (hello) to me'), 'He said (hello) to me');
  // A word replaced by a word keeps its spaces, and the writer's own word is spaced like a word.
  const edits = diffEdits('I like tea and coffee and milk.', 'I like tea, coffee and milk.');
  assert.equal(applyEdits('I like tea and coffee and milk.', edits, ['e1'], { e1: 'with' }), 'I like tea with coffee and milk.');
  assert.equal(applyEdits('I like tea and coffee and milk.', edits, ['e1'], { e1: ';' }), 'I like tea; coffee and milk.');
});

test('an empty answer of the writer never deletes a word (review R1-10)', () => {
  const text = 'I has a cat and dog';
  const edits = diffEdits(text, 'I have a cat and dog');
  assert.equal(applyEdits(text, edits, ['e1'], { e1: '' }), text);
  assert.equal(applyEdits(text, edits, ['e1'], { e1: '   ' }), text);
  assert.equal(applyEdits(text, edits, ['e1']), 'I have a cat and dog');
  // A deletion the model proposed is still a deletion when the writer accepts it with an empty answer.
  const deletion = diffEdits('We discussed about the plan.', 'We discussed the plan.');
  assert.equal(applyEdits('We discussed about the plan.', deletion, ['e1'], { e1: '' }), 'We discussed the plan.');
});

test('a word with accented letters is one token (review R1-11)', () => {
  assert.deepEqual(tokenize('My résumé isn’t ready, señor.'), ['My', 'résumé', "isn't", 'ready', ',', 'señor', '.']);
  assert.deepEqual(pairs(diffEdits('My résumé are ready.', 'My résumé is ready.')), [['are', 'is']]);
  assert.equal(applyAll('Her fiancé live in Medan.', 'Her fiancé lives in Medan.'), 'Her fiancé lives in Medan.');
  // The writer's own accented word is spaced like a word.
  const inserted = diffEdits('It is simple idea.', 'It is a simple idea.');
  assert.equal(applyEdits('It is simple idea.', inserted, ['e1'], { e1: 'élan' }), 'It is élan simple idea.');
});
