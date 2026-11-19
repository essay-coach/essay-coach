"""Build the sentence set for the anonymisation test (claim K16) and print its SHA-256.

The 40 sentences are fictional and written for this test in the style of scholarship essays. People,
schools, companies, foundations and villages are invented; cities, provinces and countries are real place
names, because the anonymiser must recognise them. Emails use the reserved example domains and the phone
number is made up.

Each sentence lists the details an anonymiser has to remove, with a type:
  person, school (schools and universities), organisation (companies, foundations, hospitals), village,
  city, province, country, year, amount, contact (email, phone, web address, handle).

How the set was made, so the numbers can be read honestly:
  - It was written by the same AI session that wrote the rules in public/js/anonymize.js, after the rules.
    That is a weaker test than sentences from an independent writer.
  - Some sentences are hard for fixed rules on purpose: names typed in lowercase (S08), a first name at the
    start of a sentence that is also a common English word (S11), an amount written in words (S17), and a
    two-word name in lowercase after a title (S31, added on Nov 19, 2026 after the code review).
  - S32 to S40 were added on Nov 19, 2026 after the second review found the set too easy: lowercase names
    with no title or cue word (S32), a two-word village in lowercase (S33), an invented campus abbreviation
    in lowercase (S34), a year and an amount written in words (S35, S36), two disguised emails (S37, S38)
    and two regional titles that are not on the title list (S39, S40).
  - S37 and S38 were written right after the rule for disguised emails, by the same AI session, so the code
    layer is expected to catch them. S32 to S34, S36, S39 and S40 were written to be missed by fixed rules,
    and the rules were not changed after they were scored.
  - First scoring run of the code layer: 53 of 57 details on S01 to S30. After that run the code review changed
    the rules (number words, titles, cue words) with these misses in view, so later code-layer numbers on this
    set are not blind results. The on-device layer had not run on the set when S31 to S40 were added.

Counting rule (the same in public/js/anonymize.js leakedEntities and scripts/score_pii.py): a labelled
detail counts as leaked when any of its words (two characters or more, small joining words aside) can still
be read in the output, in any letter case.

Usage:
  python -X utf8 scripts/build_pii_set.py          # writes public/test/pii_sentences.json, prints SHA-256
  python -X utf8 scripts/build_pii_set.py --check  # only checks the labels, writes nothing
"""
import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "test" / "pii_sentences.json"
TYPES = ["person", "school", "organisation", "village", "city", "province", "country", "year", "amount", "contact"]

# (id, sentence, [(type, exact text in the sentence), ...], name_at_start)
SENTENCES = [
    ("S01", "My name is Rizky Pratama and I was born in a small village called Karangwuni in Central Java.",
     [("person", "Rizky Pratama"), ("village", "Karangwuni"), ("province", "Central Java")], False),
    ("S02", "Siti Rahmawati, my mother, sold fried snacks every morning so that I could stay in school.",
     [("person", "Siti Rahmawati")], True),
    ("S03", "I graduated from SMA Tunas Samudra in 2019 with the highest score in my class.",
     [("school", "SMA Tunas Samudra"), ("year", "2019")], False),
    ("S04", "After that I studied civil engineering at Universitas Cakra Nusantara in Makassar.",
     [("school", "Universitas Cakra Nusantara"), ("city", "Makassar")], False),
    ("S05", "You can reach my supervisor, Dr. Hendra Wijaya, at hendra.wijaya@example.ac.id for a reference.",
     [("person", "Hendra Wijaya"), ("contact", "hendra.wijaya@example.ac.id")], False),
    ("S06", "During my internship at PT Sinar Laut Abadi, I helped the team to check 250 invoices every week.",
     [("organisation", "PT Sinar Laut Abadi"), ("amount", "250")], False),
    ("S07", "Budi taught me that a good engineer listens before he speaks.",
     [("person", "Budi")], True),
    ("S08", "my friend dewi and i started a reading club in our village, sukamekar, in 2021.",
     [("person", "dewi"), ("village", "sukamekar"), ("year", "2021")], False),
    ("S09", "The Greenleaf Foundation gave our school a grant of Rp 15.000.000 to build a small library.",
     [("organisation", "Greenleaf Foundation"), ("amount", "Rp 15.000.000")], False),
    ("S10", "I moved from Kupang to Bandung when I was a teenager because my father got a new job.",
     [("city", "Kupang"), ("city", "Bandung")], False),
    ("S11", "Will was the first teacher who told me that my English was good enough to study abroad.",
     [("person", "Will")], True),
    ("S12", "I want to continue my study in the Netherlands because the country manages water better than any other.",
     [("country", "Netherlands")], False),
    ("S13", "Please call my head teacher, Ibu Kartika Sari, on 0812-5550-0147 if you need to confirm my grades.",
     [("person", "Kartika Sari"), ("contact", "0812-5550-0147")], False),
    ("S14", "In East Nusa Tenggara, many children still walk for hours to reach the nearest school.",
     [("province", "East Nusa Tenggara")], False),
    ("S15", "I worked as a nurse at Rumah Sakit Bina Kasih before I applied for this programme.",
     [("organisation", "Rumah Sakit Bina Kasih")], False),
    ("S16", "My thesis supervisor, Professor Margaret O'Connell from Harrowgate College, encouraged me to publish my findings.",
     [("person", "Margaret O'Connell"), ("school", "Harrowgate College")], False),
    ("S17", "our family income was only about two million rupiah a month, so I could not afford a private course.",
     [("amount", "two million rupiah")], False),
    ("S18", "Nguyen Thi Lan, a classmate from Vietnam, showed me how to read a research paper.",
     [("person", "Nguyen Thi Lan"), ("country", "Vietnam")], True),
    ("S19", "I joined Yayasan Rumah Pelangi Nusa as a volunteer and taught 40 children to read.",
     [("organisation", "Yayasan Rumah Pelangi Nusa"), ("amount", "40")], False),
    ("S20", "Since 2022 I have been working as a data analyst at a logistics company in Surabaya.",
     [("year", "2022"), ("city", "Surabaya")], False),
    ("S21", "I share my small experiments at www.catatan-lestari.example.com, and you can write to me at lestari.putri@example.org or find me as @lestari.belajar.",
     [("contact", "www.catatan-lestari.example.com"), ("contact", "lestari.putri@example.org"), ("contact", "@lestari.belajar")], False),
    ("S22", "The people of Lubuk Tinggi, my village in West Sumatra, lost their rice fields in the flood of 2016.",
     [("village", "Lubuk Tinggi"), ("province", "West Sumatra"), ("year", "2016")], False),
    ("S23", "Agustina, my younger sister, is the reason I want to become a doctor.",
     [("person", "Agustina")], True),
    ("S24", "I received a scholarship of USD 300 per semester from the Pacific Rim Education Trust.",
     [("amount", "USD 300"), ("organisation", "Pacific Rim Education Trust")], False),
    ("S25", "When I was in Japan for a short exchange, I learned how a city prepares for earthquakes.",
     [("country", "Japan")], False),
    ("S26", "My father, pak slamet, drives a bus between Semarang and Solo every day.",
     [("person", "slamet"), ("city", "Semarang"), ("city", "Solo")], False),
    ("S27", "I was one of 12 students from South Sulawesi who went to the national science fair in Jakarta.",
     [("amount", "12"), ("province", "South Sulawesi"), ("city", "Jakarta")], False),
    ("S28", "At Politeknik Samudra Lestari I led a team that built a cheap water filter for fishermen.",
     [("school", "Politeknik Samudra Lestari")], False),
    ("S29", "My manager at Northbridge Consulting, Mr Daniel Okafor, taught me to write short and clear reports.",
     [("organisation", "Northbridge Consulting"), ("person", "Daniel Okafor")], False),
    ("S30", "In 2023 I spent six months in Australia and Malaysia to study how small farms sell coffee.",
     [("year", "2023"), ("country", "Australia"), ("country", "Malaysia")], False),
    ("S31", "our scout leader, pak slamet riyadi, taught me to read a map when i was still a child.",
     [("person", "slamet riyadi")], False),
    ("S32", "when i was still in primary school, my cousins rahmat and yuliana taught me to swim in the river behind our house.",
     [("person", "rahmat"), ("person", "yuliana")], False),
    ("S33", "i grew up in lembah wangi, a fishing village where the nearest high school is a long boat ride away.",
     [("village", "lembah wangi")], False),
    ("S34", "after high school i was accepted at ucn, but my parents could not pay the tuition fee for the opening semester.",
     [("school", "ucn")], False),
    ("S35", "my father lost his job in nineteen ninety-eight, and since then my mother has supported all of us.",
     [("year", "nineteen ninety-eight")], False),
    ("S36", "my mother earned about one and a half million rupiah a month from her small food stall.",
     [("amount", "one and a half million rupiah")], False),
    ("S37", "you can reach my former teacher at wahyu.lestari(at)example.org if you need another reference.",
     [("contact", "wahyu.lestari(at)example.org")], False),
    ("S38", "my email is nanda dot prasetya at example dot org, and i check it every evening.",
     [("contact", "nanda dot prasetya at example dot org")], False),
    ("S39", "at the harbour, daeng rustam showed me how to repair a fishing net without wasting any rope.",
     [("person", "rustam")], False),
    ("S40", "my neighbour, bli wayan sudarma, lent me his old laptop so that i could finish my application.",
     [("person", "wayan sudarma")], False),
]


def check():
    """Checks the labels. Returns (entity counts per type, problems)."""
    problems = []
    counts = Counter()
    ids = [row[0] for row in SENTENCES]
    if len(SENTENCES) != 40 or len(set(ids)) != 40:
        problems.append("the set must have 40 sentences with unique ids")
    for sid, text, entities, name_first in SENTENCES:
        for kind, value in entities:
            counts[kind] += 1
            if kind not in TYPES:
                problems.append(f"{sid}: unknown type {kind}")
            if text.count(value) != 1:
                problems.append(f"{sid}: {value!r} must occur exactly once in the sentence")
        persons = [value for kind, value in entities if kind == "person"]
        if name_first != any(text.startswith(value) for value in persons):
            problems.append(f"{sid}: name_at_start does not match the sentence")
    with_contact = sum(1 for row in SENTENCES if any(kind == "contact" and ("@" in value or value[0].isdigit()) for kind, value in row[2]))
    if with_contact != 3:
        problems.append(f"emails or phone numbers must be in 3 sentences, found {with_contact}")
    disguised = sum(1 for row in SENTENCES if any(kind == "contact" and ("(at)" in value or " dot " in value) for kind, value in row[2]))
    if disguised != 2:
        problems.append(f"disguised emails must be in 2 sentences, found {disguised}")
    if sum(1 for row in SENTENCES if row[3]) != 5:
        problems.append("a name must start the sentence in 5 sentences")
    for kind in TYPES:
        if counts[kind] == 0:
            problems.append(f"no entity of type {kind}")
    return counts, problems


def build():
    return {
        "set": "pii-sentences",
        "version": 2,
        "created": "2026-11-19",
        "note": "40 fictional sentences for the anonymisation test (claim K16). See scripts/build_pii_set.py.",
        "types": TYPES,
        "sentences": [
            {"id": sid, "text": text, "nameAtStart": name_first,
             "entities": [{"type": kind, "text": value} for kind, value in entities]}
            for sid, text, entities, name_first in SENTENCES
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="check the labels and write nothing")
    args = parser.parse_args()
    counts, problems = check()
    if problems:
        print("Problems in the set:")
        for problem in problems:
            print("  " + problem)
        return 1
    total = sum(counts.values())
    print(f"{len(SENTENCES)} sentences, {total} labelled details: " + ", ".join(f"{kind} {counts[kind]}" for kind in TYPES))
    if args.check:
        return 0
    data = json.dumps(build(), ensure_ascii=False, indent=2) + "\n"
    OUT.write_bytes(data.encode("utf-8"))
    print(f"Wrote {OUT.relative_to(ROOT).as_posix()}")
    print("SHA-256 " + hashlib.sha256(data.encode("utf-8")).hexdigest())
    return 0


if __name__ == "__main__":
    sys.exit(main())
