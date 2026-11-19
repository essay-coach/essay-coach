"""Build the held-out paragraphs for the retest of Tuesday 24 Nov 2026 and check their answer key.

The ten paragraphs are fictional, written for this retest, and contain no real people. Prompt v3 was fixed
before these paragraphs were written and no prompt was tuned on them. Limits of this set:
  - The paragraphs were written by someone who knew the v3 wording. Six of the nine tense errors sit next to a
    time word that the prompt names as an example ("since", "last year", "when I was", and "In 2021", which
    follows the prompt's "in 2025"). Three do not ("two years ago", "last semester", "at that time"). Each
    tense error carries cue_in_prompt true or false, and scripts/score_test.py reports the two groups apart.
  - No paragraph tests word order, in this set or in the main set.
Topics differ from the 25 paragraphs of the main set (scripts/build_test_set.py), and the checking functions
are imported from there.

Seven paragraphs carry 2 or 3 planted errors each (20 in total). Nine of them are tense errors tied to an
explicit time word: "since" + present, a past-time adverb + present, "must" for a past obligation, and
"when I was ..." + present. The error paragraphs also contain seven tense traps: verbs that are already correct
next to a time word. They are listed in TRAPS and written to heldout.json as "traps", so the scorer can count
how often a trap was changed. Three paragraphs are clean: H05 (British spelling), H07 (correct tenses next to
time words) and H10 (plain).

Counting decisions of the team (Nov 19, 2026):
  - H06 "so fifteen members shared it" and H09 "students waited six weeks" are good grammar, but they stay
    counted as false edits: the prompt asks for the smallest change, and dropping "must" changes the meaning.
  - Optional style edits, neither found errors nor false edits: H01 "school books" -> "schoolbooks",
    H04 "so that" -> "so", H08 "a copy" -> "copies".

Usage:
  python -X utf8 scripts/build_heldout_set.py          # writes public/test/heldout.json and prints SHA-256
  python -X utf8 scripts/build_heldout_set.py --check  # only checks the key, writes nothing
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_test_set import CATEGORIES, normalize_edits, tokens, word_edits  # noqa: E402

# (id, original, reference or None for a clean paragraph, errors[(category, [(orig, corr), ...])], optional[(orig, corr)])
HELDOUT = [
    ("H01",
     "Since 2022, I manage a waste bank on my street. Last month, we collected almost 300 kilograms of plastic bottles and sold them to recycling factory in the next town. The money pay for school books for twelve children whose parents work as street cleaners.",
     "Since 2022, I have managed a waste bank on my street. Last month, we collected almost 300 kilograms of plastic bottles and sold them to a recycling factory in the next town. The money pays for school books for twelve children whose parents work as street cleaners.",
     [("verb tense", [("manage", "have managed")]),
      ("article", [("", "a")]),
      ("subject-verb agreement", [("pay", "pays")])],
     [("school books", "schoolbooks")]),
    ("H02",
     "When I was a second-year student, I join the campus newspaper as a reporter. Two years ago, I become its editor, and now I lead a team of nine writers. This work has taught me to check every facts before we print a story.",
     "When I was a second-year student, I joined the campus newspaper as a reporter. Two years ago, I became its editor, and now I lead a team of nine writers. This work has taught me to check every fact before we print a story.",
     [("verb tense", [("join", "joined")]),
      ("verb tense", [("become", "became")]),
      ("noun number", [("facts", "fact")])],
     [("editor, and", "editor and")]),
    ("H03",
     "My younger brother is deaf, so I start learning sign language when I was nine years old. Since 2021, I have taught basic signs to teachers at three primary schools. Many teachers still thinks that deaf children cannot participate on regular lessons.",
     "My younger brother is deaf, so I started learning sign language when I was nine years old. Since 2021, I have taught basic signs to teachers at three primary schools. Many teachers still think that deaf children cannot participate in regular lessons.",
     [("verb tense", [("start", "started")]),
      ("subject-verb agreement", [("thinks", "think")]),
      ("preposition", [("on", "in")])],
     []),
    ("H04",
     "Last semester, my classmates and I test the water in the river behind our campus. We found that the level of lead was three times higher from the safe limit. Since that day, I have wanted to studying environmental chemistry so that I can protect rivers like this one.",
     "Last semester, my classmates and I tested the water in the river behind our campus. We found that the level of lead was three times higher than the safe limit. Since that day, I have wanted to study environmental chemistry so that I can protect rivers like this one.",
     [("verb tense", [("test", "tested")]),
      ("preposition", [("from", "than")]),
      ("verb form", [("studying", "study")])],
     [("chemistry so", "chemistry, so"), ("so that", "so")]),
    ("H05",
     "During my internship at the city transport office, I analysed travel data and organised a survey of two hundred bus passengers. Many of them travelled more than an hour to reach the city centre. I hope this master's programme will teach me to design routes that favour people who walk and cycle.",
     None, [], []),
    ("H06",
     "In 2021, we had only one old laptop in the robotics club, so fifteen members must share it. I wrote a proposal to a local company, and they gave us five used computer. Last july, our team won second place in a national competition.",
     "In 2021, we had only one old laptop in the robotics club, so fifteen members had to share it. I wrote a proposal to a local company, and they gave us five used computers. Last July, our team won second place in a national competition.",
     [("verb tense", [("must", "had to")]),
      ("noun number", [("computer", "computers")]),
      ("capitalization", [("july", "July")])],
     [("company, and", "company and"), ("they", "it")]),
    ("H07",
     "I have recorded folk songs in my grandmother's language since my first year at university. Every year, fewer children speak it at home, and most of the singers are now over seventy. In 2023, I uploaded sixty recordings to an open archive so that teachers could use them in class.",
     None, [], []),
    ("H08",
     "Since last year, I am volunteering at a legal aid office that helps migrant workers. Most of them do not have a copy of their contract, so they cannot claim their unpaid wages. I want to study employment law and become lawyer who speaks for them.",
     "Since last year, I have been volunteering at a legal aid office that helps migrant workers. Most of them do not have a copy of their contract, so they cannot claim their unpaid wages. I want to study employment law and become a lawyer who speaks for them.",
     [("verb tense", [("am", "have been")]),
      ("article", [("", "a")])],
     [("contract", "contracts"), ("a copy", "copies")]),
    ("H09",
     "Last year, three of my friends stop their studies because of stress. At that time, students must wait six weeks to see the campus psychologist. I decided to trained as a peer supporter, and now I listen to two students every evening.",
     "Last year, three of my friends stopped their studies because of stress. At that time, students had to wait six weeks to see the campus psychologist. I decided to train as a peer supporter, and now I listen to two students every evening.",
     [("verb tense", [("stop", "stopped")]),
      ("verb tense", [("must", "had to")]),
      ("verb form", [("trained", "train")])],
     [("supporter, and", "supporter and")]),
    ("H10",
     "My mother runs a small batik workshop that employs six women from our village. I keep the accounts and photograph every new design for our online shop. With a degree in business management, I hope to find buyers abroad and offer the workers a steady income.",
     None, [], []),
]

# Other valid minimal corrections, keyed by (paragraph id, index of the error in the list above).
ALTERNATIVES = {
    ('H01', 0): [[('manage', 'have been managing')], [('I manage', "I've managed")], [('I manage', "I've been managing")]],
    ('H01', 1): [[('', 'the')], [('factory', 'factories')]],
    ('H01', 2): [[('pay', 'paid')]],
    ('H02', 2): [[('every', 'all')], [('every', 'all the')], [('every', 'the')]],
    ('H03', 0): [[('start', 'began')]],
    ('H04', 1): [[('higher from', '')], [('higher from', 'above')]],
    ('H06', 0): [[('must', 'needed to')]],
    ('H08', 0): [[('am volunteering', 'have volunteered')], [('I am', "I've been")],
                 [('I am volunteering', "I've volunteered")]],
    ('H08', 1): [[('', 'the')]],
    ('H09', 1): [[('must', 'needed to')]],
    ('H09', 2): [[('', 'be')]],
}

# Tense errors only, same keys as ALTERNATIVES: True when the time word next to the error is one of the examples
# named in prompt v3 ("since", "last year", "in 2025", "yesterday", "when I was"), False for any other time word.
CUE_IN_PROMPT = {
    ('H01', 0): True,   # Since 2022
    ('H02', 0): True,   # When I was
    ('H02', 1): False,  # Two years ago
    ('H03', 0): True,   # when I was
    ('H04', 0): False,  # Last semester
    ('H06', 0): True,   # In 2021
    ('H08', 0): True,   # Since last year
    ('H09', 0): True,   # Last year
    ('H09', 1): False,  # At that time
}

# Tense traps: verbs that are already correct next to a time word. A change to one of them is a false edit, and
# scripts/score_test.py also counts it as a "trap edit".
TRAPS = {
    'H01': ['collected'],    # Last month, we collected
    'H02': ['lead'],         # now I lead
    'H03': ['have taught'],  # Since 2021, I have taught
    'H04': ['have wanted'],  # Since that day, I have wanted
    'H06': ['had', 'won'],   # In 2021, we had / Last July, our team won
    'H09': ['listen'],       # now I listen
}

# One full output per alternative, for scripts/test_key.py: (paragraph id, text in the reference, replacement).
ALTERNATIVE_OUTPUTS = [
    ('H01', 'I have managed', 'I have been managing'),
    ('H01', 'I have managed', "I've managed"),
    ('H01', 'I have managed', "I've been managing"),
    ('H01', 'to a recycling factory', 'to the recycling factory'),
    ('H01', 'to a recycling factory', 'to recycling factories'),
    ('H01', 'The money pays', 'The money paid'),
    ('H02', 'every fact', 'all facts'),
    ('H02', 'every fact', 'all the facts'),
    ('H02', 'every fact', 'the facts'),
    ('H03', 'I started learning', 'I began learning'),
    ('H04', 'three times higher than the', 'three times the'),
    ('H04', 'higher than the safe limit', 'above the safe limit'),
    ('H06', 'members had to share', 'members needed to share'),
    ('H08', 'I have been volunteering', 'I have volunteered'),
    ('H08', 'I have been volunteering', "I've been volunteering"),
    ('H08', 'I have been volunteering', "I've volunteered"),
    ('H08', 'become a lawyer', 'become the lawyer'),
    ('H09', 'students had to wait', 'students needed to wait'),
    ('H09', 'decided to train', 'decided to be trained'),
]


def _count(haystack, needle):
    return sum(1 for i in range(len(haystack) - len(needle) + 1) if haystack[i:i + len(needle)] == needle)


def check():
    problems = []
    ids = [p[0] for p in HELDOUT]
    if ids != [f'H{n:02d}' for n in range(1, 11)]:
        problems.append('ids must be H01 to H10 in order')
    clean = [p for p in HELDOUT if p[2] is None]
    if len(clean) != 3:
        problems.append(f'need 3 clean paragraphs, found {len(clean)}')
    n_errors = sum(len(p[3]) for p in HELDOUT)
    n_tense = sum(1 for p in HELDOUT for cat, _ in p[3] if cat == 'verb tense')
    if not 18 <= n_errors <= 20:
        problems.append(f'need 18 to 20 errors, found {n_errors}')
    if n_tense < 8:
        problems.append(f'need at least 8 tense errors, found {n_tense}')
    for (aid, k) in ALTERNATIVES:
        if aid not in ids or k >= len(HELDOUT[ids.index(aid)][3]):
            problems.append(f'{aid}: alternative for missing error {k}')
    tense_keys = {(p[0], k) for p in HELDOUT for k, (cat, _) in enumerate(p[3]) if cat == 'verb tense'}
    if set(CUE_IN_PROMPT) != tense_keys:
        problems.append('CUE_IN_PROMPT must have one entry for every tense error and no other entry')
    if sum(len(t) for t in TRAPS.values()) != 7:
        problems.append('need 7 tense traps')
    for pid, traps in TRAPS.items():
        if pid not in ids or HELDOUT[ids.index(pid)][2] is None:
            problems.append(f'{pid}: traps belong to a paragraph with errors')
            continue
        _, original, reference, _, _ = HELDOUT[ids.index(pid)]
        for trap in traps:
            if _count(tokens(original), tokens(trap)) != 1 or _count(tokens(reference), tokens(trap)) < 1:
                problems.append(f'{pid}: trap "{trap}" must be once in the original and stay in the reference')
    for pid, original, reference, errors, optional in HELDOUT:
        for text in (original, reference or original):
            words = len(text.split())
            sentences = len(re.findall(r'[.!?](?:\s|$)', text))
            if not 40 <= words <= 60:
                problems.append(f'{pid}: {words} words, need 40 to 60')
            if sentences != 3:
                problems.append(f'{pid}: {sentences} sentences, need 3')
        if reference is None:
            if errors or optional:
                problems.append(f'{pid}: clean paragraph with errors or optional edits')
            continue
        if not 2 <= len(errors) <= 3:
            problems.append(f'{pid}: {len(errors)} errors, need 2 or 3')
        for cat, _ in errors:
            if cat not in CATEGORIES:
                problems.append(f'{pid}: unknown category {cat}')
        expected = sorted(normalize_edits([e for _, edits in errors for e in edits]))
        actual = sorted(word_edits(tokens(original), tokens(reference)))
        if expected != actual:
            problems.append(f'{pid}: key {expected} != diff {actual}')
    return problems


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    problems = check()
    for p in problems:
        print('GALAT', p)
    if problems:
        sys.exit(1)
    n_err = sum(len(p[3]) for p in HELDOUT)
    n_tense = sum(1 for p in HELDOUT for cat, _ in p[3] if cat == 'verb tense')
    n_cue = sum(CUE_IN_PROMPT.values())
    print(f'Kunci cocok: 10 paragraf, {n_err} kesalahan ({n_tense} tense: {n_cue} dengan penanda waktu dari prompt, '
          f'{n_tense - n_cue} tanpa), {sum(len(t) for t in TRAPS.values())} jebakan tense, 3 paragraf bersih.')
    if args.check:
        return
    data = {
        'version': '2026-11-19',
        'note': 'Fictional held-out paragraphs written for the retest of Nov 24, 2026. No real people.',
        'paragraphs': [
            {'id': pid, 'original': original, 'reference': reference or original,
             'errors': [{'category': cat, 'edits': [list(e) for e in edits],
                         'alternatives': [[list(e) for e in alt] for alt in ALTERNATIVES.get((pid, k), [])],
                         **({'cue_in_prompt': CUE_IN_PROMPT[(pid, k)]} if (pid, k) in CUE_IN_PROMPT else {})}
                        for k, (cat, edits) in enumerate(errors)],
             'optional': [list(e) for e in optional],
             'traps': TRAPS.get(pid, [])}
            for pid, original, reference, errors, optional in HELDOUT
        ],
    }
    out = Path(__file__).resolve().parent.parent / 'public' / 'test' / 'heldout.json'
    raw = json.dumps(data, ensure_ascii=False, indent=1).encode('utf-8') + b'\n'
    out.write_bytes(raw)
    print(f'{out.name} SHA-256 {hashlib.sha256(raw).hexdigest()}')


if __name__ == '__main__':
    main()
