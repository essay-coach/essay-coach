import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  countWords, splitParagraphs, splitSentences, sentenceAround, rebuildEssay,
} from '../public/js/paragraphs.js';

test('countWords counts words, not punctuation', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords("I graduated in 2024, and I don't regret it."), 9);
  assert.equal(countWords('  well-known   teacher \n'), 2);
});

test('splitParagraphs: blank lines separate paragraphs and offsets point into the essay', () => {
  const essay = '  First paragraph,\nstill the first.\n\n\nSecond one.  \r\n\r\nThird.\n';
  const parts = splitParagraphs(essay);
  assert.deepEqual(parts.map((p) => p.text), ['First paragraph,\nstill the first.', 'Second one.', 'Third.']);
  for (const p of parts) assert.equal(essay.slice(p.start, p.end), p.text);
  assert.deepEqual(parts.map((p) => p.index), [0, 1, 2]);
});

test('splitParagraphs: without blank lines every line break starts a paragraph', () => {
  const essay = 'One.\nTwo.\r\nThree.';
  const parts = splitParagraphs(essay);
  assert.deepEqual(parts.map((p) => p.text), ['One.', 'Two.', 'Three.']);
  for (const p of parts) assert.equal(essay.slice(p.start, p.end), p.text);
  assert.deepEqual(splitParagraphs('   \n \n'), []);
});

test('splitSentences keeps offsets and does not split at abbreviations or small letters', () => {
  const text = 'I met Dr. Sari in 2024. She said "Go on." Then I applied, e.g. to two programs. it worked!';
  const parts = splitSentences(text);
  assert.deepEqual(parts.map((s) => s.text), [
    'I met Dr. Sari in 2024.', 'She said "Go on."', 'Then I applied, e.g. to two programs. it worked!',
  ]);
  for (const s of parts) assert.equal(text.slice(s.start, s.end), s.text);
});

test('sentenceAround returns the sentence that holds a range', () => {
  const text = 'Last year I have joined a club. I teached children.';
  const at = text.indexOf('teached');
  assert.equal(sentenceAround(text, at, at + 7).text, 'I teached children.');
  assert.equal(sentenceAround(text, 12, 16).text, 'Last year I have joined a club.');
  assert.equal(sentenceAround('no full stop here', 3, 3).text, 'no full stop here');
});

test('rebuildEssay swaps paragraphs and keeps everything between them', () => {
  const essay = '\n One.\n\n\n  Two.  \n';
  const parts = splitParagraphs(essay);
  assert.equal(rebuildEssay(essay, parts, parts.map((p) => p.text)), essay);
  assert.equal(rebuildEssay(essay, parts, ['1.', undefined]), '\n 1.\n\n\n  Two.  \n');
});
