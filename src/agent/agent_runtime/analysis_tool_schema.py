# -*- coding: utf-8 -*-
"""Analysis tool schema/registry, parameter validation, descriptions and local plan."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from .envelope import ToolError

_REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_SCHEMA_PATH = _REPO_ROOT / "data" / "site" / "analysis_tools.json"
MAX_FASTA_BYTES = 2_000_000


def load_analysis_schema(schema_path: Optional[Path] = None) -> Dict[str, Any]:
    path = Path(schema_path) if schema_path else DEFAULT_SCHEMA_PATH
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise ToolError("schema_unavailable", "analysis tool schema not readable") from exc
    except ValueError as exc:
        raise ToolError("schema_unavailable", "analysis tool schema is invalid JSON") from exc
    if not isinstance(data, dict) or not isinstance(data.get("tools"), list):
        raise ToolError("schema_unavailable", "analysis tool schema has no tools list")
    return data


def _tools_by_id(schema: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    return {t["id"]: t for t in schema.get("tools", []) if isinstance(t, dict) and t.get("id")}


def _param_brief(p: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "key": p.get("key"),
        "type": p.get("type"),
        "default": p.get("default"),
        "min": p.get("min"),
        "max": p.get("max"),
        "unit": p.get("unit"),
        "options": [o.get("value") if isinstance(o, dict) else o for o in (p.get("options") or [])],
        "advanced": bool(p.get("advanced")),
        "help": p.get("help") or p.get("help_zh") or "",
    }


def validate_analysis_params(tool: Dict[str, Any], params: Dict[str, Any]) -> Dict[str, Any]:
    """Validate submitted params against the schema (types, ranges, options)."""
    if not isinstance(params, dict):
        raise ToolError("invalid_arguments", "params must be an object")
    spec = {p["key"]: p for p in tool.get("params") or [] if isinstance(p, dict) and p.get("key")}
    unknown = sorted(set(params.keys()) - set(spec.keys()))
    if unknown:
        raise ToolError("invalid_arguments", "unknown parameter(s) for %s: %s (see list_analysis_tools)" % (
            tool["id"], ", ".join(unknown)))
    clean: Dict[str, Any] = {}
    for key, value in params.items():
        p = spec[key]
        ptype = p.get("type")
        if ptype in ("number", "range"):
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                if isinstance(value, str):
                    try:
                        value = float(value) if "." in value else int(value)
                    except ValueError:
                        raise ToolError("invalid_arguments", "%s must be a number" % key)
                else:
                    raise ToolError("invalid_arguments", "%s must be a number" % key)
            if p.get("min") is not None and value < p["min"]:
                raise ToolError("invalid_arguments", "%s must be >= %s" % (key, p["min"]))
            if p.get("max") is not None and value > p["max"]:
                raise ToolError("invalid_arguments", "%s must be <= %s" % (key, p["max"]))
        elif ptype == "select":
            allowed = [str(o.get("value")) if isinstance(o, dict) else str(o) for o in (p.get("options") or [])]
            if str(value) not in allowed:
                raise ToolError("invalid_arguments", "%s must be one of: %s" % (key, ", ".join(allowed)))
            value = str(value)
        elif ptype == "checkbox":
            if not isinstance(value, bool):
                raise ToolError("invalid_arguments", "%s must be true or false" % key)
        elif ptype == "text":
            if not isinstance(value, str):
                raise ToolError("invalid_arguments", "%s must be a string" % key)
            if len(value) > 500:
                raise ToolError("invalid_arguments", "%s is too long (max 500 chars)" % key)
        else:
            if not isinstance(value, (str, int, float, bool)):
                raise ToolError("invalid_arguments", "%s has an unsupported type" % key)
        clean[key] = value
    return clean


def _validate_fasta_text(fasta: str, max_sequences: Optional[int] = None) -> Dict[str, Any]:
    if not isinstance(fasta, str) or not fasta.strip():
        raise ToolError("invalid_arguments", "fasta must be a non-empty FASTA string")
    raw = fasta.encode("utf-8", errors="ignore")
    if len(raw) > MAX_FASTA_BYTES:
        raise ToolError("invalid_arguments", "fasta exceeds %d bytes" % MAX_FASTA_BYTES)
    records = [line.strip() for line in fasta.splitlines() if line.strip().startswith(">")]
    if not records:
        raise ToolError("invalid_arguments", "fasta has no '>' header lines")
    if max_sequences and len(records) > int(max_sequences):
        raise ToolError("invalid_arguments", "fasta has %d records; max_sequences is %d" % (
            len(records), int(max_sequences)))
    return {"records": len(records), "chars": len(fasta)}


def _param_value_overrides(tool: Dict[str, Any], params: Dict[str, Any]) -> List[Dict[str, Any]]:
    spec = {p["key"]: p for p in tool.get("params") or [] if isinstance(p, dict) and p.get("key")}
    rows: List[Dict[str, Any]] = []
    for key, p in spec.items():
        if key in params:
            value, source = params[key], "override"
        else:
            default = p.get("default")
            if default in (None, ""):
                continue
            value, source = default, "default"
        rows.append({
            "key": key, "value": value, "source": source, "type": p.get("type"),
            "unit": p.get("unit"), "help": p.get("help") or "",
        })
    return rows


def build_local_plan(tool_id: str, input_file: str, params: Dict[str, Any],
                     schema: Dict[str, Any], public_base: str = "") -> Dict[str, Any]:
    tools = _tools_by_id(schema)
    tool = tools.get(tool_id)
    if not tool:
        raise ToolError("invalid_arguments", "unknown tool %r; call list_analysis_tools()" % tool_id)
    clean = validate_analysis_params(tool, params or {})
    if not isinstance(input_file, str) or not input_file.strip() or "\x00" in input_file:
        raise ToolError("invalid_arguments", "input_file must be a relative filename")
    input_file = input_file.strip()
    params_json = json.dumps(clean, ensure_ascii=False, separators=(",", ":"))
    base = (public_base or "").rstrip("/")
    curl = (
        'curl -sS -X POST "{base}/analyze/api/jobs" \\\n'
        '  -F "fasta=@{input}" \\\n'
        '  -F "params={params}" \\\n'
        '  -F "title={title}"'.format(
            base=base, input=input_file,
            params=params_json.replace('"', '\\"'),
            title="%s (%s)" % (tool.get("name", tool_id), input_file),
        )
    )
    overrides = [r for r in _param_value_overrides(tool, clean) if r["source"] == "override"]
    notes = ["Nothing was executed on the server: this is a local plan to review first."]
    if tool.get("launch_url"):
        notes.append("Browser workbench: %s%s" % (base, tool["launch_url"]))
    return {
        "tool": tool_id,
        "name": tool.get("name") or tool_id,
        "name_zh": tool.get("name_zh") or "",
        "input_file": input_file,
        "kind": tool.get("kind") or "",
        "launch_url": (base + tool.get("launch_url", "")) if tool.get("launch_url") else "",
        "help_url": (base + tool.get("help_url", "")) if tool.get("help_url") else "",
        "parameters": _param_value_overrides(tool, clean),
        "overrides": overrides,
        "steps": [
            {"action": "submit", "method": "POST", "url": base + "/analyze/api/jobs",
             "curl": curl,
             "body": {"fasta": "@" + input_file, "params": clean,
                      "title": "%s (%s)" % (tool.get("name", tool_id), input_file)}},
            {"action": "status", "method": "GET", "url": base + "/analyze/api/jobs/<job_id>"},
            {"action": "result", "method": "GET", "url": base + "/analyze/api/jobs/<job_id>/result"},
            {"action": "download", "method": "GET", "url": base + "/analyze/api/jobs/<job_id>/download.zip"},
        ],
        "notes": notes,
    }


