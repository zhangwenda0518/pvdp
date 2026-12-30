# -*- coding: utf-8 -*-
"""Deterministic multi-panel dashboard builder for the PVDP Agent.

The builder reuses existing PVDP API datasets and public website visual pages.
It returns a bounded, presentation-ready ``dashboard`` descriptor:

* native data panels: datatable / chart / image_gallery / genome_viewer / literature
* reused website visual panels: geomap / virus_globe / protein_viewer /
  phylo_tree / network_graph (embedded same-origin pages)

The model never invents panel data or URLs: every panel records its source
dataset and route.  Missing modules produce a bounded warning instead of
failing the whole dashboard.
"""
from __future__ import annotations

import ast
import json
import re
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import quote, urlencode

from .envelope import ToolError
from .pvdp_reference import identity

DEFAULT_MODULES = (
    "distribution", "hosts", "photos", "structures",
    "phylogeny", "genome", "network", "literature",
)
ALLOWED_MODULES = set(DEFAULT_MODULES) | {"diseases", "primers", "globe", "country"}

_PANEL_TITLES = {
    "distribution": ("Geographic distribution", "地理分布"),
    "hosts": ("Host range", "宿主范围"),
    "host_chart": ("Top hosts", "主要宿主统计"),
    "hosts_table": ("Host list", "宿主列表"),
    "photos": ("Symptom photos", "症状图片"),
    "structures": ("Protein structures", "蛋白结构"),
    "phylogeny": ("Phylogeny tree", "系统发育树"),
    "genome": ("Genome segments", "基因组节段"),
    "network": ("Interaction network", "互作网络"),
    "literature": ("Literature evidence", "文献证据"),
    "diseases": ("Disease entities", "病害实体"),
    "primers": ("Diagnostic primers", "检测引物"),
    "globe": ("Virus Globe", "病毒三维地球"),
}


def _clip(value: Any, limit: int = 200) -> str:
    text = " ".join(str(value if value is not None else "").split())
    return text if len(text) <= limit else text[:max(1, limit - 1)] + "…"


def _listish(value: Any) -> List[str]:
    if isinstance(value, list):
        return [str(x).strip() for x in value if str(x).strip()]
    text = str(value or "").strip()
    if not text or text in ("[]", "null", "None"):
        return []
    try:
        parsed = json.loads(text)
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed if str(x).strip()]
    except (TypeError, ValueError):
        pass
    return [x.strip() for x in re.split(r"\s*[;；]\s*", text) if x.strip()]


def _num(value: Any) -> int:
    try:
        return int(float(value or 0))
    except (TypeError, ValueError):
        return 0


def _strip_meta(payload: Any) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    if isinstance(payload, dict):
        rows = payload.get("data")
        meta = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
        if isinstance(rows, list):
            return [r for r in rows if isinstance(r, dict)], meta
    return [], {}


def _api_rows(api: Any, path: str, params: Dict[str, Any],
              errors: List[str], label: str) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    try:
        payload = api.get_json(path, params)
    except Exception as exc:  # noqa: BLE001 - partial dashboard is preferred
        errors.append("%s unavailable: %s" % (label, _clip(exc, 100)))
        return [], {}
    return _strip_meta(payload)


def _normalize_query(args: Dict[str, Any]) -> Tuple[str, List[str]]:
    query = str(args.get("query") or args.get("virus") or args.get("name") or "").strip()
    if not query:
        raise ToolError("invalid_arguments", "query is required (virus name or id)")
    raw_mods = args.get("modules")
    if raw_mods is None:
        modules = list(DEFAULT_MODULES)
    elif isinstance(raw_mods, str):
        modules = [x.strip().lower() for x in re.split(r"[,;\s]+", raw_mods) if x.strip()]
    elif isinstance(raw_mods, list):
        modules = [str(x).strip().lower() for x in raw_mods if str(x).strip()]
    else:
        raise ToolError("invalid_arguments", "modules must be a list or comma-separated string")
    unknown = [m for m in modules if m not in ALLOWED_MODULES]
    if unknown:
        raise ToolError("invalid_arguments",
                        "unknown module(s): %s; allowed: %s" % (
                            ", ".join(unknown), ", ".join(sorted(ALLOWED_MODULES))))
    # Keep deterministic order; dedupe.
    ordered = [m for m in DEFAULT_MODULES if m in modules]
    ordered += sorted(set(modules) - set(ordered))
    return query, ordered


def _resolve_identity(api: Any, query: str, data_dir: Any, errors: List[str]) -> Dict[str, Any]:
    info: Dict[str, Any] = {}
    try:
        info = identity(query, data_dir) or {}
    except Exception:
        info = {}
    if not info:
        # Fallback to the live names endpoint for aliases/acronyms not in the
        # local reference tables (or when data_dir is unavailable).
        try:
            payload = api.get_json("reference/names", {
                "q": query, "page_size": 5,
                "fields": "Lookup_Key,ICTV_Name,Common_Name,Abbreviation",
            })
            rows, _ = _strip_meta(payload)
            if rows:
                ictv = str(rows[0].get("ICTV_Name") or "").strip()
                if ictv:
                    info = {"status": "alias", "species": ictv,
                            "common_name": _clip(rows[0].get("Common_Name") or "", 120),
                            "abbreviation": _clip(rows[0].get("Abbreviation") or "", 30),
                            "source": "reference.names"}
        except Exception:
            pass
    info = dict(info or {})
    info.setdefault("species", query)
    if not info.get("common_name"):
        info["common_name"] = info.get("species") or query
    return info


def _profile_payload(api: Any, species: str, query: str, errors: List[str]) -> Dict[str, Any]:
    for term in [species, query]:
        if not term:
            continue
        try:
            payload = api.get_json("virus360/" + quote(term, safe=""), {"knowledge": "0"})
            if isinstance(payload, dict):
                return payload
        except Exception as exc:
            if term == species:
                errors.append("virus profile unavailable: %s" % _clip(exc, 100))
    return {}


def _top_hosts(profile: Dict[str, Any]) -> List[Dict[str, Any]]:
    sections = profile.get("sections") if isinstance(profile.get("sections"), dict) else {}
    assoc = sections.get("associations") if isinstance(sections.get("associations"), dict) else {}
    out: List[Dict[str, Any]] = []
    for row in assoc.get("top_hosts") or []:
        if not isinstance(row, dict):
            continue
        host = _clip(row.get("host") or "", 90)
        count = _num(row.get("count"))
        if host and count > 0:
            out.append({"label": host, "value": count})
    return out[:10]


def _parse_embedded_list(value: Any) -> List[Any]:
    if isinstance(value, list):
        return value
    if not isinstance(value, str) or not value.strip():
        return []
    text = value.strip()
    for parser in (json.loads, ast.literal_eval):
        try:
            parsed = parser(text)
            if isinstance(parsed, list):
                return parsed
        except (TypeError, ValueError, SyntaxError):
            continue
    return []


def _load_country_names(data_dir: Any) -> Dict[str, str]:
    try:
        base = Path(data_dir)
        doc = json.loads((base / "country_names.json").read_text(encoding="utf-8"))
        names = doc.get("names") if isinstance(doc, dict) else {}
        return {str(k).upper(): str(v) for k, v in (names or {}).items() if k and v}
    except (OSError, ValueError, TypeError):
        return {}


def _distribution_panel(api: Any, species: str, virus_id: str, errors: List[str],
                        data_dir: Any = None) -> Dict[str, Any]:
    countries: Dict[str, int] = {}
    targets = {species.lower(), (virus_id or "").lower()}
    try:
        page = 1
        while page <= 5:
            payload = api.get_json("regulatory/country-reported", {"page": page, "page_size": 50})
            data = payload.get("data") if isinstance(payload, dict) and "data" in payload else payload
            meta = payload.get("meta") if isinstance(payload, dict) and isinstance(payload.get("meta"), dict) else {}
            entries: List[Tuple[str, Any]] = []
            if isinstance(data, dict):
                entries = [(str(k), v) for k, v in data.items()]
            elif isinstance(data, list):
                for row in data:
                    if not isinstance(row, dict):
                        continue
                    iso = str(row.get("_key") or row.get("key") or row.get("iso3") or
                              row.get("country") or "").strip()
                    if iso:
                        entries.append((iso, row.get("value") if "value" in row else row))
            for iso, raw in entries:
                if not iso:
                    continue
                items = _parse_embedded_list(raw)
                if not items and isinstance(raw, dict):
                    items = [raw]
                for row in items:
                    if not isinstance(row, dict):
                        continue
                    if str(row.get("virus_id") or "").lower() in targets or \
                            str(row.get("virus") or "").lower() in targets:
                        countries[iso.upper()] = max(countries.get(iso.upper(), 0),
                                                     _num(row.get("count")))
            try:
                pages = int(meta.get("pages") or 1)
            except (TypeError, ValueError):
                pages = 1
            if not entries or page >= pages:
                break
            page += 1
    except Exception as exc:
        errors.append("country-reported distribution unavailable: %s" % _clip(exc, 100))
    ranked = sorted(countries.items(), key=lambda kv: (-kv[1], kv[0]))[:16]
    names = _load_country_names(data_dir)
    rows = [{"iso3": iso, "country": names.get(iso, iso), "count": count} for iso, count in ranked]
    route = "/distribution/?v=" + quote(species, safe="")
    frame_url = "/viruspage/distribution.html?v=" + quote(species, safe="") + "&embed=1"
    return {
        "id": "distribution",
        "type": "geomap",
        "title_en": _PANEL_TITLES["distribution"][0],
        "title_zh": _PANEL_TITLES["distribution"][1],
        "span": 2,
        "height": 420,
        "route": route,
        "frame_url": frame_url,
        "geojson_url": "/explore/countries/world_countries.geojson",
        "native": True,
        "dataset": "regulatory.country-reported",
        "source": "regulatory.country-reported + /viruspage/distribution.html",
        "total": len(countries),
        "rows": rows,
        "note": ("Country rows come from the per-country reported-virus aggregate; the native map "
                 "plots record counts and is not prevalence. Absence of a country is not proof of absence."),
        "actions": ["zoom_in", "zoom_out", "reset", "open_page"],
    }


def _hosts_panels(api: Any, profile: Dict[str, Any], species: str,
                  errors: List[str]) -> List[Dict[str, Any]]:
    panels: List[Dict[str, Any]] = []
    top = _top_hosts(profile)
    if top:
        panels.append({
            "id": "host_chart",
            "type": "chart",
            "chart_kind": "bar",
            "title_en": _PANEL_TITLES["host_chart"][0],
            "title_zh": _PANEL_TITLES["host_chart"][1],
            "span": 1,
            "series": [{"label": row["label"], "value": row["value"]} for row in top],
            "x_label": "Host",
            "y_label": "Association records",
            "dataset": "associations.pairs",
            "source": "virus360 associations.top_hosts (GenBank host metadata + literature edges)",
            "note": "Record counts are not experimental host-status proof.",
            "actions": ["export_svg"],
        })
    rows, meta = _api_rows(api, "hosts/range", {"q": species, "page_size": 10}, errors, "hosts.range")
    if rows:
        columns = []
        for key in ("Species", "Family", "Num_Hosts", "Host_List", "virus_id"):
            if any(key in r for r in rows) and key not in columns:
                columns.append(key)
        for r in rows[:5]:
            for k in r:
                if k not in columns and len(columns) < 8 and not isinstance(r.get(k), (list, dict)):
                    columns.append(k)
        preview = []
        for r in rows[:5]:
            item = {}
            for col in columns:
                val = r.get(col)
                if col == "Host_List":
                    val = _clip(val, 1600)
                elif isinstance(val, (list, dict)):
                    val = _clip(json.dumps(val, ensure_ascii=False), 180)
                elif isinstance(val, str):
                    val = _clip(val, 180)
                item[col] = val
            preview.append(item)
        panels.append({
            "id": "hosts_table",
            "type": "datatable",
            "title_en": _PANEL_TITLES["hosts_table"][0],
            "title_zh": _PANEL_TITLES["hosts_table"][1],
            "span": 2,
            "dataset": "hosts.range",
            "columns": columns,
            "rows": preview,
            "total": meta.get("total", len(rows)),
            "returned": len(preview),
            "route": "/relations/hosts/?q=" + quote(species, safe=""),
            "source": "PVDP API v1 · hosts.range",
            "note": "Host_List entries are recorded labels, not deduplicated species or experimental proof.",
            "actions": ["filter", "sort", "export_csv", "export_excel", "open_page"],
        })
    return panels


def _photos_panel(api: Any, species: str, errors: List[str]) -> Optional[Dict[str, Any]]:
    rows, meta = _api_rows(api, "gallery/photos", {"q": species, "page_size": 12}, errors, "gallery.photos")
    if not rows:
        return None
    items = []
    for row in rows[:12]:
        full = _clip(row.get("full") or row.get("thumb") or "", 500)
        thumb = _clip(row.get("thumb") or full, 500)
        if not full and not thumb:
            continue
        items.append({
            "url": full or thumb,
            "thumb": thumb or full,
            "caption": _clip(row.get("caption") or row.get("symptoms") or "Symptom photo", 180),
            "host": _clip("; ".join(_listish(row.get("hosts"))) or row.get("hosts") or "", 140),
            "symptoms": _clip("; ".join(_listish(row.get("symptoms_std")) or _listish(row.get("symptoms"))), 160),
            "source": _clip(row.get("source") or "", 60),
            "page": _clip(row.get("page") or "", 300),
            "code": _clip(row.get("code") or "", 40),
        })
    if not items:
        return None
    return {
        "id": "photos",
        "type": "image_gallery",
        "title_en": _PANEL_TITLES["photos"][0],
        "title_zh": _PANEL_TITLES["photos"][1],
        "span": 2,
        "dataset": "gallery.photos",
        "items": items,
        "total": meta.get("total", len(rows)),
        "returned": len(items),
        "route": "/photos/?q=" + quote(species, safe=""),
        "source": "PVDP curated image gallery (DPV/EPPO/Book/PDF/Open-i)",
        "actions": ["open", "next", "prev", "close", "open_page"],
    }


def _structures_panel(api: Any, profile: Dict[str, Any], species: str,
                      errors: List[str]) -> Dict[str, Any]:
    sections = profile.get("sections") if isinstance(profile.get("sections"), dict) else {}
    struct_sec = sections.get("structures") if isinstance(sections.get("structures"), dict) else {}
    total = _num(struct_sec.get("records"))
    rows, meta = _api_rows(api, "structures/uniprot.index", {
        "q": species, "page_size": 30, "fields": "accession,entry,organism,length,sources,pdb_ids,has_pdb,rvpsd_model,afdb_model",
    }, errors, "structures.uniprot.index")
    options: List[Dict[str, str]] = []
    seen = set()
    def _pdb_ids(value: Any) -> List[str]:
        items = _parse_embedded_list(value) if not isinstance(value, list) else value
        out = []
        for item in items or []:
            token = str(item or "").strip().upper()
            if re.fullmatch(r"[1-9][A-Za-z0-9]{3}", token) and token not in out:
                out.append(token)
        return out

    for row in rows:
        accession = str(row.get("accession") or "").strip()
        entry = _clip(row.get("entry") or "protein", 80)
        sources = _clip(row.get("sources") or "", 60)
        if not accession or accession in seen:
            continue
        seen.add(accession)
        url = ("/structures3d/rvpsd.html?species=" + quote(species, safe="") +
               "&acc=" + quote(accession, safe="") +
               "&entry=" + quote(entry, safe=""))
        pdb_ids = _pdb_ids(row.get("pdb_ids"))
        options.append({
            "id": accession,
            "accession": accession,
            "entry": entry,
            "label": _clip("%s · %s" % (entry, accession), 90),
            "source": sources,
            "pdb_ids": pdb_ids,
            "pdb": pdb_ids[0] if pdb_ids else "",
            "url": url,
        })
        if len(options) >= 12:
            break
    for sample in struct_sec.get("samples") or []:
        if len(options) >= 12:
            break
        if not isinstance(sample, dict):
            continue
        accession = str(sample.get("accession") or "").strip()
        if not accession or accession in seen:
            continue
        seen.add(accession)
        entry = _clip(sample.get("entry") or "protein", 80)
        options.append({
            "id": accession,
            "accession": accession,
            "entry": entry,
            "label": _clip("%s · %s" % (entry, accession), 90),
            "source": _clip(sample.get("source") or "UniProt", 60),
            "pdb_ids": [],
            "pdb": "",
            "url": ("/structures3d/rvpsd.html?species=" + quote(species, safe="") +
                    "&acc=" + quote(accession, safe="")),
        })
    default_url = "/structures3d/rvpsd.html?species=" + quote(species, safe="")
    if options:
        # Keep the species-level library as the default; the selector switches
        # to a concrete protein record in-place.
        pass
    return {
        "id": "structures",
        "type": "protein_viewer",
        "title_en": _PANEL_TITLES["structures"][0],
        "title_zh": _PANEL_TITLES["structures"][1],
        "span": 2,
        "height": 460,
        "dataset": "structures.uniprot.index",
        "frame_url": default_url,
        "default_url": default_url,
        "native": True,
        "options": options,
        "total": total or _num(meta.get("total")) or len(options),
        "returned": len(rows),
        "route": default_url,
        "source": "structures.uniprot.index + /structures3d/rvpsd.html",
        "note": "Native 3Dmol viewer; PDB models are experimental, predicted models are computational. Select a protein or load a PDB/coordinate file.",
        "actions": ["switch_structure", "next_structure", "zoom_in", "zoom_out", "reset", "open_page"],
    }


def _phylogeny_panel(species: str, family: str) -> Dict[str, Any]:
    taxon = family or species
    frame_url = ("/reference/phylo/?q=" + quote(taxon, safe="") +
                 "&embed=1&layout=radial&depth=7")
    return {
        "id": "phylogeny",
        "type": "phylo_tree",
        "title_en": _PANEL_TITLES["phylogeny"][0],
        "title_zh": _PANEL_TITLES["phylogeny"][1],
        "span": 2,
        "height": 500,
        "dataset": "taxonomy.species",
        "frame_url": frame_url,
        "tree_url": "/reference/phylo/taxonomy_tree.json",
        "taxon": taxon,
        "layout": "radial",
        "depth": 7,
        "native": True,
        "route": "/reference/phylo/?q=" + quote(taxon, safe=""),
        "source": "ICTV MSL41 taxonomy tree (/phylo/)",
        "note": "Native taxonomy tree from ICTV MSL41; it is taxonomy context, not a molecular phylogeny.",
        "actions": ["expand", "collapse", "zoom_in", "zoom_out", "reset", "open_page"],
    }


def _network_panel(api: Any, profile: Dict[str, Any], species: str,
                   errors: List[str]) -> Dict[str, Any]:
    rows, meta = _api_rows(api, "network/triplets", {"q": species, "page_size": 24},
                           errors, "network.triplets")
    sections = profile.get("sections") if isinstance(profile.get("sections"), dict) else {}
    vec = sections.get("vectors") if isinstance(sections.get("vectors"), dict) else {}
    normalized = []
    for row in rows[:24]:
        normalized.append({
            "virus": _clip(row.get("virus") or species, 80),
            "vector": _clip(row.get("vector") or "", 80),
            "host": _clip(row.get("host") or "", 80),
            "mode": _clip(row.get("mode") or "", 120),
        })
    frame_url = ("/relations/?tab=triplet&view=network&q=" + quote(species, safe=""))
    return {
        "id": "network",
        "type": "network_graph",
        "title_en": _PANEL_TITLES["network"][0],
        "title_zh": _PANEL_TITLES["network"][1],
        "span": 2,
        "height": 500,
        "dataset": "network.triplets",
        "frame_url": frame_url,
        "native": True,
        "query": species,
        "route": frame_url,
        "rows": normalized,
        "total": meta.get("total", _num(vec.get("triplets")) or len(normalized)),
        "source": "VIP-DB network.json (/network/) + vectors.triplets",
        "note": "Native network shows curated virus-vector-host triplets; check evidence_status before treating a link as validated.",
        "actions": ["expand", "collapse", "zoom_in", "zoom_out", "reset", "open_page"],
    }


def _genome_panel(api: Any, profile: Dict[str, Any], species: str,
                  errors: List[str]) -> Optional[Dict[str, Any]]:
    rows, meta = _api_rows(api, "reference/refseqs", {
        "q": species, "page_size": 25,
        "fields": "Accession,Segment,Length,Category,Species_ICTV,Country,Country_ISO3,GenBank_Title",
    }, errors, "reference.refseqs")
    if not rows:
        return None
    tax = ((profile.get("sections") or {}).get("taxonomy") or {}) if isinstance(profile, dict) else {}
    row = tax.get("row") if isinstance(tax, dict) else {}
    genome_type = _clip((row or {}).get("Genome") or "", 80)
    # Keep complete records when available and drop CDS/fragment noise.
    complete = [r for r in rows if "complete" in str(r.get("Category") or "").lower() or
                "genome" in str(r.get("Category") or "").lower()]
    pool = complete or rows
    pool = [r for r in pool if "fragment" not in str(r.get("Category") or "").lower() and
            "cds" not in str(r.get("Category") or "").lower()] or pool
    rows = pool

    def _seg_name(value: Any) -> str:
        text = _clip(value or "", 60)
        if not text or text.lower() in ("none", "null", "nan"):
            return "Genome"
        return text

    # Non-segmented genomes: show one representative full genome, not every isolate.
    if "segmented" not in genome_type.lower():
        best = max(rows, key=lambda r: (_num(r.get("Length")), str(r.get("Accession") or "")))
        segments = [{
            "name": "Genome",
            "accession": str(best.get("Accession") or ""),
            "length": _num(best.get("Length")),
            "category": _clip(best.get("Category") or "", 60),
            "url": "/full/sequences.html?q=" + quote(str(best.get("Accession") or ""), safe=""),
        }]
    else:
        by_name: Dict[str, Dict[str, Any]] = {}
        for row in rows:
            name = _seg_name(row.get("Segment"))
            key = name.lower()
            acc = str(row.get("Accession") or "").strip()
            length = _num(row.get("Length"))
            if not acc:
                continue
            candidate = {
                "name": name,
                "accession": acc,
                "length": length,
                "category": _clip(row.get("Category") or "", 60),
                "url": "/full/sequences.html?q=" + quote(acc, safe=""),
            }
            prev = by_name.get(key)
            if prev is None or candidate["length"] > prev["length"]:
                by_name[key] = candidate
        segments = sorted(by_name.values(), key=lambda s: (-(s["length"] or 0), s["accession"]))[:12]
    if not segments:
        return None
    return {
        "id": "genome",
        "type": "genome_viewer",
        "title_en": _PANEL_TITLES["genome"][0],
        "title_zh": _PANEL_TITLES["genome"][1],
        "span": 2,
        "dataset": "reference.refseqs",
        "segments": segments,
        "total": meta.get("total", len(rows)),
        "genome_type": genome_type,
        "route": "/full/sequences.html?q=" + quote(species, safe=""),
        "source": "PVDP reference.refseqs (segment lengths, accessions)",
        "note": "Track shows reference sequence segments/records; it is not an annotated gene/CDS map.",
        "actions": ["select_segment", "export_svg", "open_page"],
    }


def _literature_panel(api: Any, species: str, errors: List[str]) -> Optional[Dict[str, Any]]:
    rows, meta = _api_rows(api, "literature/curated", {"q": species, "page_size": 6},
                           errors, "literature.curated")
    if not rows:
        return None
    items = []
    for row in rows[:6]:
        doi = str(row.get("doi") or row.get("DOI") or "").strip()
        pmid = str(row.get("pmid") or row.get("PMID") or "").strip()
        title = _clip(row.get("title") or row.get("Title") or doi or pmid or "Paper", 300)
        url = str(row.get("url") or "").strip()
        if not url and doi:
            url = "https://doi.org/" + doi
        if not url and pmid:
            url = "https://pubmed.ncbi.nlm.nih.gov/" + pmid + "/"
        items.append({
            "title": title,
            "first_author": _clip(row.get("first_author") or row.get("Author") or "", 120),
            "journal": _clip(row.get("journal") or row.get("Journal") or "", 160),
            "year": _clip(row.get("year") or row.get("Year") or "", 12),
            "doi": _clip(doi, 120),
            "pmid": _clip(pmid, 30),
            "url": _clip(url, 240),
            "excerpt": _clip(row.get("abstract") or row.get("Abstract") or row.get("excerpt") or "", 500),
        })
    if not items:
        return None
    return {
        "id": "literature",
        "type": "literature",
        "title_en": _PANEL_TITLES["literature"][0],
        "title_zh": _PANEL_TITLES["literature"][1],
        "span": 2,
        "dataset": "literature.curated",
        "items": items,
        "total": meta.get("total", len(rows)),
        "returned": len(items),
        "query": species,
        "route": "/literature/?search=" + quote(species, safe=""),
        "link": "/literature/?search=" + quote(species, safe=""),
        "source": "PVDP curated literature",
    }


def _diseases_panel(api: Any, species: str, errors: List[str]) -> Optional[Dict[str, Any]]:
    rows, meta = _api_rows(api, "diseases", {"q": species, "page_size": 10}, errors, "diseases")
    if not rows:
        return None
    columns = []
    for key in ("disease_id", "name", "confidence", "viruses", "viruses_supported"):
        if any(key in r for r in rows) and key not in columns:
            columns.append(key)
    preview = []
    for r in rows[:8]:
        item = {}
        for c in columns:
            v = r.get(c)
            if isinstance(v, (list, dict)):
                v = _clip(json.dumps(v, ensure_ascii=False), 150)
            elif isinstance(v, str):
                v = _clip(v, 150)
            item[c] = v
        preview.append(item)
    return {
        "id": "diseases",
        "type": "datatable",
        "title_en": _PANEL_TITLES["diseases"][0],
        "title_zh": _PANEL_TITLES["diseases"][1],
        "span": 2,
        "dataset": "diseases",
        "columns": columns,
        "rows": preview,
        "total": meta.get("total", len(rows)),
        "route": "/diseases/?virus=" + quote(species, safe=""),
        "source": "PVDB-D diseases",
    }


def _primers_panel(api: Any, species: str, errors: List[str]) -> Optional[Dict[str, Any]]:
    rows, meta = _api_rows(api, "primers/catalog", {"q": species, "page_size": 10}, errors, "primers.catalog")
    if not rows:
        return None
    columns = [c for c in ("Pair_ID", "Type", "Segment", "Species", "Fwd_Seq", "Rev_Seq")
               if any(c in r for r in rows)]
    if not columns:
        columns = list(rows[0].keys())[:8]
    preview = []
    for r in rows[:8]:
        preview.append({c: _clip(r.get(c), 140) for c in columns})
    return {
        "id": "primers",
        "type": "datatable",
        "title_en": _PANEL_TITLES["primers"][0],
        "title_zh": _PANEL_TITLES["primers"][1],
        "span": 2,
        "dataset": "primers.catalog",
        "columns": columns,
        "rows": preview,
        "total": meta.get("total", len(rows)),
        "route": "/primers/search?q=" + quote(species, safe=""),
        "source": "PVDP primer catalog (computational designs; not wet-lab validated)",
    }


def _globe_panel() -> Dict[str, Any]:
    return {
        "id": "globe",
        "type": "virus_globe",
        "title_en": _PANEL_TITLES["globe"][0],
        "title_zh": _PANEL_TITLES["globe"][1],
        "span": 2,
        "height": 500,
        "frame_url": "/globe/?embed=1",
        "data_url": "/globe/data/globe.json",
        "native": True,
        "route": "/globe/?embed=1",
        "source": "PVDP Virus Globe (/globe/data/globe.json)",
        "note": "Native 3D globe maps sequence-composition similarity of plant viruses; it is not a geographic map.",
        "actions": ["zoom_in", "zoom_out", "reset", "open_page"],
    }


def _country_panel(species: str) -> Dict[str, Any]:
    return {
        "id": "country",
        "type": "geomap",
        "title_en": "Country profiles",
        "title_zh": "国家/地区视图",
        "span": 2,
        "height": 460,
        "frame_url": "/country/?iso3=CHN&embed=1",
        "geojson_url": "/explore/countries/world_countries.geojson",
        "iso3": "CHN",
        "native": True,
        "route": "/country/?iso3=CHN",
        "source": "PVDP regulatory country profiles",
        "actions": ["zoom_in", "zoom_out", "reset", "open_page"],
    }


def build_dashboard(api: Any, args: Dict[str, Any], data_dir: Any,
                    public_base: str = "", panel_emitter: Optional[Callable[[Dict[str, Any], int], Any]] = None) -> Dict[str, Any]:
    query, modules = _normalize_query(args or {})
    errors: List[str] = []
    info = _resolve_identity(api, query, data_dir, errors)
    species = str(info.get("species") or query)
    display_name = str(info.get("common_name") or species)
    virus_id = str(info.get("virus_id") or "")
    profile = _profile_payload(api, species, query, errors)
    sections = profile.get("sections") if isinstance(profile.get("sections"), dict) else {}
    tax = sections.get("taxonomy") if isinstance(sections.get("taxonomy"), dict) else {}
    tax_row = tax.get("row") if isinstance(tax.get("row"), dict) else {}
    family = _clip(tax_row.get("Family") or "", 80)
    genus = _clip(tax_row.get("Genus") or "", 80)
    genome = _clip(tax_row.get("Genome") or "", 80)

    panels: List[Dict[str, Any]] = []

    def add_panel(panel: Optional[Dict[str, Any]]) -> None:
        if not isinstance(panel, dict):
            return
        panels.append(panel)
        if callable(panel_emitter):
            try:
                panel_emitter(panel, len(panels) - 1)
            except Exception:
                pass

    for module in modules:
        if module == "distribution":
            add_panel(_distribution_panel(api, species, virus_id, errors, data_dir))
        elif module == "hosts":
            for panel in _hosts_panels(api, profile, species, errors):
                add_panel(panel)
        elif module == "photos":
            add_panel(_photos_panel(api, species, errors))
        elif module == "structures":
            add_panel(_structures_panel(api, profile, species, errors))
        elif module == "phylogeny":
            add_panel(_phylogeny_panel(species, family))
        elif module == "genome":
            add_panel(_genome_panel(api, profile, species, errors))
        elif module == "network":
            add_panel(_network_panel(api, profile, species, errors))
        elif module == "literature":
            add_panel(_literature_panel(api, species, errors))
        elif module == "diseases":
            add_panel(_diseases_panel(api, species, errors))
        elif module == "primers":
            add_panel(_primers_panel(api, species, errors))
        elif module == "globe":
            add_panel(_globe_panel())
        elif module == "country":
            add_panel(_country_panel(species))

    base = (public_base or "").rstrip("/")
    links = [
        {"label": "Virus profile", "label_zh": "病毒档案",
         "url": "/viruspage/?q=" + quote(virus_id or species, safe="")},
        {"label": "Hosts & vectors", "label_zh": "宿主与媒介",
         "url": "/relations/?tab=virus&q=" + quote(species, safe="")},
        {"label": "Sequences", "label_zh": "序列",
         "url": "/full/sequences.html?q=" + quote(species, safe="")},
        {"label": "Literature", "label_zh": "文献",
         "url": "/literature/?search=" + quote(species, safe="")},
    ]
    downloads = []
    if any(p.get("id") == "genome" for p in panels):
        downloads.append({"label": "Reference FASTA", "label_zh": "参考序列 FASTA",
                          "url": "/api/v1/reference/sequence?accessions=" +
                                 quote(species, safe="") + "&format=fasta"})
    sources = sorted({str(p.get("dataset") or "") for p in panels if p.get("dataset")})
    dashboard = {
        "title": _clip("%s — visual dashboard" % display_name, 160),
        "title_zh": _clip("%s — 科研可视化工作台" % (info.get("chinese") or display_name), 160),
        "identity": {
            "name": _clip(display_name, 160),
            "species": _clip(species, 160),
            "chinese": _clip(info.get("chinese") or "", 120),
            "abbreviation": _clip(info.get("abbreviation") or "", 40),
            "virus_id": virus_id,
            "family": family,
            "genus": genus,
            "genome": genome,
            "status": str(info.get("status") or ""),
            "matched_as": str(info.get("matched_as") or ""),
        },
        "panels": panels,
        "sources": sources,
        "links": links,
        "downloads": downloads,
        "warnings": errors[:8],
        "notes": [
            "Dashboard panels reuse existing PVDP datasets and public website visual pages; counts are from this snapshot.",
            "Host records and network edges are recorded associations, not experimental proof unless explicitly validated.",
            "Use the panel buttons or follow-up commands (zoom, expand tree, switch structure, export table) to operate components.",
        ],
        "client_actions": ["zoom_in", "zoom_out", "reset", "expand", "collapse",
                           "next_structure", "export_table", "export_chart", "fullscreen"],
    }
    counts = {p.get("id"): (p.get("total") if p.get("total") is not None else
                            (len(p.get("items") or []) or len(p.get("rows") or []) or
                             len(p.get("segments") or []) or len(p.get("series") or [])))
              for p in panels}
    summary = "%s (%s%s): %d panels; %s" % (
        display_name, species, (" · " + virus_id) if virus_id else "", len(panels),
        ", ".join("%s=%s" % (k, v) for k, v in counts.items()))
    return {
        "query": query,
        "identity": dashboard["identity"],
        "panel_count": len(panels),
        "panels_summary": [{"id": p.get("id"), "type": p.get("type"),
                            "title": p.get("title_en"), "source": p.get("source")}
                           for p in panels],
        "dashboard": dashboard,
        "summary": summary,
        "warnings": errors[:8],
    }
