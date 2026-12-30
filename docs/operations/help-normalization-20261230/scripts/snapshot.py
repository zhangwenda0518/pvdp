# -*- coding: utf-8 -*-
"""Standardised pre-change snapshot for PVDP documentation cleanups.

Run this BEFORE editing any documentation file listed in ``files.txt``.
It copies the current working-tree version of every listed file into
``<process-folder>/before/`` and appends one JSON line (with timestamp,
size and sha256) to ``<process-folder>/snapshot_log.jsonl``.

Usage:
  python snapshot.py                      # snapshot into the enclosing process folder
  python snapshot.py --out DIR            # snapshot into another process folder
  python snapshot.py --manifest-only      # only rewrite before/MANIFEST.sha256 for existing files
"""
from __future__ import annotations

import argparse
import hashlib
import json
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve()
PROCESS_DIR = HERE.parents[1]          # docs/operations/<label>
DEFAULT_REPO = HERE.parents[4]         # repository root


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_files_list(path: Path) -> list[str]:
    out: list[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            out.append(line.replace("\\", "/"))
    return out


def write_manifest(root: Path, files: list[str], manifest_name: str = "MANIFEST.sha256") -> None:
    lines = []
    for rel in files:
        p = root / rel
        if p.exists():
            lines.append(f"{sha256(p.read_bytes())}  {rel}")
    (root / manifest_name).write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", default=str(DEFAULT_REPO), help="repository root (default: %(default)s)")
    ap.add_argument("--files-from", default=str(PROCESS_DIR / "files.txt"), help="list of repo-relative paths")
    ap.add_argument("--out", default=str(PROCESS_DIR), help="process folder holding before/ and logs")
    ap.add_argument("--manifest-only", action="store_true", help="only rewrite before/MANIFEST.sha256")
    args = ap.parse_args(argv)

    repo = Path(args.repo).resolve()
    out = Path(args.out).resolve()
    files = read_files_list(Path(args.files_from))

    if not args.manifest_only:
        target = out / "before"
        missing = [f for f in files if not (repo / f).is_file()]
        if missing:
            print("missing files, nothing copied:", *missing, sep="\n  ")
            return 2
        entries = []
        for rel in files:
            data = (repo / rel).read_bytes()
            dst = target / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(data)
            entries.append({"path": rel, "bytes": len(data), "sha256": sha256(data)})
        record = {
            "recorded_at": datetime.now().astimezone().isoformat(timespec="seconds"),
            "label": out.name,
            "files": len(entries),
            "bytes": sum(e["bytes"] for e in entries),
            "entries": entries,
        }
        log = out / "snapshot_log.jsonl"
        with log.open("a", encoding="utf-8", newline="\n") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")
        print(f"snapshot: {len(entries)} files, {record['bytes']} bytes -> {target}")
    write_manifest(out / "before", files)
    print(f"manifest: {out / 'before' / 'MANIFEST.sha256'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
