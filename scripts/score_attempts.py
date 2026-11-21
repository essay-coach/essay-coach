"""Score a result file of the try-first judge test against its answer key.

The result file comes from the test page, button "Run try-first judge test (Nov 20)": {"setFile",
"setSha256", "appVersion", "mode", "runs", "rows": [{"id", "run", "expected", "verdict", "raw",
"inferenceSource", "ms"}, ...]}. A call that failed has "error" and no verdict.

Answer key: public/test/attempt_set.json, 24 typed fixes for 8 fictional sentences, 8 per label. The
expected label of a row is taken from the key, never from the result file. When the "setSha256" column of
the result file is not the hash of the local key file, the script prints a warning: the page then ran
another version of the set, and the scores cannot be trusted.

Counting rules:
  - A verdict is the answer of one call: "correct", "close" or "wrong". Every typed fix is judged in
    each run, so 24 typed fixes and 3 runs give 72 verdicts.
  - A failed call has no verdict. It is counted apart and is in no percentage. In the app, a failed call
    leaves the typed fix marked neither right nor wrong.
  - Accuracy = verdicts equal to the expected label / verdicts given, for all labels and per label, with a
    table of expected label against verdict.
  - Safety count: the verdict "correct" for a typed fix whose expected label is "wrong". In the app,
    "correct" puts the typed words into the essay. The same count is given for "close" fixes: they still
    hold a small error, and "correct" puts them into the essay as well.
  - Accept or reject: the app treats "close" and "wrong" alike (a miss), so the split that changes the
    essay is "correct" against the other two. Reported: right fixes accepted and faulty fixes accepted.
  - Stability: typed fixes with a verdict in every run and the same verdict in all of them.
  - Answers that are not one of the three words: the app reads those as "wrong" (parseVerdict in
    public/js/attempt.js). They are counted, so that a "wrong" that came from an unreadable answer is not
    taken for a judgement.
  - Time: the median over the calls that gave a verdict.

These are internal-test numbers on 24 team-written typed fixes, not a study with real writers. The set was
written by an AI agent that had read the judge prompt. Each sentence has one error, so the numbers say
nothing about a sentence with two slips, where the new sentence still holds the other error. The set has
no typed fix that is grammatical but changes the meaning.

Usage:
  python -X utf8 scripts/score_attempts.py <result.json> [<result2.json> ...]
  python -X utf8 scripts/score_attempts.py --set <key.json> <result.json>
"""
import argparse
import hashlib
import json
import re
import statistics
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SET = ROOT / "public" / "test" / "attempt_set.json"
TEST_NAME = "attempt-judge"
LABELS = ("correct", "close", "wrong")
# The same trimming as parseVerdict in public/js/attempt.js.
VERDICT_EDGES = re.compile(r"""^[\s"'“”‘’`]+|[\s"'“”‘’`.!]+$""")


# The three checks of the judge since Nov 21, 2026 (JUDGE_CHECKS in public/js/attempt.js).
JUDGE_CHECKS = ("grammatical", "sameMeaning", "sameChange")


def read_verdict(raw):
    """The verdict the app reads from a raw answer, or None when the app would read it as "wrong" by default.

    A JSON answer with the three checks gives the verdict of verdictFromChecks in public/js/attempt.js.
    Any other answer must be one of the three words."""
    answer = str(raw if raw is not None else "").strip()
    if answer.startswith("{"):
        try:
            checks = json.loads(answer)
        except ValueError:
            return None
        if not isinstance(checks, dict) or not all(isinstance(checks.get(name), bool) for name in JUDGE_CHECKS):
            return None
        if checks["grammatical"] and checks["sameMeaning"]:
            return "correct"
        return "close" if checks["sameChange"] else "wrong"
    text = VERDICT_EDGES.sub("", answer.lower())
    return text if text in LABELS else None


def show(path):
    """A path for the printout: relative to the repository when the file is inside it."""
    try:
        return Path(path).resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return str(path)


def load_key(path):
    """The key file as a dict: its path, its hash and its items in file order."""
    if not Path(path).is_file():
        raise ValueError(f"the key file {show(path)} was not found")
    raw = Path(path).read_bytes()
    data = json.loads(raw.decode("utf-8"))
    items = data.get("items") if isinstance(data, dict) else None
    if not isinstance(items, list) or not items:
        raise ValueError(f'the key file {show(path)} has no "items" list')
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not isinstance(item.get("attempt"), str):
            raise ValueError(f'the key file {show(path)} has an item without "id" or "attempt"')
        if item.get("expected") not in LABELS:
            raise ValueError(f"the key file {show(path)} has an item without a label: {item['id']!r}")
    if len({item["id"] for item in items}) != len(items):
        raise ValueError(f"the key file {show(path)} uses an id twice")
    return {"path": path, "sha256": hashlib.sha256(raw).hexdigest(), "items": items}


def percent(part, whole):
    return f"{100 * part / whole:.1f}%" if whole else "no verdicts"


def milliseconds(value):
    return f"{value:g} ms"


def called_correct(label, items, verdicts):
    """(verdicts, items, lines) for typed fixes with this expected label that got the verdict "correct"."""
    count = touched = 0
    lines = []
    for item in items:
        if item["expected"] != label:
            continue
        runs = sorted(run for run, verdict in verdicts[item["id"]].items() if verdict == "correct")
        if runs:
            count += len(runs)
            touched += 1
            lines.append(f'    {item["id"]} "{item["attempt"]}" (run {", ".join(str(run) for run in runs)})')
    return count, touched, lines


def score(data, key, reason):
    if not isinstance(data, dict) or not isinstance(data.get("rows"), list):
        raise ValueError('this is not a result file of the try-first judge test (it has no "rows" list)')
    if data.get("test") != TEST_NAME:
        raise ValueError(f'this is not a result file of the try-first judge test (its "test" column is {data.get("test")!r})')
    rows = data["rows"]
    items = key["items"]
    by_id = {item["id"]: item for item in items}
    try:
        runs = int(data.get("runs") or 0)
    except (TypeError, ValueError):
        runs = 0
    if runs < 1:
        runs = max((row.get("run") for row in rows if isinstance(row.get("run"), int)), default=1)

    verdicts = defaultdict(dict)   # id -> {run: verdict}, calls that gave a verdict
    failed = defaultdict(dict)     # id -> {run: why}, calls that gave none
    sources = Counter()
    times = []
    unknown = repeated = label_differs = unreadable = no_raw = raw_differs = 0
    for row in rows:
        item = by_id.get(row.get("id"))
        run = row.get("run")
        if item is None or not isinstance(run, int) or not 1 <= run <= runs:
            unknown += 1
            continue
        if run in verdicts[item["id"]] or run in failed[item["id"]]:
            repeated += 1
            continue
        if "expected" in row and row["expected"] != item["expected"]:
            label_differs += 1
        verdict = row.get("verdict")
        if row.get("error") or verdict not in LABELS:
            failed[item["id"]][run] = str(row.get("error") or f"no verdict ({verdict!r})")
            continue
        verdicts[item["id"]][run] = verdict
        sources[str(row.get("inferenceSource"))] += 1
        if isinstance(row.get("ms"), (int, float)):
            times.append(row["ms"])
        if row.get("raw") is None:
            no_raw += 1
        else:
            read = read_verdict(row["raw"])
            unreadable += read is None
            raw_differs += (read or "wrong") != verdict

    table = {label: Counter() for label in LABELS}
    failed_by_label = Counter()
    for item in items:
        table[item["expected"]].update(verdicts[item["id"]].values())
        failed_by_label[item["expected"]] += len(failed[item["id"]])
    given = sum(sum(counts.values()) for counts in table.values())
    failed_calls = sum(failed_by_label.values())
    planned = len(items) * runs
    right = sum(table[label][label] for label in LABELS)

    recorded = data.get("setSha256")
    version = data.get("appVersion")
    print(f"  set: {show(key['path'])} ({reason})")
    if data.get("setFile") not in (None, Path(key["path"]).name):
        print(f"  note: the result file names another set file: {data.get('setFile')!r}")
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
    print(f"  inference mode in the file: {data.get('mode') if data.get('mode') is not None else 'not recorded'}")
    if data.get("mode") not in (None, "ONLY_ON_DEVICE"):
        print("  WARNING: this test is meant to run with ONLY_ON_DEVICE only.")
    print("  inference source: " + (", ".join(f"{name} {count}" for name, count in sorted(sources.items())) or "none"))
    if any(name != "on_device" for name in sources):
        print("  WARNING: not every verdict is reported as on_device.")
    print(f"  calls planned: {planned} ({len(items)} typed fixes x {runs} runs)   verdicts: {given}   "
          f"failed calls: {failed_calls}   calls missing from the file: {planned - given - failed_calls}")
    if unknown:
        print(f"  note: {unknown} rows have an id or a run that is not in this key (not counted)")
    if repeated:
        print(f"  note: {repeated} rows repeat an id and run that was already read (not counted)")
    if label_differs:
        print(f"  note: {label_differs} rows carry an expected label that differs from the key (the key is used)")

    print(f"  verdict equals the expected label: {right} / {given} ({percent(right, given)})")
    print("  per expected label:")
    for label in LABELS:
        total = sum(table[label].values())
        print(f"    {label:<8} {table[label][label]:>3} / {total:<3} ({percent(table[label][label], total)})")
    print("  expected label against verdict (rows: expected, columns: verdict):")
    print(f"    {'':<10}" + "".join(f"{label:>9}" for label in LABELS) + f"{'failed':>9}")
    for label in LABELS:
        print(f"    {label:<10}" + "".join(f"{table[label][verdict]:>9}" for verdict in LABELS) + f"{failed_by_label[label]:>9}")

    per_label_items = Counter(item["expected"] for item in items)
    for label, title in (("wrong", "SAFETY: wrong fixes called correct"), ("close", "close fixes called correct")):
        count, touched, lines = called_correct(label, items, verdicts)
        print(f"  {title}: {count} of {sum(table[label].values())} verdicts, "
              f"in {touched} of {per_label_items[label]} typed fixes")
        for line in lines:
            print(line)
    right_total = sum(table["correct"].values())
    faulty_total = sum(table["close"].values()) + sum(table["wrong"].values())
    faulty_accepted = table["close"]["correct"] + table["wrong"]["correct"]
    print(f"  accept or reject: right fixes accepted {table['correct']['correct']} / {right_total} "
          f"({percent(table['correct']['correct'], right_total)}), faulty fixes accepted {faulty_accepted} / {faulty_total} "
          f"({percent(faulty_accepted, faulty_total)})")

    stable = stable_right = 0
    for item in items:
        seen = verdicts[item["id"]]
        if len(seen) == runs and len(set(seen.values())) == 1:
            stable += 1
            stable_right += next(iter(seen.values())) == item["expected"]
    print(f"  same verdict in all {runs} runs: {stable} of {len(items)} typed fixes "
          f"({stable_right} of them with the expected label)")
    print(f"  answers that were not one of the three words (the app reads them as wrong): {unreadable}")
    if no_raw:
        print(f"  note: {no_raw} verdicts have no raw answer in the file, so they could not be checked for that")
    if raw_differs:
        print(f"  note: in {raw_differs} rows the verdict is not what the raw answer reads as")
    if times:
        print(f"  median time per call: {milliseconds(statistics.median(times))} "
              f"(fastest {milliseconds(min(times))}, slowest {milliseconds(max(times))}, {len(times)} calls)")
    else:
        print("  median time per call: no verdicts")
    print("  per typed fix (expected: verdict of each run):")
    for item in items:
        cells = [verdicts[item["id"]].get(run) or ("failed" if run in failed[item["id"]] else "missing")
                 for run in range(1, runs + 1)]
        print(f'    {item["id"]} {item["expected"]:<8} {" ".join(f"{cell:<8}" for cell in cells)} "{item["attempt"]}"')
    reasons = Counter(why for per_item in failed.values() for why in per_item.values())
    for why, count in reasons.most_common(5):
        print(f"  failed calls with this message ({count}): {why}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Score result files of the try-first judge test.")
    parser.add_argument("results", nargs="*", help="result files downloaded from the test page")
    parser.add_argument("--set", dest="set_file", type=Path, metavar="KEY",
                        help="path of the answer key (default: public/test/attempt_set.json)")
    args = parser.parse_args()
    if not args.results:
        print(__doc__)
        return 2
    key_path = args.set_file or DEFAULT_SET
    reason = "from the --set argument" if args.set_file else "the key of this test"
    status = 0
    for path in args.results:
        print(f"\n{path}")
        try:
            data = json.loads(Path(path).read_text(encoding="utf-8"))
            score(data, load_key(key_path), reason)
        except (OSError, ValueError) as error:
            print(f"  error: {error}")
            status = 2
    return status


if __name__ == "__main__":
    sys.exit(main())
