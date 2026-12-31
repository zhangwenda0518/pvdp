#!/usr/bin/env python3
"""Deterministic checks ("sensors-lite") for PVDP AI-DLC walkthrough artifacts.

Checks every ``docs/aidlc-reference/walkthrough-*`` record:

1. required-sections: README.md / state.md / audit.jsonl exist and state.md
   carries the required H2 headings.
2. evidence references: markdown links in state.md / README.md resolve,
   backticked ``tests/...py::test_...`` identifiers exist in the test file, and
   ``Artifacts`` / ``Output path`` values in audit.jsonl resolve.
3. traceability: every ``| AC<n> | requirement | evidence |`` row has a
   non-empty evidence cell.
4. audit log: each line is a JSON object with a Timestamp and an Event name
   registered in ``docs/aidlc-reference/audit-format.md``; WORKFLOW_STARTED and
   WORKFLOW_COMPLETED are present; commit hashes named in ``Commit`` fields or
   on lines mentioning "commit" resolve via ``git cat-file -e``.

Usage (from the repo root)::

    python scripts/check_aidlc_artifacts.py            # check all walkthroughs
    python scripts/check_aidlc_artifacts.py --root docs/aidlc-reference/walkthrough-20261231-ai-summary

Exit code 0 when clean, 1 when findings exist. Pure stdlib; git is optional
(commit checks are skipped with a note when git is unavailable).
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
REFERENCE_DIR = REPO_ROOT / "docs" / "aidlc-reference"
AUDIT_FORMAT = REFERENCE_DIR / "audit-format.md"

REQUIRED_FILES = ("README.md", "state.md", "audit.jsonl")
REQUIRED_SECTIONS = (
    "## Project Information",
    "## Scope Configuration",
    "## Stage Progress",
    "## Verification",
    "## Findings",
    "## Current Status",
)

TEST_REF_RE = re.compile(r"`(tests/[\w./-]+\.py)::(\w+)`")
MD_LINK_RE = re.compile(r"\[[^\]]*\]\(([^)#]+)(?:#[^)]*)?\)")
AC_ROW_RE = re.compile(r"^\|\s*(AC\d+)\s*\|([^|]*)\|(.*)\|\s*$")
COMMIT_HEX_RE = re.compile(r"\b[0-9a-f]{7,40}\b")
SHA_FIELD_KEYS = ("Commit", "Source Baseline")


def _git_commit_exists(sha: str) -> bool | None:
    """True/False when git can answer, None when git is unavailable."""
    try:
        proc = subprocess.run(
            ["git", "cat-file", "-e", sha + "^{commit}"],
            cwd=REPO_ROOT, capture_output=True, text=True, timeout=20,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return proc.returncode == 0


def _registered_events() -> set[str]:
    if not AUDIT_FORMAT.is_file():
        return set()
    text = AUDIT_FORMAT.read_text(encoding="utf-8")
    return set(re.findall(r"^\|\s*(?:✓\s*)?`([A-Z][A-Z0-9_]+)`\s*\|", text, re.MULTILINE))


def _check_walkthrough(root: Path, events: set[str]) -> list[str]:
    findings: list[str] = []

    for name in REQUIRED_FILES:
        if not (root / name).is_file():
            findings.append(f"{root.name}: missing required file {name}")
    if findings:
        return findings

    state_text = (root / "state.md").read_text(encoding="utf-8")
    readme_text = (root / "README.md").read_text(encoding="utf-8")

    # 1. required-sections (heading may carry a trailing note, e.g. "## Verification（…）")
    for heading in REQUIRED_SECTIONS:
        if not re.search(r"^" + re.escape(heading) + r"(?=$|[\s（(—:-])", state_text, re.MULTILINE):
            findings.append(f"{root.name}/state.md: missing required section '{heading}'")

    # 2a. markdown links resolve (both docs)
    for doc_name, text in (("state.md", state_text), ("README.md", readme_text)):
        for path_str in MD_LINK_RE.findall(text):
            target = path_str.strip()
            if not target or "://" in target or target.startswith("mailto:"):
                continue
            if not (root / target).resolve().exists():
                findings.append(f"{root.name}/{doc_name}: broken link '{target}'")

    # 2b. tests/...py::test_... identifiers resolve
    for test_path, test_name in TEST_REF_RE.findall(state_text):
        candidate = REPO_ROOT / test_path
        if not candidate.is_file():
            findings.append(f"{root.name}/state.md: referenced test file missing: {test_path}")
        elif not re.search(r"^\s*def\s+" + re.escape(test_name) + r"\b", candidate.read_text(encoding="utf-8"), re.MULTILINE):
            findings.append(f"{root.name}/state.md: test function not found: {test_path}::{test_name}")

    # 3. AC traceability rows carry evidence
    ac_rows = []
    for line in state_text.splitlines():
        m = AC_ROW_RE.match(line)
        if not m:
            continue
        ac_id, _req, evidence = m.group(1), m.group(2), m.group(3).strip()
        ac_rows.append(ac_id)
        if not evidence or evidence in {"-", "—"}:
            findings.append(f"{root.name}/state.md: {ac_id} has no evidence cell")
        elif "`" not in evidence:
            findings.append(f"{root.name}/state.md: {ac_id} evidence has no backticked reference")

    # 4. audit log
    commits: set[str] = set()
    for lineno, line in enumerate((root / "audit.jsonl").read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as exc:
            findings.append(f"{root.name}/audit.jsonl:{lineno}: invalid JSON ({exc})")
            continue
        if not isinstance(row, dict):
            findings.append(f"{root.name}/audit.jsonl:{lineno}: row is not a JSON object")
            continue
        event = row.get("Event")
        if not event:
            findings.append(f"{root.name}/audit.jsonl:{lineno}: missing Event")
        elif events and event not in events:
            findings.append(f"{root.name}/audit.jsonl:{lineno}: unregistered event '{event}'")
        if not row.get("Timestamp"):
            findings.append(f"{root.name}/audit.jsonl:{lineno}: missing Timestamp")
        for key in ("Artifacts", "Output path", "Detail path"):
            values = row.get(key)
            if isinstance(values, str):
                values = [values]
            if not isinstance(values, list):
                continue
            for value in values:
                if not isinstance(value, str) or not value or " " in value or ":" in value:
                    continue
                if value.endswith("/") or "/" in value or re.search(r"\.\w+$", value):
                    if not (REPO_ROOT / value).resolve().exists():
                        findings.append(f"{root.name}/audit.jsonl:{lineno}: {key} path missing: {value}")
        for key in SHA_FIELD_KEYS:
            value = row.get(key)
            if isinstance(value, str):
                commits.update(COMMIT_HEX_RE.findall(value))

    events_in_log = set()
    for line in (root / "audit.jsonl").read_text(encoding="utf-8").splitlines():
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(row, dict) and row.get("Event"):
            events_in_log.add(row["Event"])
    for required_event in ("WORKFLOW_STARTED", "WORKFLOW_COMPLETED"):
        if required_event not in events_in_log:
            findings.append(f"{root.name}/audit.jsonl: missing {required_event}")

    # commit SHA mentions in state.md prose: only "commit <sha>" / "commit `<sha>`"
    commits.update(re.findall(r"commit\s+`?([0-9a-f]{7,40})\b", state_text, re.IGNORECASE))

    if shutil.which("git") and commits:
        for sha in sorted(commits):
            if _git_commit_exists(sha) is False:
                findings.append(f"{root.name}: referenced commit not found in git history: {sha}")

    return findings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", action="append", default=[],
                        help="walkthrough directory to check (repeatable); default: all docs/aidlc-reference/walkthrough-*")
    args = parser.parse_args(argv)

    roots = [Path(p).resolve() for p in args.root] if args.root else sorted(REFERENCE_DIR.glob("walkthrough-*"))
    if not roots:
        print("check_aidlc_artifacts: no walkthrough-* directories found", file=sys.stderr)
        return 1

    events = _registered_events()
    if not events:
        print("check_aidlc_artifacts: warning: audit-format.md registry not found; event names not validated", file=sys.stderr)

    all_findings: list[str] = []
    for root in roots:
        if not root.is_dir():
            all_findings.append(f"{root}: not a directory")
            continue
        all_findings.extend(_check_walkthrough(root, events))

    if all_findings:
        print("FAIL: %d finding(s)" % len(all_findings))
        for item in all_findings:
            print(" - " + item)
        return 1
    print("OK: %d walkthrough record(s) clean" % len(roots))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
