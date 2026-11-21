// Runs the output guard (public/js/guard.js) over a result file of the correction test.
// Writes <name>.guarded.json next to the input. Each row gets:
//   guarded      the text the writer would see if every surviving edit were accepted
//   guardAction  'ok' | 'trimmed' | 'rejected'
//   guardDropped the reason of every dropped edit (the list of reasons is in guard.js)
// Score the new file with: python -X utf8 scripts/score_test.py --field guarded <name>.guarded.json
//
// Usage: node scripts/apply_guard.mjs <result.json> [<result2.json> ...]
import { readFileSync, writeFileSync } from 'node:fs';
import { guardCorrection } from '../public/js/guard.js';

function loadOriginals(name) {
  try {
    const key = JSON.parse(readFileSync(new URL(`../public/test/${name}`, import.meta.url), 'utf8'));
    return new Map(key.paragraphs.map((p) => [p.id, p.original]));
  } catch {
    return new Map();
  }
}

const ORIGINALS = {
  main: loadOriginals('paragraphs.json'), heldout: loadOriginals('heldout.json'), mt: loadOriginals('mt_paragraphs.json'),
};
const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('Usage: node scripts/apply_guard.mjs <result.json> [<result2.json> ...]');
  process.exit(1);
}

for (const file of files) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const summary = new Map();
  let skipped = 0;
  for (const row of data.results) {
    const dataset = row.dataset ?? 'main';
    const original = ORIGINALS[dataset]?.get(row.id);
    const answer = typeof row.raw === 'string' ? row.raw : row.corrected;
    if (original === undefined || row.error || typeof answer !== 'string') {
      skipped += 1;
      continue;
    }
    const result = guardCorrection(original, answer);
    row.guarded = result.text;
    row.guardAction = result.action;
    row.guardDropped = result.dropped.map((d) => d.reason);
    const group = `dataset ${dataset} | prompt ${row.prompt}`;
    const counts = summary.get(group) ?? {};
    counts[result.action] = (counts[result.action] ?? 0) + 1;
    for (const reason of row.guardDropped) counts[reason] = (counts[reason] ?? 0) + 1;
    summary.set(group, counts);
  }
  const out = `${file.replace(/\.json$/i, '')}.guarded.json`;
  writeFileSync(out, JSON.stringify(data, null, 1));
  console.log(`${out.split(/[\\/]/).pop()}: ${data.results.length - skipped} rows guarded, ${skipped} skipped`);
  for (const [group, counts] of [...summary].sort()) console.log(`  ${group}: ${JSON.stringify(counts)}`);
}
