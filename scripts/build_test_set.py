"""Build the fixed test set for the on-device correction test (Saturday 21 Nov 2026) and check its answer key.

All 25 paragraphs are fictional and written for this test. They contain no real people.
20 paragraphs contain errors typical of Indonesian learners of English. 5 paragraphs are clean,
so that false edits are counted too. Paragraph P01 is the team's own test paragraph from Nov 18, 2026.

Each error lists one or more word-level edits (original -> corrected). An error counts as found only when
all of its edits appear in the model output. "optional" edits are style choices (for example a comma before
"and"): they count neither as found errors nor as false edits.

Usage:
  python -X utf8 scripts/build_test_set.py          # writes public/test/paragraphs.json and prints SHA-256
  python -X utf8 scripts/build_test_set.py --check  # only checks the key, writes nothing
"""
import argparse
import difflib
import hashlib
import json
import re
import sys
from pathlib import Path

# Twin of TOKEN_RE in public/js/diff.js: a run of letters in any script (with one inner apostrophe), a run of
# the digits 0-9, or one other character. [^\W\d_] is Python's way to write "any letter".
TOKEN_RE = re.compile(r"[^\W\d_]+(?:'[^\W\d_]+)?|[0-9]+|\S")

# (id, original, reference, errors[(category, [(orig, corr), ...])], optional[(orig, corr)])
PARAGRAPHS = [
    ("P01",
     "Last year I have joined a volunteer program in my city. I teached children how to read and I am learning many things about patience. This experience make me want to study education, because I believe every children deserve a good teacher.",
     "Last year I joined a volunteer program in my city. I taught children how to read and I am learning many things about patience. This experience makes me want to study education, because I believe every child deserves a good teacher.",
     [("verb tense", [("have", "")]),
      ("verb form", [("teached", "taught")]),
      ("subject-verb agreement", [("make", "makes")]),
      ("noun number", [("children", "child"), ("deserve", "deserves")])],
     [("read and", "read, and"), ("education, because", "education because")]),
    ("P02",
     "My father is a fisherman, and he always tell me that education can change our future. When I was in high school, I walk two hours to reach school every day. Now I want to studying public health so I can help people in my village.",
     "My father is a fisherman, and he always tells me that education can change our future. When I was in high school, I walked two hours to reach school every day. Now I want to study public health so I can help people in my village.",
     [("subject-verb agreement", [("tell", "tells")]),
      ("verb tense", [("walk", "walked")]),
      ("verb form", [("studying", "study")])],
     []),
    ("P03",
     "I graduated from university in 2024 with a degree in civil engineering. Since then, I am working as a site engineer for a small construction company. I have learn that many bridges in rural area are not designed for heavy rain.",
     "I graduated from university in 2024 with a degree in civil engineering. Since then, I have been working as a site engineer for a small construction company. I have learned that many bridges in rural areas are not designed for heavy rain.",
     [("verb tense", [("am", "have been")]),
      ("verb form", [("learn", "learned")]),
      ("noun number", [("area", "areas")])],
     []),
    ("P04",
     "During my final year, I led a team of five students to build a water filter for a primary school. The project taught me how to listen to users before designing a solution. I want to deepen this skill through a master's degree in environmental engineering.",
     None, [], []),
    ("P05",
     "The internet in my hometown is very slow, so many student cannot join online classes. In 2025 I start a small library with donated laptops and offline learning materials. Every weekends, around thirty children come to study there.",
     "The internet in my hometown is very slow, so many students cannot join online classes. In 2025 I started a small library with donated laptops and offline learning materials. Every weekend, around thirty children come to study there.",
     [("noun number", [("student", "students")]),
      ("verb tense", [("start", "started")]),
      ("noun number", [("weekends", "weekend")])],
     [("2025 I", "2025, I")]),
    ("P06",
     "I am interested on renewable energy since I was a child. My grandfather used a small water wheel to make electricity for our house, and I was always amazed by it. I hope to learn how to design micro-hydro system for remote villages.",
     "I have been interested in renewable energy since I was a child. My grandfather used a small water wheel to make electricity for our house, and I was always amazed by it. I hope to learn how to design micro-hydro systems for remote villages.",
     [("verb tense", [("am", "have been")]),
      ("preposition", [("on", "in")]),
      ("noun number", [("system", "systems")])],
     []),
    ("P07",
     "After graduating, I worked at a non-profit organisation that supports women farmers. I organised training programmes on soil health and helped forty families sell their harvest online. This experience showed me that good policy must be tested in the field.",
     None, [], []),
    ("P08",
     "My biggest challenge was when my mother get sick during my second year. I had to work part-time in a cafe while studying, and my grades drop for one semester. However, I learned to manage my time and I graduated with a GPA of 3.7.",
     "My biggest challenge was when my mother got sick during my second year. I had to work part-time in a cafe while studying, and my grades dropped for one semester. However, I learned to manage my time and I graduated with a GPA of 3.7.",
     [("verb tense", [("get", "got")]),
      ("verb tense", [("drop", "dropped")])],
     [("time and", "time, and")]),
    ("P09",
     "I want to study in abroad because the program offers courses that are not available in my country. Specifically, I am interested in urban transport planning. After I finish my study, I will return to Indonesia and become a urban planner.",
     "I want to study abroad because the program offers courses that are not available in my country. Specifically, I am interested in urban transport planning. After I finish my studies, I will return to Indonesia and become an urban planner.",
     [("preposition", [("in", "")]),
      ("noun number", [("study", "studies")]),
      ("article", [("a", "an")])],
     []),
    ("P10",
     "Teaching english to children in my neighbourhood was the first time I felt useful to my community. I prepared simple games and songs, and the children enjoyed them very much. Their parents asked me to continue the class every saturday.",
     "Teaching English to children in my neighbourhood was the first time I felt useful to my community. I prepared simple games and songs, and the children enjoyed them very much. Their parents asked me to continue the class every Saturday.",
     [("capitalization", [("english", "English")]),
      ("capitalization", [("saturday", "Saturday")])],
     []),
    ("P11",
     "Many people in my province still believes that girls do not need higher education. My older sister were forced to leave school after junior high school. Her story is the reason I work hard to continue my education.",
     "Many people in my province still believe that girls do not need higher education. My older sister was forced to leave school after junior high school. Her story is the reason I work hard to continue my education.",
     [("subject-verb agreement", [("believes", "believe")]),
      ("subject-verb agreement", [("were", "was")])],
     []),
    ("P12",
     "Last summer, I volunteered at a community health centre where I recorded patient data for a vaccination programme. I noticed that many records were incomplete because the forms were written in technical language. This problem inspired my research proposal on simple health forms.",
     None, [], []),
    ("P13",
     "In 2023, I write my undergraduate thesis on the effect of mangrove loss on coastal flooding. I collected data from three villages and interview twenty households. The results shows that villages with more mangroves had less damage.",
     "In 2023, I wrote my undergraduate thesis on the effect of mangrove loss on coastal flooding. I collected data from three villages and interviewed twenty households. The results show that villages with more mangroves had less damage.",
     [("verb tense", [("write", "wrote")]),
      ("verb tense", [("interview", "interviewed")]),
      ("subject-verb agreement", [("shows", "show")])],
     []),
    ("P14",
     "I believe a leader is someone who listen before speaking. As the head of the student association, I held a open forum every month so members could share their ideas. Because of this forum, we increased member participation by forty percent.",
     "I believe a leader is someone who listens before speaking. As the head of the student association, I held an open forum every month so members could share their ideas. Because of this forum, we increased member participation by forty percent.",
     [("subject-verb agreement", [("listen", "listens")]),
      ("article", [("a", "an")])],
     []),
    ("P15",
     "My dream is to become a researcher in marine biology. Indonesia have more than seventeen thousand islands, but we still have few marine scientists. I want to contribute for protecting coral reefs in eastern Indonesia.",
     "My dream is to become a researcher in marine biology. Indonesia has more than seventeen thousand islands, but we still have few marine scientists. I want to contribute to protecting coral reefs in eastern Indonesia.",
     [("subject-verb agreement", [("have", "has")]),
      ("preposition", [("for", "to")])],
     []),
    ("P16",
     "Growing up near a busy port, I watched ships arrive every morning and wondered how goods moved around the world. That curiosity led me to study logistics. Today I want to learn how digital tools can make small ports more efficient.",
     None, [], [("Today I", "Today, I"), ("morning and", "morning, and")]),
    ("P17",
     "When I was twelve years old, my family moved to a small town without a hospital. My brother got a high fever and we must travel four hours to the nearest clinic. That day, I decide to become a doctor.",
     "When I was twelve years old, my family moved to a small town without a hospital. My brother got a high fever and we had to travel four hours to the nearest clinic. That day, I decided to become a doctor.",
     [("verb tense", [("must", "had to")]),
      ("verb tense", [("decide", "decided")])],
     [("fever and", "fever, and")]),
    ("P18",
     "I has worked as a data analyst for three years. My job is to help the local government to understand the poverty data, but many staffs do not trust the numbers. I want to learn how to communicate data more clearly.",
     "I have worked as a data analyst for three years. My job is to help the local government to understand the poverty data, but many staff do not trust the numbers. I want to learn how to communicate data more clearly.",
     [("subject-verb agreement", [("has", "have")]),
      ("noun number", [("staffs", "staff")])],
     []),
    ("P19",
     "My research interest is in the field of food security. In my village, farmers often loses their rice harvest because of floods. I want to develop an early warning system that send simple message to farmers before heavy rain.",
     "My research interest is in the field of food security. In my village, farmers often lose their rice harvest because of floods. I want to develop an early warning system that sends simple messages to farmers before heavy rain.",
     [("subject-verb agreement", [("loses", "lose")]),
      ("subject-verb agreement", [("send", "sends")]),
      ("noun number", [("message", "messages")])],
     []),
    ("P20",
     "Being the first person in my family to go to university was not easy. I did not had a laptop, so I wrote my assignments at a internet cafe. These difficulties taught me to be independent and resourceful.",
     "Being the first person in my family to go to university was not easy. I did not have a laptop, so I wrote my assignments at an internet cafe. These difficulties taught me to be independent and resourceful.",
     [("verb form", [("had", "have")]),
      ("article", [("a", "an")])],
     []),
    ("P21",
     "My long-term goal is to build a training centre for young farmers in my region. The centre will teach practical skills, such as soil testing and simple bookkeeping. A master's degree in agricultural economics will give me the knowledge to plan it well.",
     None, [], []),
    ("P22",
     "During the pandemic, I helped my mother to sell cakes online. We start with ten orders a week and grew to two hundred orders in six months. I learned that a small business need clear records to survive.",
     "During the pandemic, I helped my mother to sell cakes online. We started with ten orders a week and grew to two hundred orders in six months. I learned that a small business needs clear records to survive.",
     [("verb tense", [("start", "started")]),
      ("subject-verb agreement", [("need", "needs")])],
     []),
    ("P23",
     "I am applying to this scholarship because it supports students who want to work in public service. After my studies, i plan to join the ministry of education as a policy analyst. I will focus on teacher training in remote areas.",
     "I am applying for this scholarship because it supports students who want to work in public service. After my studies, I plan to join the Ministry of Education as a policy analyst. I will focus on teacher training in remote areas.",
     [("preposition", [("to", "for")]),
      ("capitalization", [("i", "I")]),
      ("capitalization", [("ministry", "Ministry"), ("education", "Education")])],
     []),
    ("P24",
     "Volunteering in a disaster relief team after the earthquake changed my view of leadersip. I learned that a good plan is useless if the members does not trust each other. Now, I always build trust before I give instructions.",
     "Volunteering in a disaster relief team after the earthquake changed my view of leadership. I learned that a good plan is useless if the members do not trust each other. Now, I always build trust before I give instructions.",
     [("spelling", [("leadersip", "leadership")]),
      ("subject-verb agreement", [("does", "do")])],
     []),
    ("P25",
     "My english is not perfect, but I practice writing every day by keeping a journal. I also joined a online writing club where member review each other's essays. Through this club, I have improve my writing a lot.",
     "My English is not perfect, but I practice writing every day by keeping a journal. I also joined an online writing club where members review each other's essays. Through this club, I have improved my writing a lot.",
     [("capitalization", [("english", "English")]),
      ("article", [("a", "an")]),
      ("noun number", [("member", "members")]),
      ("verb form", [("improve", "improved")])],
     []),
]

# Other valid minimal corrections, per (paragraph id, error index). Added after the adversarial key review
# of Nov 19, 2026. An error counts as found when its main edits or one of these edit sets all appear.
ALTERNATIVES = {
    ('P01', 2): [[('make', 'made')]],
    ('P01', 3): [[('every', 'all')]],
    ('P02', 1): [[('', 'would')], [('', 'used to')]],
    ('P03', 0): [[('am', 'have'), ('working', 'worked')]],
    ('P03', 1): [[('learn', 'learnt')]],
    ('P05', 2): [[('Every', 'On')], [('Every', 'At')]],
    ('P06', 2): [[('', 'a')]],
    ('P08', 0): [[('get', 'fell')], [('get', 'became')]],
    ('P13', 2): [[('shows', 'showed')]],
    ('P17', 0): [[('must', 'needed to')]],
    ('P18', 1): [[('staffs', 'staff members')]],
    ('P19', 2): [[('', 'a')]],
}

# Extra style edits that count neither as found errors nor as false edits (same review).
EXTRA_OPTIONAL = {
    'P01': [('program', 'programme')],
    'P02': [('health so', 'health, so')],
    'P08': [('cafe', 'café')],
    'P09': [('program', 'programme')],
    'P12': [('centre where', 'centre, where')],
    'P14': [('percent', 'per cent')],
    'P18': [('government to understand', 'government understand')],
    'P20': [('cafe', 'café')],
    'P21': [('skills, such', 'skills such')],
    'P22': [('mother to sell', 'mother sell')],
    'P25': [('practice', 'practise')],
}

CATEGORIES = {'verb tense', 'verb form', 'subject-verb agreement', 'noun number', 'article',
              'preposition', 'word order', 'punctuation', 'spelling', 'capitalization'}


def tokens(text):
    return TOKEN_RE.findall(text.replace('’', "'").replace('‘', "'"))


def _similar(x, y):
    return difflib.SequenceMatcher(a=x.lower(), b=y.lower()).ratio() >= 0.5


def _split_unequal(a_part, b_part):
    """Split an unequal replace group by pairing similar words in order (e.g. send -> sends + insert a).
    Unpaired words become separate insert or delete edits. With no similar pair, the group stays whole."""
    pairs, j = [], 0
    for i, x in enumerate(a_part):
        for k in range(j, len(b_part)):
            if _similar(x, b_part[k]):
                pairs.append((i, k))
                j = k + 1
                break
    if not pairs:
        return [(' '.join(a_part), ' '.join(b_part))]
    out, ai, bj = [], 0, 0
    for i, k in pairs + [(len(a_part), len(b_part))]:
        left_a, left_b = a_part[ai:i], b_part[bj:k]
        if left_a or left_b:
            out.append((' '.join(left_a), ' '.join(left_b)))
        if i < len(a_part):
            out.append((a_part[i], b_part[k]))
        ai, bj = i + 1, k + 1
    return [e for e in out if e[0] != e[1]]


def word_edits(a, b):
    """Word-level edits. Same-length replace groups are split word by word (rule 2 of diff.js);
    unequal groups are split by pairing similar words."""
    out = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes():
        if tag == 'equal':
            continue
        if tag == 'replace' and i2 - i1 == j2 - j1:
            out += [(a[i1 + k], b[j1 + k]) for k in range(i2 - i1)]
        elif tag == 'replace':
            out += _split_unequal(a[i1:i2], b[j1:j2])
        else:
            out.append((' '.join(a[i1:i2]), ' '.join(b[j1:j2])))
    return out


def normalize_edits(edits):
    """Express key edits (orig phrase, corrected phrase) with the same splitting as model output diffs."""
    out = []
    for o, c in edits:
        out += word_edits(tokens(o), tokens(c)) if (o or c) else []
    return out


def check():
    problems = []
    ids = [p[0] for p in PARAGRAPHS]
    if len(ids) != 25 or len(set(ids)) != 25:
        problems.append('need 25 unique ids')
    clean = [p for p in PARAGRAPHS if p[2] is None]
    if len(clean) != 5:
        problems.append(f'need 5 clean paragraphs, found {len(clean)}')
    for pid, original, reference, errors, optional in PARAGRAPHS:
        if reference is None:
            if errors:
                problems.append(f'{pid}: clean paragraph with errors')
            continue
        for cat, _ in errors:
            if cat not in CATEGORIES:
                problems.append(f'{pid}: unknown category {cat}')
        for (aid, k) in ALTERNATIVES:
            if aid == pid and k >= len(errors):
                problems.append(f'{pid}: alternative for missing error {k}')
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
    n_err = sum(len(p[3]) for p in PARAGRAPHS)
    print(f'Kunci cocok: 25 paragraf, {n_err} kesalahan, 5 paragraf bersih.')
    if args.check:
        return
    data = {
        'version': '2026-11-19',
        'note': 'Fictional paragraphs written for an internal test. No real people.',
        'paragraphs': [
            {'id': pid, 'original': original, 'reference': reference or original,
             'errors': [{'category': cat, 'edits': [list(e) for e in edits],
                         'alternatives': [[list(e) for e in alt] for alt in ALTERNATIVES.get((pid, k), [])]}
                        for k, (cat, edits) in enumerate(errors)],
             'optional': [list(e) for e in list(optional) + EXTRA_OPTIONAL.get(pid, [])]}
            for pid, original, reference, errors, optional in PARAGRAPHS
        ],
    }
    out = Path(__file__).resolve().parent.parent / 'public' / 'test' / 'paragraphs.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(data, ensure_ascii=False, indent=1).encode('utf-8') + b'\n'
    out.write_bytes(raw)
    print(f'{out.name} SHA-256 {hashlib.sha256(raw).hexdigest()}')


if __name__ == '__main__':
    main()
