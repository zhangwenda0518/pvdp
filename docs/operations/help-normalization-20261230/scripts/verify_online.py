#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Post-deploy verification for the PVDP help pages and the MCP/REST surface.

Checks performed against the public base URL (default https://plantvirusdb.top):
  1. every HTML page in ``after/src/web/site/help/`` is served at /help/<name>
     with HTTP 200 and the same sha256 as the recorded snapshot;
  2. every /help/*.html listed in the live /manifest-static.json is served with
     HTTP 200 and a body matching the manifest sha256;
  3. the dev/debug leak rules of tests/test_help_docs_facts.py find nothing in
     the served pages (visible text + data-i18n*/title/aria-label/alt/placeholder);
  4. MCP/REST: POST /mcp without a token -> 401 mentioning /help/mcp.html,
     GET /mcp -> 401, GET /api/v1/openapi.json -> 200 with a non-empty schema.

Writes a JSON report (default: evidence/live_verify.json) and exits 1 on failure.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from datetime import datetime
from pathlib import Path

import requests

HERE = Path(__file__).resolve()
PROCESS_DIR = HERE.parents[1]
REPO = HERE.parents[4]


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_leak_rules():
    """Reuse the single source of truth for leak rules: tests/test_help_docs_facts.py."""
    try:
        sys.path.insert(0, str(REPO / "tests"))
        import test_help_docs_facts as H  # type: ignore
        from bs4 import BeautifulSoup  # type: ignore

        def scan(html_text: str) -> list[dict]:
            soup = BeautifulSoup(html_text, "html.parser")
            hits: list[dict] = []
            for text in H._help_scan_texts(soup):
                for label, pattern in H._DEV_PATTERNS:
                    for m in pattern.finditer(text):
                        window = text[max(0, m.start() - 60): m.end() + 60]
                        if H._dev_detail_allowed(label, m.group(0), window):
                            continue
                        hits.append({"rule": label, "match": m.group(0), "context": window.strip()[:140]})
            return hits

        return scan, None
    except Exception as exc:  # pragma: no cover - diagnostics path
        return None, f"{type(exc).__name__}: {exc}"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="https://plantvirusdb.top")
    ap.add_argument("--out", default=str(PROCESS_DIR / "evidence" / "live_verify.json"))
    ap.add_argument("--timeout", type=float, default=30)
    args = ap.parse_args(argv)

    base = args.base.rstrip("/")
    session = requests.Session()
    session.headers["User-Agent"] = "pvdp-help-docs-verify/1.0"
    scan, scan_error = load_leak_rules()

    after_help = PROCESS_DIR / "after" / "src" / "web" / "site" / "help"
    expected = {f"/help/{p.name}": sha256(p.read_bytes()) for p in sorted(after_help.glob("*.html"))}

    cache: dict[str, tuple[int, bytes]] = {}

    def fetch(path: str) -> tuple[int, bytes]:
        if path not in cache:
            r = session.get(base + path, params={"cb": int(time.time() * 1000)}, timeout=args.timeout)
            cache[path] = (r.status_code, r.content)
        return cache[path]

    report: dict = {
        "schema": "pvdb-help-live-verify/1",
        "recorded_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "base": base,
        "expected_pages": {},
        "manifest_help_pages": {},
        "leak_scan": {"pages_scanned": 0, "hits": []},
        "mcp_rest": {},
        "ok": True,
    }
    failures: list[str] = []

    # 1. pages recorded in after/
    for path, want in expected.items():
        status, content = fetch(path)
        got = sha256(content)
        good = status == 200 and got == want
        report["expected_pages"][path] = {
            "status": status, "bytes": len(content),
            "sha256": got, "expected_sha256": want, "match": good,
        }
        if not good:
            failures.append(f"expected page mismatch: {path} status={status} match={got == want}")

    # 2. every /help/*.html in the live manifest
    try:
        mres = session.get(base + "/manifest-static.json", params={"cb": int(time.time() * 1000)}, timeout=args.timeout)
        manifest = mres.json() if mres.status_code == 200 else {}
    except Exception as exc:  # pragma: no cover
        manifest = {}
        failures.append(f"manifest fetch failed: {exc}")
    help_entries = {
        e["path"]: e for e in manifest.get("files", [])
        if e.get("path", "").startswith("/help/") and e.get("path", "").endswith(".html")
    }
    report["manifest_version"] = manifest.get("version")
    for path, entry in sorted(help_entries.items()):
        status, content = fetch(path)
        got = sha256(content)
        good = status == 200 and got == entry.get("sha256")
        report["manifest_help_pages"][path] = {"status": status, "manifest_sha256": entry.get("sha256"), "live_sha256": got, "match": good}
        if not good:
            failures.append(f"manifest mismatch: {path} status={status} match={got == entry.get('sha256')}")

    # 3. leak scan on every fetched help page
    if scan is None:
        report["leak_scan"]["error"] = scan_error
        failures.append(f"leak rules unavailable: {scan_error}")
    else:
        for path, (status, content) in sorted(cache.items()):
            if status != 200 or not path.startswith("/help/"):
                continue
            report["leak_scan"]["pages_scanned"] += 1
            for hit in scan(content.decode("utf-8", errors="replace")):
                hit["page"] = path
                report["leak_scan"]["hits"].append(hit)
        if report["leak_scan"]["hits"]:
            failures.append(f"dev/debug leak hits: {len(report['leak_scan']['hits'])}")

    # 4. MCP + REST surface
    body = {
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "pvdp-help-verify", "version": "1.0"}},
    }
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    try:
        r_post = session.post(base + "/mcp", headers=headers, json=body, timeout=args.timeout)
        post_ok = r_post.status_code == 401 and "/help/mcp.html" in r_post.text
        report["mcp_rest"]["post_mcp_no_token"] = {"status": r_post.status_code, "mentions_help_mcp": "/help/mcp.html" in r_post.text, "ok": post_ok}
        if not post_ok:
            failures.append(f"POST /mcp unexpected: {r_post.status_code}")
    except Exception as exc:
        report["mcp_rest"]["post_mcp_no_token"] = {"error": str(exc)}
        failures.append(f"POST /mcp failed: {exc}")
    try:
        r_get = session.get(base + "/mcp", timeout=args.timeout)
        get_ok = r_get.status_code == 401
        report["mcp_rest"]["get_mcp_no_token"] = {"status": r_get.status_code, "ok": get_ok}
        if not get_ok:
            failures.append(f"GET /mcp unexpected: {r_get.status_code}")
    except Exception as exc:
        report["mcp_rest"]["get_mcp_no_token"] = {"error": str(exc)}
        failures.append(f"GET /mcp failed: {exc}")
    try:
        r_open = session.get(base + "/api/v1/openapi.json", timeout=args.timeout)
        spec = r_open.json() if r_open.status_code == 200 else {}
        paths = len(spec.get("paths", {}))
        open_ok = r_open.status_code == 200 and paths > 0
        report["mcp_rest"]["openapi"] = {"status": r_open.status_code, "openapi": spec.get("openapi"), "paths": paths, "ok": open_ok}
        if not open_ok:
            failures.append(f"openapi unexpected: {r_open.status_code} paths={paths}")
    except Exception as exc:
        report["mcp_rest"]["openapi"] = {"error": str(exc)}
        failures.append(f"openapi failed: {exc}")

    report["failures"] = failures
    report["ok"] = not failures
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")

    print(f"pages expected: {sum(1 for v in report['expected_pages'].values() if v['match'])}/{len(report['expected_pages'])} match")
    print(f"manifest help pages: {sum(1 for v in report['manifest_help_pages'].values() if v['match'])}/{len(report['manifest_help_pages'])} match")
    print(f"leak scan: {report['leak_scan']['pages_scanned']} pages, {len(report['leak_scan']['hits'])} hits")
    print(f"mcp/rest ok: {all(v.get('ok') for k, v in report['mcp_rest'].items() if isinstance(v, dict))}")
    print("RESULT:", "PASS" if report["ok"] else "FAIL")
    for f in failures[:20]:
        print("  -", f)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
