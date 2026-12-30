#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Structural snapshot for the PVDP help pages (P3).

Stores a compact, reviewable fingerprint of every ``src/web/site/help/*.html``:
visible text hash, section-id list, i18n attribute hash, anchor href set and
h1/h2 headings. Volatile parts (site-meta build block, comments, scripts,
asset ``?v=`` query values and ISO dates) are normalised away so routine
asset-version bumps do not churn the baseline, while real copy/structure edits do.

Usage:
  python scripts/help_docs_snapshot.py --check          # compare working tree with baseline
  python scripts/help_docs_snapshot.py --update         # rewrite baseline from working tree
  python scripts/help_docs_snapshot.py --update --ref HEAD   # rewrite baseline from a git ref (clean checkout state)
  python scripts/help_docs_snapshot.py --check --ref HEAD --quiet
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

from bs4 import BeautifulSoup, Comment, Doctype

ROOT = Path(__file__).resolve().parents[1]
HELP = ROOT / "src" / "web" / "site" / "help"
BASELINE = ROOT / "data" / "contracts" / "help_pages_snapshot.json"
SCHEMA = "pvdb-help-pages-snapshot/1"

SITE_META_RE = re.compile(r"<!--#\[site-meta\].*?<!--#\[/site-meta\]-->", re.S)
DATE_RE = re.compile(r"\b20\d{2}-\d{2}-\d{2}\b")
TIME_RE = re.compile(r"\b\d{2}:\d{2}(?::\d{2})?\b")
ASSET_QUERY_RE = re.compile(r"([?&])(?:v|cb|ver|_)=[0-9A-Za-z._-]+")
I18N_ATTRS = ("data-i18n", "data-i18n-html", "data-i18n-ph", "data-i18n-title", "data-i18n-doc", "data-i18n-aria")


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def normalise_text(text: str) -> str:
    text = DATE_RE.sub("<DATE>", text)
    text = TIME_RE.sub("<TIME>", text)
    return " ".join(text.split())


def normalise_href(href: str) -> str:
    href = ASSET_QUERY_RE.sub(r"\1_", href.strip())
    return href


def fingerprint(html_text: str) -> dict:
    raw = SITE_META_RE.sub("", html_text)
    soup = BeautifulSoup(raw, "html.parser")
    for bad in soup(["script", "style", "noscript"]):
        bad.decompose()
    for node in soup.find_all(string=lambda s: isinstance(s, (Comment, Doctype))):
        node.extract()
    title = soup.title.get_text(" ", strip=True) if soup.title else ""
    visible = normalise_text(soup.get_text(" ", strip=True))
    ids = sorted(e["id"] for e in soup.find_all(id=True))
    i18n = sorted(
        f"{attr}={e[attr]}" for e in soup.find_all(True) for attr in I18N_ATTRS if e.get(attr)
    )
    hrefs = sorted({normalise_href(a["href"]) for a in soup.find_all("a", href=True)})
    headings = [normalise_text(h.get_text(" ", strip=True)) for h in soup.find_all(["h1", "h2", "h3"])]
    return {
        "title": normalise_text(title),
        "text_sha256": sha(visible),
        "text_chars": len(visible),
        "ids_sha256": sha("\n".join(ids)),
        "ids_count": len(ids),
        "i18n_sha256": sha("\n".join(i18n)),
        "i18n_count": len(i18n),
        "links_sha256": sha("\n".join(hrefs)),
        "links_count": len(hrefs),
        "headings": headings,
    }


def collect(ref: str | None = None) -> dict[str, dict]:
    pages_paths = sorted(HELP.glob("*.html"))
    out: dict[str, dict] = {}
    for page in pages_paths:
        rel = page.relative_to(ROOT).as_posix()
        if ref:
            proc = subprocess.run(["git", "show", f"{ref}:{rel}"], cwd=str(ROOT), capture_output=True)
            if proc.returncode != 0:
                raise SystemExit(f"cannot read {ref}:{rel}: {proc.stderr.decode('utf-8', 'replace')[:200]}")
            raw = proc.stdout.decode("utf-8", "replace")
        else:
            raw = page.read_text(encoding="utf-8")
        out[page.name] = fingerprint(raw)
    return out


COMPARE_KEYS = ("title", "text_sha256", "ids_sha256", "i18n_sha256", "links_sha256", "headings")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="compare against the baseline (default)")
    ap.add_argument("--update", action="store_true", help="rewrite the baseline file")
    ap.add_argument("--ref", default=None, help="read pages from this git ref instead of the working tree")
    ap.add_argument("--baseline", default=str(BASELINE))
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args(argv)
    baseline = Path(args.baseline)
    current = collect(args.ref)

    if args.update:
        baseline.parent.mkdir(parents=True, exist_ok=True)
        payload = {"schema": SCHEMA, "generated_from": args.ref or "working-tree",
                   "recorded_at": datetime.now().astimezone().isoformat(timespec="seconds"), "pages": current}
        baseline.write_text(json.dumps(payload, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
        print(f"snapshot baseline written: {baseline} ({len(current)} pages)")
        return 0

    if not baseline.is_file():
        print(f"baseline missing: {baseline}; run --update", file=sys.stderr)
        return 2
    old = json.loads(baseline.read_text(encoding="utf-8"))
    if old.get("schema") != SCHEMA:
        print(f"baseline schema mismatch: {old.get('schema')!r}", file=sys.stderr)
        return 2
    old_pages = old.get("pages", {})
    problems: list[str] = []
    for name in sorted(set(old_pages) - set(current)):
        problems.append(f"removed page: {name}")
    for name in sorted(set(current) - set(old_pages)):
        problems.append(f"new page: {name} (run --update to accept)")
    for name in sorted(set(old_pages) & set(current)):
        changed = [k for k in COMPARE_KEYS if old_pages[name].get(k) != current[name].get(k)]
        if changed:
            problems.append(f"changed {name}: {', '.join(changed)}")
    if problems:
        print("help page snapshot drift detected:")
        for p in problems:
            print("  -", p)
        print("if intentional: python scripts/help_docs_snapshot.py --update   (then commit data/contracts/help_pages_snapshot.json)")
        return 1
    if not args.quiet:
        print(f"help page snapshot OK ({len(current)} pages)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
