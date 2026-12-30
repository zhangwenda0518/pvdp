# -*- coding: utf-8 -*-
"""Canonical Query Recipe, Result Object and explicit FULL/REF scope metadata.

The API gateway, Agent tools, MCP envelopes and project artifacts all share
these shapes so a query can be saved, replayed, compared and audited without
reconstructing its semantics from free-form text.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

QUERY_CONTRACT = "pvdp-query-contract/1"
QUERY_RECIPE_SCHEMA = "pvdp-query-recipe/1"
RESULT_OBJECT_SCHEMA = "pvdp-result-object/1"
DATA_SCOPE_SCHEMA = "pvdp-data-scope/1"
SCOPE_VERSION = "2026-12-29.1"

_SCOPE_DESCRIPTIONS = {
    "full": ("FULL data domain: the complete curated reference collection; "
             "not a REF-only representative subset."),
    "ref": ("REF data domain: the curated reference/representative subset "
            "used for lightweight lookups; not the complete FULL collection."),
    "not_applicable": ("Single fixed data domain; FULL/REF scope selection is "
                       "not applicable to this dataset."),
    "document": ("Generated read-only document; FULL/REF tabular scope does "
                 "not apply."),
}


def canonical_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)


def fingerprint(value: Any, length: int = 24) -> str:
    return hashlib.sha256(canonical_json(value).encode("utf-8", "replace")).hexdigest()[:length]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def scope_metadata(scope: Any) -> Dict[str, Any]:
    """Return the explicit FULL/REF scope fields for a dataset or response."""
    value = str(scope or "not_applicable").strip().lower()
    if value not in _SCOPE_DESCRIPTIONS:
        value = "not_applicable"
    supports = [value] if value in ("full", "ref") else []
    return {
        "supports_scope": supports,
        "default_scope": value,
        "scope_description": _SCOPE_DESCRIPTIONS[value],
        "scope_version": SCOPE_VERSION,
    }


def _normalise_fields(fields: Any) -> Optional[List[str]]:
    if fields in (None, ""):
        return None
    if isinstance(fields, (list, tuple)):
        items = [str(f).strip() for f in fields if str(f).strip()]
    else:
        items = [f.strip() for f in str(fields).split(",") if f.strip()]
    return items or None


def _normalise_keys(keys: Any) -> List[str]:
    if keys in (None, ""):
        return []
    if isinstance(keys, (list, tuple)):
        return [str(k).strip() for k in keys if str(k).strip()]
    return [str(k).strip() for k in str(keys).split(",") if str(k).strip()]


def build_query_recipe(
    *,
    dataset_id: str,
    data_scope: str,
    filters: Optional[Dict[str, Any]] = None,
    q: Optional[str] = None,
    match_rule: str = "exact",
    selection: str = "page",
    selected_keys: Any = None,
    fields: Any = None,
    sort: Optional[str] = None,
    order: str = "asc",
    group_by: Optional[List[str]] = None,
    limit: Optional[int] = None,
    dataset_version: Optional[str] = None,
    collection_fingerprint: str = "",
) -> Dict[str, Any]:
    """Build a reproducible pvdp-query-recipe/1 object."""
    clean_filters: Dict[str, Any] = {}
    for key in sorted((filters or {}), key=lambda k: str(k)):
        value = (filters or {})[key]
        if value is None:
            continue
        clean_filters[str(key)] = value
    recipe: Dict[str, Any] = {
        "schema_version": QUERY_RECIPE_SCHEMA,
        "dataset_id": str(dataset_id or ""),
        "data_scope": str(data_scope or "not_applicable"),
        "filters": clean_filters,
        "match_rule": str(match_rule or "exact"),
        "selection": str(selection or "page"),
        "selected_keys": _normalise_keys(selected_keys),
        "fields": _normalise_fields(fields),
        "sort": (
            {"field": str(sort), "order": "desc" if str(order).lower() == "desc" else "asc"}
            if sort else None
        ),
        "dataset_version": dataset_version,
        "collection_fingerprint": str(collection_fingerprint or ""),
    }
    if q not in (None, ""):
        recipe["q"] = str(q)
    if group_by:
        recipe["group_by"] = [str(g) for g in group_by if str(g).strip()]
    if limit is not None:
        recipe["limit"] = int(limit)
    recipe["query_recipe_id"] = "qr_" + fingerprint(
        {k: v for k, v in recipe.items() if k != "query_recipe_id"}, 24)
    return recipe


def build_result_object(
    *,
    query_recipe: Dict[str, Any],
    dataset_version: Optional[str],
    collection_fingerprint: str,
    result_fingerprint: str,
    total_matched: int,
    returned_rows: int,
    truncated: Optional[bool] = None,
    provenance: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Build a reproducible pvdp-result-object/1 wrapper around a query result."""
    if truncated is None:
        truncated = int(returned_rows) < int(total_matched)
    result_id = "res_" + fingerprint({
        "query_recipe_id": query_recipe.get("query_recipe_id"),
        "result_fingerprint": result_fingerprint,
    }, 24)
    return {
        "schema_version": RESULT_OBJECT_SCHEMA,
        "result_id": result_id,
        "query_recipe": query_recipe,
        "dataset_version": dataset_version,
        "collection_fingerprint": str(collection_fingerprint or ""),
        "result_fingerprint": str(result_fingerprint or ""),
        "total_matched": int(total_matched or 0),
        "returned_rows": int(returned_rows or 0),
        "truncated": bool(truncated),
        "provenance": dict(provenance or {}),
    }


def attach_result_contract(
    meta: Dict[str, Any],
    *,
    query_recipe: Dict[str, Any],
    result_fingerprint: str,
    provenance: Optional[Dict[str, Any]] = None,
    truncated: Optional[bool] = None,
) -> Dict[str, Any]:
    """Attach recipe/result objects to an API meta dict in place and return it."""
    total = meta.get("total_matched")
    returned = meta.get("returned_rows")
    result = build_result_object(
        query_recipe=query_recipe,
        dataset_version=meta.get("dataset_version"),
        collection_fingerprint=str(meta.get("collection_fingerprint") or ""),
        result_fingerprint=result_fingerprint,
        total_matched=int(total or 0),
        returned_rows=int(returned or 0),
        truncated=truncated,
        provenance=provenance,
    )
    meta.update(scope_metadata(meta.get("data_scope")))
    meta["query_recipe"] = query_recipe
    meta["result"] = result
    meta["result_id"] = result["result_id"]
    meta["truncated"] = result["truncated"]
    return meta
