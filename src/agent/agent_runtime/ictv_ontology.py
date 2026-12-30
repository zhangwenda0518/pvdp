# -*- coding: utf-8 -*-
"""ICTV Ontology client (EVORA/ICTV, served through EBI OLS4 v2 API).

Two read-only tools are registered on the shared PVDP registry:

* ``ictv_ontology_resolve`` – resolve a virus name / abbreviation / ICTV ID /
  VMR ID / ICTV IRI to the current ICTV taxon, with rank, lineage, synonyms
  and obsolete-taxon replacement chains across MSL releases.
* ``ictv_ontology_history`` – list all MSL release versions recorded for a
  taxon (name/classification changes over time).

API reference: https://www.ebi.ac.uk/ols4/api/v2/ontologies/ictv
Data source:   https://evora-project.github.io/ictv-ontology/
"""
from __future__ import annotations

import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import requests

from .envelope import ToolError
from .registry import Tool

ICT_V_BASE = "https://www.ebi.ac.uk/ols4/api/v2/ontologies/ictv"
OLS_UI_BASE = "https://www.ebi.ac.uk/ols4/ontologies/ictv/classes/"
DEFAULT_TIMEOUT = 25.0
DEFAULT_CACHE_TTL = 1800.0
MAX_LINEAGE = 20
MAX_SYNONYMS = 30

_RANK_ORDER = {
    "superkingdom": 0, "realm": 1, "subrealm": 2, "kingdom": 3, "subkingdom": 4,
    "phylum": 5, "subphylum": 6, "class": 7, "subclass": 8, "order": 9,
    "suborder": 10, "family": 11, "subfamily": 12, "genus": 13, "subgenus": 14,
    "species": 15, "serotype": 16, "strain": 17,
}

_CACHE: Dict[Tuple[str, Tuple[Tuple[str, str], ...]], Tuple[float, Any]] = {}
_CACHE_LOCK = threading.Lock()


def clear_cache() -> None:
    with _CACHE_LOCK:
        _CACHE.clear()


def _timeout() -> float:
    raw = (os.environ.get("PVDB_AGENT_ICTV_TIMEOUT_S") or "").strip()
    try:
        value = float(raw) if raw else DEFAULT_TIMEOUT
    except ValueError:
        value = DEFAULT_TIMEOUT
    return max(3.0, min(60.0, value))


def _cache_ttl() -> float:
    raw = (os.environ.get("PVDB_AGENT_ICTV_CACHE_TTL_S") or "").strip()
    try:
        value = float(raw) if raw else DEFAULT_CACHE_TTL
    except ValueError:
        value = DEFAULT_CACHE_TTL
    return max(0.0, min(86400.0, value))


def _get_json(url: str, params: Optional[Dict[str, Any]] = None) -> Any:
    clean = {str(k): str(v) for k, v in (params or {}).items() if v is not None}
    key = (url, tuple(sorted(clean.items())))
    now = time.time()
    with _CACHE_LOCK:
        hit = _CACHE.get(key)
        if hit is not None and hit[0] > now:
            return hit[1]
    try:
        resp = requests.get(url, params=clean or None, timeout=_timeout(),
                            headers={"Accept": "application/json",
                                     "User-Agent": "pvdb-agent/1.0"})
    except requests.RequestException as exc:
        raise ToolError("upstream_unavailable",
                        "ICTV ontology API unreachable: %s" % type(exc).__name__) from exc
    if resp.status_code == 404:
        return None
    if resp.status_code >= 400:
        raise ToolError("upstream_unavailable",
                        "ICTV ontology API returned HTTP %d" % resp.status_code)
    try:
        data = resp.json()
    except ValueError as exc:
        raise ToolError("upstream_unavailable",
                        "ICTV ontology API returned non-JSON") from exc
    ttl = _cache_ttl()
    if ttl > 0:
        with _CACHE_LOCK:
            _CACHE[key] = (now + ttl, data)
    return data


def _search(endpoint: str, **params: Any) -> Tuple[List[Dict[str, Any]], int]:
    payload = _get_json("%s/%s" % (ICT_V_BASE, endpoint), params) or {}
    elements = payload.get("elements") if isinstance(payload, dict) else []
    total = payload.get("totalElements") if isinstance(payload, dict) else 0
    try:
        total = int(total or 0)
    except (TypeError, ValueError):
        total = 0
    return (elements if isinstance(elements, list) else []), total


def _entity(iri: Optional[str]) -> Optional[Dict[str, Any]]:
    if not iri:
        return None
    encoded = quote(quote(str(iri), safe=""), safe="")
    data = _get_json("%s/entities/%s" % (ICT_V_BASE, encoded))
    return data if isinstance(data, dict) else None


def _first(value: Any) -> Any:
    if isinstance(value, list):
        return value[0] if value else None
    return value


def _text(value: Any) -> str:
    value = _first(value)
    if isinstance(value, dict):
        value = value.get("value")
    return str(value).strip() if value is not None else ""


def _iri_list(value: Any) -> List[str]:
    out: List[str] = []
    items = value if isinstance(value, list) else [value]
    for item in items:
        if isinstance(item, dict):
            item = item.get("value") or item.get("iri") or ""
        for part in str(item or "").split(","):
            cleaned = part.strip()
            if cleaned and cleaned not in out:
                out.append(cleaned)
    return out


def _synonyms(entity: Dict[str, Any]) -> List[str]:
    values: List[str] = []

    def add(raw: Any) -> None:
        if isinstance(raw, list):
            for item in raw:
                add(item)
        elif isinstance(raw, dict):
            if raw.get("value"):
                add(raw.get("value"))
        elif isinstance(raw, str):
            cleaned = raw.strip()
            if cleaned and cleaned not in values:
                values.append(cleaned)

    add(entity.get("synonym"))
    add(entity.get("http://www.geneontology.org/formats/oboInOwl#hasExactSynonym"))
    return values[:MAX_SYNONYMS]


def _previous_names(entity: Dict[str, Any]) -> List[str]:
    names: List[str] = []
    raw = entity.get("synonym")
    if not isinstance(raw, list):
        raw = [raw] if raw else []
    for item in raw:
        if not isinstance(item, dict):
            continue
        value = str(item.get("value") or "").strip()
        if not value or value in names:
            continue
        axioms = item.get("axioms") if isinstance(item.get("axioms"), list) else []
        is_previous = any(
            isinstance(ax, dict)
            and (str(ax.get("oboSynonymTypeName") or "").lower() == "previous name"
                 or str(ax.get("http://www.geneontology.org/formats/oboInOwl#hasSynonymType") or "").endswith("OMO_0003008"))
            for ax in axioms
        )
        if is_previous and value not in names:
            names.append(value)
    return names


def _rank_label(entity: Dict[str, Any]) -> Optional[str]:
    rank_iri = _text(entity.get("http://purl.obolibrary.org/obo/TAXRANK_1000000"))
    if not rank_iri:
        rank = entity.get("rank")
        if isinstance(rank, dict):
            label = _text(rank.get("label"))
            if label:
                return label
        return None
    linked = entity.get("linkedEntities") if isinstance(entity.get("linkedEntities"), dict) else {}
    label = _text((linked.get(rank_iri) or {}).get("label"))
    return label or None


def _msl_number(msl: Optional[str]) -> int:
    match = re.search(r"MSL(\d+)", str(msl or ""), flags=re.IGNORECASE)
    return int(match.group(1)) if match else -1


def _msl_from_iri(iri: Optional[str]) -> str:
    match = re.search(r"/id/(MSL\d+)/", str(iri or ""))
    return match.group(1).upper() if match else ""


def _replaced_by_iris(entity: Dict[str, Any]) -> List[str]:
    return _iri_list(entity.get("http://purl.obolibrary.org/obo/IAO_0100001"))


def _ols_url(iri: Optional[str]) -> str:
    if not iri:
        return ""
    encoded = quote(quote(str(iri), safe=""), safe="")
    return OLS_UI_BASE + encoded


def _lineage(entity: Dict[str, Any], self_iri: Optional[str] = None) -> List[Dict[str, str]]:
    ancestor_iris = _iri_list(entity.get("hierarchicalAncestor") or entity.get("directAncestor"))
    ancestor_iris = [iri for iri in ancestor_iris if iri and iri != self_iri][:MAX_LINEAGE + 4]
    if not ancestor_iris:
        return []
    linked = entity.get("linkedEntities") if isinstance(entity.get("linkedEntities"), dict) else {}
    entities: Dict[str, Optional[Dict[str, Any]]] = {}
    if len(ancestor_iris) > 1:
        with ThreadPoolExecutor(max_workers=min(6, len(ancestor_iris))) as pool:
            fetched = list(pool.map(_safe_entity, ancestor_iris))
        entities = dict(zip(ancestor_iris, fetched))
    else:
        entities[ancestor_iris[0]] = _safe_entity(ancestor_iris[0])
    rows: List[Dict[str, Any]] = []
    for iri in ancestor_iris:
        ent = entities.get(iri)
        label = _text((ent or {}).get("label"))
        if not label:
            label = _text((linked.get(iri) or {}).get("label"))
        if not label:
            continue
        rank = _rank_label(ent or {}) if ent else None
        order = _RANK_ORDER.get(str(rank or "").lower(), 99)
        if order == 99 and ("NCBITaxon_10239" in iri or label.strip().lower() == "viruses"):
            order = -1  # ICTV ontology roots under NCBI Viruses
        rows.append({"rank": rank or "", "label": label, "iri": iri, "_order": order})
    rows.sort(key=lambda row: (row["_order"], row["label"]))
    return [{k: v for k, v in row.items() if k != "_order"} for row in rows[:MAX_LINEAGE]]


def _safe_entity(iri: Optional[str]) -> Optional[Dict[str, Any]]:
    try:
        return _entity(iri)
    except Exception:
        return None


def _summary(entity: Dict[str, Any], *, include_lineage: bool = True) -> Dict[str, Any]:
    iri = str(entity.get("iri") or "")
    msl = _text(entity.get("http://www.w3.org/2002/07/owl#versionInfo")) or _msl_from_iri(iri)
    ictv_id = _text(entity.get("http://purl.org/dc/terms/identifier")) or _text(entity.get("curie"))
    summary: Dict[str, Any] = {
        "label": _text(entity.get("label")),
        "ictv_id": ictv_id or None,
        "msl": msl or None,
        "rank": _rank_label(entity),
        "is_obsolete": bool(entity.get("isObsolete")),
        "synonyms": _synonyms(entity),
        "previous_names": _previous_names(entity),
        "replaced_by": _replaced_by_iris(entity),
        "iri": iri or None,
        "ols_url": _ols_url(iri) if iri else None,
    }
    if include_lineage:
        summary["lineage"] = _lineage(entity, iri)
    return summary


def _follow_replacements(entity: Dict[str, Any], *, include_lineage: bool, max_records: int) -> List[Dict[str, Any]]:
    queue = _replaced_by_iris(entity)
    seen = set()
    current: List[Dict[str, Any]] = []
    while queue and len(current) < max_records:
        iri = queue.pop(0)
        if not iri or iri in seen:
            continue
        seen.add(iri)
        target = _safe_entity(iri)
        if not target:
            continue
        if target.get("isObsolete"):
            queue.extend(_replaced_by_iris(target))
            continue
        summary = _summary(target, include_lineage=include_lineage)
        if not any(row.get("iri") == summary.get("iri") for row in current):
            current.append(summary)
    current.sort(key=lambda row: _msl_number(row.get("msl")), reverse=True)
    return current


def _class_entity_from_iri(iri: str, *, include_lineage: bool = False) -> Optional[Dict[str, Any]]:
    entity = _safe_entity(iri)
    if not entity:
        return None
    if not entity.get("http://purl.org/dc/terms/identifier"):
        parent = _first(entity.get("directParent"))
        if isinstance(parent, list):
            parent = parent[0] if parent else None
        if parent:
            entity = _safe_entity(str(parent))
    return entity if entity and entity.get("http://purl.org/dc/terms/identifier") else None


def _resolve_from_entity(entity: Dict[str, Any], *, include_lineage: bool,
                         max_records: int, query: str) -> Dict[str, Any]:
    obsolete = bool(entity.get("isObsolete"))
    if obsolete:
        replacements = _follow_replacements(entity, include_lineage=include_lineage,
                                            max_records=max_records)
        return {
            "status": "obsolete",
            "query": query,
            "resolved": True,
            "current": replacements[0] if replacements else None,
            "obsolete": _summary(entity, include_lineage=include_lineage),
            "replacements": replacements,
            "candidates": [],
        }
    return {
        "status": "current",
        "query": query,
        "resolved": True,
        "current": _summary(entity, include_lineage=include_lineage),
        "obsolete": None,
        "replacements": [],
        "candidates": [],
    }


def _dedupe_summaries(rows: List[Dict[str, Any]], limit: int) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    seen = set()
    for row in rows:
        key = row.get("iri") or row.get("label")
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(row)
    out.sort(key=lambda row: _msl_number(row.get("msl")), reverse=True)
    return out[:limit]


def resolve_taxon(query: str, *, include_lineage: bool = True, max_records: int = 3) -> Dict[str, Any]:
    raw = str(query or "").strip()
    if not raw:
        raise ToolError("invalid_arguments", "query must not be empty")
    limit = max(1, min(10, int(max_records or 3)))

    # 1) direct IRI
    if re.match(r"^https?://ictv\.global/id/", raw, flags=re.IGNORECASE):
        entity = _class_entity_from_iri(raw)
        if not entity:
            return {"status": "not_found", "query": raw, "resolved": False,
                    "current": None, "obsolete": None, "replacements": [], "candidates": []}
        return _resolve_from_entity(entity, include_lineage=include_lineage,
                                    max_records=limit, query=raw)

    # 2) ICTV ID
    if re.match(r"^ICTV\d{4,}$", raw, flags=re.IGNORECASE):
        ictv_id = raw.upper()
        elements, _total = _search("classes", search=ictv_id, searchFields="shortForm",
                                   exactMatch="true", includeObsoleteEntities="true", size=100)
        matches = [e for e in elements
                   if str(e.get("shortForm") or e.get("curie") or "").upper() == ictv_id]
        matches.sort(key=lambda e: _msl_number(_text(e.get("http://www.w3.org/2002/07/owl#versionInfo"))
                                               or _msl_from_iri(e.get("iri"))), reverse=True)
        if matches:
            entity = _safe_entity(matches[0].get("iri"))
            if entity:
                return _resolve_from_entity(entity, include_lineage=include_lineage,
                                            max_records=limit, query=raw)
        return {"status": "not_found", "query": raw, "resolved": False,
                "current": None, "obsolete": None, "replacements": [], "candidates": []}

    # 3) VMR individual ID -> parent class
    if re.match(r"^VMR\d+$", raw, flags=re.IGNORECASE):
        vmr_id = raw.upper()
        elements, _total = _search("individuals", search=vmr_id, searchFields="shortForm",
                                   exactMatch="true", includeObsoleteEntities="false", size=20)
        for element in elements:
            if str(element.get("shortForm") or element.get("curie") or "").upper() != vmr_id:
                continue
            parents = _iri_list(element.get("directParent"))
            for parent_iri in parents:
                entity = _class_entity_from_iri(parent_iri)
                if entity:
                    return _resolve_from_entity(entity, include_lineage=include_lineage,
                                                max_records=limit, query=raw)
        return {"status": "not_found", "query": raw, "resolved": False,
                "current": None, "obsolete": None, "replacements": [], "candidates": []}

    # 4) text: current exact label, current exact synonym
    candidates: List[Dict[str, Any]] = []
    for field in ("label", "synonym"):
        elements, _total = _search("classes", search=raw, searchFields=field,
                                   exactMatch="true", includeObsoleteEntities="false",
                                   size=limit)
        if elements:
            elements.sort(key=lambda e: _msl_number(_text(e.get("http://www.w3.org/2002/07/owl#versionInfo"))
                                                    or _msl_from_iri(e.get("iri"))), reverse=True)
            entity = _safe_entity(elements[0].get("iri"))
            if entity:
                return _resolve_from_entity(entity, include_lineage=include_lineage,
                                            max_records=limit, query=raw)

    # 5) text: individuals (VMR) exact label/synonym -> parent class
    parent_iris: List[str] = []
    for field in ("label", "synonym"):
        elements, _total = _search("individuals", search=raw, searchFields=field,
                                   exactMatch="true", includeObsoleteEntities="false", size=20)
        for element in elements:
            for parent_iri in _iri_list(element.get("directParent")):
                if parent_iri not in parent_iris:
                    parent_iris.append(parent_iri)
    if parent_iris:
        for parent_iri in parent_iris[:limit]:
            entity = _class_entity_from_iri(parent_iri)
            if entity:
                candidates.append(_summary(entity, include_lineage=False))
        if len(candidates) == 1:
            entity = _class_entity_from_iri(parent_iris[0])
            if entity:
                return _resolve_from_entity(entity, include_lineage=include_lineage,
                                            max_records=limit, query=raw)
        candidates = _dedupe_summaries(candidates, limit)
        if candidates:
            return {"status": "ambiguous", "query": raw, "resolved": True,
                    "current": None, "obsolete": None, "replacements": [],
                    "candidates": candidates}

    # 6) exact label/synonym including obsolete (pick latest release, then follow replacements)
    obsolete_matches: List[Dict[str, Any]] = []
    for field in ("label", "synonym"):
        elements, _total = _search("classes", search=raw, searchFields=field,
                                   exactMatch="true", includeObsoleteEntities="true",
                                   size=20)
        obsolete_matches.extend(elements)
    if obsolete_matches:
        obsolete_matches.sort(key=lambda e: _msl_number(_text(e.get("http://www.w3.org/2002/07/owl#versionInfo"))
                                                        or _msl_from_iri(e.get("iri"))), reverse=True)
        for element in obsolete_matches:
            entity = _safe_entity(element.get("iri"))
            if entity:
                result = _resolve_from_entity(entity, include_lineage=include_lineage,
                                              max_records=limit, query=raw)
                result["resolved"] = True
                return result

    # 7) relaxed search: return bounded candidates rather than guessing
    elements, _total = _search("classes", search=raw, includeObsoleteEntities="false",
                               exactMatch="false", size=limit * 2)
    rows = []
    for element in elements[:limit * 2]:
        entity = _safe_entity(element.get("iri")) or element
        rows.append(_summary(entity, include_lineage=False))
    rows = _dedupe_summaries(rows, limit)
    if len(rows) == 1:
        entity = _safe_entity(rows[0].get("iri"))
        if entity:
            return _resolve_from_entity(entity, include_lineage=include_lineage,
                                        max_records=limit, query=raw)
    return {
        "status": "ambiguous" if rows else "not_found",
        "query": raw,
        "resolved": bool(rows),
        "current": None,
        "obsolete": None,
        "replacements": [],
        "candidates": rows,
        "notes": ["ICTV ontology release and evidence are returned by the EBI OLS service."],
    }


def history(query: str, *, max_records: int = 50) -> Dict[str, Any]:
    raw = str(query or "").strip()
    if not raw:
        raise ToolError("invalid_arguments", "query must not be empty")
    limit = max(1, min(200, int(max_records or 50)))

    ictv_ids: List[str] = []
    labels: List[str] = []
    m = re.search(r"(ICTV\d{4,})", raw, flags=re.IGNORECASE)
    if m:
        ictv_ids.append(m.group(1).upper())
    if not ictv_ids and not re.match(r"^https?://ictv\.global/id/", raw, flags=re.IGNORECASE):
        labels.append(raw)

    # use resolution to discover the current/obsolete ICTV ID(s)
    try:
        resolved = resolve_taxon(raw, include_lineage=False, max_records=3)
    except ToolError:
        resolved = None
    if isinstance(resolved, dict):
        for key in ("current", "obsolete"):
            row = resolved.get(key)
            if isinstance(row, dict) and row.get("ictv_id") and row["ictv_id"] not in ictv_ids:
                ictv_ids.append(str(row["ictv_id"]))
        for row in resolved.get("replacements") or []:
            if isinstance(row, dict) and row.get("ictv_id") and row["ictv_id"] not in ictv_ids:
                ictv_ids.append(str(row["ictv_id"]))

    elements: List[Dict[str, Any]] = []
    for ictv_id in ictv_ids:
        found, _total = _search("classes", search=ictv_id, searchFields="shortForm",
                                exactMatch="true", includeObsoleteEntities="true", size=100)
        elements.extend(found)
    for label in labels:
        for field in ("label", "synonym"):
            found, _total = _search("classes", search=label, searchFields=field,
                                    exactMatch="true", includeObsoleteEntities="true", size=100)
            elements.extend(found)

    rows: List[Dict[str, Any]] = []
    seen = set()
    for element in elements:
        iri = str(element.get("iri") or "")
        if not iri or iri in seen:
            continue
        seen.add(iri)
        msl = _text(element.get("http://www.w3.org/2002/07/owl#versionInfo")) or _msl_from_iri(iri)
        rows.append({
            "msl": msl or None,
            "label": _text(element.get("label")),
            "ictv_id": _text(element.get("http://purl.org/dc/terms/identifier")) or _text(element.get("curie")) or None,
            "is_obsolete": bool(element.get("isObsolete")),
            "replaced_by": _replaced_by_iris(element)[:3],
            "iri": iri,
            "ols_url": _ols_url(iri),
            "_order": _msl_number(msl),
        })
    rows.sort(key=lambda row: (row["_order"], row["label"]))
    trimmed = [{k: v for k, v in row.items() if k != "_order"} for row in rows[-limit:]]
    return {
        "query": raw,
        "ictv_ids": ictv_ids,
        "total_versions": len(rows),
        "returned": len(trimmed),
        "history": trimmed,
        "notes": ["History is derived from ICTV Ontology MSL release archives in EBI OLS; "
                  "is_obsolete=true marks terms superseded by a later release."],
    }


def _resolve_handler(args: Dict[str, Any], _ctx: Any) -> Dict[str, Any]:
    return resolve_taxon(str(args.get("query") or ""),
                         include_lineage=bool(args.get("include_lineage", True)),
                         max_records=int(args.get("max_records", 3) or 3))


def _history_handler(args: Dict[str, Any], _ctx: Any) -> Dict[str, Any]:
    return history(str(args.get("query") or ""), max_records=int(args.get("max_records", 50) or 50))


def register_ictv_ontology(registry: Any) -> None:
    text = {"type": "string", "minLength": 1, "maxLength": 200}
    registry.register(Tool(
        name="ictv_ontology_resolve",
        title="Resolve virus taxon in the ICTV Ontology",
        description=(
            "Resolve a virus name, abbreviation/synonym (e.g. TYLCV), ICTV ID, VMR ID or "
            "ICTV IRI to the current ICTV taxon via the EVORA/ICTV Ontology (EBI OLS4). "
            "Returns current label, ICTV ID, MSL release, rank, lineage, synonyms/previous "
            "names and obsolete-to-current replacement chains. External public API; send "
            "public names or identifiers only."
        ),
        input_schema={
            "type": "object",
            "properties": {
                "query": dict(text),
                "include_lineage": {"type": "boolean", "default": True,
                                    "description": "Include ancestor lineage labels and ranks."},
                "max_records": {"type": "integer", "minimum": 1, "maximum": 10, "default": 3},
            },
            "required": ["query"], "additionalProperties": False,
        },
        handler=_resolve_handler,
        read_only=True, idempotent=True, destructive=False, open_world=True,
        cost_class="network",
        egress="EBI OLS4 ICTV Ontology API (external HTTPS)",
        help_url="/help/mcp.html#tools",
        output_policy="exact",
    ))
    registry.register(Tool(
        name="ictv_ontology_history",
        title="ICTV Ontology taxon release history",
        description=(
            "List the MSL release versions recorded for a virus taxon in the EVORA/ICTV "
            "Ontology (EBI OLS4): names, ICTV IDs, obsolete flags, replacement links and "
            "IRIs across ICTV releases. Use for taxonomy changes and historical names. "
            "External public API; send public names or identifiers only."
        ),
        input_schema={
            "type": "object",
            "properties": {
                "query": dict(text),
                "max_records": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50},
            },
            "required": ["query"], "additionalProperties": False,
        },
        handler=_history_handler,
        read_only=True, idempotent=True, destructive=False, open_world=True,
        cost_class="network",
        egress="EBI OLS4 ICTV Ontology API (external HTTPS)",
        help_url="/help/mcp.html#tools",
        output_policy="exact",
    ))


__all__ = [
    "clear_cache", "history", "register_ictv_ontology", "resolve_taxon",
]
