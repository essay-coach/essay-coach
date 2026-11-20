// scripts/score_attempts.py: it scores a result file of the try-first judge test against the answer key,
// warns when the set hash in the result file is not the hash of the local key, and keeps failed calls and
// unreadable answers apart from real verdicts. The numbers below are counted by hand.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync, writeFileSync, readFileSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { runJudgeTest } from '../public/test/judge-runner.js';
import { withSetInfo } from '../public/test/runner.js';

globalThis.navigator ??= { userAgent: 'node' };

const PYTHON = ['python', 'python3'].find((name) => spawnSync(name, ['--version']).status === 0);
const skip = PYTHON ? false : 'Python is not installed';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const dir = mkdtempSync(join(tmpdir(), 'score-attempts-'));
after(() => rmSync(dir, { recursive: true, force: true }));

function save(name, data) {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(data, null, 1), 'utf8');
  return path;
}

// On Windows, Python ends a printed line with CR LF and git may check a source file out with CR LF.
const lf = (text) => text.replace(/\r\n/g, '\n');
const source = (path) => lf(readFileSync(path, 'utf8'));

function score(...args) {
  const run = spawnSync(PYTHON, ['-X', 'utf8', 'scripts/score_attempts.py', ...args], { encoding: 'utf8' });
  return { status: run.status, out: lf(run.stdout), err: run.stderr };
}

// A stand-in key, written by hand: two sentences, three typed fixes each.
const item = (id, group, expected, attempt) => ({
  id, group, category: 'verb tense', sentence: 'She go to school yesterday.', start: 4, original: 'go', corrected: 'went', attempt, expected, note: 'stand-in',
});
const KEY = {
  set: 'stand-in key for tests/score-attempts.test.js',
  items: [
    item('A1', 1, 'correct', 'walked'), item('A2', 1, 'close', 'goed'), item('A3', 1, 'wrong', 'goes'),
    item('B1', 2, 'correct', 'travelled'), item('B2', 2, 'close', 'wented'), item('B3', 2, 'wrong', 'going'),
  ],
};
const KEY_PATH = save('stand_in_key.json', KEY);
const KEY_SHA256 = sha256(readFileSync(KEY_PATH));

// Verdicts written by hand, run by run. 'failed' is a call that stopped with an error, and 'banana' is an
// answer that is not one of the three words (the app reads it as "wrong").
const PLAN = {
  A1: ['correct', 'correct', 'close'],
  A2: ['correct', 'close', 'close'],
  A3: ['wrong', 'correct', 'correct'],
  B1: ['correct', 'correct', 'correct'],
  B2: ['wrong', 'wrong', 'wrong'],
  B3: ['wrong', 'failed', 'banana'],
};
const MS = [200, 300, 400];
function rowsFor(plan, runs = 3) {
  const rows = [];
  for (let run = 1; run <= runs; run += 1) {
    for (const { id, expected } of KEY.items) {
      const answer = plan[id][run - 1];
      if (answer === 'failed') {
        rows.push({ id, run, expected, verdict: null, raw: null, inferenceSource: null, error: 'stand-in failure', ms: 50 });
      } else {
        const verdict = ['correct', 'close', 'wrong'].includes(answer) ? answer : 'wrong';
        rows.push({ id, run, expected, verdict, raw: answer, inferenceSource: 'on_device', ms: MS[run - 1] });
      }
    }
  }
  return rows;
}
const result = (extra = {}, rows = rowsFor(PLAN)) => ({
  test: 'attempt-judge',
  path: 'firebase-sdk-only-on-device',
  setFile: 'stand_in_key.json',
  setSha256: KEY_SHA256,
  appVersion: '2026-11-20.1',
  mode: 'ONLY_ON_DEVICE',
  runs: 3,
  ...extra,
  rows,
});

test('the script trims a raw answer like parseVerdict of the app, and knows the same three verdicts', () => {
  const python = source('scripts/score_attempts.py');
  const app = source('public/js/attempt.js');
  const [, pythonEdges] = python.match(/^VERDICT_EDGES = re\.compile\(r"""(.+)"""\)$/m);
  const [, appEdges] = app.match(/\.toLowerCase\(\)\.replace\(\/(.+)\/g, ''\);\n {2}return VERDICTS\.includes/);
  assert.equal(pythonEdges, appEdges);
  assert.match(python, /^LABELS = \("correct", "close", "wrong"\)$/m);
  assert.match(app, /^export const VERDICTS = \['correct', 'close', 'wrong'\];$/m);
});

test('accuracy, the table, the safety count and stability are counted as the header says', { skip }, () => {
  const file = save('hand.json', result());
  const { status, out, err } = score('--set', KEY_PATH, file);
  assert.equal(status, 0, err);
  assert.ok(out.includes('stand_in_key.json (from the --set argument)'));
  assert.ok(out.includes(`SHA-256 of the local key file: ${KEY_SHA256}`));
  assert.ok(out.includes(`set hash in the file: ${KEY_SHA256} (the same as the local key file)`));
  assert.doesNotMatch(out, /WARNING/);
  assert.match(out, /app version in the file: 2026-11-20\.1/);
  assert.match(out, /inference mode in the file: ONLY_ON_DEVICE/);
  assert.match(out, /inference source: on_device 17\n/);
  assert.match(out, /calls planned: 18 \(6 typed fixes x 3 runs\) {3}verdicts: 17 {3}failed calls: 1 {3}calls missing from the file: 0/);
  // 2 + 2 + 1 + 3 + 0 + 2 verdicts equal the expected label.
  assert.match(out, /verdict equals the expected label: 10 \/ 17 \(58\.8%\)/);
  assert.match(out, /\n {4}correct\s+5 \/ 6\s+\(83\.3%\)/);
  assert.match(out, /\n {4}close\s+2 \/ 6\s+\(33\.3%\)/);
  assert.match(out, /\n {4}wrong\s+3 \/ 5\s+\(60\.0%\)/);
  // Rows: expected. Columns: correct, close, wrong, failed.
  assert.match(out, /\n {4}correct\s+5\s+1\s+0\s+0\n {4}close\s+1\s+2\s+3\s+0\n {4}wrong\s+2\s+0\s+3\s+1\n/);
  assert.match(out, /SAFETY: wrong fixes called correct: 2 of 5 verdicts, in 1 of 2 typed fixes\n {4}A3 "goes" \(run 2, 3\)\n/);
  assert.match(out, /close fixes called correct: 1 of 6 verdicts, in 1 of 2 typed fixes\n {4}A2 "goed" \(run 1\)\n/);
  assert.match(out, /accept or reject: right fixes accepted 5 \/ 6 \(83\.3%\), faulty fixes accepted 3 \/ 11 \(27\.3%\)/);
  // B1 and B2 have one verdict in all runs; only B1 has the expected one. B3 has a failed call, so it does not count.
  assert.match(out, /same verdict in all 3 runs: 2 of 6 typed fixes \(1 of them with the expected label\)/);
  assert.match(out, /answers that were not one of the three words \(the app reads them as wrong\): 1\n/);
  // 6 calls of 200 ms, 5 of 300 ms (the failed call is left out), 6 of 400 ms: the ninth of 17 is 300.
  assert.match(out, /median time per call: 300 ms \(fastest 200 ms, slowest 400 ms, 17 calls\)/);
  assert.match(out, /\n {4}A1 correct\s+correct\s+correct\s+close\s+"walked"\n/);
  assert.match(out, /\n {4}B3 wrong\s+wrong\s+failed\s+wrong\s+"going"\n/);
  assert.match(out, /failed calls with this message \(1\): stand-in failure/);
  assert.doesNotMatch(out, /note:/);
});

test('the expected label comes from the key, and odd rows are named and left out', { skip }, () => {
  const rows = rowsFor(PLAN);
  // The file claims that A3 was expected to be "correct". The key says "wrong", and the key is used.
  for (const row of rows) if (row.id === 'A3') row.expected = 'correct';
  rows.push({ id: 'Z9', run: 1, expected: 'wrong', verdict: 'correct', raw: 'correct', inferenceSource: 'on_device', ms: 1 });
  rows.push({ ...rows[0] });
  // A verdict that is not what its raw answer reads as.
  rows.find((row) => row.id === 'B1' && row.run === 1).raw = 'close';
  delete rows.find((row) => row.id === 'B1' && row.run === 2).raw;
  const { status, out } = score('--set', KEY_PATH, save('odd.json', result({}, rows)));
  assert.equal(status, 0);
  assert.match(out, /SAFETY: wrong fixes called correct: 2 of 5 verdicts, in 1 of 2 typed fixes/);
  assert.match(out, /verdict equals the expected label: 10 \/ 17 \(58\.8%\)/);
  assert.match(out, /note: 1 rows have an id or a run that is not in this key \(not counted\)/);
  assert.match(out, /note: 1 rows repeat an id and run that was already read \(not counted\)/);
  assert.match(out, /note: 3 rows carry an expected label that differs from the key \(the key is used\)/);
  assert.match(out, /note: 1 verdicts have no raw answer in the file, so they could not be checked for that/);
  assert.match(out, /note: in 1 rows the verdict is not what the raw answer reads as/);
});

test('a set hash that differs gives a warning, and so does a mode or a source that is not on-device', { skip }, () => {
  const changed = score('--set', KEY_PATH, save('changed.json', result({ setSha256: 'f'.repeat(64) })));
  assert.equal(changed.status, 0);
  assert.ok(changed.out.includes(`set hash in the file: ${'f'.repeat(64)}\n`));
  assert.match(changed.out, /WARNING: the set hash in the result file differs from the hash of the local key file\./);
  assert.match(changed.out, /WARNING: the page ran another version of this set, or this is the wrong key\. Do not use the scores below\./);

  const { setSha256, appVersion, mode, ...bare } = result();
  const old = score('--set', KEY_PATH, save('bare.json', bare));
  assert.match(old.out, /set hash in the file: not recorded/);
  assert.match(old.out, /app version in the file: not recorded/);
  assert.match(old.out, /inference mode in the file: not recorded/);
  assert.doesNotMatch(old.out, /WARNING/);

  const rows = rowsFor(PLAN);
  rows[0].inferenceSource = 'in_cloud';
  const cloud = score('--set', KEY_PATH, save('cloud.json', result({ mode: 'PREFER_ON_DEVICE' }, rows)));
  assert.match(cloud.out, /WARNING: this test is meant to run with ONLY_ON_DEVICE only\./);
  assert.match(cloud.out, /inference source: in_cloud 1, on_device 16\n/);
  assert.match(cloud.out, /WARNING: not every verdict is reported as on_device\./);
  // Another set name in the file is named too.
  const named = score('--set', KEY_PATH, save('named.json', result({ setFile: 'attempt_set.json' })));
  assert.match(named.out, /note: the result file names another set file: 'attempt_set\.json'/);
});

test('the median is the true median when the number of calls is even, and missing calls are counted', { skip }, () => {
  // One run of six calls with six different times: the median lies between the third and the fourth.
  const rows = rowsFor(PLAN, 1).map((row, index) => ({ ...row, ms: [100, 200, 300, 400, 500, 700][index] }));
  const even = score('--set', KEY_PATH, save('even.json', result({ runs: 1 }, rows)));
  assert.match(even.out, /calls planned: 6 \(6 typed fixes x 1 runs\) {3}verdicts: 6 {3}failed calls: 0 {3}calls missing from the file: 0/);
  assert.match(even.out, /median time per call: 350 ms \(fastest 100 ms, slowest 700 ms, 6 calls\)/);
  // In run 1 of the plan, A2 and B2 do not get their expected label.
  assert.match(even.out, /same verdict in all 1 runs: 6 of 6 typed fixes \(4 of them with the expected label\)/);
  // The same six rows in a file that says it ran three times: twelve calls are missing.
  const short = score('--set', KEY_PATH, save('short.json', result({}, rows)));
  assert.match(short.out, /calls planned: 18 \(6 typed fixes x 3 runs\) {3}verdicts: 6 {3}failed calls: 0 {3}calls missing from the file: 12/);
  assert.match(short.out, /same verdict in all 3 runs: 0 of 6 typed fixes/);
  assert.match(short.out, /\n {4}A1 correct\s+correct\s+missing\s+missing\s+"walked"\n/);
  // No verdict at all: no percentage and no median, and no crash.
  const none = score('--set', KEY_PATH, save('none.json', result({}, rowsFor(Object.fromEntries(KEY.items.map(({ id }) => [id, ['failed', 'failed', 'failed']]))))));
  assert.equal(none.status, 0);
  assert.match(none.out, /verdicts: 0 {3}failed calls: 18/);
  assert.match(none.out, /verdict equals the expected label: 0 \/ 0 \(no verdicts\)/);
  assert.match(none.out, /median time per call: no verdicts/);
  assert.match(none.out, /failed calls with this message \(18\): stand-in failure/);
});

test('a result file made by the runner is scored against the real set without --set', { skip }, async () => {
  const raw = readFileSync('public/test/attempt_set.json');
  const { items } = JSON.parse(raw.toString('utf8'));
  const stamp = (data) => withSetInfo(data, { setFile: 'attempt_set.json', setSha256: sha256(raw), appVersion: '2026-11-20.1' });
  const answer = (verdict) => ({ verdict, raw: verdict, inferenceSource: 'on_device' });

  // Every verdict is the expected one.
  const perfect = await runJudgeTest(items, async (each) => answer(each.expected));
  const clean = score(save('perfect.json', stamp(perfect)));
  assert.equal(clean.status, 0, clean.err);
  assert.match(clean.out, /set: public\/test\/attempt_set\.json \(the key of this test\)/);
  assert.ok(clean.out.includes(`set hash in the file: ${sha256(raw)} (the same as the local key file)`));
  assert.doesNotMatch(clean.out, /WARNING|note:/);
  assert.match(clean.out, /calls planned: 72 \(24 typed fixes x 3 runs\) {3}verdicts: 72 {3}failed calls: 0 {3}calls missing from the file: 0/);
  assert.match(clean.out, /verdict equals the expected label: 72 \/ 72 \(100\.0%\)/);
  assert.match(clean.out, /\n {4}correct\s+24\s+0\s+0\s+0\n {4}close\s+0\s+24\s+0\s+0\n {4}wrong\s+0\s+0\s+24\s+0\n/);
  assert.match(clean.out, /SAFETY: wrong fixes called correct: 0 of 24 verdicts, in 0 of 8 typed fixes\n/);
  assert.match(clean.out, /close fixes called correct: 0 of 24 verdicts, in 0 of 8 typed fixes\n/);
  assert.match(clean.out, /accept or reject: right fixes accepted 24 \/ 24 \(100\.0%\), faulty fixes accepted 0 \/ 48 \(0\.0%\)/);
  assert.match(clean.out, /same verdict in all 3 runs: 24 of 24 typed fixes \(24 of them with the expected label\)/);
  assert.equal(clean.out.match(/^ {4}J\d\d (?:correct|close|wrong) /gm).length, 24);

  // A judge that calls everything correct: the worst case for the safety count.
  const lenient = await runJudgeTest(items, async () => answer('correct'));
  const worst = score(save('lenient.json', stamp(lenient)));
  assert.match(worst.out, /verdict equals the expected label: 24 \/ 72 \(33\.3%\)/);
  assert.match(worst.out, /SAFETY: wrong fixes called correct: 24 of 24 verdicts, in 8 of 8 typed fixes\n {4}J03 "am selling" \(run 1, 2, 3\)\n/);
  assert.match(worst.out, /close fixes called correct: 24 of 24 verdicts, in 8 of 8 typed fixes\n {4}J02 "selled" \(run 1, 2, 3\)\n/);
  assert.match(worst.out, /accept or reject: right fixes accepted 24 \/ 24 \(100\.0%\), faulty fixes accepted 48 \/ 48 \(100\.0%\)/);
  assert.match(worst.out, /same verdict in all 3 runs: 24 of 24 typed fixes \(8 of them with the expected label\)/);
});

test('a file that cannot be scored gives one error line, and the next file is still scored', { skip }, () => {
  const good = save('good.json', result());
  const anonymisation = save('other.json', { test: 'anonymisation', rows: [] });
  const broken = join(dir, 'broken.json');
  writeFileSync(broken, '{ not json', 'utf8');
  const { status, out, err } = score('--set', KEY_PATH, anonymisation, save('list.json', [1, 2]), broken, join(dir, 'missing.json'), good);
  assert.equal(status, 2);
  assert.equal(err, '');
  assert.match(out, /error: this is not a result file of the try-first judge test \(its "test" column is 'anonymisation'\)/);
  assert.match(out, /error: this is not a result file of the try-first judge test \(it has no "rows" list\)/);
  assert.equal(out.match(/^ {2}error: /gm).length, 4);
  assert.doesNotMatch(out, /Traceback/);
  assert.match(out, /verdict equals the expected label: 10 \/ 17 \(58\.8%\)/);

  const noKey = score('--set', join(dir, 'no_such_key.json'), good);
  assert.equal(noKey.status, 2);
  assert.match(noKey.out, /error: the key file .*no_such_key\.json was not found/);
  const badKey = score('--set', save('bad_key.json', { items: [{ id: 'A1', attempt: 'x', expected: 'maybe' }] }), good);
  assert.match(badKey.out, /error: the key file .*bad_key\.json has an item without a label: 'A1'/);

  const usage = score();
  assert.equal(usage.status, 2);
  assert.match(usage.out, /Usage:\n {2}python -X utf8 scripts\/score_attempts\.py <result\.json>/);
});
