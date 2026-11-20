"""Score a result file of the anonymisation test (claim K16) against its answer key.

The result file comes from the test page: {"setFile", "setSha256", "appVersion", "rows": [{"id", "output",
"masked", "leaked", "layer"}, ...]}. A plain list of such rows is accepted too. Only "id" and "output" are
used for the leak score; the "leaked" list written by the page is compared with the list computed here.

Answer key. public/test holds two sets: pii_sentences.json (40 sentences, button "Run anonymisation test")
and pii_sentences_v2.json (button "Run anonymisation test, new set (Nov 20)"). For each result file the key
is picked in this order: the --set argument, the "setFile" column of the result file, and
pii_sentences.json for an older result file that has no such column. Only the key that a result file needs
is opened. When the "setSha256" column of the result file is not the hash of the local key file, the script
prints a warning: the page then ran another version of the set, and the scores cannot be trusted.

Counting rule (the same as leakedEntities in public/js/anonymize.js): a labelled detail counts as leaked
when any of its words (two characters or more, small joining words aside) can still be read in the
output, in any letter case. Recall per type = details no longer readable / details labelled.
Also reported: outputs that still contain a digit or an "@".

Masked spans that touch no labelled detail (the same logic as the analysis of Nov 19, 2026). The output
is laid over the sentence of the key to find which parts of the sentence were replaced by a tag such as
[NAME]. A part counts when it overlaps no labelled detail, where a labelled detail is every place in the
sentence that has the text of the detail, in any letter case. Reported: the number of such parts and the
number of sentences with at least one. A result file from app version 2026-11-20.1 or later lists the
masked parts of each row ("masked"), and the count is exact. An older result file has the output only;
when that output can be laid over its sentence in more than one way and the count differs between them,
the sentence is named so that it can be checked by hand.

These are internal-test numbers on team-written fictional sentences, not a study on real essays. For
pii_sentences.json the rules were changed with earlier misses on that set in view, so a score on that set
is not a blind result.

Usage:
  python -X utf8 scripts/score_pii.py <result.json> [<result2.json> ...]
  python -X utf8 scripts/score_pii.py --set pii_sentences_v2.json <result.json>
"""
import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SET_DIR = ROOT / "public" / "test"
KNOWN_SETS = ("pii_sentences.json", "pii_sentences_v2.json")
STOP = set("of the and for de di dan bin binti van a an in at".split())
EDGE = re.compile(r"""^[("'“‘\[]+|[)"'”’\].,;:!?]+$""")
TAG = re.compile(r"\[(?:NAME|INSTITUTION|PLACE|NUMBER|YEAR|CONTACT)\]")


def leaked(output, entities):
    """The entities that can still be read in the output."""
    found = []
    for entity in entities:
        pieces = [EDGE.sub("", piece) for piece in entity["text"].split()]
        pieces = [piece for piece in pieces if len(piece) >= 2 and piece.lower() not in STOP]
        if any(re.search(r"(?<![A-Za-z0-9])" + re.escape(piece) + r"(?![A-Za-z0-9])", output, re.IGNORECASE) for piece in pieces):
            found.append(entity)
    return found


MAX_WAYS = 200


def alignments(text, output, limit=MAX_WAYS):
    """Every way to lay a masked output over its sentence: a list of [(start, end, tag), ...] lists.

    The output is the sentence with some parts replaced by a tag. The text between two tags must be found
    again in the sentence, in the same order; what lies in between is the part that was masked."""
    literals = TAG.split(output)
    tags = TAG.findall(output)
    if not tags:
        return [[]] if output == text else []
    if not text.startswith(literals[0]):
        return []
    found, dead = [], set()

    def walk(index, at, spans):
        if len(found) >= limit or (index, at) in dead:
            return
        before = len(found)
        literal = literals[index + 1]
        tag = tags[index][1:-1]
        if index == len(tags) - 1:
            end = len(text) - len(literal)
            if end > at and text[end:] == literal:
                found.append(spans + [(at, end, tag)])
        elif literal:
            end = text.find(literal, at + 1)
            while end != -1:
                walk(index + 1, end + len(literal), spans + [(at, end, tag)])
                end = text.find(literal, end + 1)
        else:
            # Two tags with nothing in between: the border can be anywhere.
            for end in range(at + 1, len(text)):
                walk(index + 1, end, spans + [(at, end, tag)])
        if len(found) == before:
            dead.add((index, at))

    walk(0, len(literals[0]), [])
    return found


def labelled_ranges(sentence):
    """(start, end) of every place in the sentence that has the text of a labelled detail, in any letter case."""
    ranges = []
    lower = sentence["text"].lower()
    for entity in sentence["entities"]:
        needle = entity["text"].lower()
        at = lower.find(needle) if needle else -1
        while at != -1:
            ranges.append((at, at + len(needle)))
            at = lower.find(needle, at + 1)
    return ranges


def alignment_from_parts(text, output, parts):
    """The one way to lay the output over the sentence when the row lists its masked parts, or None.

    parts is the "masked" column of a row: the parts of the sentence that were replaced by a tag, in the
    order of the tags. None is returned when the list does not fit the sentence and the output."""
    literals = TAG.split(output)
    tags = TAG.findall(output)
    if len(parts) != len(tags) or not all(isinstance(part, str) and part for part in parts):
        return None
    spans, at = [], 0
    for literal, part, tag in zip(literals, parts, tags):
        if not text.startswith(literal + part, at):
            return None
        spans.append((at + len(literal), at + len(literal) + len(part), tag[1:-1]))
        at += len(literal) + len(part)
    return spans if text[at:] == literals[-1] else None


def extra_masks(sentence, output, masked=None):
    """Masked parts of the sentence that overlap no labelled detail.

    Returns (parts, unclear). parts is a list of (text, tag), or None when the output cannot be laid over
    the sentence. unclear is True when there are several ways to do that and they give different counts.
    masked: the "masked" column of the row, when the result file has it; the count is then exact."""
    exact = alignment_from_parts(sentence["text"], output, masked) if isinstance(masked, list) else None
    ways = [exact] if exact is not None else alignments(sentence["text"], output)
    if not ways:
        return None, False
    ranges = labelled_ranges(sentence)

    def outside(spans):
        return [(sentence["text"][start:end], tag) for start, end, tag in spans
                if not any(start < range_end and range_start < end for range_start, range_end in ranges)]

    # At the limit the list of ways is cut short, so the count cannot be taken as settled either.
    return outside(ways[0]), len(ways) >= MAX_WAYS or len({len(outside(way)) for way in ways}) > 1


def show(path):
    """A path for the printout: relative to the repository when the file is inside it."""
    try:
        return Path(path).resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return str(path)


def pick_set(result, override, set_dir):
    """(path of the key file, why it was picked) for one result file."""
    if override:
        # One of the two set names means the file in the key folder; anything else is a path.
        return (Path(set_dir) / override if override in KNOWN_SETS else Path(override)), "from the --set argument"
    name = result.get("setFile") if isinstance(result, dict) else None
    if name is None:
        return Path(set_dir) / KNOWN_SETS[0], "the result file has no setFile column, so the first set is used"
    if name not in KNOWN_SETS:
        raise ValueError(f"setFile is {name!r}, which is not a set of the anonymisation test; "
                         f"known sets: {', '.join(KNOWN_SETS)}. Use --set to name the key.")
    return Path(set_dir) / name, "from the setFile column of the result file"


def load_set(path, cache):
    """The key file as a dict with its hash. Each key file is opened once, and only when a result needs it."""
    name = str(path)
    if name not in cache:
        if not Path(path).is_file():
            raise ValueError(f"the key file {show(path)} was not found")
        raw = Path(path).read_bytes()
        data = json.loads(raw.decode("utf-8"))
        cache[name] = {"path": path, "sha256": hashlib.sha256(raw).hexdigest(),
                       "sentences": data["sentences"], "types": data["types"]}
    return cache[name]


def score(data, key, reason):
    rows = data.get("rows") if isinstance(data, dict) else data
    if not isinstance(rows, list):
        raise ValueError('this is not a result file of the anonymisation test (it has no "rows" list)')
    sentences, types = key["sentences"], key["types"]
    by_id = {row["id"]: row for row in rows}
    total, kept = Counter(), Counter()
    digits = contacts = disagree = 0
    extra_spans = extra_sentences = 0
    layers = Counter()
    lines, extra_lines, notes = [], [], []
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
        parts, unclear = extra_masks(sentence, output, row.get("masked") if row is not None else None)
        if parts is None:
            notes.append(f"  note: {sentence['id']}: the output does not line up with the sentence of the key (not counted)")
            continue
        if unclear:
            notes.append(f"  note: {sentence['id']}: the output lines up with the sentence in more than one way and the "
                         "count differs; check this sentence by hand")
        if parts:
            extra_spans += len(parts)
            extra_sentences += 1
            extra_lines.append(f"  {sentence['id']}: " + "; ".join(f'"{text}" -> [{tag}]' for text, tag in parts))

    recorded = data.get("setSha256") if isinstance(data, dict) else None
    version = data.get("appVersion") if isinstance(data, dict) else None
    print(f"  set: {show(key['path'])} ({reason})")
    print(f"  SHA-256 of the local key file: {key['sha256']}")
    if recorded is None:
        print("  set hash in the file: not recorded")
    elif recorded == key["sha256"]:
        print(f"  set hash in the file: {recorded} (the same as the local key file)")
    else:
        print(f"  set hash in the file: {recorded}")
        print("  WARNING: the set hash in the result file differs from the hash of the local key file.")
        print("  WARNING: the page ran another version of this set, or this is the wrong key. Do not use the scores below.")
    print(f"  app version in the file: {version if version is not None else 'not recorded'}")
    unknown = [row_id for row_id in by_id if row_id not in {sentence["id"] for sentence in sentences}]
    if unknown:
        print(f"  note: {len(unknown)} rows of the result file have an id that is not in this key")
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
    print(f"  masked spans that touch no labelled detail: {extra_spans}, in {extra_sentences} of {len(sentences)} sentences")
    for line in extra_lines + notes:
        print(line)


def main() -> int:
    parser = argparse.ArgumentParser(description="Score result files of the anonymisation test (claim K16).")
    parser.add_argument("results", nargs="*", help="result files downloaded from the test page")
    parser.add_argument("--set", dest="set_file", metavar="KEY",
                        help="answer key for every result file: pii_sentences.json, pii_sentences_v2.json or a path "
                             "(default: the setFile column of each result file)")
    parser.add_argument("--set-dir", type=Path, default=SET_DIR, metavar="FOLDER",
                        help="folder that holds the answer keys (default: public/test)")
    args = parser.parse_args()
    if not args.results:
        print(__doc__)
        return 2
    cache = {}
    status = 0
    for path in args.results:
        print(f"\n{path}")
        try:
            data = json.loads(Path(path).read_text(encoding="utf-8"))
            key_path, reason = pick_set(data, args.set_file, args.set_dir)
            score(data, load_set(key_path, cache), reason)
        except (OSError, ValueError) as error:
            print(f"  error: {error}")
            status = 2
    return status


if __name__ == "__main__":
    sys.exit(main())
