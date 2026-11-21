// Tests for public/js/compare.js ("Bring back your own words"). Run with: npm test.
// The paragraphs are fictional and were written by the team for testing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDom } from './helpers/fake-dom.js';
import {
  compareDrafts, mergeDrafts, ownWordShare, compareInputProblem, startCompare, MAX_COMPARE_WORDS,
} from '../public/js/compare.js';

const OWN = 'Since 2022 I teach children in my village to read every Saturday. Many of them have no books at home.';
const TOOL = 'Since 2022, I have devoted my Saturdays to teaching children in my village to read. Many of them lack access to books at home.';

const changedIndexes = (parts) => parts.flatMap((part, index) => (part.kind === 'changed' ? [index] : []));

test('compareDrafts splits the two texts into same and changed parts', () => {
  const parts = compareDrafts(OWN, TOOL);
  assert.ok(parts.some((part) => part.kind === 'same'));
  const changed = parts.filter((part) => part.kind === 'changed');
  assert.ok(changed.length >= 2);
  assert.ok(changed.some((part) => part.tool.includes('lack')));
});

test('mergeDrafts keeps the tool text by default and gives back the own text when every part is chosen', () => {
  const parts = compareDrafts(OWN, TOOL);
  assert.equal(mergeDrafts(parts), TOOL);
  assert.equal(mergeDrafts(parts, new Set(changedIndexes(parts))), OWN);
});

test('every word of a merged text comes from one of the two texts', () => {
  const parts = compareDrafts(OWN, TOOL);
  const firstHalf = new Set(changedIndexes(parts).slice(0, 1));
  const merged = mergeDrafts(parts, firstHalf).match(/\p{L}+/gu);
  const known = new Set([...OWN.match(/\p{L}+/gu), ...TOOL.match(/\p{L}+/gu)]);
  for (const word of merged) assert.ok(known.has(word), `${word} is in neither text`);
});

test('ownWordShare counts the words that come from the own paragraph', () => {
  const parts = compareDrafts('I like it.', 'I really like it.');
  assert.deepEqual(ownWordShare(parts), { own: 3, total: 4 });
  assert.deepEqual(ownWordShare(parts, new Set(changedIndexes(parts))), { own: 3, total: 3 });
});

test('compareInputProblem asks for both texts and one paragraph of limited length', () => {
  assert.match(compareInputProblem('', TOOL), /both versions/);
  assert.match(compareInputProblem(OWN, '   '), /both versions/);
  const long = Array.from({ length: MAX_COMPARE_WORDS + 1 }, () => 'word').join(' ');
  assert.match(compareInputProblem(long, TOOL), /one paragraph at a time/);
  assert.equal(compareInputProblem(OWN, TOOL), null);
});

test('the compare panel works on the page, sends nothing and stores nothing', async () => {
  installFakeDom();
  const $ = (id) => document.getElementById(id);
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (...args) => { calls.push(args); throw new Error('no network expected'); };
  try {
    startCompare();
    $('compare-own').value = OWN;
    $('compare-tool').value = TOOL;
    await $('compare-run').click();
    assert.equal($('compare-result').hidden, false);
    assert.equal($('compare-text').textContent, TOOL);
    const buttons = $('compare-parts').all((el) => el.tagName === 'BUTTON');
    assert.ok(buttons.length >= 2);
    for (const button of buttons) await button.click();
    assert.equal($('compare-text').textContent, OWN);
    assert.match($('compare-share').textContent, /Words from your own paragraph: (\d+) of \1 \(100%\)/);

    $('compare-tool').value = '';
    await $('compare-run').click();
    assert.equal($('compare-result').hidden, true);
    assert.match($('compare-status').textContent, /both versions/);
    assert.equal(calls.length, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the compare panel text says it does not check AI detectors and writes nothing', () => {
  const html = readFileSync('public/index.html', 'utf8');
  assert.match(html, /It does not check AI detectors and it writes nothing for you/);
  assert.match(html, /Nothing is sent or saved/);
});
