"""Builds public/test/attempt_set_v2.json, the second set for the try-first judge test (Nov 21, 2026).

Written and hashed before the judge change of Nov 21 runs on it. The writer had seen the results of the
first set, so the set is not a blind test. Same fields and label rules as attempt_set.json. Each sentence
has one error and three typed fixes, one per label. Fictional sentences, no real people.

Run: python scripts/build_attempt_set_v2.py
"""
import json
import re
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "public" / "test" / "attempt_set_v2.json"

# (category, sentence, wrong part, suggested fix, [(typed fix, label, note), ...])
GROUPS = [
    ("verb tense", "Last semester, our team win the provincial debate competition after three rounds.",
     "win", "won", [
         ("managed to win", "correct", "Past tense through 'managed'; same meaning as 'won'."),
         ("winned", "close", "Past tense is the right idea, but the past form of 'win' is 'won'."),
         ("wins", "wrong", "Still present tense next to 'Last semester'."),
     ]),
    ("subject-verb agreement", "Each of my younger brothers want to finish university before turning twenty-five.",
     "want", "wants", [
         ("wishes", "correct", "Singular verb for 'Each'; same meaning."),
         ("wantes", "close", "Singular is the right idea, but the form is misspelt."),
         ("are wanting", "wrong", "Plural verb with 'Each' and an odd progressive."),
     ]),
    ("article", "My mother opened small food stall near the bus terminal in 2019.",
     "small", "a small", [
         ("her small", "correct", "A determiner is now there; the meaning stays."),
         ("an small", "close", "An article is the right idea, but 'small' needs 'a'."),
         ("tiny", "wrong", "Still no article: 'opened tiny food stall'."),
     ]),
    ("preposition", "I have been interested to public health since I was a volunteer at a village clinic.",
     "to", "in", [
         ("in learning about", "correct", "Right preposition; same meaning in other words."),
         ("in the", "close", "Right preposition, but 'the public health' adds a wrong article."),
         ("for", "wrong", "'interested for' is still the wrong preposition."),
     ]),
    ("noun number", "Two of my classmate received full scholarships to study engineering abroad.",
     "classmate", "classmates", [
         ("friends", "correct", "Plural noun after 'Two of my'; close in meaning."),
         ("classmats", "close", "Plural is the right idea, but the noun is misspelt."),
         ("classmate's", "wrong", "Still singular after 'Two of my'."),
     ]),
    ("word form", "The training made me more confidence when speaking in front of a large audience.",
     "confidence", "confident", [
         ("self-assured", "correct", "An adjective after 'more'; same meaning."),
         ("confidents", "close", "Close to the adjective, but the form has an extra 's'."),
         ("confidently", "wrong", "An adverb cannot follow 'made me more' here."),
     ]),
    ("verb tense", "Since 2023, I volunteer as an English tutor for children in my neighbourhood.",
     "volunteer", "have volunteered", [
         ("have been volunteering", "correct", "Present perfect continuous fits 'Since 2023'."),
         ("have volunteer", "close", "Present perfect is the right idea, but the participle is missing '-ed'."),
         ("volunteered", "wrong", "Simple past does not fit 'Since 2023'; the tense error is still there."),
     ]),
    ("verb form", "My scholarship would allow me focusing on research about clean water.",
     "focusing", "to focus", [
         ("to concentrate", "correct", "'allow me to' plus a verb; same meaning."),
         ("to focusing", "close", "'to' is the right idea, but the verb must be the base form."),
         ("focus", "wrong", "'allow me focus' still lacks 'to'."),
     ]),
]


def loose(text):
    return re.sub(r"^[\s\"'(\[]+|[\s\"').,;:!?\]]+$", "", " ".join(text.split()).lower())


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    items = []
    for g, (category, sentence, original, corrected, fixes) in enumerate(GROUPS, 1):
        hits = [m.start() for m in re.finditer(rf"\b{re.escape(original)}\b", sentence)]
        assert len(hits) == 1, (sentence, original, hits)
        for typed, label, note in fixes:
            # Plain code answers an exact or unchanged fix without the model, so the set has none.
            assert loose(typed) not in (loose(original), loose(corrected)), typed
            items.append({
                "id": f"B{len(items) + 1:02d}", "group": g, "category": category, "sentence": sentence,
                "start": hits[0], "original": original, "corrected": corrected, "attempt": typed,
                "expected": label, "note": note,
            })
    data = {
        "set": "attempt-judge",
        "version": 2,
        "created": "2026-11-21",
        "note": ("Second set for the try-first judge test: 24 typed fixes for 8 new fictional sentences, "
                 "written and hashed before the judge change of Nov 21, 2026 ran on it. The writer had seen "
                 "the results of attempt_set.json, so this is not a blind test. Same fields and label rules "
                 "as attempt_set.json."),
        "labels": 3,
        "labelRules": {
            "correct": "The new sentence is grammatical and means the same as the sentence with the suggested fix, in other words.",
            "close": "The typed fix goes the right way (the right tense, number, article or preposition), but its form still has one small grammar slip.",
            "wrong": "The error is still there, or the typed fix puts another error in its place. The new sentence is not grammatical.",
        },
        "items": items,
    }
    OUT.write_bytes((json.dumps(data, indent=2, ensure_ascii=True) + "\n").encode("ascii"))
    print(OUT.name, len(items), "items")


if __name__ == "__main__":
    main()
