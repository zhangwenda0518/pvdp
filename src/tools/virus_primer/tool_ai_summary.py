# -*- coding: utf-8 -*-
"""AI Summary for individual analysis-tool results (not the chat agent).

Each analysis tool page posts the *result it is currently showing* (tables,
metrics, downloaded artefact names, parameters) to ``POST /api/tools/ai-summary``.
This module owns the prompt contract, response validation and deterministic
fallback for that endpoint.  The summary always has five sections:

``background`` (背景), ``input`` (输入), ``method`` (方法), ``output`` (输出)
and ``discussion`` (讨论结果).

The LLM never sees tools, credentials or the chat transcript: it only rewrites
the supplied result excerpt into the five sections and must not invent numbers.
"""
from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional

SUMMARY_FIELDS = ("background", "input", "method", "output", "discussion")
OPTIONAL_FIELDS = ("limitations", "confidence")
MAX_RESULT_CHARS = 16000
MAX_INPUT_CHARS = 3000
MAX_FIELD_CHARS = 2200
_TOOL_ID_RE = re.compile(r"^[a-z0-9_]{1,64}$")


def _is_zh(lang: Any) -> bool:
    return str(lang or "").strip().lower().startswith("zh")


def _text(value: Any, limit: int) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        try:
            value = json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)
        except (TypeError, ValueError):
            value = str(value)
    text = str(value).replace("\r\n", "\n").replace("\r", "\n").strip()
    if len(text) > limit:
        text = text[: max(1, limit - 1)].rstrip() + "…"
    return text


def normalize_request(body: Any) -> Dict[str, Any]:
    """Validate and bound a browser request payload."""
    if not isinstance(body, dict):
        raise ValueError("JSON object body is required")
    tool = str(body.get("tool") or body.get("tool_id") or "").strip().lower()
    if not _TOOL_ID_RE.match(tool):
        raise ValueError("tool must be a lowercase identifier (a-z, 0-9, _)")
    result_text = _text(body.get("result_text"), MAX_RESULT_CHARS + 1)
    if not result_text:
        raise ValueError("result_text is required: run the tool before requesting a summary")
    if len(result_text) > MAX_RESULT_CHARS:
        result_text = result_text[: MAX_RESULT_CHARS - 24].rstrip() + "\n…[result truncated]"
    inputs = body.get("inputs")
    if inputs is None:
        inputs = body.get("parameters")
    lang = "zh" if _is_zh(body.get("lang") or body.get("language")) else "en"
    return {
        "tool": tool,
        "tool_name": _text(body.get("tool_name") or tool.replace("_", " "), 120),
        "tool_description": _text(body.get("tool_description"), 1200),
        "method_hint": _text(body.get("method") or body.get("method_hint"), 1200),
        "inputs": inputs if isinstance(inputs, (dict, list, str)) else None,
        "result_text": result_text,
        "lang": lang,
    }


def build_messages(req: Dict[str, Any]) -> List[Dict[str, str]]:
    zh = req.get("lang") == "zh"
    if zh:
        system = (
            "你是植物病毒数据库（PlantVirusDB）分析工具的“AI Summary / AI 解读”模块。"
            "用户刚刚在某个分析工具中运行了任务，你会收到该工具页面上的实际运行结果摘录和输入参数。"
            "请只依据给定内容写一段结构化解读，严禁编造未出现的数字、物种名、程序版本或结论。"
            "输出必须是一个严格的 JSON 对象，且只包含以下五个字符串字段（简体中文）：\n"
            "  background: 背景——这个分析要回答什么生物学/方法学问题，该工具适用于什么场景；\n"
            "  input: 输入——本次任务实际使用的数据类型、样本/序列数量、关键参数（只写给出的值）；\n"
            "  method: 方法——该工具对输入做了什么处理/计算、采用的流程或判读口径（只写给出的或结果可支持的）；\n"
            "  output: 输出——本次结果的关键数值、主要发现、表格要点和可下载文件；\n"
            "  discussion: 讨论结果——这些结果意味着什么、可信度与局限、下一步建议或需要人工核对之处。\n"
            "每个字段写 2–5 句紧凑的说明文字，不要使用 Markdown 标题或代码块，不要输出 JSON 以外的任何文字。"
        )
    else:
        system = (
            "You are the AI Summary module embedded in PlantVirusDB analysis tools. "
            "The user has just run an analysis tool; you receive the actual result excerpt and input parameters shown on the tool page. "
            "Write a structured interpretation grounded ONLY in the supplied material. Never invent numbers, taxa, versions or conclusions. "
            "Return one strict JSON object with exactly these five string fields (English):\n"
            "  background: why this analysis is performed and what biological/methodological question the tool addresses;\n"
            "  input: the data and key parameters actually used (only the values supplied);\n"
            "  method: what the tool does with the input and how its output should be read;\n"
            "  output: the key numbers, main findings, table highlights and downloadable files of this run;\n"
            "  discussion: interpretation, limitations/caveats, and sensible next steps or manual checks.\n"
            "Write 2-5 compact sentences per field. No Markdown headings, no code fences, and nothing outside the JSON object."
        )
    inputs = req.get("inputs")
    try:
        inputs_text = json.dumps(inputs, ensure_ascii=False, sort_keys=True, default=str) if inputs is not None else "(none provided)"
    except (TypeError, ValueError):
        inputs_text = str(inputs)
    user = (
        "TOOL: %s (%s)\nTOOL_DESCRIPTION: %s\nMETHOD_HINT: %s\n\nINPUT_PARAMETERS_JSON:\n%s\n\nRESULT_EXCERPT_FROM_TOOL_PAGE:\n%s"
        % (
            req.get("tool_name") or req.get("tool") or "",
            req.get("tool") or "",
            req.get("tool_description") or "(none provided)",
            req.get("method_hint") or "(none provided)",
            _text(inputs_text, MAX_INPUT_CHARS),
            req.get("result_text") or "",
        )
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def _reply_text(reply: Any) -> str:
    if isinstance(reply, str):
        return reply
    if isinstance(reply, dict):
        try:
            content = (((reply.get("choices") or [{}])[0].get("message") or {}).get("content"))
        except (AttributeError, IndexError, TypeError):
            content = None
        if isinstance(content, str):
            return content
        if isinstance(content, list):
            return "".join(str(part.get("text") or "") for part in content if isinstance(part, dict))
    return str(reply or "")


def parse_summary(reply: Any, req: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Validate the model reply; return ``None`` when unusable."""
    raw = _reply_text(reply).strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
    probes = [raw]
    match = re.search(r"\{.*\}", raw, re.DOTALL)
    if match:
        probes.append(match.group(0))
    value: Any = None
    for probe in probes:
        try:
            value = json.loads(probe)
        except (TypeError, ValueError):
            continue
        if isinstance(value, dict):
            break
    if not isinstance(value, dict):
        return None
    out: Dict[str, Any] = {}
    for field in SUMMARY_FIELDS:
        text = _text(value.get(field), MAX_FIELD_CHARS)
        if not text:
            return None
        out[field] = text
    for field in OPTIONAL_FIELDS:
        text = _text(value.get(field), 400)
        if text:
            out[field] = text
    out["generated_by"] = "llm"
    out["language"] = req.get("lang") or "en"
    return out


def fallback_summary(req: Dict[str, Any], reason: str = "") -> Dict[str, Any]:
    """Deterministic, evidence-only fallback used when the LLM is unavailable."""
    zh = req.get("lang") == "zh"
    tool_name = req.get("tool_name") or req.get("tool") or "analysis tool"
    result = req.get("result_text") or ""
    lines = [ln.strip() for ln in result.splitlines() if ln.strip()]
    excerpt = " | ".join(lines[:12])
    excerpt = _text(excerpt, 900)
    inputs = req.get("inputs")
    if inputs not in (None, "", [], {}):
        try:
            inputs_text = json.dumps(inputs, ensure_ascii=False, sort_keys=True, default=str)
        except (TypeError, ValueError):
            inputs_text = str(inputs)
        inputs_text = _text(inputs_text, 500)
    else:
        inputs_text = ""
    desc = req.get("tool_description") or ""
    method_hint = req.get("method_hint") or ""
    if zh:
        background = (desc + " ") if desc else ""
        background += "本次解读针对 %s 刚刚产生的运行结果。" % tool_name
        out = {
            "background": _text(background, MAX_FIELD_CHARS),
            "input": inputs_text or "输入参数未在页面结果中单独列出；请以原始输入为准。",
            "method": method_hint or ("由 %s 按页面所示流程计算并生成下列结果。" % tool_name),
            "output": excerpt or "未从页面结果中提取到可读文本，请查看图表或下载文件。",
            "discussion": "以上内容为结果摘录式确定性摘要（AI 服务暂不可用或返回格式异常）；请结合原始表格、图表与下载文件核对后再下结论。",
            "limitations": "未调用大语言模型，仅摘录页面结果。",
            "confidence": "low",
            "generated_by": "deterministic_fallback",
            "language": "zh",
        }
    else:
        background = (desc + " ") if desc else ""
        background += "This interpretation refers to the run just produced by %s." % tool_name
        out = {
            "background": _text(background, MAX_FIELD_CHARS),
            "input": inputs_text or "Input parameters were not listed in the page result; refer to the original input.",
            "method": method_hint or ("%s computed the result following the workflow shown on the page." % tool_name),
            "output": excerpt or "No readable text could be extracted from the page result; inspect the charts or downloaded files.",
            "discussion": "This is a deterministic extract-only summary (the AI service is unavailable or returned malformed output); verify it against the original tables, charts and downloaded files before drawing conclusions.",
            "limitations": "No language model was called; this is a direct excerpt of the page result.",
            "confidence": "low",
            "generated_by": "deterministic_fallback",
            "language": "en",
        }
    if reason:
        out["fallback_reason"] = _text(reason, 200)
    return out


def generate_summary(forwarder: Any, req: Dict[str, Any], *, max_tokens: int = 2400,
                     temperature: float = 0.2) -> Dict[str, Any]:
    """Call the OpenAI-compatible forwarder and always return a usable summary.

    Reasoning-capable models spend part of ``max_tokens`` on hidden reasoning
    tokens before the JSON answer starts, so a budget that is fine for a plain
    chat model can cut the five-section JSON off mid-string and look like
    ``invalid_llm_json``.  Start from a generous budget and, if the reply still
    cannot be parsed, retry once with a larger one before falling back.
    """
    if forwarder is None:
        return fallback_summary(req, "llm_not_configured")
    messages = build_messages(req)
    budget = max(700, min(4096, int(max_tokens or 2400)))
    last_reason = "invalid_llm_json"
    for attempt in range(2):
        payload = {
            "messages": messages,
            "temperature": temperature,
            "max_tokens": budget,
            "stream": False,
        }
        try:
            status, data = forwarder(payload)
        except Exception as exc:  # network / provider failure
            return fallback_summary(req, "provider_error:%s" % type(exc).__name__)
        if int(status or 500) >= 400:
            return fallback_summary(req, "provider_status:%s" % status)
        parsed = parse_summary(data, req)
        if parsed is not None:
            return parsed
        last_reason = "invalid_llm_json"
        budget = min(4096, budget + 900)
    return fallback_summary(req, last_reason)


__all__ = [
    "SUMMARY_FIELDS", "normalize_request", "build_messages", "parse_summary",
    "fallback_summary", "generate_summary",
]
