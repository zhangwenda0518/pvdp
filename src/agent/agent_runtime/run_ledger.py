# -*- coding: utf-8 -*-
"""Unified run ledger for Agent turns and fast-path lookups.

One row per completed (or failed) execution in ``agent_runs`` plus ordered
``agent_run_events`` rows for each tool step, verification result and summary.
The ledger is intentionally a queryable, append-only record: it never drives
runtime behaviour, it is the single source of truth for "what ran, with which
parameters, at which data snapshot, at what cost and with which outcome".

Storage is SQLite (same deployment profile as the rest of the agent stores);
all writes are bounded JSON so a runaway payload cannot bloat the ledger.
"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

MAX_JSON_CHARS = 24000
MAX_EVENT_JSON_CHARS = 8000
DEFAULT_LIST_LIMIT = 20
MAX_LIST_LIMIT = 100


def _json(value: Any, limit: int = MAX_JSON_CHARS) -> str:
    try:
        text = json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)
    except (TypeError, ValueError):
        text = json.dumps(str(value), ensure_ascii=False)
    if len(text) > limit:
        text = text[: max(1, limit - 1)] + "…"
    return text


def _loads(text: Any) -> Any:
    if not isinstance(text, str) or not text:
        return None
    try:
        return json.loads(text)
    except (TypeError, ValueError):
        return None


def _int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _float(value: Any, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


class RunLedger:
    """SQLite-backed append-only ledger for agent executions."""

    def __init__(self, path: str):
        self.path = str(path)
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.path, check_same_thread=False, timeout=15.0)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            try:
                self._conn.execute("PRAGMA journal_mode=WAL")
            except sqlite3.Error:
                pass
            try:
                self._conn.execute("PRAGMA synchronous=NORMAL")
            except sqlite3.Error:
                pass
            self._init_schema()

    def _init_schema(self) -> None:
        self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS agent_runs (
                run_id TEXT PRIMARY KEY,
                request_id TEXT DEFAULT '',
                trace_id TEXT DEFAULT '',
                conversation_id TEXT DEFAULT '',
                project_id TEXT DEFAULT '',
                owner TEXT DEFAULT '',
                kind TEXT DEFAULT 'chat',
                mode TEXT DEFAULT 'fast',
                status TEXT DEFAULT 'running',
                question TEXT DEFAULT '',
                answer TEXT DEFAULT '',
                started_at REAL DEFAULT 0,
                finished_at REAL DEFAULT 0,
                duration_ms REAL DEFAULT 0,
                tool_calls INTEGER DEFAULT 0,
                tool_errors INTEGER DEFAULT 0,
                prompt_tokens INTEGER DEFAULT 0,
                completion_tokens INTEGER DEFAULT 0,
                total_tokens INTEGER DEFAULT 0,
                cost_usd REAL DEFAULT 0,
                answer_status TEXT DEFAULT '',
                verification_status TEXT DEFAULT '',
                summary_by TEXT DEFAULT '',
                error_code TEXT DEFAULT '',
                error_message TEXT DEFAULT '',
                model TEXT DEFAULT '',
                provider TEXT DEFAULT '',
                data_version TEXT DEFAULT '',
                corpus_version TEXT DEFAULT '',
                meta_json TEXT DEFAULT '{}'
            );
            CREATE TABLE IF NOT EXISTS agent_run_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id TEXT NOT NULL,
                seq INTEGER DEFAULT 0,
                ts REAL DEFAULT 0,
                kind TEXT DEFAULT '',
                name TEXT DEFAULT '',
                status TEXT DEFAULT '',
                duration_ms REAL DEFAULT 0,
                payload_json TEXT DEFAULT '{}'
            );
            CREATE INDEX IF NOT EXISTS idx_agent_runs_owner_started
                ON agent_runs(owner, started_at DESC);
            CREATE INDEX IF NOT EXISTS idx_agent_runs_conversation
                ON agent_runs(conversation_id, started_at DESC);
            CREATE INDEX IF NOT EXISTS idx_agent_run_events_run
                ON agent_run_events(run_id, seq, id);
            """
        )
        self._conn.commit()

    # ------------------------------------------------------------------ writes
    def start_run(self, *, kind: str = "chat", question: str = "", request_id: str = "",
                  trace_id: str = "", conversation_id: str = "", project_id: str = "",
                  owner: str = "", mode: str = "fast", model: str = "",
                  provider: str = "", run_id: Optional[str] = None,
                  meta: Optional[Dict[str, Any]] = None) -> str:
        rid = str(run_id or ("run_" + uuid.uuid4().hex[:20]))
        now = time.time()
        with self._lock:
            self._conn.execute(
                """INSERT OR REPLACE INTO agent_runs
                   (run_id, request_id, trace_id, conversation_id, project_id, owner,
                    kind, mode, status, question, started_at, model, provider, meta_json)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (rid, str(request_id or ""), str(trace_id or ""),
                 str(conversation_id or ""), str(project_id or ""), str(owner or ""),
                 str(kind or "chat"), str(mode or "fast"), "running",
                 str(question or "")[:4000], now, str(model or ""),
                 str(provider or ""), _json(meta or {})))
            self._conn.commit()
        return rid

    def record_event(self, run_id: str, kind: str, *, name: str = "", status: str = "",
                     duration_ms: Optional[float] = None, payload: Any = None,
                     ts: Optional[float] = None) -> int:
        with self._lock:
            row = self._conn.execute(
                "SELECT COALESCE(MAX(seq), 0) AS m FROM agent_run_events WHERE run_id = ?",
                (run_id,)).fetchone()
            seq = _int(row["m"] if row is not None else 0) + 1
            cur = self._conn.execute(
                """INSERT INTO agent_run_events
                   (run_id, seq, ts, kind, name, status, duration_ms, payload_json)
                   VALUES (?,?,?,?,?,?,?,?)""",
                (run_id, seq, float(ts if ts is not None else time.time()),
                 str(kind or ""), str(name or ""), str(status or ""),
                 _float(duration_ms, 0.0), _json(payload if payload is not None else {},
                                                 MAX_EVENT_JSON_CHARS)))
            self._conn.commit()
            return _int(cur.lastrowid)

    def record_events(self, run_id: str, events: Iterable[Dict[str, Any]]) -> int:
        count = 0
        for ev in events or []:
            if not isinstance(ev, dict):
                continue
            self.record_event(
                run_id, str(ev.get("kind") or ""), name=str(ev.get("name") or ""),
                status=str(ev.get("status") or ""), duration_ms=ev.get("duration_ms"),
                payload=ev.get("payload"), ts=ev.get("ts"))
            count += 1
        return count

    def finish_run(self, run_id: str, *, status: str = "ok", answer: str = "",
                   duration_ms: Optional[float] = None, tool_calls: int = 0,
                   tool_errors: int = 0, prompt_tokens: int = 0,
                   completion_tokens: int = 0, total_tokens: int = 0,
                   cost_usd: float = 0.0, answer_status: str = "",
                   verification_status: str = "", summary_by: str = "",
                   error_code: str = "", error_message: str = "",
                   model: str = "", provider: str = "", data_version: str = "",
                   corpus_version: str = "", meta: Optional[Dict[str, Any]] = None) -> bool:
        now = time.time()
        with self._lock:
            row = self._conn.execute(
                "SELECT started_at, meta_json FROM agent_runs WHERE run_id = ?",
                (run_id,)).fetchone()
            if row is None:
                return False
            if duration_ms is None:
                duration_ms = max(0.0, (now - _float(row["started_at"], now)) * 1000.0)
            merged_meta = _loads(row["meta_json"])
            if not isinstance(merged_meta, dict):
                merged_meta = {}
            if isinstance(meta, dict):
                merged_meta.update(meta)
            self._conn.execute(
                """UPDATE agent_runs SET status=?, answer=?, finished_at=?, duration_ms=?,
                   tool_calls=?, tool_errors=?, prompt_tokens=?, completion_tokens=?,
                   total_tokens=?, cost_usd=?, answer_status=?, verification_status=?,
                   summary_by=?, error_code=?, error_message=?, model=?, provider=?,
                   data_version=?, corpus_version=?, meta_json=?
                   WHERE run_id=?""",
                (str(status or "ok"), str(answer or "")[:MAX_JSON_CHARS], now,
                 round(_float(duration_ms, 0.0), 1), _int(tool_calls), _int(tool_errors),
                 _int(prompt_tokens), _int(completion_tokens), _int(total_tokens),
                 float(_float(cost_usd, 0.0)), str(answer_status or ""),
                 str(verification_status or ""), str(summary_by or ""),
                 str(error_code or ""), str(error_message or "")[:1000],
                 str(model or ""), str(provider or ""), str(data_version or ""),
                 str(corpus_version or ""), _json(merged_meta), run_id))
            self._conn.commit()
        return True

    # ------------------------------------------------------------------- reads
    @staticmethod
    def _run_row(row: sqlite3.Row, *, with_answer: bool = True) -> Dict[str, Any]:
        item = {
            "run_id": row["run_id"],
            "request_id": row["request_id"],
            "trace_id": row["trace_id"],
            "conversation_id": row["conversation_id"],
            "project_id": row["project_id"],
            "kind": row["kind"],
            "mode": row["mode"],
            "status": row["status"],
            "question": row["question"],
            "started_at": row["started_at"],
            "finished_at": row["finished_at"],
            "duration_ms": row["duration_ms"],
            "tool_calls": row["tool_calls"],
            "tool_errors": row["tool_errors"],
            "prompt_tokens": row["prompt_tokens"],
            "completion_tokens": row["completion_tokens"],
            "total_tokens": row["total_tokens"],
            "cost_usd": row["cost_usd"],
            "answer_status": row["answer_status"],
            "verification_status": row["verification_status"],
            "summary_by": row["summary_by"],
            "error_code": row["error_code"],
            "error_message": row["error_message"],
            "model": row["model"],
            "provider": row["provider"],
            "data_version": row["data_version"],
            "corpus_version": row["corpus_version"],
            "meta": _loads(row["meta_json"]) or {},
        }
        if with_answer:
            item["answer"] = row["answer"]
        return item

    def get_run(self, run_id: str, *, owner: Optional[str] = None,
                with_events: bool = True) -> Optional[Dict[str, Any]]:
        rid = str(run_id or "").strip()
        if not rid:
            return None
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM agent_runs WHERE run_id = ?", (rid,)).fetchone()
            if row is None:
                return None
            if owner is not None and str(row["owner"] or "") != str(owner or ""):
                return None
            item = self._run_row(row)
            if with_events:
                events = self._conn.execute(
                    """SELECT id, seq, ts, kind, name, status, duration_ms, payload_json
                       FROM agent_run_events WHERE run_id = ? ORDER BY seq ASC, id ASC""",
                    (rid,)).fetchall()
                item["events"] = [{
                    "id": ev["id"], "seq": ev["seq"], "ts": ev["ts"],
                    "kind": ev["kind"], "name": ev["name"], "status": ev["status"],
                    "duration_ms": ev["duration_ms"],
                    "payload": _loads(ev["payload_json"]) or {},
                } for ev in events]
        return item

    def list_runs(self, *, owner: Optional[str] = None,
                  conversation_id: Optional[str] = None, kind: Optional[str] = None,
                  status: Optional[str] = None, limit: int = DEFAULT_LIST_LIMIT,
                  offset: int = 0) -> List[Dict[str, Any]]:
        limit = max(1, min(MAX_LIST_LIMIT, _int(limit, DEFAULT_LIST_LIMIT)))
        offset = max(0, _int(offset, 0))
        clauses: List[str] = []
        params: List[Any] = []
        if owner is not None:
            clauses.append("owner = ?")
            params.append(str(owner or ""))
        if conversation_id:
            clauses.append("conversation_id = ?")
            params.append(str(conversation_id))
        if kind:
            clauses.append("kind = ?")
            params.append(str(kind))
        if status:
            clauses.append("status = ?")
            params.append(str(status))
        where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
        sql = ("SELECT * FROM agent_runs" + where +
               " ORDER BY started_at DESC, rowid DESC LIMIT ? OFFSET ?")
        with self._lock:
            rows = self._conn.execute(sql, params + [limit, offset]).fetchall()
        return [self._run_row(r, with_answer=False) for r in rows]

    def stats(self, *, owner: Optional[str] = None) -> Dict[str, Any]:
        where = ""
        params: List[Any] = []
        if owner is not None:
            where = " WHERE owner = ?"
            params.append(str(owner or ""))
        with self._lock:
            row = self._conn.execute(
                """SELECT COUNT(*) AS total,
                          SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) AS ok,
                          SUM(CASE WHEN status NOT IN ('ok', 'running') THEN 1 ELSE 0 END) AS failed,
                          AVG(CASE WHEN duration_ms > 0 THEN duration_ms END) AS avg_ms,
                          SUM(tool_calls) AS tool_calls, SUM(tool_errors) AS tool_errors,
                          SUM(total_tokens) AS total_tokens, SUM(cost_usd) AS cost_usd
                   FROM agent_runs""" + where, params).fetchone()
            by_kind = self._conn.execute(
                "SELECT kind, COUNT(*) AS n FROM agent_runs" + where +
                " GROUP BY kind ORDER BY n DESC", params).fetchall()
            by_status = self._conn.execute(
                "SELECT status, COUNT(*) AS n FROM agent_runs" + where +
                " GROUP BY status ORDER BY n DESC", params).fetchall()
        total = _int(row["total"] if row is not None else 0)
        ok = _int(row["ok"] if row is not None else 0)
        return {
            "total": total,
            "ok": ok,
            "failed": _int(row["failed"] if row is not None else 0),
            "success_rate": round(ok / total, 4) if total else None,
            "avg_duration_ms": (round(_float(row["avg_ms"]), 1)
                                if row is not None and row["avg_ms"] is not None else None),
            "tool_calls": _int(row["tool_calls"] if row is not None else 0),
            "tool_errors": _int(row["tool_errors"] if row is not None else 0),
            "total_tokens": _int(row["total_tokens"] if row is not None else 0),
            "cost_usd": round(_float(row["cost_usd"] if row is not None else 0.0), 8),
            "by_kind": {r["kind"]: r["n"] for r in by_kind},
            "by_status": {r["status"]: r["n"] for r in by_status},
        }


__all__ = ["RunLedger"]
