import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { diffEdits, applyEdits } from '../public/js/edits.js';
import { guardCorrection } from '../public/js/guard.js';
import { splitParagraphs } from '../public/js/paragraphs.js';
import { buildSlips, essayWithDecisions } from '../public/js/slips.js';
import { submitAttempt, showFix, decide } from '../public/js/attempt.js';

const paragraphOf = (text) => ({ index: 0, text, start: 0, end: text.length });
const squeeze = (text) => text.replace(/\s+/g, ' ').trim();
const accept = (slip) => { slip.attempt = decide(showFix(slip.attempt), 'accept'); };

test('an extra word is widened by its neighbour, so there is something to retype', () => {
  const text = 'Last year I have joined a club.';
  const [slip] = buildSlips(paragraphOf(text), diffEdits(text, 'Last year I joined a club.'));
  assert.deepEqual([slip.original, slip.corrected, slip.attemptable], ['have joined', 'joined', true]);
  assert.equal(text.slice(slip.start, slip.end), 'have joined');
  assert.equal(slip.category, 'verb tense');
  assert.equal(slip.sentence.text, text);
  assert.equal(slip.attempt.state, 'open');
  assert.equal(slip.id, 'p1-e1');
});

test('a missing word is widened too, and two slips never share a word', () => {
  const text = 'I am student at university.';
  const slips = buildSlips(paragraphOf(text), diffEdits(text, 'I am a student at the university.'));
  assert.deepEqual(slips.map((s) => [s.original, s.corrected, s.category]), [
    ['student', 'a student', 'article'], ['university', 'the university', 'article'],
  ]);
  slips.forEach(accept);
  assert.equal(essayWithDecisions(text, [paragraphOf(text)], slips), 'I am a student at the university.');
});

test('punctuation edits are optional suggestions without an attempt step', () => {
  const text = 'However I stayed.';
  const edits = diffEdits(text, 'However, I stayed.');
  const [slip] = buildSlips(paragraphOf(text), edits);
  assert.deepEqual([slip.optional, slip.category, slip.attempt.state], [true, 'punctuation', 'revealed']);
  accept(slip);
  assert.equal(essayWithDecisions(text, [paragraphOf(text)], [slip]), 'However, I stayed.');
});

test('with no decision the essay is unchanged, character for character', () => {
  const essay = '  Last year I have joined a club.\n\n\nI teached children every weeks.  \n';
  const paragraphs = splitParagraphs(essay);
  const fixed = ['Last year I joined a club.', 'I taught children every week.'];
  const slips = paragraphs.flatMap((p, i) => buildSlips(p, guardCorrection(p.text, fixed[i]).edits));
  assert.equal(slips.length, 3);
  assert.deepEqual(slips.map((s) => s.id), ['p1-e1', 'p2-e1', 'p2-e2']);
  assert.equal(essayWithDecisions(essay, paragraphs, slips), essay);

  // One fix by the writer in other words, one accepted, one left open.
  slips[0].attempt = submitAttempt(slips[0].attempt, 'became a member of', 'correct');
  accept(slips[1]);
  assert.equal(
    essayWithDecisions(essay, paragraphs, slips),
    '  Last year I became a member of a club.\n\n\nI taught children every weeks.  \n',
  );
});

test('on both answer keys, accepting every slip gives the same text as applying every edit', () => {
  for (const file of ['paragraphs.json', 'heldout.json']) {
    const { paragraphs } = JSON.parse(readFileSync(`public/test/${file}`, 'utf8'));
    for (const item of paragraphs) {
      const edits = diffEdits(item.original, item.reference);
      const paragraph = paragraphOf(item.original);
      const slips = buildSlips(paragraph, edits);
      assert.equal(slips.length, edits.length, item.id);
      assert.equal(essayWithDecisions(item.original, [paragraph], slips), item.original, item.id);
      for (const slip of slips) {
        assert.equal(item.original.slice(slip.start, slip.end), slip.original, `${item.id} ${slip.id}`);
        assert.ok(slip.sentence.start <= slip.start && slip.end <= slip.sentence.end, `${item.id} ${slip.id}`);
        accept(slip);
      }
      const all = applyEdits(item.original, edits, edits.map((edit) => edit.id));
      assert.equal(squeeze(essayWithDecisions(item.original, [paragraph], slips)), squeeze(all), item.id);
    }
  }
});
