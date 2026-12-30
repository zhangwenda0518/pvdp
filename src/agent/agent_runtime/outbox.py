# -*- coding: utf-8 -*-
"""Persistent stream outbox helpers: event levels and closing summaries."""
from __future__ import annotations

import re
from typing import Any, Dict, Tuple

OUTBOX_LEVELS = ("L0", "L1", "L2")

_PROGRESS_EVENTS = frozenset({
    "status", "thinking", "queue", "tool-start", "tool-end", "tool_result",
    "tool-panel", "tool-limit", "citations", "deep-stage",
    "compress-start", "compress-end",
})
_MESSAGE_EVENTS = frozenset({"text-delta", "answer-reset", "reset"})


def classify_outbox_event(event: str, data: Any = None) -> Tuple[str, str]:
    """Map a stream event to ``(kind, level)``.

    ``L0`` is silent/internal, ``L1`` belongs in the main conversation (and may
    be folded in the UI progress timeline), ``L2`` interrupts (errors and
    approval/confirmation requests).
    """
    name = str(event or "message").strip().lower()
    payload = data if isinstance(data, dict) else {}
    if name in ("ping", "heartbeat", "metric", "telemetry"):
        return "progress", "L0"
    if name in ("error", "fatal"):
        return "closing", "L2"
    if name in ("approval", "question", "confirm", "confirmation"):
        return "approval" if name in ("approval", "confirm", "confirmation") else "question", "L2"
    if name == "done":
        stopped = str(payload.get("stopped") or "")
        if stopped == "confirmation_required" or payload.get("pending_calls") or payload.get("pending_confirmations"):
            return "approval", "L2"
        return "closing", "L1"
    if name in _MESSAGE_EVENTS:
        return "message", "L1"
    if name in _PROGRESS_EVENTS:
        return "progress", "L1"
    if name in ("message", "closing"):
        return name, "L1"
    return "progress", "L1"


def build_outbox_frame(*, event: str, data: Any, cursor: int = 0,
                       kind: str = "", level: str = "",
                       created_at: float = 0.0) -> Dict[str, Any]:
    """Build the NDJSON frame emitted to clients (cursor/id included)."""
    kind_value, level_value = classify_outbox_event(event, data)
    kind_value = str(kind or kind_value)
    level_value = str(level or level_value).upper()
    if level_value not in OUTBOX_LEVELS:
        level_value = "L1"
    payload = data if isinstance(data, dict) else {"value": data}
    frame: Dict[str, Any] = {"event": str(event), "data": payload}
    if cursor:
        frame.update({
            "id": int(cursor),
            "cursor": int(cursor),
            "seq": int(cursor),
            "kind": kind_value,
            "level": level_value,
        })
    return frame


def _has_cjk(text: str) -> bool:
    return bool(re.search(r"[\u4e00-\u9fff]", text or ""))


def build_closing_summary(payload: Any, *, max_chars: int = 450) -> str:
    """Build a bounded, conclusion-first closing summary (<=450 chars)."""
    if not isinstance(payload, dict):
        return str(payload or "").strip()[:max_chars]
    limit = max(40, min(450, int(max_chars or 450)))
    pending = payload.get("pending_calls") if isinstance(payload.get("pending_calls"), list) else []
    stopped = str(payload.get("stopped") or "")
    if stopped == "confirmation_required" or pending:
        tools = []
        for item in pending[:4]:
            if isinstance(item, dict):
                name = str(item.get("tool") or item.get("name") or "").strip()
                if name and name not in tools:
                    tools.append(name)
        if _has_cjk(str(payload.get("answer") or "")):
            text = "需要你确认后继续执行：" + ("、".join(tools) if tools else "存在待确认操作")
        else:
            text = ("Confirmation required before continuing: "
                    + (", ".join(tools) if tools else "pending action"))
    else:
        text = str(payload.get("answer") or payload.get("message") or payload.get("error") or "").strip()
        if not text:
            text = str(payload.get("closing_summary") or "").strip()
    # Collapse Markdown whitespace but keep the leading conclusion intact.
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""
    if len(text) <= limit:
        return text
    head = text[:limit - 1]
    # Prefer a sentence boundary if it is not too short.
    cut = max(head.rfind("。"), head.rfind("！"), head.rfind("？"),
              head.rfind(". "), head.rfind("; "), head.rfind("；"))
    if cut >= max(40, limit // 3):
        return head[:cut + 1].rstrip() + "…"
    return head.rstrip() + "…"


def attach_closing_summary(payload: Any) -> Dict[str, Any]:
    if isinstance(payload, dict):
        payload["closing_summary"] = build_closing_summary(payload)
    return payload
