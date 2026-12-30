#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""One-pass documentation gate for the PVDP help pages (P0).

Runs, from the repository root:
  1. generator drift checks   (build_analysis_docs / build_site_meta / build_static_manifest)
  2. public metadata contract (scripts/test_public_metadata.py; needs the two client zips under
     src/web/site/downloads/, which are build artifacts excluded from git -> reported as SKIP in CI)
  3. MCP tool table contract  (src/agent/agent_runtime/check_docs.py)
  4. full-site quality gate   (scripts/check_site_quality.py --quiet; needs the deploy-time data snapshot
     and download bundles under src/web/site/, which are not part of a bare git checkout -> SKIP there)
  5. contract tests           (analysis tools / help implementation / public help / facts / static manifest / snapshot)

Exit code 0 only when every runnable step passes (unavailable optional inputs are listed as SKIP).
CI: .github/workflows/help-docs-contract.yml (job docs-contract).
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

# (name, command, required input files relative to the repo root)
STEPS = [
    ("analysis-docs-generator", [sys.executable, "scripts/build_analysis_docs.py", "--check"], ()),
    ("site-meta-generator", [sys.executable, "scripts/build_site_meta.py", "--check"], ()),
    ("static-manifest", [sys.executable, "scripts/build_static_manifest.py", "--check"], ()),
    ("public-metadata", [sys.executable, "scripts/test_public_metadata.py"],
     ("src/web/site/downloads/pvdp-mcp.zip", "src/web/site/downloads/pvdp-agent-skills.zip")),
    ("mcp-tool-contract", [sys.executable, "src/agent/agent_runtime/check_docs.py"], ()),
    ("site-quality", [sys.executable, "scripts/check_site_quality.py", "--quiet"],
     ("src/web/site/data/Plant_Virus_Ref.nr.fasta", "src/web/site/downloads/qpd_regulation_files.zip")),
    ("help-contract-tests", [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider",
                              "tests/test_analysis_tools_schema.py",
                              "tests/test_help_implementation.py",
                              "tests/test_pvdp_public_help.py",
                              "tests/test_help_docs_facts.py",
                              "tests/test_static_manifest.py",
                              "tests/test_help_docs_snapshot.py"], ()),
]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Run every PVDP help-documentation gate.")
    ap.add_argument("--list", action="store_true", help="list the commands and exit")
    args = ap.parse_args(argv)
    if args.list:
        for name, cmd, requires in STEPS:
            suffix = f"   (needs: {', '.join(requires)})" if requires else ""
            print(f"{name}: {' '.join(cmd)}{suffix}")
        return 0
    passed: list[str] = []
    failed: list[str] = []
    skipped: list[str] = []
    for name, cmd, requires in STEPS:
        missing = [rel for rel in requires if not (REPO / rel).exists()]
        if missing:
            print(f"==> [{name}] SKIP (missing build artifacts: {', '.join(missing)})", flush=True)
            skipped.append(name)
            continue
        print(f"==> [{name}] {' '.join(cmd[1:])}", flush=True)
        code = subprocess.run(cmd, cwd=str(REPO)).returncode
        (passed if code == 0 else failed).append(name)
    print("\nSUMMARY")
    for name in passed:
        print(f"  PASS  {name}")
    for name in skipped:
        print(f"  SKIP  {name} (optional deploy/build artifacts not present in this checkout)")
    for name in failed:
        print(f"  FAIL  {name}")
    print(f"\n{len(passed)}/{len(STEPS)} steps passed, {len(skipped)} skipped, {len(failed)} failed")
    if failed:
        print("FAILED: " + ", ".join(failed))
        return 1
    print("ALL DOC GATES PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
