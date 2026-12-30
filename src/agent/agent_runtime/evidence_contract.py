# -*- coding: utf-8 -*-
"""Unified claim / source_manifest / evidence_card contract for PVDP.

The same envelope is used for virus profiles, normalized host relations,
literature evidence and API observations. It is intentionally independent of
any single corpus (and never imports miRNA QA content).
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional

SOURCE_MANIFEST_SCHEMA = "pvdb-source-manifest/1"
CLAIM_SCHEMA = "pvdb-claim/1"
EVIDENCE_CARD_SCHEMA = "pvdb-evidence-card/1"
CARD_INDEX_SCHEMA = "pvdb-evidence-card-index/1"

ALLOWED_EVIDENCE_TIERS = {"observed", "derived", "cached", "curated"}
ALLOWED_SUPPORT_STATUS = {"supported", "partial", "unverified", "conflicted"}
ALLOWED_CONFLICT_STATUS = {"none", "unresolved", "reconciled"}
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


def _clean(value: Any, limit: int = 0) -> str:
    text = " ".join(str(value if value is not None else "").split())
    return text[:limit] if limit else text


def sha256_text(text: str) -> str:
    return hashlib.sha256(str(text).encode("utf-8")).hexdigest()


def sha256_json(value: Any) -> str:
    payload = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256_text(payload)


def stable_id(prefix: str, *parts: Any) -> str:
    raw = "|".join([str(p if p is not None else "") for p in parts])
    return "%s_%s" % (prefix, hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24])


def make_source_entry(*, source_id: str, path: str, sha256: str, bytes_: Optional[int] = None,
                      snapshot_version: str = "", upstream: str = "",
                      license_status: str = "", rights_note: str = "",
                      generated_at: str = "") -> Dict[str, Any]:
    entry = {
        "source_id": str(source_id),
        "path": str(path),
        "sha256": str(sha256),
        "bytes": bytes_,
        "snapshot_version": str(snapshot_version or ""),
        "upstream": str(upstream or ""),
        "license_status": str(license_status or ""),
        "rights_note": str(rights_note or ""),
        "generated_at": str(generated_at or ""),
    }
    if not entry["source_id"] or not entry["path"]:
        raise ValueError("source_id and path are required")
    if not _SHA256_RE.match(entry["sha256"]):
        raise ValueError("source sha256 must be 64 lowercase hex chars")
    return entry


def make_claim(*, subject: str, predicate: str, value: Any, statement: str,
               claim_id: str = "", entity_links: Optional[Iterable[Dict[str, Any]]] = None,
               scope: Optional[Dict[str, Any]] = None, unit: str = "",
               attributes: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    statement_text = _clean(statement)
    if not subject or not predicate or not statement_text:
        raise ValueError("claim subject, predicate and statement are required")
    return {
        "schema": CLAIM_SCHEMA,
        "claim_id": claim_id or stable_id("clm", subject, predicate, statement_text),
        "subject": str(subject),
        "predicate": str(predicate),
        "value": value,
        "statement": statement_text,
        "entity_links": [dict(x) for x in (entity_links or []) if isinstance(x, dict)],
        "scope": dict(scope or {}),
        "unit": str(unit or ""),
        "attributes": dict(attributes or {}),
    }


def make_evidence_card(*, claim: Dict[str, Any], source_entry: Dict[str, Any],
                       evidence_tier: str, support_status: str,
                       source_locator: str, quote: str = "",
                       provenance: Optional[Dict[str, Any]] = None,
                       freshness: Optional[Dict[str, Any]] = None,
                       review_status: str = "", conflict_status: str = "none",
                       caveats: Optional[Iterable[str]] = None,
                       normalized_publication_id: str = "",
                       card_id: str = "") -> Dict[str, Any]:
    claim_id = str(claim.get("claim_id") or "")
    source_id = str(source_entry.get("source_id") or "")
    if not claim_id or not source_id:
        raise ValueError("claim_id and source_entry.source_id are required")
    cid = card_id or stable_id("evc", claim_id, source_id, source_locator, quote[:180])
    card = {
        "schema": EVIDENCE_CARD_SCHEMA,
        "card_id": cid,
        "claim_id": claim_id,
        "normalized_publication_id": str(normalized_publication_id or ""),
        "claim": dict(claim),
        "source_manifest": {
            "manifest_id": source_id,
            "path": str(source_entry.get("path") or ""),
            "sha256": str(source_entry.get("sha256") or ""),
            "bytes": source_entry.get("bytes"),
            "snapshot_version": str(source_entry.get("snapshot_version") or ""),
            "upstream": str(source_entry.get("upstream") or ""),
            "license_status": str(source_entry.get("license_status") or ""),
            "rights_note": str(source_entry.get("rights_note") or ""),
            "locator": str(source_locator),
        },
        "evidence_card": {
            "evidence_tier": str(evidence_tier),
            "support_status": str(support_status),
            "quote": _clean(quote, 1800),
            "source_locator": str(source_locator),
            "provenance": dict(provenance or {}),
            "freshness": dict(freshness or {}),
            "review_status": str(review_status or ""),
            "conflict_status": str(conflict_status or "none"),
            "caveats": [_clean(x, 500) for x in (caveats or []) if _clean(x)][:8],
        },
    }
    validate_evidence_card(card)
    return card


def validate_evidence_card(card: Dict[str, Any]) -> bool:
    if not isinstance(card, dict) or card.get("schema") != EVIDENCE_CARD_SCHEMA:
        raise ValueError("invalid evidence card schema")
    for key in ("card_id", "claim_id", "claim", "source_manifest", "evidence_card"):
        if not card.get(key):
            raise ValueError("missing evidence card field: %s" % key)
    claim = card["claim"]
    if claim.get("schema") != CLAIM_SCHEMA:
        raise ValueError("invalid claim schema")
    if not claim.get("claim_id") or not claim.get("subject") or not claim.get("predicate"):
        raise ValueError("claim missing subject/predicate/claim_id")
    if not claim.get("statement"):
        raise ValueError("claim statement is empty")
    source = card["source_manifest"]
    if not source.get("manifest_id") or not source.get("path"):
        raise ValueError("source manifest reference incomplete")
    if not _SHA256_RE.match(str(source.get("sha256") or "")):
        raise ValueError("source manifest sha256 invalid")
    ec = card["evidence_card"]
    if ec.get("evidence_tier") not in ALLOWED_EVIDENCE_TIERS:
        raise ValueError("invalid evidence tier: %s" % ec.get("evidence_tier"))
    if ec.get("support_status") not in ALLOWED_SUPPORT_STATUS:
        raise ValueError("invalid support status: %s" % ec.get("support_status"))
    if ec.get("conflict_status") not in ALLOWED_CONFLICT_STATUS:
        raise ValueError("invalid conflict status: %s" % ec.get("conflict_status"))
    if not ec.get("source_locator"):
        raise ValueError("evidence card locator is required")
    return True


def api_result_evidence_card(result: Any, *, endpoint: str, params: Optional[Dict[str, Any]] = None,
                             observed_at: str = "", dataset_version: str = "",
                             normalized_publication_id: str = "",
                             source_id: str = "api_live_result",
                             predicate: str = "api_query_result") -> Dict[str, Any]:
    """Wrap one live API/tool result in the same evidence-card envelope.

    This helper does not perform network access. Callers pass the actual JSON
    result and its endpoint/query metadata at observation time.
    """
    endpoint_text = _clean(endpoint)
    if not endpoint_text:
        raise ValueError("endpoint is required")
    params = dict(params or {})
    payload_sha = sha256_json(result)
    meta: Dict[str, Any] = {}
    if isinstance(result, dict):
        if isinstance(result.get("meta"), dict):
            meta.update(result["meta"])
        inner = result.get("data")
        if isinstance(inner, dict):
            if isinstance(inner.get("meta"), dict):
                merged = dict(inner["meta"])
                merged.update(meta)
                meta = merged
            for key in ("dataset_version", "data_version", "snapshot_version",
                        "result_fingerprint", "total", "dataset_id", "query_contract"):
                if key not in meta and key in inner:
                    meta[key] = inner[key]
        prov = result.get("provenance")
        if isinstance(prov, dict):
            snap = prov.get("snapshot")
            if isinstance(snap, dict) and snap.get("checked_on"):
                meta.setdefault("snapshot_version", str(snap.get("checked_on")))
            if prov.get("source"):
                meta.setdefault("dataset_id", str(prov.get("source")))
    data = result.get("data") if isinstance(result, dict) else result
    if isinstance(data, list):
        returned_rows = len(data)
    elif isinstance(data, dict):
        if isinstance(data.get("data"), list):
            returned_rows = len(data["data"])
        elif isinstance(data.get("data"), dict) and isinstance(data["data"].get("rows"), list):
            returned_rows = len(data["data"]["rows"])
        else:
            returned_rows = 1
    else:
        returned_rows = 1 if data is not None and data != "" else 0
    fallback_version = ""
    if isinstance(result, dict):
        fallback_version = str(
            result.get("dataset_version") or result.get("data_version")
            or result.get("snapshot_version") or "")
    version = str(dataset_version or meta.get("dataset_version")
                  or meta.get("data_version") or fallback_version or "")
    snapshot_version = str(meta.get("snapshot_version") or version or "")
    fingerprint = str(meta.get("result_fingerprint") or "")
    dataset_id = str(meta.get("dataset_id") or endpoint_text)
    total = meta.get("total")
    if total is None and isinstance(data, dict):
        total = data.get("total")
    if total is None and isinstance(result, dict):
        total = result.get("total")
    params_text = json.dumps(params, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    locator = "endpoint=%s;params=%s;result_sha256=%s" % (endpoint_text, params_text, payload_sha)
    subject = dataset_id
    statement = "API %s returned %d observed row(s)%s." % (
        endpoint_text, returned_rows,
        (" at dataset version %s" % version) if version else "")
    claim = make_claim(
        subject=subject,
        predicate=predicate,
        value={
            "endpoint": endpoint_text,
            "params": params,
            "total": total,
            "returned_rows": returned_rows,
            "dataset_version": version,
            "result_fingerprint": fingerprint,
        },
        statement=statement,
        entity_links=[{"type": "api_dataset", "id": dataset_id}],
        scope={"params": params},
        attributes={"query_contract": meta.get("query_contract") or {}},
    )
    entry = make_source_entry(
        source_id=source_id,
        path=endpoint_text,
        sha256=payload_sha,
        bytes_=len(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8")),
        snapshot_version=snapshot_version,
        upstream=endpoint_text,
        license_status="live_observed_result",
        generated_at=observed_at,
    )
    return make_evidence_card(
        claim=claim,
        source_entry=entry,
        evidence_tier="observed",
        support_status="supported" if returned_rows > 0 else "partial",
        source_locator=locator,
        quote="",
        provenance={
            "endpoint": endpoint_text,
            "params": params,
            "dataset_version": version,
            "snapshot_version": snapshot_version,
            "result_fingerprint": fingerprint,
            "result_sha256": payload_sha,
            "observed_at": observed_at,
        },
        freshness={"observed_at": observed_at, "snapshot_version": snapshot_version},
        review_status="machine_observed",
        normalized_publication_id=normalized_publication_id,
        caveats=[
            "Observed API result at query time; re-run with the dataset version and fingerprint to reproduce.",
        ],
    )


_NON_EVIDENCE_TOOLS = frozenset({
    "todo_write", "compact", "tool_search", "load_skill", "list_skills",
    "ask_user", "request_confirmation",
})


def is_evidence_tool(tool_name: str) -> bool:
    return bool(str(tool_name or "").strip()) and str(tool_name) not in _NON_EVIDENCE_TOOLS


def tool_result_evidence_card(tool_name: str, tool_args: Optional[Dict[str, Any]],
                              result: Any, *, is_error: bool = False,
                              error_code: str = "", observed_at: str = "",
                              dataset_version: str = "", cached: bool = False,
                              source_id: str = "agent_tool_result") -> Optional[Dict[str, Any]]:
    """Wrap one live Agent tool observation in the evidence-card envelope.

    Failed or empty observations are still recorded for audit, but are never
    labelled ``supported``.
    """
    if not is_evidence_tool(tool_name):
        return None
    observed_at = observed_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    card = api_result_evidence_card(
        result,
        endpoint="tool:" + str(tool_name),
        params=dict(tool_args or {}) if isinstance(tool_args, dict) else {},
        observed_at=observed_at,
        dataset_version=dataset_version,
        source_id=source_id,
        predicate="agent_tool_result",
    )
    ec = card["evidence_card"]
    empty = result is None or result == "" or result == {} or result == []
    if is_error:
        ec["support_status"] = "unverified"
        ec["review_status"] = "tool_error"
        ec["caveats"] = list(ec.get("caveats") or []) + [
            "Tool call failed%s; its payload must not be cited as supported evidence."
            % ((" (" + str(error_code) + ")") if error_code else "")
        ]
    elif empty:
        ec["support_status"] = "partial"
        ec["review_status"] = "empty_result"
        ec["caveats"] = list(ec.get("caveats") or []) + [
            "Tool returned no observed payload."
        ]
    if cached:
        ec["evidence_tier"] = "cached"
    card["claim"]["attributes"] = dict(card["claim"].get("attributes") or {})
    card["claim"]["attributes"].update({
        "tool": str(tool_name),
        "is_error": bool(is_error),
        "error_code": str(error_code or ""),
        "cached": bool(cached),
    })
    validate_evidence_card(card)
    return card


def link_claims_to_evidence_cards(claims: Iterable[Dict[str, Any]],
                                  steps: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
    """Attach evidence-card ids to claim-level audit rows.

    Claim ``evidence_ids`` reference ``obs:<n>:<tool>`` entries produced by
    ``claims.py``.  Steps carrying an evidence card record their
    ``observation_ref`` so claims can be traced to the card generated from the
    exact tool observation they relied on.
    """
    ref_to_card: Dict[str, str] = {}
    for step in steps or []:
        if not isinstance(step, dict):
            continue
        card = step.get("evidence_card")
        if not isinstance(card, dict):
            continue
        card_id = str(card.get("card_id") or "")
        ref = str(step.get("observation_ref") or "")
        if card_id and ref:
            ref_to_card[ref] = card_id
        tool = str(step.get("tool") or "")
        if card_id and tool and step.get("observation_index") is not None:
            ref_to_card["obs:%s:%s" % (step.get("observation_index"), tool)] = card_id
    linked_claims = 0
    unlinked_observed_claims: List[str] = []
    for claim in claims or []:
        if not isinstance(claim, dict):
            continue
        card_ids: List[str] = []
        for eid in claim.get("evidence_ids") or []:
            text = str(eid or "")
            candidates = [text]
            parts = text.split(":")
            if len(parts) >= 3:
                candidates.append(":".join(parts[:3]))
            for key in candidates:
                cid = ref_to_card.get(key)
                if cid and cid not in card_ids:
                    card_ids.append(cid)
        claim["evidence_card_ids"] = card_ids
        claim["evidence_card_support"] = bool(card_ids)
        if card_ids:
            linked_claims += 1
        elif claim.get("evidence_kind") == "observed_dataset":
            unlinked_observed_claims.append(str(claim.get("id") or ""))
    return {
        "claims_total": len([c for c in (claims or []) if isinstance(c, dict)]),
        "claims_with_evidence_cards": linked_claims,
        "observed_claims_without_card": unlinked_observed_claims[:20],
    }


def summarize_evidence_cards(cards: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
    """Validate cards produced in one turn and summarise support status."""
    valid = 0
    invalid: List[Dict[str, str]] = []
    by_status: Dict[str, int] = {}
    by_tool: Dict[str, int] = {}
    ids: List[str] = []
    for card in cards or []:
        try:
            validate_evidence_card(card)
        except Exception as exc:  # pragma: no cover - defensive
            invalid.append({"card_id": str((card or {}).get("card_id") or ""),
                            "error": str(exc)})
            continue
        valid += 1
        status = str((card.get("evidence_card") or {}).get("support_status") or "")
        by_status[status] = by_status.get(status, 0) + 1
        attrs = (card.get("claim") or {}).get("attributes") or {}
        tool = str(attrs.get("tool") or "")
        if tool:
            by_tool[tool] = by_tool.get(tool, 0) + 1
        ids.append(str(card.get("card_id") or ""))
    return {
        "cards_total": len(ids) + len(invalid),
        "cards_valid": valid,
        "invalid_cards": invalid[:10],
        "by_support_status": by_status,
        "by_tool": by_tool,
        "card_ids": ids[:80],
    }
