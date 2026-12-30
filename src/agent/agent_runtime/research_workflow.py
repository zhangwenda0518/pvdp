# -*- coding: utf-8 -*-
"""Multi-perspective scientific research workflow for the PVDP Agent.

The workflow maps one research question onto several explicit scientific
perspectives (taxonomy/evolution, hosts/vectors, molecular structures,
diagnostics/primers, literature evidence, data quality/gaps), runs each
perspective through a read-only role subagent, and returns a structured
evidence matrix plus a deterministic cross-perspective synthesis.
"""
from __future__ import annotations

import time
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Dict, List, Optional

from .envelope import ToolError

PERSPECTIVES: Dict[str, Dict[str, str]] = {
    "taxonomy_evolution": {
        "title_en": "Taxonomy & evolution",
        "title_zh": "分类与进化",
        "role": "sequence_analysis",
        "focus": (
            "Establish taxonomy (family/genus/species), genome type and any "
            "phylogenetic, recombination or molecular-evolution evidence; state "
            "taxonomic rank and data source explicitly."
        ),
    },
    "hosts_vectors": {
        "title_en": "Hosts, vectors & ecology",
        "title_zh": "宿主、媒介与生态",
        "role": "data_analysis",
        "focus": (
            "Quantify host range, vectors, transmission routes and geographic "
            "distribution using exact dataset counts; state filters, denominators "
            "and whether absence means no record or no biology."
        ),
    },
    "molecular_structures": {
        "title_en": "Genome, proteins & structures",
        "title_zh": "基因组、蛋白与结构",
        "role": "sequence_analysis",
        "focus": (
            "Summarize genome organization, protein function, available sequence/"
            "structure records (PDB, AlphaFold, RVPSD) and explicitly distinguish "
            "experimental structures from computational predictions."
        ),
    },
    "diagnostics_primers": {
        "title_en": "Diagnostics & primers",
        "title_zh": "检测与引物",
        "role": "sequence_analysis",
        "focus": (
            "Report validated primer sets, detection assays, control measures and "
            "quarantine relevance; distinguish curated primers from predictions "
            "and state target genes/regions and evidence level."
        ),
    },
    "literature_evidence": {
        "title_en": "Literature & curated evidence",
        "title_zh": "文献与策展证据",
        "role": "literature_review",
        "focus": (
            "Synthesize the strongest literature and curated evidence, quote "
            "traceable citations with DOI/PMID where available, separate "
            "association from experiment, and flag contradictions or evidence gaps."
        ),
    },
    "data_quality_gaps": {
        "title_en": "Data quality & open gaps",
        "title_zh": "数据质量与缺口",
        "role": "data_analysis",
        "focus": (
            "Audit what the PVDP databases do and do not cover for this question: "
            "missing records, denominators, stale/conflicting values, empty joins "
            "and limitations that should temper the conclusion."
        ),
    },
}

DEFAULT_PERSPECTIVES = tuple(PERSPECTIVES)


def build_perspective_question(question: str, perspective_id: str) -> str:
    meta = PERSPECTIVES.get(str(perspective_id))
    if meta is None:
        raise ToolError("invalid_arguments", "unknown perspective %r" % perspective_id)
    return (
        "%s\n\nScientific perspective: %s (%s).\nFocus: %s\n"
        "Answer from this perspective only, cite returned evidence identifiers, "
        "state material limitations, and answer in the same language as the question."
        % (str(question or "").strip(), meta["title_en"], meta["title_zh"], meta["focus"])
    )


def _citation_key(item: Dict[str, Any]) -> str:
    for key in ("doi", "pmid", "url"):
        value = str(item.get(key) or "").strip().lower()
        if value:
            return key + ":" + value
    return "title:" + str(item.get("title") or item.get("source") or "").strip().lower()


def _synthesize(question: str, entries: List[Dict[str, Any]],
                errors: List[Dict[str, Any]]) -> Dict[str, Any]:
    citation_counts: Dict[str, int] = {}
    citations_by_key: Dict[str, Dict[str, Any]] = {}
    for entry in entries:
        for cite in entry.get("citations") or []:
            if not isinstance(cite, dict):
                continue
            key = _citation_key(cite)
            if not key or key == "title:":
                continue
            citation_counts[key] = citation_counts.get(key, 0) + 1
            if key not in citations_by_key:
                item = dict(cite)
                item.setdefault("perspective", entry["id"])
                citations_by_key[key] = item
    shared = [citations_by_key[k] for k in sorted(citation_counts, key=lambda k: (-citation_counts[k], k))
              if citation_counts[k] >= 2]
    unique = [citations_by_key[k] for k in sorted(citations_by_key)
              if citation_counts[k] == 1]
    answered = [e for e in entries if str(e.get("answer") or "").strip()]
    failed = [e["id"] for e in entries if e.get("verification_status") == "failed"]
    warnings = [e["id"] for e in entries if e.get("verification_status") == "warning"]
    gaps: List[Dict[str, Any]] = []
    for entry in entries:
        if not str(entry.get("answer") or "").strip():
            gaps.append({"perspective": entry["id"], "reason": "empty answer"})
        elif entry.get("verification_status") == "failed":
            gaps.append({"perspective": entry["id"], "reason": "verification failed"})
    for err in errors:
        gaps.append({"perspective": err.get("perspective") or err.get("role") or "unknown",
                     "reason": str(err.get("error") or "subagent error")[:200]})
    if failed:
        status = "failed"
    elif warnings:
        status = "warning"
    elif any(e.get("verification_status") == "passed" for e in entries):
        status = "passed"
    else:
        status = "not_applicable"
    lines = ["Multi-perspective research synthesis for: %s" % question]
    for entry in entries:
        preview = str(entry.get("answer") or "").strip().replace("\n", " ")
        if len(preview) > 420:
            preview = preview[:420] + "…"
        lines.append("- %s [%s]: %s" % (
            entry.get("title_en"), entry.get("id"), preview or "no evidence returned"))
    lines.append("Shared citations (>=2 perspectives): %d; unique citations: %d; gaps: %d." % (
        len(shared), len(unique), len(gaps)))
    return {
        "summary_markdown": "\n".join(lines),
        "perspectives_answered": len(answered),
        "perspectives_total": len(entries),
        "evidence_coverage": round(len(answered) / float(len(entries)), 4) if entries else 0.0,
        "shared_citations": shared[:40],
        "unique_citations": unique[:40],
        "verification_status": status,
        "gaps": gaps[:20],
    }


def run_multi_perspective_research(question: str, *, llm: Any, registry: Any,
                                   perspectives: Optional[List[str]] = None,
                                   allowed_tools: Optional[List[str]] = None,
                                   max_steps: int = 6, timeout: float = 90.0,
                                   deadline: Optional[float] = None,
                                   cancel_event: Optional[Any] = None,
                                   token_id: str = "",
                                   snapshot: Optional[str] = None) -> Dict[str, Any]:
    """Run explicit scientific perspectives in parallel and synthesize them."""
    from .subagent import run_role_subagent

    query = str(question or "").strip()
    if not query:
        raise ToolError("invalid_arguments", "query is required")
    requested: List[str] = []
    for pid in (perspectives or DEFAULT_PERSPECTIVES):
        key = str(pid or "").strip()
        if not key:
            continue
        if key not in PERSPECTIVES:
            raise ToolError("invalid_arguments", "unknown perspective %r" % key)
        if key not in requested:
            requested.append(key)
    if not requested:
        raise ToolError("invalid_arguments", "at least one perspective is required")

    started = time.time()
    results: Dict[str, Dict[str, Any]] = {}
    errors: Dict[str, Dict[str, Any]] = {}

    def _worker(pid: str):
        meta = PERSPECTIVES[pid]
        prompt = build_perspective_question(query, pid)
        res = run_role_subagent(
            meta["role"], prompt, llm=llm, registry=registry,
            allowed_tools=allowed_tools, max_steps=max_steps, timeout=timeout,
            deadline=deadline, cancel_event=cancel_event,
            token_id=token_id or ("perspective-" + pid), snapshot=snapshot)
        return pid, res

    with ThreadPoolExecutor(max_workers=max(1, min(6, len(requested)))) as pool:
        futures = {pool.submit(_worker, pid): pid for pid in requested}
        for fut in as_completed(futures):
            pid = futures[fut]
            try:
                _, res = fut.result()
                results[pid] = res
            except Exception as exc:  # noqa: BLE001
                errors[pid] = {"error": str(exc)[:300], "type": type(exc).__name__}

    entries: List[Dict[str, Any]] = []
    citations: List[Dict[str, Any]] = []
    seen_cites = set()
    for pid in requested:
        meta = PERSPECTIVES[pid]
        res = results.get(pid)
        if not isinstance(res, dict):
            entry = {
                "id": pid, "title_en": meta["title_en"], "title_zh": meta["title_zh"],
                "role": meta["role"], "focus": meta["focus"], "answer": "",
                "answer_status": "unverified", "verification_status": "failed",
                "verification": {}, "citations": [], "steps": [],
                "trace_id": "", "error": (errors.get(pid) or {}).get("error", ""),
            }
            entries.append(entry)
            continue
        verification = res.get("verification") or {}
        entry = {
            "id": pid,
            "title_en": meta["title_en"],
            "title_zh": meta["title_zh"],
            "role": meta["role"],
            "focus": meta["focus"],
            "answer": str(res.get("answer") or ""),
            "answer_status": res.get("answer_status") or "",
            "verification_status": str(verification.get("status") or "not_applicable"),
            "verification": verification,
            "citations": res.get("citations") or [],
            "steps": res.get("steps") or [],
            "trace_id": res.get("trace_id") or "",
        }
        entries.append(entry)
        for cite in entry["citations"]:
            if not isinstance(cite, dict):
                continue
            key = (cite.get("source"), cite.get("title"),
                   cite.get("doi") or cite.get("pmid") or "", cite.get("url"))
            if key in seen_cites:
                continue
            seen_cites.add(key)
            item = dict(cite)
            item.setdefault("perspective", pid)
            citations.append(item)

    error_list = [dict(perspective=pid, **info) for pid, info in errors.items()]
    synthesis = _synthesize(query, entries, error_list)
    return {
        "subagent": "multi_perspective_research",
        "schema": "pvdb-multi-perspective-research/1",
        "question": query,
        "perspectives_run": [e["id"] for e in entries],
        "perspectives": entries,
        "matrix": [
            {"id": e["id"], "title_en": e["title_en"], "role": e["role"],
             "answer_status": e["answer_status"],
             "verification_status": e["verification_status"],
             "citations": len(e["citations"]), "steps": len(e["steps"])}
            for e in entries
        ],
        "synthesis": synthesis,
        "citations": citations[:60],
        "errors": error_list,
        "verification": {"status": synthesis["verification_status"]},
        "answer_status": (
            "verified" if synthesis["verification_status"] == "passed"
            else "warning" if synthesis["verification_status"] == "warning"
            else "unverified"),
        "elapsed_ms": round((time.time() - started) * 1000.0, 1),
        "read_only": True,
    }
