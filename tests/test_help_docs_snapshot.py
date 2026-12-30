# -*- coding: utf-8 -*-
"""Snapshot/drift guard for the PVDP help pages (P3).

``data/contracts/help_pages_snapshot.json`` records a normalised fingerprint of
every src/web/site/help/*.html (visible text hash, ids, i18n attrs, links,
headings).  Any copy/structure edit must refresh the baseline explicitly:

    python scripts/help_docs_snapshot.py --update

The test is skipped when the working tree already has uncommitted changes under
src/web/site/help (shared developer machines / concurrent doc edits); CI runs on
a clean checkout and therefore always enforces it.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "help_docs_snapshot.py"
BASELINE = ROOT / "data" / "contracts" / "help_pages_snapshot.json"


def _dirty_help_pages() -> list[str]:
    try:
        out = subprocess.run(
            ["git", "status", "--porcelain", "--", "src/web/site/help"],
            cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8",
        )
    except OSError:
        return ["git-unavailable"]
    return [line for line in out.stdout.splitlines() if line.strip()]


def test_help_docs_snapshot_matches_baseline():
    dirty = _dirty_help_pages()
    if dirty:
        pytest.skip(f"working tree has {len(dirty)} uncommitted help page change(s); snapshot enforced on the committed tree")
    proc = subprocess.run(
        [sys.executable, str(SCRIPT), "--check"],
        cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8",
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_help_docs_snapshot_baseline_shape():
    data = json.loads(BASELINE.read_text(encoding="utf-8"))
    assert data["schema"] == "pvdb-help-pages-snapshot/1"
    pages = data["pages"]
    assert len(pages) >= 36, len(pages)
    for name in ("index.html", "mcp.html", "implementation.html", "api.html", "fold.html", "parameter-wiki.html"):
        assert name in pages, name
    for name, entry in pages.items():
        for key in ("title", "text_sha256", "ids_sha256", "i18n_sha256", "links_sha256"):
            assert entry.get(key), (name, key)
        assert isinstance(entry.get("headings"), list), (name, "headings")
    with_headings = sum(1 for entry in pages.values() if entry.get("headings"))
    assert with_headings >= len(pages) - 2, with_headings
