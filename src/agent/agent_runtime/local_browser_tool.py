# -*- coding: utf-8 -*-
"""Registration, description/schema and execution for the browser-local tool bridge.

The tool list, launch URLs and per-tool input limits come from the generated
``browser_tool_registry`` module (single source: data/site/tool_registry.json).
Nothing here executes on the server: the handler validates the request and
returns a local_tool_request directive for the browser workbench.
"""
from __future__ import annotations

import json
from typing import Any, Dict, Optional

from .browser_tool_registry import (
    LOCAL_BROWSER_MAX_INPUTS,
    LOCAL_BROWSER_REUSE_LAST_FOLDER_TOOLS,
    LOCAL_BROWSER_TOOL_IDS,
    LOCAL_BROWSER_TOOLS,
)
from .envelope import ToolError
from .registry import Tool, ToolRegistry

LOCAL_BROWSER_TOOL_DESCRIPTION = (
    "Prepare a browser-local WebAssembly tool job (tool: sdt, phylo, consensus, virus_assembly, "
    "virus_extract, walrus, or docking). Nothing executes on the server: this tool only validates "
    "the request and returns a local_tool_request directive. After the user confirms, "
    "the site assistant queues the job in the browser workbench and opens the matching "
    "local tool page to run it; inputs, outputs and local task records stay in the "
    "browser OPFS workspace (scope local-browser, never the server Task Center). Use "
    "this for browser-local tools instead of submit_analysis. Inputs are UTF-8 text "
    "files: SDT/Phylo/WALRUS need FASTA; Consensus needs the reads/contigs input plus "
    "a reference FASTA with role='reference'; Docking needs receptor (PDB/CIF) and "
    "ligand (SDF/MOL2/SMI/TXT) inputs with role='receptor'/'ligand'; Virus-Assembly "
    "accepts 1 (single-end) or 2 (paired-end R1+R2) FASTQ/FASTA text files. For "
    "Virus-Assembly, inputs may be omitted when params.use_last_folder=true: the "
    "browser tool reuses the folder handle already persisted in IndexedDB (user must "
    "have granted read-write permission once) so no sequence text is sent to the "
    "server. Params follow the tool page (e.g. mode/cluster_threshold for SDT, "
    "trim_method/tree_method for Phylo, input_mode for Consensus, "
    "exhaustiveness/engine for Docking; Virus-Assembly: assembler, spades_mode, "
    "threads, kmers, preprocess, sample_pct, max_pairs, already_viral)."
)


def _obj(props: Dict[str, Any], required: Optional[list[str]] = None) -> Dict[str, Any]:
    schema: Dict[str, Any] = {
        "type": "object",
        "properties": props,
        "additionalProperties": False,
    }
    if required:
        schema["required"] = required
    return schema


def local_browser_tool_input_schema() -> Dict[str, Any]:
    return _obj({
        "tool": {"type": "string", "enum": list(LOCAL_BROWSER_TOOL_IDS)},
        "title": {"type": "string", "maxLength": 160},
        "inputs": {
            "type": "array",
            "minItems": 0,
            "maxItems": max(LOCAL_BROWSER_MAX_INPUTS.values()) if LOCAL_BROWSER_MAX_INPUTS else 4,
            "items": _obj({
                "name": {"type": "string", "minLength": 1, "maxLength": 160},
                "content": {"type": "string", "minLength": 1, "maxLength": 2000000},
                "mime": {"type": "string", "maxLength": 100},
                "role": {"type": "string", "enum": ["", "main", "reference", "receptor", "ligand"]},
            }, required=["name", "content"]),
        },
        "params": {"type": "object"},
    }, required=["tool"])


def local_browser_tool(args: Dict[str, Any], public_base: str = "") -> Any:
    tool = str(args.get("tool") or "").strip().lower()
    meta = LOCAL_BROWSER_TOOLS.get(tool)
    if not meta:
        raise ToolError("invalid_arguments", "tool must be one of: %s" % ", ".join(sorted(LOCAL_BROWSER_TOOLS)))
    params = args.get("params") or {}
    if not isinstance(params, dict) or len(json.dumps(params, ensure_ascii=False, default=str)) > 20000:
        raise ToolError("invalid_arguments", "params must be a small JSON object")
    max_inputs = int(LOCAL_BROWSER_MAX_INPUTS.get(tool, 4))
    reuse_folder = tool in LOCAL_BROWSER_REUSE_LAST_FOLDER_TOOLS
    use_last_folder = reuse_folder and params.get("use_last_folder") is True
    raw_inputs = args.get("inputs")
    if raw_inputs is None:
        raw_inputs = []
    if not isinstance(raw_inputs, list):
        raise ToolError("invalid_arguments", "inputs must be a list")
    if use_last_folder and raw_inputs:
        raise ToolError("invalid_arguments", "provide either inputs or params.use_last_folder=true, not both")
    if reuse_folder and len(raw_inputs) > max_inputs:
        label = "Virus-Extract" if tool == "virus_extract" else (
            "Virus-Assembly" if tool == "virus_assembly" else meta["name"])
        suffix = " (R1 + R2)" if max_inputs == 2 else ""
        raise ToolError("invalid_arguments", label + " accepts at most %d files%s" % (max_inputs, suffix))
    if not use_last_folder and not (1 <= len(raw_inputs) <= max_inputs):
        msg = "inputs must contain 1-%d text files" % max_inputs
        if reuse_folder:
            msg += " (or omit inputs and set params.use_last_folder=true to reuse the browser folder handle)"
        raise ToolError("invalid_arguments", msg)
    inputs = []
    total = 0
    for i, item in enumerate(raw_inputs):
        if not isinstance(item, dict):
            raise ToolError("invalid_arguments", "inputs[%d] must be an object" % i)
        name = str(item.get("name") or "").strip()
        if not name or len(name) > 160 or "/" in name or "\\" in name or any(ord(ch) < 32 for ch in name) or name in (".", ".."):
            raise ToolError("invalid_arguments", "inputs[%d].name must be a simple file name" % i)
        content = item.get("content")
        if not isinstance(content, str) or not content.strip():
            raise ToolError("invalid_arguments", "inputs[%d].content must be non-empty text" % i)
        total += len(content)
        if total > 3000000:
            raise ToolError("invalid_arguments", "total input text exceeds 3,000,000 characters")
        mime = str(item.get("mime") or "text/plain")[:100]
        role = str(item.get("role") or "")
        if role not in ("", "main", "reference", "receptor", "ligand"):
            raise ToolError("invalid_arguments", "inputs[%d].role is not supported" % i)
        inputs.append({"name": name, "content": content, "mime": mime, "role": role})
    title = str(args.get("title") or meta["name"]).strip()[:160] or meta["name"]
    base = (public_base or "").rstrip("/")
    request = {
        "tool": tool,
        "tool_name": meta["name"],
        "title": title,
        "launch_url": meta["launch_url"],
        "inputs": inputs,
        "params": params,
        "workbench_url": base + "/local-workbench.html",
        "homepage": base + "/",
        "task_scope": "local-browser",
        "execution": "browser-client",
        "reuse_last_folder": use_last_folder,
        "message": ("Prepared only; no server-side execution. After confirmation, use the "
                    "local tool card/button in the assistant to run it in the browser workbench."
                    + (" Reuses the last selected local input/output folder; no sequence content is sent." if use_last_folder else "")),
    }
    return {"status": "awaiting_browser_execution", "local_tool_request": request}


def register_local_browser_tool(registry: ToolRegistry, public_base: str = "") -> None:
    registry.register(Tool(
        name="local_browser_tool",
        title="Prepare a browser-local WASM tool job",
        description=LOCAL_BROWSER_TOOL_DESCRIPTION,
        input_schema=local_browser_tool_input_schema(),
        read_only=False,
        idempotent=False,
        destructive=False,
        handler=lambda args, ctx: local_browser_tool(args, public_base=public_base),
        help_url="/help/mcp.html#tools",
    ))
