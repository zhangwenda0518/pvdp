# -*- coding: utf-8 -*-
"""Restore the files of a documentation process backup into the repository.

By default this is a DRY RUN that only prints what would be overwritten.
Pass ``--apply`` to copy the snapshot back.

Usage:
  python restore.py --source before            # dry-run: show rollback plan
  python restore.py --source before --apply    # roll the working tree back to the pre-change state
  python restore.py --source after  --apply    # re-apply the normalised (committed) state
  python restore.py --source before --files src/web/site/help/fold.html --apply
"""
from __future__ import annotations

import argparse
import hashlib
import sys
from pathlib import Path

HERE = Path(__file__).resolve()
PROCESS_DIR = HERE.parents[1]
DEFAULT_REPO = HERE.parents[4]


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_manifest(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path.exists():
        return out
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        digest, rel = line.split(None, 1)
        out[rel.strip().replace("\\", "/")] = digest
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", default=str(DEFAULT_REPO), help="repository root")
    ap.add_argument("--source", choices=("before", "after"), default="before", help="which snapshot to restore")
    ap.add_argument("--files", nargs="*", help="subset of files (default: every file in the snapshot manifest)")
    ap.add_argument("--apply", action="store_true", help="really write the files (default: dry run)")
    args = ap.parse_args(argv)

    repo = Path(args.repo).resolve()
    src_root = PROCESS_DIR / args.source
    manifest = read_manifest(src_root / "MANIFEST.sha256")
    files = args.files or sorted(manifest)
    if not files:
        print("nothing to restore: manifest missing or empty", file=sys.stderr)
        return 2
    failed = False
    for rel in files:
        rel = rel.replace("\\", "/")
        src = src_root / rel
        if not src.is_file():
            print(f"MISSING snapshot file: {src}", file=sys.stderr)
            failed = True
            continue
        data = src.read_bytes()
        expected = manifest.get(rel)
        if expected and sha256(data) != expected:
            print(f"HASH MISMATCH in snapshot for {rel} (refusing)", file=sys.stderr)
            failed = True
            continue
        dst = repo / rel
        state = "same" if dst.is_file() and dst.read_bytes() == data else "would change"
        print(f"[{args.source}] {rel}: {state} ({len(data)} bytes)")
        if args.apply and state != "same":
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(data)
    if failed:
        return 1
    if not args.apply:
        print("\ndry run only - re-run with --apply to write these files")
    else:
        print("\nrestored; review with: git status --short && git diff --stat")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
