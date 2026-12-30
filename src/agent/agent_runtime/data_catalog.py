# -*- coding: utf-8 -*-
"""Independent Data Catalog / metric semantics runtime reader.

Reads ``data/site/data_catalog.json`` (built by ``scripts/build_data_catalog.py``)
and exposes versioned dataset/field/metric lookups plus conservative cross-route
filter mapping.  No network access and no mutation of source data.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit

_REPO_ROOT = Path(__file__).resolve().parents[3]
CATALOG_PATH = _REPO_ROOT / "data" / "site" / "data_catalog.json"
_CACHE: Dict[str, Any] = {"stamp": None, "doc": None}


def _load_doc() -> Dict[str, Any]:
    try:
        stamp = (CATALOG_PATH.stat().st_mtime_ns, CATALOG_PATH.stat().st_size)
    except OSError:
        return {}
    if _CACHE.get("stamp") == stamp and isinstance(_CACHE.get("doc"), dict):
        return _CACHE["doc"]
    try:
        doc = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
        if not isinstance(doc, dict):
            doc = {}
    except (OSError, ValueError):
        doc = {}
    _CACHE["stamp"] = stamp
    _CACHE["doc"] = doc
    return doc


def _clip(value: Any, limit: int = 300) -> str:
    text = " ".join(str(value if value is not None else "").split())
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)] + "…"


def _norm(value: Any) -> str:
    return " ".join(str(value or "").casefold().split())


def _matches(haystack: str, query: str) -> bool:
    q = _norm(query)
    if not q:
        return True
    hay = _norm(haystack)
    return all(tok in hay for tok in q.split())


def _norm_path(path: Any) -> str:
    raw = str(path or "").strip()
    if not raw:
        return "/"
    try:
        parsed = urlsplit(raw)
        pathname = parsed.path or "/"
    except ValueError:
        pathname = raw.split("?", 1)[0].split("#", 1)[0]
    pathname = pathname.replace("index.html", "")
    if not pathname.startswith("/"):
        pathname = "/" + pathname
    if len(pathname) > 1:
        pathname = pathname.rstrip("/")
    return pathname or "/"


def summary() -> Dict[str, Any]:
    doc = _load_doc()
    datasets = doc.get("datasets") or []
    metrics = doc.get("metrics") or []
    modules: Dict[str, int] = {}
    for ds in datasets:
        if not isinstance(ds, dict):
            continue
        mod = str(ds.get("module") or "")
        modules[mod] = modules.get(mod, 0) + 1
    return {
        "schema": doc.get("schema") or "pvdb-data-catalog/1",
        "version": doc.get("version") or "",
        "fingerprint": doc.get("fingerprint") or "",
        "generated": doc.get("generated") or "",
        "dataset_count": len(datasets),
        "field_count": sum(int(ds.get("field_count") or 0) for ds in datasets if isinstance(ds, dict)),
        "metric_count": len(metrics),
        "metric_registry_count": len(doc.get("metric_registry") or []),
        "modules": dict(sorted(modules.items())),
        "metrics_source": doc.get("metrics_source") or {},
        "filter_semantics_version": (doc.get("filter_semantics") or {}).get("version") or "",
    }


def list_datasets(query: str = "", module: str = "", limit: int = 50,
                  include_fields: bool = False) -> Dict[str, Any]:
    doc = _load_doc()
    mod = str(module or "").strip().lower()
    rows = []
    for ds in doc.get("datasets") or []:
        if not isinstance(ds, dict):
            continue
        if mod and str(ds.get("module") or "").lower() != mod:
            continue
        hay = " ".join(str(ds.get(k) or "") for k in ("id", "module", "description", "path", "format"))
        if not _matches(hay, query):
            continue
        item = {k: ds.get(k) for k in ("id", "module", "title", "format", "path", "endpoint",
                                       "data_scope", "primary_key", "description", "field_count")}
        if include_fields:
            item["fields"] = ds.get("fields") or []
        rows.append(item)
    bounded = max(1, min(200, int(limit or 50)))
    return {
        "schema": doc.get("schema") or "pvdb-data-catalog/1",
        "version": doc.get("version") or "",
        "fingerprint": doc.get("fingerprint") or "",
        "total": len(rows),
        "returned": min(len(rows), bounded),
        "datasets": rows[:bounded],
    }


def get_dataset(dataset_id: str) -> Optional[Dict[str, Any]]:
    key = str(dataset_id or "").strip()
    if not key:
        return None
    doc = _load_doc()
    datasets = doc.get("datasets") or []
    exact = next((ds for ds in datasets if isinstance(ds, dict) and ds.get("id") == key), None)
    if exact is None:
        lower = key.lower()
        exact = next((ds for ds in datasets if isinstance(ds, dict) and str(ds.get("id") or "").lower() == lower), None)
    if exact is None:
        return None
    out = dict(exact)
    out["unit_notes"] = sorted({str(f.get("unit") or "") for f in out.get("fields") or []
                                if isinstance(f, dict) and f.get("unit")})
    return out


def list_fields(query: str = "", dataset: str = "", limit: int = 80) -> Dict[str, Any]:
    doc = _load_doc()
    ds_filter = str(dataset or "").strip().lower()
    rows: List[Dict[str, Any]] = []
    seen = set()
    for ds in doc.get("datasets") or []:
        if not isinstance(ds, dict):
            continue
        ds_id = str(ds.get("id") or "")
        if ds_filter and ds_id.lower() != ds_filter:
            continue
        for field in ds.get("fields") or []:
            if not isinstance(field, dict):
                continue
            name = str(field.get("name") or "")
            if not name:
                continue
            hay = " ".join([name, str(field.get("type") or ""), str(field.get("unit") or ""),
                            str(field.get("definition") or ""), ds_id])
            if not _matches(hay, query):
                continue
            sig = (ds_id, name)
            if sig in seen:
                continue
            seen.add(sig)
            rows.append(dict(field, dataset=ds_id))
    bounded = max(1, min(300, int(limit or 80)))
    return {
        "schema": doc.get("schema") or "pvdb-data-catalog/1",
        "version": doc.get("version") or "",
        "fingerprint": doc.get("fingerprint") or "",
        "total": len(rows), "returned": min(len(rows), bounded), "fields": rows[:bounded],
    }


def get_field(name: str) -> Optional[Dict[str, Any]]:
    key = str(name or "").strip()
    if not key:
        return None
    doc = _load_doc()
    glossary = doc.get("field_glossary") or {}
    hit = glossary.get(key)
    if hit is None:
        lower = key.lower()
        hit = next((v for k, v in glossary.items() if str(k).lower() == lower), None)
    occurrences = []
    for ds in doc.get("datasets") or []:
        if not isinstance(ds, dict):
            continue
        for field in ds.get("fields") or []:
            if isinstance(field, dict) and str(field.get("name") or "").lower() == key.lower():
                occurrences.append({"dataset": ds.get("id"), "type": field.get("type"),
                                    "unit": field.get("unit"), "filterable": field.get("filterable"),
                                    "searchable": field.get("searchable"), "sortable": field.get("sortable")})
    if hit is None and not occurrences:
        return None
    out = dict(hit or {})
    out["name"] = key
    out.setdefault("type", occurrences[0].get("type") if occurrences else "string")
    out.setdefault("unit", occurrences[0].get("unit") if occurrences else "")
    out.setdefault("definition", "Dataset field; inspect dataset description and snapshot.")
    out["datasets"] = occurrences[:80]
    out["occurrence_count"] = len(occurrences)
    return out


def list_metrics(query: str = "", section: str = "", status: str = "", limit: int = 100) -> Dict[str, Any]:
    doc = _load_doc()
    sec = str(section or "").strip().lower()
    st = str(status or "").strip().lower()
    rows = []
    for row in doc.get("metrics") or []:
        if not isinstance(row, dict):
            continue
        if sec and str(row.get("section") or "").lower() != sec:
            continue
        if st and str(row.get("status") or "").lower() != st:
            continue
        hay = " ".join(str(row.get(k) or "") for k in ("id", "label", "section", "unit", "definition", "method"))
        if not _matches(hay, query):
            continue
        rows.append(row)
    bounded = max(1, min(300, int(limit or 100)))
    return {
        "schema": doc.get("schema") or "pvdb-data-catalog/1",
        "version": doc.get("version") or "",
        "fingerprint": doc.get("fingerprint") or "",
        "metrics_version": (doc.get("metrics_source") or {}).get("fingerprint") or "",
        "total": len(rows), "returned": min(len(rows), bounded), "metrics": rows[:bounded],
    }


def get_metric(metric_id: str) -> Optional[Dict[str, Any]]:
    key = str(metric_id or "").strip()
    if not key:
        return None
    doc = _load_doc()
    row = next((m for m in doc.get("metrics") or [] if isinstance(m, dict) and m.get("id") == key), None)
    if row is None:
        lower = key.lower()
        row = next((m for m in doc.get("metrics") or []
                    if isinstance(m, dict) and str(m.get("id") or "").lower() == lower), None)
    if row is None:
        return None
    out = dict(row)
    registry = doc.get("metric_registry") or []
    match = next((r for r in registry if isinstance(r, dict)
                  and (str(r.get("id") or "") == out.get("id") or
                       str(out.get("id") or "").startswith(str(r.get("id") or "") + "."))), None)
    if match is None:
        lowered = str(out.get("id") or "").lower()
        preferred = ("coverage" if "coverage" in lowered else
                     "host" if "host" in lowered else
                     "distribution" if ("distribution" in lowered or "country" in lowered) else
                     "network" if "network" in lowered else
                     "structure" if "structure" in lowered else "count.records")
        match = next((r for r in registry if isinstance(r, dict)
                      and (str(r.get("id") or "") == preferred or
                           str(r.get("id") or "").startswith(preferred + "."))), None)
    if match:
        out["semantic_definition"] = match.get("definition")
        out["semantic_caveat"] = match.get("caveat")
        out["formula"] = match.get("formula")
    return out


def metric_registry(query: str = "") -> Dict[str, Any]:
    doc = _load_doc()
    rows = [dict(r) for r in (doc.get("metric_registry") or []) if isinstance(r, dict)
            and _matches(" ".join(str(r.get(k) or "") for k in ("id", "label", "definition", "caveat")), query)]
    return {
        "schema": doc.get("schema") or "pvdb-data-catalog/1",
        "version": doc.get("version") or "",
        "fingerprint": doc.get("fingerprint") or "",
        "total": len(rows), "metrics": rows,
        "metrics_source": doc.get("metrics_source") or {},
    }


def filter_semantics() -> Dict[str, Any]:
    doc = _load_doc()
    fs = dict(doc.get("filter_semantics") or {})
    if not fs:
        fs = {"schema": "pvdb-filter-semantics/1", "version": "", "cross_route_rules": [],
              "blocked_fields": []}
    fs["catalog_version"] = doc.get("version") or ""
    fs["catalog_fingerprint"] = doc.get("fingerprint") or ""
    return fs


def route_filter_map(target_path: str) -> Dict[str, Any]:
    doc = _load_doc()
    target = _norm_path(target_path)
    rules = (doc.get("filter_semantics") or {}).get("cross_route_rules") or []
    allowed: Dict[str, str] = {}
    matched = []
    for rule in rules:
        if not isinstance(rule, dict):
            continue
        route_fields = rule.get("route_fields") if isinstance(rule.get("route_fields"), dict) else {}
        field = ""
        for route, candidate in route_fields.items():
            if _norm_path(route) == target:
                field = str(candidate or "")
                break
        if not field:
            continue
        semantic = str(rule.get("semantic") or "")
        for source_field in rule.get("source_fields") or []:
            allowed[str(source_field).lower()] = field
        matched.append({"semantic": semantic, "target_field": field})
    return {"target_path": target, "allowed_source_fields": allowed,
            "rules": matched,
            "blocked_fields": list((doc.get("filter_semantics") or {}).get("blocked_fields") or [])}


def translate_filters(source_path: str, target_path: str, filters: Any) -> Dict[str, Any]:
    """Conservatively map explicitly-defined filters across routes.

    Unknown or unlisted fields are reported in ``dropped`` and never forwarded.
    The target path is normalized to a route; query strings are ignored.
    """
    source = _norm_path(source_path)
    mapping = route_filter_map(target_path)
    allowed = mapping["allowed_source_fields"]
    blocked = {str(x).lower() for x in mapping.get("blocked_fields") or []}
    applied: Dict[str, str] = {}
    dropped: List[str] = []
    rejected: List[str] = []
    if isinstance(filters, dict):
        for raw_key, raw_value in filters.items():
            key = str(raw_key or "").strip()
            if not key:
                continue
            lower = key.lower()
            if lower in blocked or "token" in lower or "secret" in lower or "password" in lower:
                rejected.append(key)
                continue
            value = " ".join(str(raw_value if raw_value is not None else "").split())
            if not value or len(value) > 120:
                dropped.append(key)
                continue
            target_field = allowed.get(lower)
            if not target_field:
                dropped.append(key)
                continue
            if target_field in applied and applied[target_field] != value:
                dropped.append(key)
                continue
            applied[target_field] = value
    return {
        "schema": "pvdb-filter-translation/1",
        "source_path": source,
        "target_path": mapping["target_path"],
        "applied": applied,
        "dropped": sorted(set(dropped)),
        "rejected": sorted(set(rejected)),
        "rules": mapping["rules"],
        "catalog_version": (_load_doc() or {}).get("version") or "",
    }
