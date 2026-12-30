# -*- coding: utf-8 -*-
"""Structured AI summaries for completed analysis turns.

The summary is deliberately a post-processing step: the normal answer and
verification pipeline remain authoritative, while this module turns the
observed evidence into a stable, UI-friendly object with the sections
``background``, ``input``, ``method``, ``output`` and ``discussion``.

LLM output is treated as untrusted text.  We validate the JSON shape, cap every
field, and provide a deterministic evidence-only fallback when the provider is
unavailable or returns malformed output.  No tool calls are exposed to the
summarizer, so it cannot create new facts or side effects.
"""
from __future__ import annotations

import json
import re
import time
from typing import Any, Dict, Iterable, List, Optional, Sequence

SUMMARY_FIELDS = ("background", "input", "method", "output", "discussion")
OPTIONAL_FIELDS = ("limitations", "confidence")
TOOL_SUMMARY_FIELDS = ("purpose", "input", "output", "interpretation")
MAX_FIELD_CHARS = 2400
MAX_MATERIAL_CHARS = 26000
MAX_TOOL_FIELD_CHARS = 600
MAX_TOOL_DIGEST_CHARS = 1500
MAX_TOOL_TOTAL_CHARS = 18000


def _is_chinese(text: Any) -> bool:
    return sum(1 for ch in str(text or "") if "\u4e00" <= ch <= "\u9fff") >= 2


def _short(value: Any, limit: int = MAX_FIELD_CHARS) -> str:
    text = " ".join(str(value or "").split())
    if len(text) <= limit:
        return text
    return text[:max(1, limit - 1)].rstrip() + "…"


def _json_text(reply: Any) -> str:
    if isinstance(reply, str):
        return reply
    if isinstance(reply, dict):
        value = reply.get("content")
        if isinstance(value, str):
            return value
        try:
            return json.dumps(value if value is not None else reply, ensure_ascii=False)
        except (TypeError, ValueError):
            return str(value or reply)
    return str(reply or "")


def _parse_object(text: str) -> Optional[Dict[str, Any]]:
    raw = str(text or "").strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
    probes = [raw]
    match = re.search(r"\{.*\}", raw, re.DOTALL)
    if match:
        probes.append(match.group(0))
    for probe in probes:
        try:
            value = json.loads(probe)
        except (TypeError, ValueError):
            continue
        if isinstance(value, dict):
            return value
    return None


def _language_instruction(question: str) -> str:
    return "Write every section in Chinese." if _is_chinese(question) else "Write every section in the user's language."


def _observed_material(observed: Iterable[Dict[str, Any]], steps: Iterable[Dict[str, Any]],
                      source_merges: Iterable[Dict[str, Any]]) -> str:
    rows: List[str] = []
    for item in observed or []:
        if not isinstance(item, dict):
            continue
        tool = str(item.get("tool") or "")
        payload = item.get("payload")
        try:
            encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, default=str)
        except (TypeError, ValueError):
            encoded = str(payload)
        rows.append("TOOL %s: %s" % (tool, encoded[:7000]))
    if not rows:
        for step in steps or []:
            if not isinstance(step, dict):
                continue
            rows.append("TOOL %s: %s" % (
                str(step.get("tool") or ""), _short(step.get("result_preview"), 1800)))
    for merge in source_merges or []:
        if isinstance(merge, dict):
            rows.append("MERGE: " + json.dumps({
                k: merge.get(k) for k in ("sources", "source_counts", "count", "duplicates")
            }, ensure_ascii=False, default=str))
    return "\n".join(rows)[:MAX_MATERIAL_CHARS]


def _fallback(question: str, answer: str, steps: Sequence[Dict[str, Any]],
              observed: Iterable[Dict[str, Any]],
              source_merges: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
    tools = [str(s.get("tool") or "") for s in (steps or [])
             if isinstance(s, dict) and str(s.get("tool") or "")]
    unique_tools = list(dict.fromkeys(tools))
    errors = sum(1 for s in (steps or []) if isinstance(s, dict) and s.get("is_error"))
    merge_count = sum(int(m.get("count") or 0) for m in (source_merges or [])
                      if isinstance(m, dict))
    if _is_chinese(question):
        return {
            "background": "本摘要由本轮已记录的分析证据整理而成，用于说明用户请求、所用方法、输出与讨论。",
            "input": _short(question),
            "method": ("执行的工具：%s。" % "、".join(unique_tools[:12])
                       if unique_tools else "本轮没有记录到外部工具调用，答案来自对话上下文。"),
            "output": _short(answer),
            "discussion": ("结论基于本轮记录的工具证据；有 %d 次工具调用返回错误，未获证据支持的细节应视为未解决。"
                           % errors if errors else
                           "结论基于本轮记录的工具证据；本轮没有记录到工具错误。"),
            "limitations": ("并行多数据源合并共得到 %d 行结果。" % merge_count
                            if merge_count else "仅使用了本轮对话中出现过的证据。"),
            "confidence": "medium" if unique_tools else "low",
            "generated_by": "deterministic_fallback",
        }
    return {
        "background": "This summary describes the evidence gathered for the user's request.",
        "input": _short(question),
        "method": ("Executed tools: %s." % ", ".join(unique_tools[:12])
                   if unique_tools else "No external tool call was recorded; the answer was generated from the conversation context."),
        "output": _short(answer),
        "discussion": ("The result is based on the recorded tool evidence. %d tool call(s) "
                       "returned an error; interpret unsupported details as unresolved."
                       % errors if errors else
                       "The result is based on the recorded tool evidence. "
                       "No tool errors were recorded."),
        "limitations": ("Parallel-source merge contained %d merged row(s)." % merge_count
                        if merge_count else "Only evidence present in this turn was considered."),
        "confidence": "medium" if unique_tools else "low",
        "generated_by": "deterministic_fallback",
    }


def summarize_analysis_result(llm: Any, *, question: str, answer: str,
                              steps: Sequence[Dict[str, Any]],
                              observed: Iterable[Dict[str, Any]] = (),
                              source_merges: Iterable[Dict[str, Any]] = (),
                              timeout_s: float = 20.0) -> Dict[str, Any]:
    """Generate a validated structured summary, falling back without raising."""
    fallback = _fallback(question, answer, steps, observed, source_merges)
    material = _observed_material(observed, steps, source_merges)
    if not callable(llm):
        return fallback
    system = (
        "You are an analysis-result summarizer. Return ONLY one JSON object with exactly these "
        "five required string fields: background, input, method, output, discussion; you may also "
        "include limitations and confidence. Do not invent values, counts, identifiers, methods, "
        "or conclusions not supported by the supplied evidence. Distinguish observed output from "
        "interpretation. Keep each field concise (under 120 words). " + _language_instruction(question)
    )
    user = ("USER REQUEST:\n%s\n\nFINAL ANSWER:\n%s\n\nOBSERVED ANALYSIS EVIDENCE:\n%s"
            % (_short(question, 3000), _short(answer, 6000), material or "(none)"))
    started = time.perf_counter()
    try:
        reply = llm([{"role": "system", "content": system},
                     {"role": "user", "content": user}], [])
        parsed = _parse_object(_json_text(reply))
    except Exception:
        parsed = None
    if not isinstance(parsed, dict):
        fallback["generation_ms"] = round((time.perf_counter() - started) * 1000.0, 1)
        return fallback
    out: Dict[str, Any] = {}
    for field in SUMMARY_FIELDS:
        value = parsed.get(field)
        if not isinstance(value, str) or not value.strip():
            return fallback
        out[field] = _short(value)
    for field in OPTIONAL_FIELDS:
        value = parsed.get(field)
        if value not in (None, ""):
            out[field] = _short(value, 800)
    out["generated_by"] = "llm"
    out["generation_ms"] = round((time.perf_counter() - started) * 1000.0, 1)
    return out


def _compact(value: Any, limit: int = 500) -> str:
    if isinstance(value, str):
        text = " ".join(value.split())
    else:
        try:
            text = json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)
        except (TypeError, ValueError):
            text = str(value)
    return _short(text, limit)


def _tool_args(step: Dict[str, Any], obs: Optional[Dict[str, Any]]) -> Any:
    if isinstance(obs, dict) and obs.get("arguments") not in (None, {}, ""):
        return obs.get("arguments")
    for key in ("query", "args"):
        value = step.get(key)
        if isinstance(value, dict) and value:
            return value
    keys = step.get("args_keys")
    if isinstance(keys, list) and keys:
        return {"args_keys": keys}
    return {}


def _tool_result_text(step: Dict[str, Any], obs: Optional[Dict[str, Any]]) -> str:
    if isinstance(obs, dict):
        text = obs.get("text")
        if isinstance(text, str) and text.strip():
            return text
        payload = obs.get("payload")
        if payload not in (None, {}, []):
            try:
                return json.dumps(payload, ensure_ascii=False, default=str)
            except (TypeError, ValueError):
                pass
    return str(step.get("result_preview") or "")


def _payload_digest(step: Dict[str, Any], obs: Optional[Dict[str, Any]]) -> str:
    payload = obs.get("payload") if isinstance(obs, dict) else None
    if isinstance(payload, dict):
        data = payload.get("data")
        container = data if isinstance(data, (dict, list)) else payload
        if isinstance(container, list):
            return "rows=%d" % len(container)
        if isinstance(container, dict):
            bits: List[str] = []
            for key in ("canonical", "name", "title", "dataset", "total", "count",
                        "records", "returned", "corpus_version"):
                value = container.get(key)
                if isinstance(value, (str, int, float)) and str(value).strip():
                    bits.append("%s=%s" % (key, _short(value, 70)))
            for key in ("results", "items", "rows", "hits", "data"):
                value = container.get(key)
                if isinstance(value, list):
                    bits.append("%s[%d]" % (key, len(value)))
            if bits:
                return "; ".join(bits)[:320]
            if container:
                return "keys=" + ",".join(str(k) for k in list(container.keys())[:10])
    return _short(_tool_result_text(step, obs), 320)


def _match_observed(step: Dict[str, Any], observed: Sequence[Dict[str, Any]],
                    index: int) -> Optional[Dict[str, Any]]:
    tool = str(step.get("tool") or "")
    if 0 <= index < len(observed):
        cand = observed[index]
        if isinstance(cand, dict) and str(cand.get("tool") or "") == tool:
            return cand
    for cand in observed:
        if isinstance(cand, dict) and str(cand.get("tool") or "") == tool:
            return cand
    return None


def _fallback_tool_summary(index: int, step: Dict[str, Any],
                           obs: Optional[Dict[str, Any]], zh: bool) -> Dict[str, Any]:
    tool = str(step.get("tool") or (obs or {}).get("tool") or "tool")
    is_error = bool(step.get("is_error") or (obs or {}).get("is_error"))
    args = _tool_args(step, obs)
    if args in ({}, None, ""):
        args_text = "（无参数）" if zh else "(none)"
    else:
        args_text = _compact(args, 240)
    result_text = _tool_result_text(step, obs)
    if is_error:
        output = _short(result_text, 320) or ("工具返回错误" if zh else "tool error")
    else:
        output = _payload_digest(step, obs) or _short(result_text, 320) or (
            "无返回内容" if zh else "no content returned")
    if zh:
        purpose = "调用 %s 获取回答该问题所需的证据。" % tool
        interpretation = ("该工具调用失败，其返回内容不能作为结论依据。"
                          if is_error else
                          "该工具输出已计入本轮证据；具体数值以原始返回为准。")
    else:
        purpose = "Called %s to obtain evidence needed to answer the question." % tool
        interpretation = ("The tool call failed; its output does not support the conclusion."
                          if is_error else
                          "The output was used as evidence for this turn; exact values follow the raw response.")
    return {
        "step": index + 1,
        "tool": tool,
        "is_error": is_error,
        "purpose": purpose,
        "input": args_text,
        "output": output,
        "interpretation": interpretation,
        "generated_by": "deterministic_fallback",
    }


def summarize_tool_steps(llm: Any, *, question: str,
                         steps: Sequence[Dict[str, Any]],
                         observed: Iterable[Dict[str, Any]] = (),
                         ) -> List[Dict[str, Any]]:
    """One short interpretation per executed tool call (aligned with ``steps``).

    A single LLM call covers every step of the turn.  Each entry is validated
    (``purpose``/``input``/``output``/``interpretation``); steps the model did
    not return validly keep a deterministic evidence-only fallback.
    """
    step_list = [s for s in (steps or []) if isinstance(s, dict)]
    if not step_list:
        return []
    obs_list = [o for o in (observed or []) if isinstance(o, dict)]
    zh = _is_chinese(question)
    matched = [_match_observed(step, obs_list, i) for i, step in enumerate(step_list)]
    results = [_fallback_tool_summary(i, step, matched[i], zh)
               for i, step in enumerate(step_list)]
    if not callable(llm):
        return results
    digests: List[str] = []
    for i, step in enumerate(step_list):
        obs = matched[i]
        tool = str(step.get("tool") or (obs or {}).get("tool") or "tool")
        status = "error" if (step.get("is_error") or (obs or {}).get("is_error")) else "ok"
        digests.append("#STEP %d | tool=%s | status=%s\nARGS: %s\nRESULT: %s" % (
            i + 1, tool, status,
            _compact(_tool_args(step, obs), 500),
            _short(_tool_result_text(step, obs), MAX_TOOL_DIGEST_CHARS)))
    material = "\n\n".join(digests)[:MAX_TOOL_TOTAL_CHARS]
    system = (
        "You interpret tool calls inside one analysis run. Return ONLY one JSON object of the "
        "form {\"tools\":[{\"step\":1,\"purpose\":\"...\",\"input\":\"...\",\"output\":\"...\","
        "\"interpretation\":\"...\"}]} with exactly one entry for every #STEP below and the same "
        "step numbers. purpose: why this tool was called for the question. input: the key "
        "arguments actually passed. output: what the tool actually returned (key counts, ids, "
        "matches; say so plainly when it errored or returned nothing). interpretation: what "
        "that output means for the user's question and how far it can be trusted. Never invent "
        "values; only use the supplied arguments and results. Keep each field under 60 words. "
        + _language_instruction(question)
    )
    user = ("USER QUESTION:\n%s\n\nTOOL CALLS:\n%s"
            % (_short(question, 3000), material))
    started = time.perf_counter()
    try:
        reply = llm([{"role": "system", "content": system},
                     {"role": "user", "content": user}], [])
        parsed = _parse_object(_json_text(reply))
    except Exception:
        parsed = None
    items = None
    if isinstance(parsed, dict):
        items = parsed.get("tools")
        if not isinstance(items, list):
            items = parsed.get("results")
    if not isinstance(items, list):
        return results
    elapsed = round((time.perf_counter() - started) * 1000.0, 1)
    seen = set()
    for entry in items:
        if not isinstance(entry, dict):
            continue
        try:
            idx = int(entry.get("step")) - 1
        except (TypeError, ValueError):
            continue
        if idx < 0 or idx >= len(step_list) or idx in seen:
            continue
        fields: Dict[str, Any] = {}
        valid = True
        for field in TOOL_SUMMARY_FIELDS:
            value = entry.get(field)
            if not isinstance(value, str) or not value.strip():
                valid = False
                break
            fields[field] = _short(value, MAX_TOOL_FIELD_CHARS)
        if not valid:
            continue
        fields["step"] = idx + 1
        fields["tool"] = str(step_list[idx].get("tool") or "")
        fields["is_error"] = bool(step_list[idx].get("is_error"))
        fields["generated_by"] = "llm"
        fields["generation_ms"] = elapsed
        results[idx] = fields
        seen.add(idx)
    return results


def attach_tool_summaries(payload: Dict[str, Any], llm: Any = None, *, question: str = "",
                          observed: Optional[Iterable[Dict[str, Any]]] = None
                          ) -> List[Dict[str, Any]]:
    """Attach ``tool_summary`` to every step dict in ``payload["steps"]``."""
    if not isinstance(payload, dict):
        return []
    steps = [s for s in (payload.get("steps") or []) if isinstance(s, dict)]
    if not steps:
        return []
    if all(isinstance(s.get("tool_summary"), dict)
           and all(s["tool_summary"].get(k) for k in TOOL_SUMMARY_FIELDS)
           for s in steps):
        return [s["tool_summary"] for s in steps]
    summaries = summarize_tool_steps(llm, question=question, steps=steps,
                                     observed=observed or ())
    for step, summary in zip(steps, summaries):
        step["tool_summary"] = summary
    return summaries


def attach_ai_summary(payload: Dict[str, Any], llm: Any = None, *, question: str = "",
                      include: bool = True,
                      observed: Optional[Iterable[Dict[str, Any]]] = None,
                      source_merges: Optional[Iterable[Dict[str, Any]]] = None,
                      ) -> Optional[Dict[str, Any]]:
    """Attach a validated ``ai_summary`` to an already-built result payload.

    Idempotent: an existing complete summary is preserved.  With
    ``include=False`` the explicit ``ai_summary: None`` key is still written so
    clients always see a stable response shape.  When ``llm`` is ``None`` (or
    fails) the deterministic evidence-only summary is used instead.
    """
    if not isinstance(payload, dict):
        return None
    existing = payload.get("ai_summary")
    if isinstance(existing, dict) and all(existing.get(k) for k in SUMMARY_FIELDS):
        try:
            attach_tool_summaries(payload, llm, question=question, observed=observed)
        except Exception:
            pass
        return existing
    if not include:
        payload["ai_summary"] = None
        return None
    answer = str(payload.get("answer") or "").strip()
    if not answer:
        payload["ai_summary"] = None
        return None
    steps = [s for s in (payload.get("steps") or []) if isinstance(s, dict)]
    obs: List[Dict[str, Any]] = [o for o in (observed or []) if isinstance(o, dict)]
    if not obs:
        evidence = payload.get("evidence")
        if isinstance(evidence, list):
            obs = [e for e in evidence
                   if isinstance(e, dict) and isinstance(e.get("payload"), dict)]
    merges = source_merges if source_merges is not None else (payload.get("source_merge") or [])
    try:
        attach_tool_summaries(payload, llm, question=question, observed=obs)
    except Exception:
        pass
    try:
        summary = summarize_analysis_result(
            llm, question=question, answer=answer, steps=steps, observed=obs,
            source_merges=merges)
    except Exception:
        summary = None
    payload["ai_summary"] = summary
    return summary


__all__ = ["SUMMARY_FIELDS", "TOOL_SUMMARY_FIELDS", "summarize_analysis_result",
           "summarize_tool_steps", "attach_ai_summary", "attach_tool_summaries"]
