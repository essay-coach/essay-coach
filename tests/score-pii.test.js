// scripts/score_pii.py: it picks the answer key for each result file, warns when the set hash in the result
// file is not the hash of the local key, and counts the masked spans that touch no labelled detail.
//
// The new set (public/test/pii_sentences_v2.json) is a blind set, so this file never opens it and never
// lets the script open it: every run that names the new set gets --set-dir with a folder of stand-in keys.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync, writeFileSync, readFileSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  maskSentence, maskSpans, leakedEntities, TAGS,
} from '../public/js/anonymize.js';

const PYTHON = ['python', 'python3'].find((name) => spawnSync(name, ['--version']).status === 0);
const skip = PYTHON ? false : 'Python is not installed';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const dir = mkdtempSync(join(tmpdir(), 'score-pii-'));
after(() => rmSync(dir, { recursive: true, force: true }));

function save(name, data) {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(data, null, 1), 'utf8');
  return path;
}

function score(...args) {
  const run = spawnSync(PYTHON, ['-X', 'utf8', 'scripts/score_pii.py', ...args], { encoding: 'utf8' });
  return { status: run.status, out: run.stdout, err: run.stderr };
}

// Stand-in keys, written by hand. The folder of stand-in keys uses the two real file names.
const sentence = (id, text, entities) => ({
  id, text, nameAtStart: false, entities: entities.map(([type, entityText]) => ({ type, text: entityText })),
});
const KEY = {
  set: 'stand-in key for tests/score-pii.test.js',
  version: 1,
  created: '2026-11-20',
  note: 'Fictional sentences.',
  types: ['person', 'school', 'city', 'year'],
  sentences: [
    sentence('T01', 'Rina Wulandari studied at Harapan School in Malang.', [['person', 'Rina Wulandari'], ['school', 'Harapan School'], ['city', 'Malang']]),
    sentence('T02', 'In 2021 my school moved to a new city.', [['year', '2021']]),
    sentence('T03', 'Budi and Tono and Sari went home.', [['person', 'Budi'], ['person', 'Tono']]),
    sentence('T04', 'My teacher, Pak Joko, lives near the school.', [['person', 'Joko']]),
  ],
};
const FIRST_KEY = { ...KEY, sentences: KEY.sentences.slice(0, 2) };
save('pii_sentences.json', FIRST_KEY);
save('pii_sentences_v2.json', KEY);
const KEY_SHA256 = sha256(readFileSync(join(dir, 'pii_sentences_v2.json')));
const FIRST_KEY_SHA256 = sha256(readFileSync(join(dir, 'pii_sentences.json')));

// Outputs written by hand, so the numbers below do not depend on the masking rules of the app.
const ROWS = [
  // "Malang" is still readable. Nothing else is masked.
  { id: 'T01', output: '[NAME] studied at [INSTITUTION] in Malang.', leaked: ['Malang'], layer: 'code+device' },
  // "school" and "city" are ordinary words: two spans in one sentence.
  { id: 'T02', output: 'In [YEAR] my [INSTITUTION] moved to a new [NAME].', leaked: [], layer: 'code+device' },
  // Two ways to lay this over the sentence: "Budi" + "Tono and Sari" (no span outside the labels), or
  // "Budi and Tono" + "Sari" (one span outside the labels).
  { id: 'T03', output: '[NAME] and [NAME] went home.', leaked: [], layer: 'code+device' },
  // "Pak Joko" overlaps the labelled "Joko", so it does not count. "school" does.
  { id: 'T04', output: 'My teacher, [NAME], lives near the [INSTITUTION].', leaked: [], layer: 'code-only' },
];
const result = (extra = {}) => ({ test: 'anonymisation', path: 'firebase-sdk-only-on-device', ...extra, rows: ROWS });

test('the tag list of the script is the tag list of the app', () => {
  const source = readFileSync('scripts/score_pii.py', 'utf8');
  const [, tags] = source.match(/^TAG = re\.compile\(r"\\\[\(\?:([A-Z|]+)\)\\\]"\)/m);
  assert.deepEqual(tags.split('|'), TAGS);
});

test('a result file with setFile is scored against that set, and the counts are right', { skip }, () => {
  const file = save('new.json', result({ setFile: 'pii_sentences_v2.json', setSha256: KEY_SHA256, appVersion: '2026-11-20.1' }));
  const { status, out } = score('--set-dir', dir, file);
  assert.equal(status, 0);
  assert.match(out, /set: .*pii_sentences_v2\.json \(from the setFile column of the result file\)/);
  assert.ok(out.includes(`SHA-256 of the local key file: ${KEY_SHA256}`));
  assert.ok(out.includes(`set hash in the file: ${KEY_SHA256} (the same as the local key file)`));
  assert.doesNotMatch(out, /WARNING/);
  assert.match(out, /app version in the file: 2026-11-20\.1/);
  assert.match(out, /layers: code\+device 3, code-only 1/);
  assert.match(out, /person\s+4 \/ 4\s+100\.0%/);
  assert.match(out, /city\s+0 \/ 1\s+0\.0%/);
  assert.match(out, /all\s+6 \/ 7\s+85\.7%/);
  assert.match(out, /T01: still readable: Malang \(city\)/);
  assert.doesNotMatch(out, /leaked list differs/);
  assert.match(out, /masked spans that touch no labelled detail: 3, in 2 of 4 sentences/);
  assert.ok(out.includes('T02: "school" -> [INSTITUTION]; "city" -> [NAME]'));
  assert.ok(out.includes('T04: "school" -> [INSTITUTION]'));
  assert.doesNotMatch(out, /T01: "/);
  assert.match(out, /note: T03: the output lines up with the sentence in more than one way/);
});

test('a result file without setFile is scored against the first set', { skip }, () => {
  const file = save('old.json', { test: 'anonymisation', setSha256: FIRST_KEY_SHA256, rows: ROWS });
  const { status, out } = score('--set-dir', dir, file);
  assert.equal(status, 0);
  assert.match(out, /set: .*pii_sentences\.json \(the result file has no setFile column, so the first set is used\)/);
  assert.doesNotMatch(out, /WARNING/);
  assert.match(out, /app version in the file: not recorded/);
  assert.match(out, /all\s+3 \/ 4\s+75\.0%/);
  assert.match(out, /note: 2 rows of the result file have an id that is not in this key/);
  assert.match(out, /masked spans that touch no labelled detail: 2, in 1 of 2 sentences/);

  // A plain list of rows, the oldest form, still works and has no hash to compare.
  const { status: listStatus, out: listOut } = score('--set-dir', dir, save('rows.json', ROWS));
  assert.equal(listStatus, 0);
  assert.match(listOut, /set hash in the file: not recorded/);
  assert.match(listOut, /all\s+3 \/ 4\s+75\.0%/);
});

test('--set picks the key whatever the result file says', { skip }, () => {
  const file = save('says-first.json', result({ setFile: 'pii_sentences.json', setSha256: KEY_SHA256 }));
  const byName = score('--set-dir', dir, '--set', 'pii_sentences_v2.json', file);
  assert.equal(byName.status, 0);
  assert.match(byName.out, /set: .*pii_sentences_v2\.json \(from the --set argument\)/);
  assert.match(byName.out, /all\s+6 \/ 7\s+85\.7%/);
  assert.doesNotMatch(byName.out, /WARNING/);

  const byPath = score('--set', save('another_key.json', FIRST_KEY), file);
  assert.equal(byPath.status, 0);
  assert.match(byPath.out, /set: .*another_key\.json \(from the --set argument\)/);
  assert.match(byPath.out, /all\s+3 \/ 4\s+75\.0%/);
});

test('a set hash that is not the hash of the local key gives a warning', { skip }, () => {
  const file = save('other-hash.json', result({ setFile: 'pii_sentences_v2.json', setSha256: 'a'.repeat(64) }));
  const { status, out } = score('--set-dir', dir, file);
  assert.equal(status, 0);
  assert.ok(out.includes(`set hash in the file: ${'a'.repeat(64)}`));
  assert.match(out, /WARNING: the set hash in the result file differs from the hash of the local key file\./);
  assert.match(out, /WARNING: .*Do not use the scores below\./);
  // The first-set key against a file that ran the other set: the warning comes too.
  const wrongKey = score('--set-dir', dir, '--set', 'pii_sentences.json', save('new2.json', result({ setFile: 'pii_sentences_v2.json', setSha256: KEY_SHA256 })));
  assert.match(wrongKey.out, /WARNING: the set hash in the result file differs/);
});

test('an unknown setFile, a missing key and a file of another test stop with an error, without a traceback', { skip }, () => {
  for (const setFile of ['paragraphs.json', '../pii_sentences_v2.json', { heldout: 'heldout.json', main: 'paragraphs.json' }]) {
    const { status, out, err } = score('--set-dir', dir, save('unknown.json', result({ setFile })));
    assert.equal(status, 2);
    assert.match(out, /error: setFile is .* not a set of the anonymisation test/);
    assert.doesNotMatch(err, /Traceback/);
  }
  const empty = mkdtempSync(join(tmpdir(), 'score-pii-empty-'));
  try {
    const missing = score('--set-dir', empty, save('new3.json', result({ setFile: 'pii_sentences_v2.json' })));
    assert.equal(missing.status, 2);
    assert.match(missing.out, /error: the key file .*pii_sentences_v2\.json was not found/);
    assert.doesNotMatch(missing.err, /Traceback/);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
  const other = score('--set-dir', dir, save('main-test.json', { test: 'on-device-correction', results: [] }));
  assert.equal(other.status, 2);
  assert.match(other.out, /error: this is not a result file of the anonymisation test/);
  // One bad file does not stop the next one from being scored.
  const both = score('--set-dir', dir, join(dir, 'main-test.json'), save('rows2.json', ROWS));
  assert.equal(both.status, 2);
  assert.match(both.out, /all\s+3 \/ 4\s+75\.0%/);
});

test('with the masked column of the row the count is exact, also where the output alone leaves two ways', { skip }, () => {
  const withMasked = (masked) => ROWS.map((row) => (row.id === 'T03' ? { ...row, masked } : row));
  const run = (masked) => score('--set-dir', dir, '--set', 'pii_sentences_v2.json', save('masked.json', withMasked(masked))).out;

  const first = run(['Budi', 'Tono and Sari']);
  assert.match(first, /masked spans that touch no labelled detail: 3, in 2 of 4 sentences/);
  assert.doesNotMatch(first, /note: T03|T03: "/);

  const second = run(['Budi and Tono', 'Sari']);
  assert.match(second, /masked spans that touch no labelled detail: 4, in 3 of 4 sentences/);
  assert.ok(second.includes('T03: "Sari" -> [NAME]'));
  assert.doesNotMatch(second, /note: T03/);

  // A list that does not fit the output is not trusted: the script falls back to the output alone.
  for (const wrong of [['Budi'], ['Budi', 'Sari'], ['Budi', ''], 'Budi']) {
    const out = run(wrong);
    assert.match(out, /masked spans that touch no labelled detail: 3, in 2 of 4 sentences/);
    assert.match(out, /note: T03: the output lines up with the sentence in more than one way/);
  }
});

test('an output that is not the masked sentence of the key is named and not counted', { skip }, () => {
  const rows = [{ ...ROWS[0], output: 'A different sentence about [NAME].' }, ROWS[1]];
  const { status, out } = score('--set-dir', dir, save('strange.json', rows));
  assert.equal(status, 0);
  assert.match(out, /note: T01: the output does not line up with the sentence of the key \(not counted\)/);
  assert.match(out, /masked spans that touch no labelled detail: 2, in 1 of 2 sentences/);
});

// The first set (public/test/pii_sentences.json, not blind) through the masking code of the app, with
// stand-in strings for the on-device layer. The expected numbers are computed here with the logic of the
// analysis of Nov 19, 2026 (01_WIP/analisis/analisis_penyamaran_2026-11-19.mjs in the project folder):
// a masked span counts when it overlaps no place where the text of a labelled detail occurs.
// Two kinds of stand-in strings: a few ordinary words, as the on-device model returned on Nov 19, and
// every second word of the sentence, which puts many tags next to each other. The second kind is where
// the output alone can be read in more than one way, so there the rows carry the "masked" column, as the
// test page writes it.
const FEW_WORDS = () => ['school', 'city', 'data analyst', 'logistics company', 'fishing village', 'teacher'];
const EVERY_SECOND_WORD = (text) => (text.match(/[A-Za-z]{3,}/g) ?? []).filter((_, index) => index % 2 === 0);
for (const [name, standIn, withMasked] of [['a few ordinary words', FEW_WORDS, false], ['every second word', EVERY_SECOND_WORD, true]]) {
  test(`on the first set the script counts what the code of the app counts (${name})`, { skip }, (t) => {
    firstSetAgainstApp(t, standIn, withMasked);
  });
}

function firstSetAgainstApp(t, standIn, withMasked) {
  const raw = readFileSync('public/test/pii_sentences.json');
  const { sentences } = JSON.parse(raw.toString('utf8'));
  let labelled = 0;
  let readable = 0;
  let spans = 0;
  let withSpans = 0;
  const rows = sentences.map((item, index) => {
    const found = index % 4 === 3 ? [] : standIn(item.text);
    const output = maskSentence(item.text, found).text;
    const leaked = leakedEntities(output, item.entities);
    labelled += item.entities.length;
    readable += leaked.length;
    const lower = item.text.toLowerCase();
    const ranges = [];
    for (const entity of item.entities) {
      const needle = entity.text.toLowerCase();
      for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) ranges.push({ start: at, end: at + needle.length });
    }
    const all = maskSpans(item.text, found);
    const extra = all.filter((span) => !ranges.some((range) => span.start < range.end && range.start < span.end));
    spans += extra.length;
    withSpans += extra.length > 0 ? 1 : 0;
    const row = {
      id: item.id, output, leaked: leaked.map((entity) => entity.text), layer: 'code+device', found,
    };
    if (withMasked) row.masked = all.map((span) => item.text.slice(span.start, span.end));
    return row;
  });
  t.diagnostic(`app code, stand-in strings: ${labelled - readable} of ${labelled} details masked; `
    + `${spans} masked spans outside the labels in ${withSpans} of ${sentences.length} sentences`);
  const file = save('first-set.json', { test: 'anonymisation', setFile: 'pii_sentences.json', setSha256: sha256(raw), rows });
  const { status, out } = score(file);
  assert.equal(status, 0);
  assert.match(out, /set: public\/test\/pii_sentences\.json \(from the setFile column of the result file\)/);
  // The script and the app agree on what is still readable, and every output lines up with its sentence.
  assert.doesNotMatch(out, /WARNING|leaked list differs|does not line up/);
  assert.match(out, new RegExp(`\\ball\\s+${labelled - readable} / ${labelled}\\s`));
  // With the masked column there is nothing to check by hand. Without it, the count is settled unless the
  // script names a sentence that lines up in more than one way.
  if (withMasked) assert.doesNotMatch(out, /note:/);
  if (!/more than one way/.test(out)) {
    assert.ok(out.includes(`masked spans that touch no labelled detail: ${spans}, in ${withSpans} of ${sentences.length} sentences`), out);
  }
}
