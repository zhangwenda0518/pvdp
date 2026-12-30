# -*- coding: utf-8 -*-
"""Help-centre fact and hygiene checks (2026-12-20 audit).

The help pages repeat counts from the data layer and paths from the
five-layer repository layout. These tests keep the pages aligned with the
checked-in snapshot and stop legacy paths or half-translated strings from
creeping back in.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from bs4 import BeautifulSoup, Comment, Doctype

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "src" / "web" / "site"
HELP = SITE / "help"

# Directories that existed before the 2026-12-19 src/data/docs reorganisation.
LEGACY_MODULE_DIRS = (
    "4.virus_primer", "6.knowledge_rag", "7.literature_tracker", "9.identify",
    "12.pamirdb", "14.rvpsd_structures", "15.uniprot_plant_virus_structures",
    "16.fold_web", "19.api_gateway", "20.coverage_audit", "22.agent_benchmark",
    "24.orf_annotation", "34.quarantine_registry", "45.taxablast",
    "51.outbreak_context",
)
LEGACY_DOCS = re.compile(
    r"(?<![\w/.-])docs/(?:data|lib|agent|numbers\.html|statistics|evidence|"
    r"phylo|eve|genes|local-workbench|manifest-static)"
)
LEGACY_NUMBERED_DIR = re.compile(r"(?<![\w.])[1-9]\d?\.[A-Za-z][A-Za-z0-9_]+/")
I18N_ATTRS = (
    "data-i18n", "data-i18n-html", "data-i18n-ph", "data-i18n-title",
    "data-i18n-doc", "data-i18n-aria",
)


def _read(name: str) -> str:
    return (HELP / name).read_text(encoding="utf-8")


def _numbers_table() -> dict[str, str]:
    values: dict[str, str] = {}
    for line in (ROOT / "data" / "site" / "NUMBERS.md").read_text(encoding="utf-8").splitlines():
        if line.startswith("| `"):
            cells = [cell.strip() for cell in line.strip("|").split("|")]
            values[cells[0].strip("`")] = cells[1]
    return values


def test_help_pages_have_no_legacy_paths_or_old_host():
    for page in sorted(HELP.glob("*.html")):
        text = page.read_text(encoding="utf-8")
        assert "39.106.101.94" not in text, page.name
        for token in LEGACY_MODULE_DIRS:
            assert token not in text, (page.name, token)
        assert not LEGACY_NUMBERED_DIR.search(text), page.name
        assert not LEGACY_DOCS.search(text), page.name


def test_help_pages_have_unique_ids_and_complete_i18n_pairs():
    for page in sorted(HELP.glob("*.html")):
        soup = BeautifulSoup(page.read_text(encoding="utf-8"), "html.parser")
        ids = [node["id"] for node in soup.find_all(id=True)]
        assert len(ids) == len(set(ids)), page.name
        for attr in I18N_ATTRS:
            for node in soup.find_all(attrs={attr: True}):
                parts = node[attr].split("|")
                assert len(parts) == 2 and all(part.strip() for part in parts), (
                    page.name, attr, node[attr][:60]
                )


def test_help_links_to_help_assets_exist():
    for page in sorted(HELP.glob("*.html")):
        soup = BeautifulSoup(page.read_text(encoding="utf-8"), "html.parser")
        for link in soup.find_all("a", href=True):
            href = link["href"].split("#", 1)[0]
            if not href.startswith(("/help/", "/lib/")):
                continue
            target = SITE / href.lstrip("/")
            if href.endswith("/"):
                target = target / "index.html"
            assert target.exists(), (page.name, link["href"])


def test_sequence_example_exists_in_current_reference_snapshot():
    info = (ROOT / "data" / "site" / "Plant_Virus_Ref.Info.tsv").read_text(
        encoding="utf-8", errors="ignore"
    )
    for name in ("api.html", "reference.html"):
        text = _read(name)
        assert "NC_001926.1" not in text, name
        assert "MW365399.1" in text, name
        assert "MW365399.1" in info


def test_reference_help_matches_inventory_numbers():
    numbers = _numbers_table()
    text = _read("reference.html")
    for key in ("ref_records", "ref_nr_records", "ref_species_ictv",
                "ref_msl41_species", "ref_canonical", "ref_taxids"):
        assert f"{int(numbers[key]):,}" in text, key
    stats = json.loads(
        (ROOT / "data" / "site" / "dashboard_stats.json").read_text(encoding="utf-8")
    )["ref"]["kpis"]
    for value in (stats["sequences"], stats["species"]):
        assert f"{value:,}" in text
    for stale in ("8,787", "8,575", "5,232", "5,107"):
        assert stale not in text


def test_photos_help_matches_gallery_snapshot():
    rows = json.loads(
        (ROOT / "data" / "site" / "unified_gallery.json").read_text(encoding="utf-8")
    )
    species: set[str] = set()
    hosts: set[str] = set()
    symptoms: set[str] = set()
    parts: set[str] = set()
    for row in rows:
        names = row.get("virus_canon_list") or [
            row.get("virus_canon") or row.get("virus_latin") or row.get("virus")
        ]
        species.update(name for name in names if name)
        for host in row.get("hosts") or []:
            host = host.get("latin") if isinstance(host, dict) else host
            if host:
                hosts.add(host)
        symptoms.update(row.get("symptoms_std") or [])
        parts.update(row.get("parts_std") or [])
    text = _read("photos.html")
    for value in (len(rows), len(species), len(hosts), len(symptoms), len(parts)):
        assert f"{value:,}" in text
    assert f"{sum(1 for row in rows if row.get('doi')):,}" in text
    assert f"{sum(1 for row in rows if row.get('license')):,}" in text


def test_index_uses_current_coverage_scope_count():
    summary = json.loads(
        (ROOT / "data" / "site" / "coverage_summary.json").read_text(encoding="utf-8")
    )
    value = f"{int(summary['plant_scope_true']):,}"
    text = _read("index.html")
    assert f"{value} plant-scope virus entities" in text
    assert "4,952" not in text


def test_index_api_dataset_count_matches_registry():
    import sys

    sys.path.insert(0, str(ROOT / "src" / "web"))
    from api_gateway.registry import DATASETS

    value = f"API datasets</td><td><b>{len(DATASETS)}</b>"
    assert value in _read("index.html")


def test_literature_pages_use_current_live_counts():
    # Live values from /literature/data/stats.json, checked 2026-12-20.
    for name in ("literature.html", "index.html"):
        text = _read(name)
        assert "33,557" in text and "7,023" in text and "2026-12-14" in text, name
        for stale in ("33,546", "7,013", "6,525"):
            assert stale not in text, (name, stale)


# ---------------------------------------------------------------------------
# Help pages are written for visitors: no repository paths, server topology,
# deployment commands or developer/debugging notes.
# ---------------------------------------------------------------------------

_DEV_SCAN_ATTRS = (
    "data-i18n", "data-i18n-html", "data-i18n-ph", "data-i18n-title",
    "data-i18n-doc", "data-i18n-aria", "title", "aria-label", "alt", "placeholder",
)

_DEV_PATTERNS = (
    ("repository path", re.compile(
        r"(?<![\w/.-])(?:src|scripts|tests|publication|data/site|data/modules|data/eval|kb)/[\w./{}-]+")),
    ("loopback or port", re.compile(
        r"(?<![\w.])(?:127\.0\.0\.1|localhost|0\.0\.0\.0|:\d{4,5}\b|loopback)")),
    ("deployment stack", re.compile(
        r"\b(?:systemd|systemctl|gunicorn|uvicorn|nginx|journalctl|supervisor|rsync|sudo|root@)\b"
        r"|ssh -L|port forwarding", re.I)),
    ("internal database", re.compile(
        r"\b(?:sqlite3?|WAL mode|journal_mode|\.sqlite\d?|PVDB_ROOT|PVDB_API_CACHE|"
        r"FOLDWEB_\w+|PVDB_AGENT_ADMIN_KEY)\b", re.I)),
    ("internal filesystem path", re.compile(
        r"(?:/opt/|/var/lib/|/srv/|/home/|~/|/etc/|[A-Za-z]:\\|\.service\b|\.conf\b)")),
    ("developer wording", re.compile(
        r"\b(?:single source of truth|do not edit(?: by hand)?|generated file|source tree|"
        r"CI checks?|check_docs|smoke[ _]tests?|smoke_run|unit tests?|regression tests?|"
        r"TODO|FIXME|debug|internal catalog|internal only|admin-only|admin only|"
        r"run_pipeline|build_data\.py|dev environment|production hardware|"
        r"analysis_tools\.json|pvdb-analysis-tools)\b", re.I)),
    ("DATA_VERSION", re.compile(r"\bDATA_VERSION\b")),
    ("build command", re.compile(
        r"\b(?:python3?|pytest)\s+(?:-m\s+)?[\w./-]+\.py\b|\bpytest\b"
        r"|\b(?:bash|zsh)\s+[\w./-]+|\b(?:npm|pnpm|yarn)\s+(?:run|install|ci|test)\b"
        r"|\b(?:node|npx)\s+[\w./-]+\.(?:js|mjs|cjs)\b")),
)


def _help_scan_texts(soup: BeautifulSoup) -> list[str]:
    for bad in soup(["script", "style", "noscript"]):
        bad.decompose()
    for comment in soup.find_all(string=lambda s: isinstance(s, (Comment, Doctype))):
        comment.extract()
    nodes = [" ".join(text.split()) for text in soup.find_all(string=True)]
    for el in soup.find_all(True):
        for attr in _DEV_SCAN_ATTRS:
            value = el.get(attr)
            if isinstance(value, str) and value.strip():
                nodes.append(" ".join(value.split()))
    return nodes


def _dev_detail_allowed(label: str, matched: str, window: str) -> bool:
    if label == "build command":
        # Client-side commands run from the downloadable bundle are user instructions.
        return matched.startswith("python skills/")
    if label == "internal database":
        if "FTS5" in window:  # conversation_search tool description
            return True
        if "SQLite" in window and ("local SQLite" in window or "本地 SQLite" in window):
            return True  # third-party NCBImeta description
    return False


def test_help_pages_are_free_of_developer_and_debug_details():
    hits: list[str] = []
    for page in sorted(HELP.glob("*.html")):
        soup = BeautifulSoup(page.read_text(encoding="utf-8"), "html.parser")
        for text in _help_scan_texts(soup):
            for label, pattern in _DEV_PATTERNS:
                for match in pattern.finditer(text):
                    window = text[max(0, match.start() - 60): match.end() + 60]
                    if _dev_detail_allowed(label, match.group(0), window):
                        continue
                    hits.append(f"{page.name} [{label}] {match.group(0)!r} in ...{window.strip()[:140]}...")
    assert not hits, "developer/debug details leaked into help pages:\n" + "\n".join(hits)
