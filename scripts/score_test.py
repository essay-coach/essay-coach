"""Score a result file from the on-device correction test against the answer key.

Counting rules (internal test, written before the model runs on Nov 21, 2026):
  - An error counts as found when every word-level edit of that error appears in the output
    (for example "children deserve" -> "child deserves" is one error with two edits).
  - An "optional" edit (a style choice such as a comma before "and") is neither a found error nor a false edit.
  - Every other edit is a false edit. False edits are reported per 100 words of the original paragraphs.
  - Stability: share of paragraphs whose output is identical in all runs of the same prompt.
  - Formatting cleanup (added Nov 19, 2026, before the Saturday test, after a smoke test on a team member's PC):
    Markdown emphasis markers (** and __) are removed from the output before comparing, because they are
    formatting, not corrections. Each optional style edit excuses at most one matching edit.

Added Nov 19, 2026 for the retest of Nov 24 (the counting rules above are unchanged):
  - Rows with dataset "heldout" are scored against public/test/heldout.json, all other rows against
    public/test/paragraphs.json. Results are reported per dataset and prompt.
  - --field guarded scores the text written by scripts/apply_guard.mjs instead of the raw model output.
  - Two more counts per prompt: false edits on clean paragraphs (paragraphs without planted errors), and
    spelling-variant changes (edits that only switch British and American spelling, in either direction).

Added Nov 19, 2026 after the second review, for the held-out set only (the counting rules are unchanged):
  - Tense recall in two groups: errors next to a time word that prompt v3 names as an example
    (cue_in_prompt true in heldout.json) and errors next to any other time word.
  - Trap edits: how many tense traps (verbs that are already correct next to a time word, listed as "traps"
    in heldout.json) the output changed. A changed trap is also a false edit; this count only shows where
    the false edits come from.

Usage: python -X utf8 scripts/score_test.py [--field corrected|guarded] <result.json> [<result2.json> ...]
"""
import argparse
import difflib
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_test_set import tokens, word_edits, normalize_edits  # noqa: E402

TEST_DIR = Path(__file__).resolve().parent.parent / 'public' / 'test'
# 'mt' (added Nov 21, 2026): the machine-translation set, scored with the same counting rules.
KEY_FILES = {'main': 'paragraphs.json', 'heldout': 'heldout.json', 'mt': 'mt_paragraphs.json'}


def _load_key(name):
    path = TEST_DIR / KEY_FILES[name]
    if not path.exists():
        return {}
    return {p['id']: p for p in json.loads(path.read_text(encoding='utf-8'))['paragraphs']}


PARAS = {name: _load_key(name) for name in KEY_FILES}
PARA = PARAS['main']  # kept for scripts that import it

# Reduces a word to its American spelling, only to count spelling-variant changes in a report.
# The app's own rule is public/js/guard.js (G3).
_SPELLING_RULES = [
    (r'^programme(s?)$', r'program\1'),
    (r'^practis(e|es|ed|ing)$', r'practic\1'),
    (r'^(\w{3,})is(e|es|ed|ing|er|ers|ation|ations)$', r'\1iz\2'),
    (r'^(\w{3,})ys(e|es|ed|ing)$', r'\1yz\2'),
    (r'^(\w{3,}?)our(s|ed|ing|ful|ite|ites|able|al|hood|hoods|ly)?$', r'\1or\2'),
    (r'^(\w*?)(cent|theat|met|lit|fib)re(s?)$', r'\1\2er\3'),
    (r'^(\w{3,})ogue(s?)$', r'\1og\2'),
    (r'^(travel|cancel|model|label|level|fuel|signal|counsel|marvel|jewel)l(ed|ing|er|ers|or|ors|ous)$', r'\1\2'),
    (r'^(def|off|lic|pret)ence(s?)$', r'\1ense\2'),
    (r'^learnt$', 'learned'),
    (r'^grey$', 'gray'),
]


def _american(phrase):
    words = []
    for word in phrase.lower().split():
        for pattern, replacement in _SPELLING_RULES:
            word = re.sub(pattern, replacement, word)
        words.append(word)
    return ' '.join(words).replace('per cent', 'percent')


def is_spelling_variant(orig, corr):
    return bool(orig and corr) and orig.lower() != corr.lower() and _american(orig) == _american(corr)


def clean_output(text):
    return text.replace('**', '').replace('__', '')


def row_edits(pid, corrected, dataset='main'):
    p = PARAS[dataset][pid]
    return word_edits(tokens(p['original']), tokens(clean_output(corrected)))


def score_detail(pid, corrected, dataset='main'):
    """Returns ([True or False for every error of the key, in key order], [false edits])."""
    p = PARAS[dataset][pid]
    edits = row_edits(pid, corrected, dataset)
    remaining = list(edits)
    flags = []
    for err in p['errors']:
        hit = False
        options = [normalize_edits([tuple(e) for e in o]) for o in [err['edits']] + err.get('alternatives', [])]
        # Try the option with the most edits first, so "staff members" is not read as "staff" + a false edit.
        for wanted in sorted(options, key=len, reverse=True):
            if all(w in remaining for w in wanted):
                hit = True
                for w in wanted:
                    remaining.remove(w)
                break
        flags.append(hit)
    optional_left = normalize_edits([tuple(e) for e in p['optional']])
    false_edits = []
    for e in remaining:
        if e in optional_left:
            optional_left.remove(e)
        else:
            false_edits.append(e)
    return flags, false_edits


def score_row(pid, corrected, dataset='main'):
    flags, false_edits = score_detail(pid, corrected, dataset)
    return sum(flags), len(flags), false_edits


def trap_edits(pid, corrected, dataset='main'):
    """Returns (traps the output changed, traps in the paragraph). A trap counts as changed when one of its
    words is replaced or removed, or when a word is added right before it or inside it ("had" -> "have had")."""
    p = PARAS[dataset][pid]
    traps = p.get('traps') or []
    if not traps:
        return 0, 0
    a = tokens(p['original'])
    b = tokens(clean_output(corrected))
    changes = [op for op in difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes() if op[0] != 'equal']
    changed = 0
    for trap in traps:
        t = tokens(trap)
        start = next((i for i in range(len(a) - len(t) + 1) if a[i:i + len(t)] == t), None)
        if start is None:
            continue
        end = start + len(t)
        changed += any((i1 < end and i2 > start) or (i1 == i2 and start <= i1 < end) for _, i1, i2, _, _ in changes)
    return changed, len(traps)


def _new_stats():
    return {'found': 0, 'errors': 0, 'false': 0, 'words': 0, 'failed': 0, 'ms': [], 'clean_false': 0, 'spelling': 0,
            'tense_cue': [0, 0], 'tense_other': [0, 0], 'traps': [0, 0], 'by_category': defaultdict(lambda: [0, 0])}


def main(paths, field='corrected'):
    for path in paths:
        data = json.loads(Path(path).read_text(encoding='utf-8'))
        print(f'\n== {Path(path).name} | path {data.get("path")} | runs {data.get("runs")} | field {field}')
        stats = defaultdict(_new_stats)
        outputs = defaultdict(set)
        sources = defaultdict(int)
        for row in data['results']:
            dataset = row.get('dataset') or 'main'
            group = (dataset, row['prompt'])
            s = stats[group]
            text = row.get(field)
            if row.get('error') or text is None or row['id'] not in PARAS.get(dataset, {}):
                s['failed'] += 1
                continue
            p = PARAS[dataset][row['id']]
            flags, false_edits = score_detail(row['id'], text, dataset)
            s['found'] += sum(flags)
            s['errors'] += len(flags)
            for err, hit in zip(p['errors'], flags):
                s['by_category'][err['category']][0] += hit
                s['by_category'][err['category']][1] += 1
                if err['category'] == 'verb tense' and 'cue_in_prompt' in err:
                    group_stats = s['tense_cue' if err['cue_in_prompt'] else 'tense_other']
                    group_stats[0] += hit
                    group_stats[1] += 1
            changed, n_traps = trap_edits(row['id'], text, dataset)
            s['traps'][0] += changed
            s['traps'][1] += n_traps
            s['false'] += len(false_edits)
            s['words'] += sum(1 for t in tokens(p['original']) if t[0].isalnum())
            s['ms'].append(row.get('ms', 0))
            if not p['errors']:
                s['clean_false'] += len(false_edits)
            s['spelling'] += sum(1 for e in row_edits(row['id'], text, dataset) if is_spelling_variant(*e))
            outputs[group + (row['id'],)].add(text)
            sources[row.get('source')] += 1
        for (dataset, prompt), s in sorted(stats.items()):
            stable = [len(v) == 1 for key, v in outputs.items() if key[:2] == (dataset, prompt)]
            recall = 100 * s['found'] / s['errors'] if s['errors'] else 0
            per100 = 100 * s['false'] / s['words'] if s['words'] else 0
            ms = sorted(s['ms'])
            median = ms[len(ms) // 2] if ms else 0
            print(f'dataset {dataset} | prompt {prompt}: errors found {s["found"]}/{s["errors"]} ({recall:.1f}%), '
                  f'false edits {s["false"]} ({per100:.2f} per 100 words), '
                  f'false edits on clean paragraphs {s["clean_false"]}, '
                  f'spelling-variant changes {s["spelling"]}, '
                  f'stable {sum(stable)}/{len(stable)}, failed calls {s["failed"]}, median {median} ms')
            if s['tense_cue'][1] or s['tense_other'][1] or s['traps'][1]:
                print(f'  tense errors found, time word named in the prompt: {s["tense_cue"][0]}/{s["tense_cue"][1]}, '
                      f'other time words: {s["tense_other"][0]}/{s["tense_other"][1]}, '
                      f'trap edits: {s["traps"][0]} of {s["traps"][1]} trap checks')
            if dataset == 'mt':
                print('  errors found per category: ' + ', '.join(
                    f'{name} {hit}/{total}' for name, (hit, total) in sorted(s['by_category'].items())))
        print('inference source:', dict(sources))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Score correction test results against the answer key.')
    parser.add_argument('--field', choices=['corrected', 'guarded'], default='corrected')
    parser.add_argument('results', nargs='+')
    args = parser.parse_args()
    main(args.results, args.field)
