"""Secret scanner for this repository. Standard library only.

The Official Rules forbid production API keys, Google Cloud secrets, and personal data in the repository.
This script exits with code 1 when it finds a likely secret, so the pre-commit hook in .githooks blocks the commit.
Enable the hook once per clone:  git config core.hooksPath .githooks
Run by hand:                     python scripts/check_secrets.py
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKIP_DIRS = {".git", "node_modules", "dist", ".firebase"}
PATTERNS = {
    "Google API key": re.compile(r"AIza[0-9A-Za-z\-_]{35}"),
    "private key": re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----"),
    "service account file": re.compile(r'"type"\s*:\s*"service_account"'),
    "App Check debug token": re.compile(
        r"FIREBASE_APPCHECK_DEBUG_TOKEN\s*=\s*['\"][0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}['\"]"
    ),
    "debug token next to a UUID": re.compile(
        r"debug[^\n]{0,40}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE
    ),
}
FORBIDDEN_NAMES = re.compile(r"^\.env(\..+)?$|^service-account.*\.json$|.*\.pem$")


def files():
    for path in ROOT.rglob("*"):
        if path.is_file() and not SKIP_DIRS & set(path.relative_to(ROOT).parts):
            yield path


def main() -> int:
    findings = []
    for path in files():
        rel = path.relative_to(ROOT).as_posix()
        if FORBIDDEN_NAMES.match(path.name) and path.name != ".env.example":
            findings.append(f"{rel}: file name looks like a secret file")
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for number, line in enumerate(text.splitlines(), 1):
            for label, pattern in PATTERNS.items():
                if pattern.search(line):
                    findings.append(f"{rel}:{number}: {label}")
    if findings:
        print("Possible secrets found. Remove them before committing:")
        for finding in findings:
            print("  " + finding)
        return 1
    print("No secrets found.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
