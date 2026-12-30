# -*- coding: utf-8 -*-
"""Deterministic analysis-purpose and tool-coverage planner for the PVDP Agent.

The planner turns an analysis question into an explicit evidence checklist so
the model does not stop after a single overview call when the user asked for a
specific module, comparison or analytical result.  It never executes tools and
never invents data; it only:

* classifies the requested analysis intents (hosts, vectors, primers, ...);
* selects the dedicated PVDP tool(s) that must be consulted;
* injects a compact analysis brief into the system context;
* checks the executed steps and returns a corrective message when a required
  tool was not called before the model tries to finalize.

The module is intentionally small and deterministic so it can be unit-tested
without an LLM or network.
"""
from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Optional

_AGGREGATE_RE = re.compile(
    r"\b(?:how\s+many|count|number\s+of|which\s+viruses|list\s+(?:of\s+)?(?:all\s+)?viruses|"
    r"rank|ranking|distribution|compare|comparison|versus|\bvs\b|difference|differences|"
    r"most\s+common|top\s+\d+|frequency)\b|多少|哪些病毒|数量|比较|对比|差异|分布|排名|统计",
    re.I,
)
_SINGLE_ENTITY_RE = re.compile(
    r"\b(?:tell\s+me\s+about|about|profile|overview|describe|information\s+on|info\s+on|"
    r"what\s+is|what\s+are)\b|介绍|详情|档案|概览|关于",
    re.I,
)
_VIRUS_ENTITY_RE = re.compile(r"\bvirus\b|\bviroid\b|病毒|类病毒", re.I)
_ACRONYM_RE = re.compile(r"\b[A-Z]{2,10}\b")
_FAMILY_TAX_RE = re.compile(
    r"\b(?:family|families|genus|genera|geminiviridae|potyviridae|tospoviridae|"
    r"bromoviridae|virgaviridae|closteroviridae|secoviridae|tombusviridae)\b|科|属",
    re.I,
)
_VISUAL_DASHBOARD_RE = re.compile(
    r"\b(?:dashboard|visuali[sz]e|show\s+(?:me\s+)?(?:a\s+)?(?:map|dashboard|gallery|photos?|images?|"
    r"structures?|tree|network|chart)|display\s+(?:a\s+)?(?:map|dashboard|gallery|photos?|structures?|"
    r"tree|network|chart))\b|展示|显示|可视化|画出来|画一张|画个|做成.{0,8}(?:面板|工作台|看板)|"
    r"联合展示|多面板|同一条回答|一目了然",
    re.I,
)

_MODULE_PATTERNS = {
    "hosts": re.compile(r"\bhosts?\b|host[\s-]*range|宿主|寄主", re.I),
    "vectors": re.compile(r"\bvectors?\b|transmi(?:t|ssion|tted)|whitefly|aphid|thrips|媒介|传毒|传播", re.I),
    "primers": re.compile(r"\bprimers?\b|\bpcr\b|\bqpcr\b|\blamp\b|引物", re.I),
    "structures": re.compile(r"\bstructures?\b|\bpdb\b|protein\s+structure|结构", re.I),
    "photos": re.compile(r"\bphotos?\b|\bimages?\b|症状照片|图片", re.I),
    "symptoms": re.compile(r"\bsymptoms?\b|症状", re.I),
    "diseases": re.compile(r"\bdiseases?\b|病害|疾病", re.I),
    "control": re.compile(r"\bcontrol\b|management|quarantine|防控|防治|检疫", re.I),
    "sequences": re.compile(r"\bsequences?\b|\bfasta\b|\bgenome\b|\baccessions?\b|序列|基因组", re.I),
    "literature": re.compile(r"\bliterature\b|\bpapers?\b|mechanism|review|synthesi|文献|综述|机制", re.I),
    "compounds": re.compile(r"\bcompounds?\b|chemical|metabolite|化合物", re.I),
}

# Recipe per single-entity module.  "any_of" requirements are satisfied by any
# listed tool (optionally constrained to a dataset for dataset_query).
_MODULE_RECIPES: Dict[str, List[Dict[str, Any]]] = {
    "hosts": [
        {"id": "profile", "label": "virus_profile overview", "tools": ["virus_profile"],
         "purpose": "Resolve canonical identity (ICTV species/virus_id) and cross-module counts."},
        {"id": "hosts.range", "label": "Host range dataset", "tools": ["dataset_query"],
         "dataset": "hosts.range",
         "purpose": "Retrieve the dedicated hosts.range row/Host_List; do not rely only on profile counts."},
    ],
    "vectors": [
        {"id": "profile", "label": "virus_profile overview", "tools": ["virus_profile"],
         "purpose": "Resolve canonical identity and module counts."},
        {"id": "vectors.triplets", "label": "Vector transmission triplets", "tools": ["dataset_query"],
         "dataset": "vectors.triplets",
         "purpose": "Retrieve the dedicated vectors.triplets records and transmission evidence."},
    ],
    "primers": [
        {"id": "profile", "label": "virus_profile overview", "tools": ["virus_profile"],
         "purpose": "Resolve canonical identity and primer count context."},
        {"id": "primers", "label": "Primer catalog search", "tools": ["search_primers"],
         "purpose": "Retrieve dedicated primer designs (computational designs, not wet-lab validated)."},
    ],
    "structures": [
        {"id": "structures", "label": "Structure summary", "tools": ["get_structures"],
         "purpose": "One-call structure summary (experimental PDB vs predicted models, coverage)."},
    ],
    "photos": [
        {"id": "profile", "label": "virus_profile overview", "tools": ["virus_profile"],
         "purpose": "Resolve canonical identity and photo count context."},
        {"id": "gallery.photos", "label": "Symptom photo dataset", "tools": ["dataset_query"],
         "dataset": "gallery.photos",
         "purpose": "Retrieve dedicated symptom photo records."},
    ],
    "symptoms": [
        {"id": "profile", "label": "virus_profile overview", "tools": ["virus_profile"],
         "purpose": "Resolve canonical identity and symptom count context."},
        {"id": "symptoms.table", "label": "Symptom table", "tools": ["dataset_query"],
         "dataset": "symptoms.table",
         "purpose": "Retrieve dedicated symptom records."},
    ],
    "diseases": [
        {"id": "profile", "label": "virus_profile overview", "tools": ["virus_profile"],
         "purpose": "Resolve canonical identity."},
        {"id": "diseases", "label": "Disease entity search", "tools": ["search_diseases"],
         "purpose": "Retrieve dedicated PVDB-D disease entities and evidence tiers."},
    ],
    "control": [
        {"id": "profile", "label": "virus_profile overview", "tools": ["virus_profile"],
         "purpose": "Resolve canonical identity."},
        {"id": "control", "label": "Control and detection measures", "tools": ["get_control_measures"],
         "purpose": "Retrieve dedicated PVDB-M control/detection records."},
    ],
    "sequences": [
        {"id": "sequences", "label": "Sequence lookup", "tools": ["dataset_query", "get_sequence"],
         "dataset": "reference.refseqs", "any_of": True,
         "purpose": "Retrieve reference/sequence records or FASTA residues for the requested entity."},
    ],
    "literature": [
        {"id": "literature", "label": "Literature or knowledge retrieval",
         "tools": ["literature_fulltext", "knowledge_query", "knowledge_search", "agentic_retrieval"],
         "any_of": True,
         "purpose": "Retrieve literature/knowledge evidence with citations."},
    ],
    "compounds": [
        {"id": "profile", "label": "virus_profile overview", "tools": ["virus_profile"],
         "purpose": "Resolve canonical identity and compound count context."},
        {"id": "compounds", "label": "Compound associations", "tools": ["dataset_query"],
         "dataset": "chem.compounds",
         "purpose": "Retrieve compound association records."},
    ],
}

_DATA_TOOLS = ("aggregate_dataset", "cohort_report", "dataset_query", "find_viruses_with_structures",
               "global_search", "parallel_research", "get_structures", "search_primers",
               "get_control_measures", "search_diseases", "literature_fulltext",
               "knowledge_search", "knowledge_query", "agentic_retrieval", "virus_profile")


def _available(req: Dict[str, Any], available: Iterable[str]) -> bool:
    names = set(available)
    if req.get("any_of"):
        return any(t in names for t in req.get("tools") or [])
    return all(t in names for t in req.get("tools") or [])


def _dedupe_requirements(reqs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    seen = set()
    for req in reqs:
        key = (req.get("id"), tuple(req.get("tools") or []), req.get("dataset") or "")
        if key in seen:
            continue
        seen.add(key)
        out.append(req)
    return out


FULL_ANALYSIS_MODULES = (
    "hosts", "vectors", "primers", "structures", "photos", "symptoms",
    "diseases", "control", "sequences", "literature",
)


def build_analysis_plan(question: str, available_tools: Iterable[str],
                        mode: str = "auto", page_context: bool = False) -> Dict[str, Any]:
    """Classify the question and build a deterministic evidence checklist.

    mode:
      auto  - detect requested modules / aggregate intents (default)
      quick - no forced extra tools; answer with the lightest useful tool
      full  - single-entity questions cover every major PVDP module
      deep  - handled by the Deep Analysis pipeline (no checklist here)
    page_context:
      the question came from a published virus profile page (/viruspage/...#ai);
      the page AI Summary is a cached narrative, so the plan also requires the
      live profile and at least one literature/knowledge retrieval.
    """
    raw = str(question or "").strip()
    q = raw.lower()
    mode = str(mode or "auto").strip().lower()
    if mode not in ("auto", "quick", "full", "deep"):
        mode = "auto"
    available = [str(x) for x in (available_tools or [])]
    avail_set = set(available)
    if mode in ("quick", "deep"):
        return {
            "applicable": False, "mode": mode, "question": raw,
            "intents": [], "aggregate": False, "single_entity": False,
            "requirements": [], "notes": [],
        }
    aggregate = bool(_AGGREGATE_RE.search(raw))
    single_entity = bool(_SINGLE_ENTITY_RE.search(raw) or _ACRONYM_RE.search(raw) or _VIRUS_ENTITY_RE.search(raw))
    if _FAMILY_TAX_RE.search(raw) and aggregate and not _SINGLE_ENTITY_RE.search(raw):
        single_entity = False
    intents: List[str] = []
    for name, pat in _MODULE_PATTERNS.items():
        if pat.search(raw):
            intents.append(name)
    if mode == "full" and single_entity and not aggregate:
        intents = list(dict.fromkeys(list(intents) + list(FULL_ANALYSIS_MODULES)))

    reqs: List[Dict[str, Any]] = []
    if intents and single_entity and not aggregate:
        for name in intents:
            for req in _MODULE_RECIPES.get(name, []):
                if _available(req, avail_set):
                    reqs.append(dict(req))
    elif aggregate:
        if any(t in avail_set for t in _DATA_TOOLS):
            reqs.append({
                "id": "analysis.data",
                "label": "Dedicated data/analysis tool",
                "tools": [t for t in _DATA_TOOLS if t in avail_set],
                "any_of": True,
                "purpose": "Use an aggregate/cohort/dataset/analysis tool instead of answering from memory or a single overview.",
            })
        if re.search(r"\bcompare|comparison|versus|\bvs\b|difference|比较|对比|差异", raw, re.I):
            entity_like = bool(_ACRONYM_RE.search(raw) or re.search(r"\b(?:virus|viroid|species)\b|病毒", raw, re.I))
            if entity_like and sum(1 for t in ("virus_profile", "dataset_query", "aggregate_dataset",
                                                "cohort_report", "get_structures", "search_primers",
                                                "get_control_measures", "search_diseases") if t in avail_set) >= 2:
                reqs.append({
                    "id": "analysis.compare.min_calls",
                    "label": "Separate evidence for each compared entity",
                    "min_calls": 2,
                    "tools": ["virus_profile", "dataset_query", "aggregate_dataset", "cohort_report",
                              "get_structures", "search_primers", "get_control_measures", "search_diseases"],
                    "purpose": "A comparison must retrieve evidence for both/all compared entities, not one entity only.",
                })
    # Page-context questions (from /viruspage/...#ai): the AI Summary returned
    # by virus_profile is a cached narrative. Always require the live profile,
    # the requested module datasets (even for "how many" questions) and one
    # literature/knowledge source so the answer is page-first but evidence-backed.
    if page_context and single_entity:
        for name in intents:
            for req in _MODULE_RECIPES.get(name, []):
                if _available(req, avail_set):
                    reqs.append(dict(req))
        if "virus_profile" in avail_set:
            reqs.append({
                "id": "profile",
                "label": "virus_profile + page AI Summary",
                "tools": ["virus_profile"],
                "purpose": ("Load the live profile and the same page_guide (AI Summary) shown at "
                            "/viruspage/#ai; treat the guide as cached and reconcile its counts."),
            })
        for req in _MODULE_RECIPES.get("literature", []):
            if _available(req, avail_set):
                reqs.append({
                    "id": "literature",
                    "label": "Literature or knowledge evidence",
                    "tools": list(req["tools"]),
                    "any_of": True,
                    "purpose": ("Combine the page summary and database values with at least one "
                                "literature/knowledge retrieval; cite only returned DOI/PMID/URL identifiers."),
                })
                break
    # Explicit analysis-tool intents for common analytical tasks.
    if re.search(r"\bsequence\s+stats?\b|\bgc\b|\borf\b|\bn50\b|序列统计", raw, re.I):
        reqs.append({"id": "sequence_stats", "label": "Sequence statistics", "tools": ["sequence_stats", "seqkit_stats"],
                     "any_of": True, "purpose": "Compute sequence statistics with a deterministic sequence tool."})
    if re.search(r"\bphylogen|\bphylogeny\b|系统发育|进化树", raw, re.I):
        reqs.append({"id": "phylogeny", "label": "Molecular phylogeny metadata", "tools": ["get_molecular_phylogeny"],
                     "any_of": True, "purpose": "Retrieve ICTV molecular phylogeny metadata for the family."})
    if (_VISUAL_DASHBOARD_RE.search(raw) and "site_visual_dashboard" in avail_set):
        if "visual_dashboard" not in intents:
            intents.append("visual_dashboard")
        reqs.append({
            "id": "visual.dashboard",
            "label": "In-chat visual dashboard",
            "tools": ["site_visual_dashboard"],
            "purpose": ("Build a multi-panel dashboard with real datasets and embedded website views; "
                        "do not only return page links."),
        })

    reqs = _dedupe_requirements(reqs)
    # Drop requirements whose tools are not actually registered.
    reqs = [r for r in reqs if _available(r, avail_set)]
    applicable = bool(reqs)
    return {
        "applicable": applicable,
        "mode": mode,
        "question": raw,
        "intents": intents,
        "aggregate": aggregate,
        "single_entity": single_entity,
        "requirements": reqs,
        "notes": [
            "Use the dedicated module tool and dataset result in the answer; do not rely on virus_profile counts alone.",
            "Use full common/ICTV names in q= filters or filter by identity.virus_id; never pass a bare acronym to q=.",
            "Cite dataset/tool, snapshot and denominator; keep caveats (e.g. host records are not experimental proof).",
        ] if applicable else [],
    }


def analysis_plan_prompt(plan: Dict[str, Any]) -> str:
    """Compact system-context brief for the model."""
    if not isinstance(plan, dict) or not plan.get("applicable"):
        return ""
    lines = [
        "Server analysis plan for this turn (derived from the user question; follow it before finalizing):",
        "Detected analysis intents: " + (", ".join(plan.get("intents") or []) or "analytical request"),
    ]
    if plan.get("aggregate"):
        lines.append("Question type: aggregate / comparison / ranking — retrieve explicit data and use analysis tools.")
    else:
        lines.append("Question type: single-entity analysis — retrieve the overview plus every requested module.")
    lines.append("Required tool coverage before final answer:")
    for req in plan.get("requirements") or []:
        tools = "/".join(req.get("tools") or [])
        extra = ""
        if req.get("dataset"):
            extra = " (dataset=%s)" % req["dataset"]
        if req.get("min_calls"):
            extra += " (at least %d calls)" % req["min_calls"]
        lines.append("- %s: %s%s — %s" % (req.get("label"), tools, extra, req.get("purpose") or ""))
    lines.extend("- " + note for note in plan.get("notes") or [])
    lines.append("Call independent required tools in parallel in the same assistant step. "
                 "If a required tool returns an error or no rows, report that limitation explicitly "
                 "instead of skipping it silently.")
    return "\n".join(lines)


def _step_result_valid(step: Dict[str, Any]) -> bool:
    """Whether a successful tool step produced usable, traceable evidence.

    Legacy/test steps that carry no result metadata are accepted on the
    ``is_error`` flag alone; real Agent steps carry result_chars/display/evidence
    (and usually an evidence_card), so empty or unverified results are rejected.
    """
    if not isinstance(step, dict) or step.get("is_error"):
        return False
    if step.get("result_valid") is False or step.get("empty_result") is True:
        return False
    evidence = step.get("evidence") if isinstance(step.get("evidence"), dict) else {}
    if evidence.get("error") or evidence.get("empty") is True:
        return False
    card = step.get("evidence_card")
    if isinstance(card, dict):
        ec = card.get("evidence_card") if isinstance(card.get("evidence_card"), dict) else {}
        status = str(ec.get("support_status") or "").lower()
        if status in ("unverified", "partial"):
            return False
        claim = card.get("claim") if isinstance(card.get("claim"), dict) else {}
        value = claim.get("value") if isinstance(claim.get("value"), dict) else {}
        if status == "supported" and not value and not card.get("card_id"):
            return False
    display = step.get("display") if isinstance(step.get("display"), dict) else None
    if display:
        if display.get("empty") is True:
            return False
        for key in ("rows", "items", "results", "data"):
            if key in display and isinstance(display.get(key), list) and not display.get(key):
                # An empty preview table can still be a valid "no records"
                # observation only when paired with an explicit total==0 card.
                if not (isinstance(card, dict) and card.get("evidence_card", {}).get("review_status") == "empty_result"):
                    return False
        total = display.get("total")
        if isinstance(total, (int, float)) and not isinstance(total, bool) and total <= 0:
            return False
    chars = step.get("result_chars")
    if isinstance(chars, int) and not isinstance(chars, bool) and chars < 8:
        return False
    return True


def _successful_steps(steps: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [s for s in (steps or []) if isinstance(s, dict) and _step_result_valid(s)]


def _step_matches(req: Dict[str, Any], step: Dict[str, Any]) -> bool:
    name = str(step.get("tool") or "")
    tools = list(req.get("tools") or [])
    if name not in tools:
        return False
    want_ds = req.get("dataset")
    if not want_ds:
        return True
    if name == "dataset_query" or name == "aggregate_dataset" or name == "get_record":
        query = step.get("query") if isinstance(step.get("query"), dict) else {}
        display = step.get("display") if isinstance(step.get("display"), dict) else {}
        return str(query.get("dataset") or display.get("dataset") or "") == str(want_ds)
    # other tools in an any_of requirement (e.g. get_sequence) need no dataset match
    return bool(req.get("any_of"))


def requirement_satisfied(req: Dict[str, Any], steps: Iterable[Dict[str, Any]]) -> bool:
    ok = _successful_steps(steps)
    if req.get("min_calls"):
        names = set(req.get("tools") or [])
        n = 0
        seen_keys = set()
        for s in ok:
            name = str(s.get("tool") or "")
            if name not in names:
                continue
            # Count distinct calls, not repeated cached probes of the same query.
            key = (name, repr(sorted((s.get("query") or {}).items())) if isinstance(s.get("query"), dict) else "")
            if key in seen_keys:
                continue
            seen_keys.add(key)
            n += 1
        return n >= int(req.get("min_calls") or 1)
    return any(_step_matches(req, s) for s in ok)


def missing_requirements(plan: Dict[str, Any], steps: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    if not isinstance(plan, dict) or not plan.get("applicable"):
        return []
    return [req for req in (plan.get("requirements") or []) if not requirement_satisfied(req, steps)]


def analysis_check_message(missing: List[Dict[str, Any]], plan: Dict[str, Any]) -> str:
    """Corrective internal user message after a premature final answer."""
    lines = [
        "Analysis coverage check: before finalizing, the following required tool checks are still missing:"
    ]
    for req in missing:
        tools = "/".join(req.get("tools") or [])
        ds = (" dataset=%s" % req["dataset"]) if req.get("dataset") else ""
        lines.append("- %s: call %s%s — %s" % (req.get("label"), tools, ds, req.get("purpose") or ""))
    lines.extend([
        "Call the missing tool(s) now (use identity.species / identity.virus_id from virus_profile for filters; "
        "never pass a bare acronym to q=), then revise the answer using the dedicated results. "
        "Do not mention this internal check.",
    ])
    if plan.get("aggregate"):
        lines.append("For comparisons, retrieve distinct evidence for every compared entity.")
    return "\n".join(lines)


def plan_summary(plan: Dict[str, Any], steps: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
    """Small payload for traces/tests (no raw prompts)."""
    if not isinstance(plan, dict) or not plan.get("applicable"):
        return {"applicable": False}
    missing = missing_requirements(plan, steps)
    missing_ids = {str(x.get("id") or "") for x in missing}
    return {
        "applicable": True,
        "intents": list(plan.get("intents") or []),
        "aggregate": bool(plan.get("aggregate")),
        "mode": str(plan.get("mode") or "auto"),
        "required": [str(r.get("id") or "") for r in plan.get("requirements") or []],
        "satisfied": [str(r.get("id") or "") for r in plan.get("requirements") or []
                      if str(r.get("id") or "") not in missing_ids],
        "missing": sorted(missing_ids),
    }
