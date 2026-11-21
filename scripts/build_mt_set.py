"""Build public/test/mt_paragraphs.json, the machine-translation set of Nov 21, 2026 ("Budi" test).

Source: 01_WIP/uji/mt_sumber_id_2026-11-21.md in the team folder (outside this repo). Claude wrote 10
fictional Indonesian paragraphs in the style of a scholarship personal statement. A team member put each
one through Google Translate (Indonesian to English) and pasted the English output as it came, unedited.

Labels, written by Claude before any model ran on this set: the 10 translations contain no grammar error
of the kinds the app checks, so every paragraph is a clean paragraph (errors: []) and the reference is the
translation itself. On this set the correction test therefore measures false edits and stability only.
The label decision is a judgement by one reviewer; it is recorded here and in the set note.

Usage: python scripts/build_mt_set.py <path to mt_sumber_id_2026-11-21.md>
"""
import json
import re
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'public' / 'test' / 'mt_paragraphs.json'


def main(source):
    text = Path(source).read_text(encoding='utf-8').replace('\r\n', '\n')
    blocks = re.findall(r'\*\*(M\d\d)\*\*\nID: (.+)\nEN: (.+)', text)
    if len(blocks) != 10:
        raise SystemExit(f'expected 10 paragraphs, found {len(blocks)}')
    paragraphs = []
    for pid, indonesian, english in blocks:
        english = english.strip()
        if 'tempel di sini' in english:
            raise SystemExit(f'{pid} has no translation yet')
        paragraphs.append({
            'id': pid,
            'source_id': indonesian.strip(),
            'original': english,
            'reference': english,
            'errors': [],
            'optional': [],
            'traps': [],
        })
    data = {
        'version': '2026-11-21',
        'note': ('Machine-translation set: 10 fictional Indonesian paragraphs written by Claude, translated with '
                 'Google Translate by a team member on Nov 21, 2026 and pasted unedited. Labelled by Claude before '
                 'any model ran: no grammar error found, so all paragraphs are clean and the test counts false edits '
                 'and stability only. No real people.'),
        'paragraphs': paragraphs,
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'wrote {OUT.name}: {len(paragraphs)} paragraphs')


if __name__ == '__main__':
    main(sys.argv[1])
