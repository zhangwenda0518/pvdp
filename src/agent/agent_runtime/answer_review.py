# -*- coding: utf-8 -*-
"""Online answer-review gate built on the evidence_review contract.

The offline ``evidence_review`` module judges curated QA/relation records
against their source passage.  This module applies the same review principles
(evidence traceability, numeric answer support, evidence-strength wording,
context consistency, citation integrity) to a live AgentLoop answer and the
tool evidence observed in the same turn.

The gate is advisory and fail-closed:

* it never edits, truncates or drops the answer;
* ``status="pass"`` means every applicable deterministic check passed;
* ``status="annotate"`` lists concrete issues so callers can show a warning,
  log the problem, or ask the model for one corrected draft;
* the optional model layer reuses ``evidence_review.QA_REVIEW_PROMPT`` and the
  strict JSON parser; invalid / missing / excluding model output can only make
  the gate stricter, never more permissive.
"""
from __future__ import annotations

import re
import time
from typing import Any, Callable, Dict, List, Optional

from . import evidence_review as _er
from .verification import _payload_text

SCHEMA = "pvdp-answer-review/1"
GATE_VERSION = "answer-gate-v1"

_KNOWN_MODEL_HOSTS = (
    "arabidopsis thaliana", "oryza sativa", "nicotiana tabacum",
    "solanum lycopersicum", "hordeum vulgare", "zea mays",
)
_CITE_RE = re.compile(r"\[(\d{1,3})\]")
_NUMBER_RE = re.compile(r"(?<![\w.\-])\d[\d,]*(?:\.\d+)?%?(?!\d)")
_YEAR_RANGE = (1900, 2100)
_TRAILING_PUNCT = "。，；、！？：:;,.!? \t\r\n"
_NEGATION_BEFORE_RE = re.compile(
    r"(?:未|无|没有|没能|不|非|否|尚待|尚未|缺乏|缺少|无需|未经|待|"
    r"\bnot\b|\bno\b|\bnever\b|\bwithout\b|\black(?:s|ing)?\b|\bunproven\b|"
    r"\bunverified\b|\bnot yet\b|\babsence of\b|\bcannot be\b|\bhas not been\b)[^。；;.!?]{0,14}$",
    re.IGNORECASE,
)


def _norm_digits(text: str) -> str:
    t = str(text or "")
    return re.sub(r"(?<=\d)[,\u00a0\u2009 ](?=\d{3}(?!\d))", "", t)


def _extract_audited_numbers(answer: str) -> List[Dict[str, Any]]:
    """Numbers worth checking against evidence (skip tiny ints, list markers, years)."""
    out: List[Dict[str, Any]] = []
    seen = set()
    for m in _NUMBER_RE.finditer(answer or ""):
        raw = m.group(0)
        token = raw.rstrip("%").replace(",", "")
        if not token:
            continue
        # Identifier-like tokens (leading zeros, e.g. "0162" inside an accession
        # or record id) are not numeric claims.
        if len(token) > 1 and token.startswith("0") and "." not in token:
            continue
        is_percent = raw.endswith("%")
        has_dot = "." in token
        try:
            value = float(token)
        except ValueError:
            continue
        if not is_percent and not has_dot and abs(value) < 10:
            continue
        if not has_dot and _YEAR_RANGE[0] <= value <= _YEAR_RANGE[1]:
            continue
        # canonical form: strip trailing zeros on decimals
        if has_dot:
            canon = ("%f" % value).rstrip("0").rstrip(".")
        else:
            canon = str(int(value))
        if canon in seen:
            continue
        seen.add(canon)
        out.append({"raw": raw, "canon": canon, "percent": is_percent})
    return out


def _first_overclaim(answer: str):
    """Return the first non-negated overclaim match in ``answer`` (or None)."""
    for m in _er._OVERCLAIM_RE.finditer(answer or ""):
        before = answer[max(0, m.start() - 24):m.start()]
        if _NEGATION_BEFORE_RE.search(before):
            continue
        return m
    return None


def _number_in_evidence(canon: str, evidence_norm: str) -> bool:
    if not canon or not evidence_norm:
        return False
    pattern = r"(?<![\d.])%s(?!\d)" % re.escape(canon)
    if re.search(pattern, evidence_norm):
        return True
    # tolerate integer/float equivalence: "63.95" vs "63.950"
    if "." in canon:
        pattern2 = r"(?<![\d.])%s0*(?![\d.])" % re.escape(canon)
        if re.search(pattern2, evidence_norm):
            return True
    return False


def _result(checks: Dict[str, str], issues: List[str], notes: List[str],
            evidence_chars: int, started: float) -> Dict[str, Any]:
    applicable = [k for k, v in checks.items() if v in ("PASS", "FAIL", "UNCERTAIN")]
    passed = [k for k, v in checks.items() if v == "PASS"]
    failed = [k for k, v in checks.items() if v == "FAIL"]
    uncertain = [k for k, v in checks.items() if v == "UNCERTAIN"]
    score = int(round(100.0 * len(passed) / len(applicable))) if applicable else 100
    clean = not failed and not uncertain
    return {
        "schema": SCHEMA,
        "gate": GATE_VERSION,
        "status": "pass" if clean else "annotate",
        "decision": "CANDIDATE" if clean else "EXCLUDE",
        "score": score,
        "checks": checks,
        "failed_checks": failed,
        "uncertain_checks": uncertain,
        "issues": issues[:20],
        "notes": notes[:12],
        "evidence_chars": int(evidence_chars),
        "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 1),
    }


def review_agent_answer(question: str, answer: str, *,
                        observed: Optional[List[Dict[str, Any]]] = None,
                        citations: Optional[List[Dict[str, Any]]] = None,
                        model_fn: Optional[Callable[[str], Any]] = None,
                        require_model: bool = False,
                        evidence_limit: int = 20000) -> Dict[str, Any]:
    """Deterministic (+ optional model) fail-closed review of one final answer."""
    started = time.perf_counter()
    question = str(question or "")
    answer = str(answer or "")
    evidence_text = _payload_text(observed or [])
    evidence_norm = _norm_digits(evidence_text)
    citations = citations if isinstance(citations, list) else []
    checks: Dict[str, str] = {}
    issues: List[str] = []
    notes: List[str] = []

    if not answer.strip():
        return _result({"answer_present": "FAIL"}, ["empty answer"], notes,
                       len(evidence_text), started)
    checks["answer_present"] = "PASS"

    # 1) Citation markers must resolve inside this turn's citation registry.
    markers = [int(x) for x in _CITE_RE.findall(answer)]
    if markers and not citations:
        checks["citation_integrity"] = "FAIL"
        issues.append("answer uses [n] citation markers but this turn has no citation entries")
    elif citations:
        invalid = sorted({m for m in markers if m < 1 or m > len(citations)})
        if invalid:
            checks["citation_integrity"] = "FAIL"
            issues.append("citation marker(s) out of range 1..%d: %s"
                          % (len(citations), ", ".join("[%d]" % x for x in invalid[:8])))
        else:
            checks["citation_integrity"] = "PASS"
    else:
        checks["citation_integrity"] = "NOT_APPLICABLE"

    # 2) Evidence traceability: live tool evidence must exist for numeric claims.
    numbers = _extract_audited_numbers(_CITE_RE.sub(" ", answer))
    if evidence_text.strip():
        checks["evidence_traceability"] = "PASS"
    elif numbers or (markers and not citations):
        checks["evidence_traceability"] = "UNCERTAIN"
        issues.append("answer states verifiable numeric/citation claims without live tool evidence in this turn")
    else:
        checks["evidence_traceability"] = "NOT_APPLICABLE"
        notes.append("no live tool evidence in this turn (non-data answer)")

    # 3) Numeric answer support: audited numbers should appear in observed evidence.
    if numbers and evidence_norm.strip():
        unsupported = [n["raw"] for n in numbers
                       if not _number_in_evidence(n["canon"], evidence_norm)]
        total = len(numbers)
        supported = total - len(unsupported)
        ratio = supported / float(total)
        if not unsupported:
            checks["answer_support"] = "PASS"
        elif ratio >= 0.85:
            checks["answer_support"] = "UNCERTAIN"
            issues.append("number(s) not found in this turn's tool evidence: "
                          + ", ".join(unsupported[:6]))
        else:
            checks["answer_support"] = "FAIL"
            issues.append("unsupported numeric claims (%d/%d not in tool evidence): %s"
                          % (len(unsupported), total, ", ".join(unsupported[:8])))
        notes.append("numeric_support=%d/%d" % (supported, total))
    else:
        checks["answer_support"] = "NOT_APPLICABLE"

    # 4) Evidence strength wording: reuse the offline overclaim patterns.
    over = _first_overclaim(answer)
    if over:
        checks["evidence_strength"] = "FAIL"
        issues.append("overclaim wording '%s' is not backed by an experimental evidence level"
                      % over.group(0)[:40])
    else:
        checks["evidence_strength"] = "PASS"

    # 5) Context consistency: model-host context must not contradict the evidence.
    ans_low = _er._norm_low(answer)
    ev_low = _er._norm_low(evidence_text)
    a_hosts = {h for h in _KNOWN_MODEL_HOSTS if h in ans_low}
    e_hosts = {h for h in _KNOWN_MODEL_HOSTS if h in ev_low}
    if a_hosts and e_hosts and not (a_hosts & e_hosts):
        checks["context_consistency"] = "FAIL"
        issues.append("host context differs between answer (%s) and evidence (%s)"
                      % (sorted(a_hosts)[0], sorted(e_hosts)[0]))
    else:
        checks["context_consistency"] = "PASS" if (a_hosts or e_hosts) else "NOT_APPLICABLE"

    out = _result(checks, issues, notes, len(evidence_text), started)
    out["mode"] = "deterministic"
    out["numbers_audited"] = len(numbers)

    # 6) Optional model layer using the strict evidence_review QA contract.
    if model_fn is not None or require_model:
        if model_fn is None:
            out["model_layer"] = "missing"
            out["status"] = "annotate"
            out["decision"] = "EXCLUDE"
            out["issues"].append("model reviewer required but not configured")
            return out
        prompt = _er.QA_REVIEW_PROMPT.format(
            section_type="agent_tool_evidence",
            source_passage=evidence_text[:min(evidence_limit, 12000)] or "(no live tool evidence)",
            question=question[:2000],
            answer=answer[:4000],
            cited_evidence="; ".join(
                str((c or {}).get("title") or (c or {}).get("source") or "")[:80]
                for c in citations[:8] if isinstance(c, dict)) or "(none)",
        )
        try:
            raw = model_fn(prompt)
            parsed = raw if isinstance(raw, dict) else _er._parse_model_json(raw)
        except Exception as exc:  # noqa: BLE001
            parsed = None
            notes.append("model layer error: " + str(exc)[:120])
        if not isinstance(parsed, dict) or parsed.get("decision") not in ("CANDIDATE", "EXCLUDE"):
            out["model_layer"] = "invalid"
            out["status"] = "annotate"
            out["decision"] = "EXCLUDE"
            out["issues"].append("model reviewer returned invalid review JSON")
        else:
            out["model_layer"] = "completed"
            out["model_reported_correctness_score"] = parsed.get("model_reported_correctness_score")
            if parsed.get("decision") != "CANDIDATE":
                out["status"] = "annotate"
                out["decision"] = "EXCLUDE"
                for item in (parsed.get("issues") or [])[:6]:
                    text = "model reviewer: " + str(item)[:200]
                    if text not in out["issues"]:
                        out["issues"].append(text)
            out["model_checks"] = parsed.get("checks") or {}
        out["mode"] = "deterministic+model"
    return out


def public_answer_review(review: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Compact receipt safe to return through the chat API."""
    if not isinstance(review, dict):
        return None
    return {
        "schema": review.get("schema"),
        "gate": review.get("gate"),
        "status": review.get("status"),
        "decision": review.get("decision"),
        "score": review.get("score"),
        "mode": review.get("mode"),
        "checks": dict(review.get("checks") or {}),
        "failed_checks": list(review.get("failed_checks") or []),
        "uncertain_checks": list(review.get("uncertain_checks") or []),
        "issues": list(review.get("issues") or [])[:10],
        "notes": list(review.get("notes") or [])[:8],
        "model_layer": review.get("model_layer"),
        "evidence_chars": review.get("evidence_chars"),
        "elapsed_ms": review.get("elapsed_ms"),
    }
