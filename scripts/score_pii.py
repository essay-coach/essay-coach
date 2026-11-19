"""Score a result file of the anonymisation test (claim K16) against public/test/pii_sentences.json.

The result file comes from the test page (button "Run anonymisation test"): {"rows": [{"id", "output",
"leaked", "layer"}, ...]}. A plain list of such rows is accepted too. Only "id" and "output" are used
for scoring; the "leaked" list written by the page is compared with the list computed here.

Counting rule (the same as leakedEntities in public/js/anonymize.js): a labelled detail counts as leaked
when any of its words (two characters or more, small joining words aside) can still be read in the
output, in any letter case. Recall per type = details no longer readable / details labelled.
Also reported: outputs that still contain a digit or an "@".

These are internal-test numbers on 40 team-written fictional sentences, not a study on real essays. The
rules were changed with earlier misses on this set in view, so a code-layer score is not a blind result.

Usage: python -X utf8 scripts/score_pii.py <result.json> [<result2.json> ...]
"""
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SET_FILE = ROOT / "public" / "test" / "pii_sentences.json"
STOP = set("of the and for de di dan bin binti van a an in at".split())
EDGE = re.compile(r"""^[("'“‘\[]+|[)"'”’\].,;:!?]+$""")


def leaked(output, entities):
    """The entities that can still be read in the output."""
    found = []
    for entity in entities:
        pieces = [EDGE.sub("", piece) for piece in entity["text"].split()]
        pieces = [piece for piece in pieces if len(piece) >= 2 and piece.lower() not in STOP]
        if any(re.search(r"(?<![A-Za-z0-9])" + re.escape(piece) + r"(?![A-Za-z0-9])", output, re.IGNORECASE) for piece in pieces):
            found.append(entity)
    return found


def score(path, sentences, types):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    rows = data["rows"] if isinstance(data, dict) else data
    by_id = {row["id"]: row for row in rows}
    total, kept = Counter(), Counter()
    digits = contacts = disagree = 0
    layers = Counter()
    lines = []
    for sentence in sentences:
        row = by_id.get(sentence["id"])
        if row is None or not isinstance(row.get("output"), str):
            lines.append(f"  {sentence['id']}: no output in the result file (counted as leaked)")
            output = sentence["text"]
        else:
            output = row["output"]
            layers[row.get("layer", "not stated")] += 1
        still = leaked(output, sentence["entities"])
        for entity in sentence["entities"]:
            total[entity["type"]] += 1
        for entity in still:
            kept[entity["type"]] += 1
        digits += bool(re.search(r"\d", output))
        contacts += "@" in output
        if row is not None and isinstance(row.get("leaked"), list):
            disagree += sorted(row["leaked"]) != sorted(entity["text"] for entity in still)
        if still:
            lines.append(f"  {sentence['id']}: still readable: " + "; ".join(f"{e['text']} ({e['type']})" for e in still))

    print(f"\n{path}")
    if isinstance(data, dict) and data.get("setSha256"):
        print(f"  set hash in the file: {data['setSha256']}")
    print("  layers: " + (", ".join(f"{name} {count}" for name, count in sorted(layers.items())) or "none"))
    print("  type           masked / labelled   recall")
    for kind in types:
        if total[kind]:
            masked = total[kind] - kept[kind]
            print(f"  {kind:<14} {masked:>3} / {total[kind]:<3}           {100 * masked / total[kind]:5.1f}%")
    all_total = sum(total.values())
    all_masked = all_total - sum(kept.values())
    print(f"  {'all':<14} {all_masked:>3} / {all_total:<3}           {100 * all_masked / all_total:5.1f}%")
    print(f"  outputs with a digit: {digits}   outputs with an @: {contacts}")
    if disagree:
        print(f"  note: the page's own leaked list differs from this script in {disagree} rows")
    print("  leaks:" if lines else "  leaks: none")
    for line in lines:
        print(line)


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    raw = SET_FILE.read_bytes()
    data = json.loads(raw.decode("utf-8"))
    print(f"Set: {SET_FILE.relative_to(ROOT).as_posix()}  SHA-256 {hashlib.sha256(raw).hexdigest()}")
    for path in sys.argv[1:]:
        score(path, data["sentences"], data["types"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
