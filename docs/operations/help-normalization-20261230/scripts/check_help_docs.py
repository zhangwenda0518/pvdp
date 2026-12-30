#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""One-pass documentation gate for the PVDP help pages.

Runs, from the repository root:
  1. generator drift checks   (build_analysis_docs / build_site_meta / build_static_manifest)
  2. public metadata contract (scripts/test_public_metadata.py)
  3. MCP tool table contract  (src/agent/agent_runtime/check_docs.py)
  4. full-site quality gate   (scripts/check_site_quality.py --quiet)
  5. contract tests           (analysis tools / help implementation / public help / facts / static manifest)

Exit code 0 only when every step passes. Intended to be wired into CI
(copy workflows/help-docs-contract.yml to .github/workflows/) and a pre-push hook.
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve()


def find_repo() -> Path:
    for parent in HERE.parents:
        if (parent / "src" / "web" / "site").is_dir() and (parent / "tests").is_dir():
            return parent
    return HERE.parents[4]


REPO = find_repo()

STEPS = [
    [sys.executable, "scripts/build_analysis_docs.py", "--check"],
    [sys.executable, "scripts/build_site_meta.py", "--check"],
    [sys.executable, "scripts/build_static_manifest.py", "--check"],
    [sys.executable, "scripts/test_public_metadata.py"],
    [sys.executable, "src/agent/agent_runtime/check_docs.py"],
    [sys.executable, "scripts/check_site_quality.py", "--quiet"],
    [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider",
     "tests/test_analysis_tools_schema.py",
     "tests/test_help_implementation.py",
     "tests/test_pvdp_public_help.py",
     "tests/test_help_docs_facts.py",
     "tests/test_static_manifest.py"],
]


def main() -> int:
    failed: list[str] = []
    for cmd in STEPS:
        print("==>", " ".join(cmd[1:]), flush=True)
        code = subprocess.run(cmd, cwd=str(REPO)).returncode
        if code != 0:
            failed.append(f"{' '.join(cmd[1:])} (exit {code})")
    print("\nFAILED:" if failed else "\nALL DOC GATES PASSED")
    for item in failed:
        print("  -", item)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
