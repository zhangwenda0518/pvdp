# -*- coding: utf-8 -*-
"""Tests for the Help four-section restructure and Implementation page.

Covers:
* src/web/site/help/index.html — grouped navigation links, preserved anchors, no malformed
  ``data-i18n`` attributes, no duplicate ids and an unaffected guide-card filter.
* src/web/site/help/implementation.html — head metadata, single favicon, canonical/OG tags,
  inline accessible architecture SVG, required routes/ports/content, balanced
  markup and no stale methods.html link.
* No new ``.bak`` files next to the owned deliverables.
"""
from __future__ import annotations

import re
from pathlib import Path

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[1]
HELP_INDEX = ROOT / "src/web/site" / "help" / "index.html"
IMPL = ROOT / "src/web/site" / "help" / "implementation.html"
THIS_FILE = Path(__file__).resolve()

UNCLOSED_I18N = re.compile(r'data-i18n="[^"\n]*<')


def _soup(path: Path) -> BeautifulSoup:
    return BeautifulSoup(path.read_text(encoding="utf-8"), "html.parser")


# ---------------------------------------------------------------------------
# Help index: four sections + unchanged existing content
# ---------------------------------------------------------------------------

def test_help_index_grouped_navigation_and_links() -> None:
    html = HELP_INDEX.read_text(encoding="utf-8")
    soup = _soup(HELP_INDEX)

    section = soup.find(id="help-sections")
    assert section is not None, "missing #help-sections"
    # The public edition uses cards; the grouped layout exposes the same
    # destinations under headings. Enforce each layout's full link contract.
    if section.name == "section":
        assert "four-sections" in (section.get("class") or [])
        cards = section.find_all("a", class_="fs-card")
        assert [card.get("href") for card in cards] == [
            "#quickstart", "/help/parameter-wiki.html", "/help/output-formats.html", "/help/implementation.html",
        ]
        for card in cards:
            assert "card" not in (card.get("class") or [])
            assert card.get_text(" ", strip=True)
    else:
        assert section.name == "nav" and section.get("aria-label") == "Help Center"
        groups = section.find_all("div", recursive=False)
        expected = {
            "Learn PVDP": ["#quickstart", "/help/tutorial-zh.html", "#examples", "#faq"],
            "Tool guides": ["#guide-search", "#module-matrix", "/help/parameter-wiki.html", "/help/output-formats.html"],
            "Technical reference": ["/help/api.html", "/help/implementation.html", "#methods", "/citation.html"],
        }
        assert [group.h2.get_text(strip=True) for group in groups] == list(expected)
        for group, hrefs in zip(groups, expected.values()):
            links = group.find_all("a")
            assert [link.get("href") for link in links] == hrefs
            for link in links:
                assert "card" not in (link.get("class") or [])
                assert link.get_text(" ", strip=True)
                href = link["href"]
                if href.startswith("#"):
                    assert soup.find(id=href[1:]) is not None, href
                else:
                    assert (HELP_INDEX.parents[1] / href.lstrip("/")).is_file(), href

    # Strip sits after hero and before the quickstart section.
    assert html.index('id="help-sections"') < html.index('id="quickstart"')


def test_help_index_preserves_existing_anchors_and_filter() -> None:
    html = HELP_INDEX.read_text(encoding="utf-8")
    soup = _soup(HELP_INDEX)

    for anchor in ("quickstart", "examples", "module-matrix", "guides", "faq", "methods", "boundaries"):
        assert soup.find(id=anchor) is not None, f"missing anchor #{anchor}"

    # Existing guide filter still targets `.wrap > .grid .card` and the count
    # label remains present; the navigation groups are outside that selector.
    assert "querySelectorAll('.wrap > .grid .card')" in html
    assert soup.find(id="help-filter") is not None
    assert soup.find(id="help-count") is not None
    assert not soup.find(id="help-sections").find_all(class_="card")


def test_help_index_head_and_markup_integrity() -> None:
    html = HELP_INDEX.read_text(encoding="utf-8")
    soup = _soup(HELP_INDEX)

    assert not UNCLOSED_I18N.search(html), "malformed data-i18n attribute containing '<'"
    ids = [node.get("id") for node in soup.find_all(id=True)]
    duplicates = sorted({i for i in ids if ids.count(i) > 1})
    assert not duplicates, f"duplicate ids: {duplicates}"
    canonical = soup.find("link", rel="canonical")
    assert canonical and canonical.get("href") == "https://plantvirusdb.top/help/"
    icons = soup.find_all("link", rel=lambda v: bool(v) and "icon" in v)
    assert len(icons) == 1 and icons[0].get("href") == "/favicon.svg"


# ---------------------------------------------------------------------------
# Implementation & Architecture page
# ---------------------------------------------------------------------------

def test_implementation_head_metadata() -> None:
    html = IMPL.read_text(encoding="utf-8")
    assert "</head>" in html
    head = html.split("</head>", 1)[0]

    assert len(re.findall(r"<meta\s+charset", head, re.I)) == 1
    assert len(re.findall(r'name=["\']viewport', head)) == 1
    icons = re.findall(r'rel="(?:shortcut )?icon"', head)
    assert len(icons) == 1, "favicon link must be exactly 1"
    assert '<link rel="icon" type="image/svg+xml" href="/favicon.svg">' in head

    assert '<link rel="canonical" href="https://plantvirusdb.top/help/implementation.html">' in html
    assert len(re.findall(r'name="description"', head)) == 1
    for prop in ("og:title", "og:description", "og:url"):
        assert 'property="%s"' % prop in head
    assert 'property="og:url" content="https://plantvirusdb.top/help/implementation.html"' in head
    assert '<meta name="twitter:card"' in head

    assert "Implementation &amp; Architecture — Plant Virus DB" in head
    assert "实现与架构" in head

    scripts = re.findall(r'<script[^>]+src="([^"]+)"', html)
    assert any(x.startswith("/lib/site-nav.js?v=") for x in scripts)
    assert "/i18n.js?v=9" in scripts
    assert re.search(r"Last updated: <b>\d{4}-\d{2}-\d{2}</b>", html)
    assert "2026-12-17" not in html
    assert not UNCLOSED_I18N.search(html)


def test_implementation_svg_diagram() -> None:
    html = IMPL.read_text(encoding="utf-8")
    soup = _soup(IMPL)

    assert re.search(r"<svg\b", html), "inline SVG diagram missing"
    # No external images/objects in the architecture page.
    assert "<img" not in html.lower()
    svgs = soup.find_all("svg")
    assert svgs
    svg = svgs[0]
    assert svg.get("viewbox"), "SVG viewBox missing"
    assert (svg.get("width") or "").strip() == "100%"
    assert svg.find("title") is not None and svg.find("desc") is not None
    assert svg.get("role") == "img"
    assert svg.get("aria-labelledby")

    diagram_text = svg.get_text(" ", strip=True)
    # The visitor-facing architecture diagram: browsers, the public platform
    # and the curated snapshot. It must stay free of implementation details.
    for needle in (
        "Browser",
        "Browser-local tools",
        "HTTPS",
        "Static data & docs",
        "REST API v1",
        "Analysis jobs",
        "AI assistant & MCP",
        "Curated data snapshot",
        "No upload",
        "no server compute",
        "101 tools",
    ):
        assert needle in diagram_text, f"architecture diagram missing: {needle!r}"

    for internal in (
        "nginx",
        "gunicorn",
        "uvicorn",
        "systemd",
        "127.0.0.1",
        "localhost",
        ":5010",
        ":5031",
        ":8073",
        "src/web",
        "/opt/",
        "jobs.sqlite",
        "tools/vgv_jobs",
        "tools/analyze_jobs",
        "SQLite",
    ):
        assert internal.lower() not in diagram_text.lower(), f"diagram leaks internals: {internal!r}"


def test_implementation_links_and_content() -> None:
    html = IMPL.read_text(encoding="utf-8")
    soup = _soup(IMPL)
    hrefs = {a.get("href") for a in soup.find_all("a", href=True)}

    for href in (
        "/help/",
        "/help/parameter-wiki.html",
        "/help/output-formats.html",
        "/help/api-tools.html",
        "/help/api.html",
        "/help/mcp.html",
        "/help/agent-privacy.html",
        "/help/#methods",
        "/help/#quickstart",
        "/help/#version",
        "/help/#boundaries",
        "/help/#limitations",
        "/help/tutorial-zh.html",
        "/examples/",
        "/statistics/",
        "/statistics/coverage/",
        "/evidence/",
        "/citation.html",
        "/agent/",
        "/privacy.html#retention",
    ):
        assert href in hrefs, f"missing required link: {href}"

    # The stale per-page methods URL must not be linked; use /help/#methods.
    assert not any("methods.html" in href for href in hrefs)

    for tag in soup(["script", "style"]):
        tag.decompose()
    plain = soup.get_text(" ", strip=True)

    for needle in (
        "Data pipeline",
        "How the platform is organized",
        "Job lifecycle & Task Center",
        "Module & service map",
        "AI assistant & hosted MCP",
        "Boundaries & reproducibility",
        "capability link",
        "/api/v1/",
        "/task-center/api/lookup?jobID=",
        "/task-center/api/queue",
        "/analyze/api/jobs",
        "/taxablast/api/jobs",
        "/tools/evolution/api/submit",
        "summary.tsv",
        "blocks.json",
        "manifest.json",
        "uncertain/",
        "download.zip",
        "3 MB",
        "90 days",
        "pvdb_ak_...",
    ):
        assert needle in plain, f"implementation page missing: {needle!r}"

    # All tool/module families are represented in the service map.
    for needle in (
        "Static docs & Help",
        "REST API v1",
        "Task Center",
        "Analyze workbench",
        "Virus-Evolution / VGV",
        "TaxaBLAST",
        "Virus-Identify (Identify)",
        "ORF & Protein Annotation",
        "Detection Primers",
        "Knowledge RAG",
        "Literature Tracker",
        "PV-miRNA (PAMIRDB)",
        "Protein structures & docking",
        "Explore & virus profiles",
        "Browser-local WASM tools",
        "AI assistant & hosted MCP",
        "/tools/wasm-consensus/",
        "/tools/sdt/",
        "/tools/phylo/",
        "/tools/walrus/",
    ):
        assert needle in plain, f"module map missing: {needle!r}"

    # Developer, deployment and repository details must not leak back in.
    low = html.lower()
    for internal in (
        "data_version",
        "pvdb_jobs",
        "registry.py",
        "store.py",
        "openapi.py",
        "tools/analyze_jobs",
        "tools/vgv_jobs",
        "pvdb_retention.py",
        "pvdb_guest",
        "pvdb_root",
        "systemd",
        "gunicorn",
        "uvicorn",
        "nginx",
        "sqlite",
        "127.0.0.1",
        "localhost",
        "src/web",
        "/opt/",
        "run_pipeline",
        "foldweb",
        "2026-12-17",
        "dataset catalog + docs",
        "single source of truth",
    ):
        assert internal.lower() not in low, f"implementation page leaks internals: {internal!r}"


def test_implementation_markup_balance() -> None:
    html = IMPL.read_text(encoding="utf-8")
    soup = _soup(IMPL)

    assert len(re.findall(r"<div\b", html)) == len(re.findall(r"</div>", html))
    assert len(re.findall(r"<svg\b", html)) == len(re.findall(r"</svg>", html))
    assert len(re.findall(r"<g\b", html)) == len(re.findall(r"</g>", html))
    ids = [node.get("id") for node in soup.find_all(id=True)]
    duplicates = sorted({i for i in ids if ids.count(i) > 1})
    assert not duplicates, f"duplicate ids: {duplicates}"
    assert soup.find(id="pipeline") and soup.find(id="architecture")
    assert soup.find(id="jobs") and soup.find(id="module-map") and soup.find(id="boundaries")


def test_help_pages_have_no_stale_registry_counts() -> None:
    """Help pages must describe the current source surfaces, not old snapshots."""
    stale = (
        "66-tool",
        "66 tools",
        "66 工具",
        "69 tools",
        "76 tools",
        "76 个工具",
        "98 tools",
        "98 个工具",
        "75 datasets",
        "75 个数据集",
    )
    hits = []
    for page in sorted(IMPL.parent.glob("*.html")):
        text = page.read_text(encoding="utf-8")
        for literal in stale:
            if literal in text:
                hits.append(f"{page.name}: {literal}")
    assert not hits, "stale count(s) remain: " + ", ".join(hits)

    html = IMPL.read_text(encoding="utf-8")
    assert "101-tool" in html
    assert "101 tools" in html and "101 个工具" in html


def test_no_new_backup_files() -> None:
    for path in (IMPL, THIS_FILE):
        leftovers = sorted(
            list(path.parent.glob(path.name + ".bak*"))
            + list(path.parent.glob(path.name + "*.orig*"))
        )
        assert not leftovers, f"backup files created: {leftovers}"
