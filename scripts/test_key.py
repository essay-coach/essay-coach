"""Self-test for the answer keys and the scorer: every reference must score as all errors found with zero
false edits, and so must every accepted alternative and every optional style edit.
Covers the main set (paragraphs.json) and the held-out set (heldout.json).
Run: python -X utf8 scripts/test_key.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from score_test import PARAS, score_row  # noqa: E402
from build_heldout_set import ALTERNATIVE_OUTPUTS as HELDOUT_ALTERNATIVE_OUTPUTS  # noqa: E402

# (paragraph id, text in the reference to replace, replacement): each gives one alternative correct output.
ALTERNATIVE_OUTPUTS = [
    ('P01', 'This experience makes', 'This experience made'),
    ('P01', 'every child deserves', 'all children deserve'),
    ('P02', 'I walked two', 'I would walk two'),
    ('P02', 'I walked two', 'I used to walk two'),
    ('P03', 'I have been working', 'I have worked'),
    ('P03', 'I have learned', 'I have learnt'),
    ('P05', 'Every weekend,', 'On weekends,'),
    ('P05', 'Every weekend,', 'At weekends,'),
    ('P06', 'design micro-hydro systems', 'design a micro-hydro system'),
    ('P08', 'my mother got sick', 'my mother fell sick'),
    ('P08', 'my mother got sick', 'my mother became sick'),
    ('P13', 'The results show', 'The results showed'),
    ('P17', 'we had to travel', 'we needed to travel'),
    ('P18', 'many staff do', 'many staff members do'),
    ('P19', 'sends simple messages', 'sends a simple message'),
]

SETS = [('main', ALTERNATIVE_OUTPUTS), ('heldout', HELDOUT_ALTERNATIVE_OUTPUTS)]


def main():
    failures = 0
    n_cases = 0
    n_refs = 0
    for dataset, alternative_outputs in SETS:
        para = PARAS[dataset]
        if not para:
            print(f'GALAT {dataset}: answer key not found')
            failures += 1
            continue
        in_key = sum(len(err.get('alternatives', [])) for p in para.values() for err in p['errors'])
        if in_key != len(alternative_outputs):
            print(f'GALAT {dataset}: {in_key} alternatives in the key, {len(alternative_outputs)} tested here')
            failures += 1
        cases = [(pid, old, new, 'alternative') for pid, old, new in alternative_outputs]
        cases += [(pid, o, c, 'optional') for pid, p in para.items() for o, c in p['optional']]
        n_cases += len(cases)
        for pid, old, new, kind in cases:
            ref = para[pid]['reference']
            if ref.count(old) != 1:
                print(f'GALAT {pid} {kind}: "{old}" not found once in reference')
                failures += 1
                continue
            found, total, false_edits = score_row(pid, ref.replace(old, new), dataset)
            ok = found == total and not false_edits
            failures += not ok
            print(f'{"OK   " if ok else "GALAT"} {pid} {kind}: {old!r} -> {new!r}: {found}/{total}, false {false_edits}')
        for pid, p in para.items():
            n_refs += 1
            found, total, false_edits = score_row(pid, p['reference'], dataset)
            if found != total or false_edits:
                print(f'GALAT {pid} reference: {found}/{total}, false {false_edits}')
                failures += 1
            if not p['errors'] and p['reference'] != p['original']:
                print(f'GALAT {pid}: clean paragraph whose reference differs from the original')
                failures += 1
    print(f'{n_cases} cases + {n_refs} references, {failures} failures')
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
