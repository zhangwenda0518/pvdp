#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""One-pass documentation gate for the PVDP help pages (P0).

Runs, from the repository root:
  1. generator drift checks   (build_analysis_docs / build_site_meta / build_static_manifest)
  2. public metadata contract (scripts/test_public_metadata.py)
  3. MCP tool table contract  (src/agent/agent_runtime/check_docs.py)
  4. full-site quality gate   (scripts/check_site_quality.py --quiet)
  5. contract tests           (analysis tools / help implementation / public help / facts / static manifest / snapshot)

Exit code 0 only when every step passes. CI: .github/workflows/help-docs-contract.yml (job docs-contract).
Local pre-push example: python scripts/check_help_docs.py
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve()


def find_repo() -> Path:
    for parent in HERE.parents:
        if (parent / "src" / "web" / "site").is_dir() and (parent / "tests").is_dir():
            return parent
    return HERE.parents[1]


REPO = find_repo()

STEPS = [
    ("analysis-docs-generator", [sys.executable, "scripts/build_analysis_docs.py", "--check"]),
    ("site-meta-generator", [sys.executable, "scripts/build_site_meta.py", "--check"]),
    ("static-manifest", [sys.executable, "scripts/build_static_manifest.py", "--check"]),
    ("public-metadata", [sys.executable, "scripts/test_public_metadata.py"]),
    ("mcp-tool-contract", [sys.executable, "src/agent/agent_runtime/check_docs.py"]),
    ("site-quality", [sys.executable, "scripts/check_site_quality.py", "--quiet"]),
    ("help-contract-tests", [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider",
                              "tests/test_analysis_tools_schema.py",
                              "tests/test_help_implementation.py",
                              "tests/test_pvdp_public_help.py",
                              "tests/test_help_docs_facts.py",
                              "tests/test_static_manifest.py",
                              "tests/test_help_docs_snapshot.py"]),
]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Run every PVDP help-documentation gate.")
    ap.add_argument("--list", action="store_true", help="list the commands and exit")
    args = ap.parse_args(argv)
    if args.list:
        for name, cmd in STEPS:
            print(f"{name}: {' '.join(cmd)}")
        return 0
    passed: list[str] = []
    failed: list[str] = []
    for name, cmd in STEPS:
        print(f"==> [{name}] {' '.join(cmd[1:])}", flush=True)
        code = subprocess.run(cmd, cwd=str(REPO)).returncode
        (passed if code == 0 else failed).append(name)
    print("\nSUMMARY")
    for name in passed:
        print(f"  PASS  {name}")
    for name in failed:
        print(f"  FAIL  {name}")
    print(f"\n{len(passed)}/{len(STEPS)} steps passed")
    if failed:
        print("FAILED: " + ", ".join(failed))
        return 1
    print("ALL DOC GATES PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
