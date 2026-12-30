# -*- coding: utf-8 -*-
"""SQLite task store + single-worker runner for PVDB agent tasks.

Implements the task lifecycle PhageAgent-MCP exposes over MCP:

* ``submit_analysis`` -> returns ``task_id`` immediately; optional
  ``idempotency_key`` prevents duplicate work on retry;
* ``get_analysis_status`` -> ``queued|working|completed|failed|cancelled`` plus
  progress, stage, message and ``retry_in`` hint;
* ``get_analysis_result`` -> summary, deliverables, provenance (only when done);
* ``reply_analysis`` -> continue a finished/failed/cancelled task in the same
  session (queued again; earlier events/input kept);
* ``cancel_analysis`` -> stop a queued/working task at its next checkpoint;
* ``list_analyses`` -> this token's recent tasks, newest first.

The store is deliberately thin; the actual work is a handler callable
registered per task ``kind`` (e.g. ``analyze`` wraps ``POST /analyze/api/jobs``,
future kinds can wrap TaxaBLAST/evolution/fold jobs).  A handler receives
``(task, ctx)`` and calls ``ctx.progress(...)``; it may raise
:class:`TaskCancelled` at checkpoints.
"""
from __future__ import annotations

import heapq
import json
import os
import queue
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

STATUSES = ("queued", "working", "completed", "failed", "cancelled", "blocked")
ACTIVE_STATUSES = ("queued", "working")
TERMINAL_STATUSES = ("completed", "failed", "cancelled")
REPLYABLE_STATUSES = ("completed", "failed", "cancelled")
DEFAULT_TASK_MAX_ATTEMPTS = 3
DEFAULT_TASK_RETRY_BASE_S = 5.0
DEFAULT_TASK_RETRY_FACTOR = 3.0
DEFAULT_TASK_RETRY_MAX_S = 300.0
DEFAULT_TASK_LEASE_SECONDS = 1800.0
DEFAULT_RETRYABLE_KINDS = (
    "analyze", "taxablast", "evolution", "fold", "similarity",
)
# Kinds that may be re-run after a crashed worker's lease expires even though
# ordinary handler exceptions for them are not retried by kind.
DEFAULT_LEASE_RETRY_KINDS = ("agent_session",)


class TaskCancelled(Exception):
    """Raised by a handler when it observes the task was cancelled."""


class TaskRetryableError(RuntimeError):
    """Raised by a handler when a failure is transient and retry is safe."""


def _env_float(name: str, default: float, minimum: float = 0.0,
               maximum: float = 86400.0) -> float:
    try:
        value = float(os.environ.get(name, "") or default)
    except (TypeError, ValueError):
        value = float(default)
    return max(float(minimum), min(float(maximum), value))


def _env_int(name: str, default: int, minimum: int = 1,
             maximum: int = 10) -> int:
    try:
        value = int(os.environ.get(name, "") or default)
    except (TypeError, ValueError):
        value = int(default)
    return max(int(minimum), min(int(maximum), value))


def _retryable_kinds_from_env() -> List[str]:
    raw = str(os.environ.get("PVDB_AGENT_TASK_RETRY_KINDS", "") or "").strip()
    if not raw:
        return list(DEFAULT_RETRYABLE_KINDS)
    return [part.strip() for part in raw.split(",") if part.strip()]


def _lease_seconds_from_env() -> float:
    return _env_float("PVDB_AGENT_TASK_LEASE_S", DEFAULT_TASK_LEASE_SECONDS, 5.0, 86400.0)


def _lease_retry_kinds_from_env() -> List[str]:
    raw = str(os.environ.get("PVDB_AGENT_TASK_LEASE_RETRY_KINDS", "") or "").strip()
    if not raw:
        return list(DEFAULT_LEASE_RETRY_KINDS)
    return [part.strip() for part in raw.split(",") if part.strip()]


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class TaskStore:
    def __init__(self, db_path: str):
        self.db_path = str(db_path)
        Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._init()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=15000")
        return conn

    @contextmanager
    def _session(self):
        conn = self._connect()
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init(self) -> None:
        with self._session() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS agent_tasks (
                    task_id TEXT PRIMARY KEY,
                    token_id TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'analysis',
                    instructions TEXT NOT NULL,
                    status TEXT NOT NULL,
                    progress INTEGER NOT NULL DEFAULT 0,
                    stage TEXT NOT NULL DEFAULT '',
                    message TEXT NOT NULL DEFAULT '',
                    input_json TEXT NOT NULL DEFAULT '{}',
                    deliverables_json TEXT NOT NULL DEFAULT '[]',
                    provenance_json TEXT NOT NULL DEFAULT '{}',
                    result_json TEXT NOT NULL DEFAULT '',
                    provider_job_id TEXT NOT NULL DEFAULT '',
                    error TEXT NOT NULL DEFAULT '',
                    idempotency_key TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    finished_at TEXT NOT NULL DEFAULT '',
                    depends_on_json TEXT NOT NULL DEFAULT '[]',
                    claimed_by TEXT NOT NULL DEFAULT '',
                    claimed_at TEXT NOT NULL DEFAULT '',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    next_run_at TEXT NOT NULL DEFAULT ''
                )
                """
            )
            task_columns = {r[1] for r in conn.execute("PRAGMA table_info(agent_tasks)")}
            for col_name, decl in (("depends_on_json", "TEXT NOT NULL DEFAULT '[]'"),
                                   ("claimed_by", "TEXT NOT NULL DEFAULT ''"),
                                   ("claimed_at", "TEXT NOT NULL DEFAULT ''"),
                                   ("attempts", "INTEGER NOT NULL DEFAULT 0"),
                                   ("next_run_at", "TEXT NOT NULL DEFAULT ''")):
                if col_name not in task_columns:
                    conn.execute("ALTER TABLE agent_tasks ADD COLUMN %s %s" % (col_name, decl))
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS agent_task_notifications (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    token_id TEXT NOT NULL,
                    task_id TEXT NOT NULL DEFAULT '',
                    kind TEXT NOT NULL,
                    body TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    delivered_at TEXT NOT NULL DEFAULT '',
                    UNIQUE(token_id, task_id, kind)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS agent_task_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    task_id TEXT NOT NULL,
                    ts TEXT NOT NULL,
                    event TEXT NOT NULL,
                    detail TEXT NOT NULL DEFAULT ''
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_agent_tasks_token ON agent_tasks(token_id, created_at DESC)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_agent_task_events_task ON agent_task_events(task_id, id)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_agent_tasks_queue "
                "ON agent_tasks(status, next_run_at, created_at)"
            )
            # Retire legacy duplicate idempotency keys before enforcing uniqueness:
            # keep the earliest row's key, clear later duplicates so no task is lost.
            duplicates = conn.execute(
                "SELECT token_id, idempotency_key FROM agent_tasks "
                "WHERE idempotency_key<>'' GROUP BY token_id, idempotency_key HAVING COUNT(*)>1"
            ).fetchall()
            for dup in duplicates:
                rows = conn.execute(
                    "SELECT task_id FROM agent_tasks WHERE token_id=? AND idempotency_key=? "
                    "ORDER BY created_at, rowid",
                    (dup["token_id"], dup["idempotency_key"]),
                ).fetchall()
                for extra in rows[1:]:
                    conn.execute(
                        "UPDATE agent_tasks SET idempotency_key='' WHERE task_id=?",
                        (extra["task_id"],),
                    )
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_tasks_idempotency "
                "ON agent_tasks(token_id, idempotency_key) WHERE idempotency_key<>''"
            )

    # -- serialization ---------------------------------------------------
    @staticmethod
    def _task(row: sqlite3.Row) -> Dict[str, Any]:
        def _load(text: str, fallback: Any) -> Any:
            try:
                return json.loads(text) if text else fallback
            except ValueError:
                return fallback
        return {
            "task_id": row["task_id"],
            "bg_id": "bg_" + str(row["task_id"]).split("_", 1)[-1][:16],
            "kind": row["kind"],
            "instructions": row["instructions"],
            "status": row["status"],
            "progress": int(row["progress"] or 0),
            "stage": row["stage"] or "",
            "message": row["message"] or "",
            "input": _load(row["input_json"], {}),
            "deliverables": _load(row["deliverables_json"], []),
            "provenance": _load(row["provenance_json"], {}),
            "result": row["result_json"] or "",
            "provider_job_id": row["provider_job_id"] or "",
            "error": row["error"] or "",
            "idempotency_key": row["idempotency_key"] or None,
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "finished_at": row["finished_at"] or None,
            "depends_on": _load(row["depends_on_json"], []) if "depends_on_json" in row.keys() else [],
            "claimed_by": (row["claimed_by"] or "") if "claimed_by" in row.keys() else "",
            "claimed_at": (row["claimed_at"] or "") if "claimed_at" in row.keys() else None,
            "attempts": int(row["attempts"] or 0) if "attempts" in row.keys() else 0,
            "next_run_at": (row["next_run_at"] or "") if "next_run_at" in row.keys() else "",
        }

    # -- CRUD ------------------------------------------------------------
    def submit(self, token_id: str, instructions: str, *, kind: str = "analysis",
               input: Optional[Dict[str, Any]] = None,
               idempotency_key: Optional[str] = None,
               depends_on: Optional[List[str]] = None) -> tuple:
        """Create (or return the existing) task. Returns ``(task, created)``.

        ``depends_on`` lists earlier task_ids of the same owner that must reach
        ``completed`` before this task becomes ``queued``.  Tasks with
        unsatisfied dependencies are stored as ``blocked`` and released
        automatically when their dependencies complete.
        """
        instructions = str(instructions or "").strip()
        if not instructions:
            raise ValueError("instructions is required")
        if len(instructions) > 8000:
            raise ValueError("instructions too long (max 8000 chars)")
        if len(input or {}) and not isinstance(input, dict):
            raise ValueError("input must be an object")
        key = str(idempotency_key or "").strip()
        if len(key) > 128:
            raise ValueError("idempotency_key too long (max 128 chars)")
        try:
            input_json = json.dumps(input or {}, ensure_ascii=False, sort_keys=True)
        except (TypeError, ValueError) as exc:
            raise ValueError("input is not JSON serializable") from exc
        deps: List[str] = []
        if depends_on is not None:
            if not isinstance(depends_on, list) or len(depends_on) > 16:
                raise ValueError("depends_on must be a list of at most 16 task ids")
            for raw_dep in depends_on:
                dep = str(raw_dep or "").strip()
                if not dep.startswith("task_") or len(dep) < 10 or len(dep) > 80:
                    raise ValueError("depends_on entries must be task ids")
                if dep not in deps:
                    deps.append(dep)

        now = _now_iso()
        with self._session() as conn:
            if key:
                row = conn.execute(
                    "SELECT * FROM agent_tasks WHERE token_id=? AND idempotency_key=?",
                    (token_id, key),
                ).fetchone()
                if row is not None:
                    return self._task(row), False
            if deps:
                dep_rows = conn.execute(
                    "SELECT task_id, status FROM agent_tasks WHERE token_id=? AND task_id IN (%s)"
                    % ",".join("?" for _ in deps), (token_id,) + tuple(deps)).fetchall()
                found = {r["task_id"]: r["status"] for r in dep_rows}
                missing = [d for d in deps if d not in found]
                if missing:
                    raise ValueError("unknown depends_on task(s): %s" % ", ".join(missing))
                status = "queued" if all(found[d] == "completed" for d in deps) else "blocked"
            else:
                status = "queued"
            task_id = "task_" + secrets.token_hex(12)
            try:
                conn.execute(
                    "INSERT INTO agent_tasks (task_id, token_id, kind, instructions, status, "
                    "input_json, idempotency_key, created_at, updated_at, depends_on_json) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (task_id, token_id, kind, instructions, status, input_json, key, now, now,
                     json.dumps(deps)),
                )
            except sqlite3.IntegrityError:
                conn.rollback()
                row = conn.execute(
                    "SELECT * FROM agent_tasks WHERE token_id=? AND idempotency_key=?",
                    (token_id, key),
                ).fetchone()
                if row is None:
                    raise
                return self._task(row), False
            conn.execute(
                "INSERT INTO agent_task_events (task_id, ts, event, detail) VALUES (?,?,?,?)",
                (task_id, now, "submitted", instructions[:500]),
            )
            if status == "blocked":
                conn.execute(
                    "INSERT INTO agent_task_events (task_id, ts, event, detail) VALUES (?,?,?,?)",
                    (task_id, now, "blocked", "waiting for: " + ", ".join(deps)),
                )
            row = conn.execute("SELECT * FROM agent_tasks WHERE task_id=?", (task_id,)).fetchone()
        return self._task(row), True

    def get(self, token_id: str, task_id: str) -> Optional[Dict[str, Any]]:
        with self._session() as conn:
            row = conn.execute(
                "SELECT * FROM agent_tasks WHERE task_id=? AND token_id=?",
                (task_id, token_id),
            ).fetchone()
        return self._task(row) if row else None

    def update(self, token_id: str, task_id: str, **fields: Any) -> Optional[Dict[str, Any]]:
        allowed = {"status", "progress", "stage", "message", "input", "deliverables",
                   "provenance", "result", "provider_job_id", "error", "finished_at",
                   "attempts", "next_run_at"}
        sets, vals = [], []
        for key, value in fields.items():
            if key not in allowed:
                raise ValueError("cannot update field %r" % key)
            if key in ("input", "deliverables", "provenance"):
                value = json.dumps(value, ensure_ascii=False, sort_keys=True)
                col = key + "_json"
            elif key == "result":
                col = "result_json"
            else:
                col = key
            sets.append("%s=?" % col)
            vals.append(value)
        if not sets:
            return self.get(token_id, task_id)
        sets.append("updated_at=?")
        vals.append(_now_iso())
        vals.extend([task_id, token_id])
        with self._session() as conn:
            prev = conn.execute(
                "SELECT status, claimed_by FROM agent_tasks WHERE task_id=? AND token_id=?",
                (task_id, token_id)).fetchone()
            cur = conn.execute(
                "UPDATE agent_tasks SET %s WHERE task_id=? AND token_id=?" % ", ".join(sets),
                vals,
            )
            if cur.rowcount == 0:
                return None
            row = conn.execute("SELECT * FROM agent_tasks WHERE task_id=?", (task_id,)).fetchone()
            new_status = str(row["status"] or "")
            prev_status = str(prev["status"] or "") if prev is not None else ""
            if new_status != prev_status and new_status in TERMINAL_STATUSES:
                body = str(row["message"] or new_status)
                if row["error"]:
                    body = (body + ": " + str(row["error"]))[:500]
                self._notify_conn(conn, token_id, task_id, "task_" + new_status, body[:500])
            if new_status == "completed" and prev_status != "completed":
                self._release_dependents_conn(conn, token_id, task_id)
        return self._task(row)

    @staticmethod
    def _notify_conn(conn: sqlite3.Connection, token_id: str, task_id: str,
                     kind: str, body: str = "") -> None:
        try:
            conn.execute(
                "INSERT OR IGNORE INTO agent_task_notifications"
                "(token_id, task_id, kind, body, created_at) VALUES(?,?,?,?,?)",
                (token_id, task_id, kind, str(body or "")[:500], _now_iso()))
        except sqlite3.Error:
            pass

    def _release_dependents_conn(self, conn: sqlite3.Connection, token_id: str,
                                 completed_task_id: str,
                                 include_released: bool = False) -> List[Dict[str, Any]]:
        released: List[Dict[str, Any]] = []
        if include_released:
            rows = conn.execute(
                "SELECT * FROM agent_tasks WHERE token_id=? AND (status='blocked' OR "
                "(status='queued' AND message LIKE 'Dependencies completed%'))",
                (token_id,)).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM agent_tasks WHERE token_id=? AND status='blocked'",
                (token_id,)).fetchall()
        for row in rows:
            try:
                deps = json.loads(row["depends_on_json"] or "[]")
            except (TypeError, ValueError):
                deps = []
            if completed_task_id not in deps:
                continue
            statuses = {}
            if deps:
                dep_rows = conn.execute(
                    "SELECT task_id, status FROM agent_tasks WHERE token_id=? AND task_id IN (%s)"
                    % ",".join("?" for _ in deps), (token_id,) + tuple(deps)).fetchall()
                statuses = {r["task_id"]: r["status"] for r in dep_rows}
            if all(statuses.get(d) == "completed" for d in deps):
                if row["status"] == "blocked":
                    now = _now_iso()
                    conn.execute(
                        "UPDATE agent_tasks SET status='queued', message='Dependencies completed; queued', "
                        "updated_at=? WHERE task_id=? AND token_id=?",
                        (now, row["task_id"], token_id))
                    conn.execute(
                        "INSERT INTO agent_task_events(task_id, ts, event, detail) VALUES(?,?,?,?)",
                        (row["task_id"], now, "released", "dependencies completed"))
                    self._notify_conn(conn, token_id, row["task_id"], "task_released",
                                      "dependencies completed; task queued")
                    updated = conn.execute(
                        "SELECT * FROM agent_tasks WHERE task_id=?", (row["task_id"],)).fetchone()
                    released.append(self._task(updated))
                else:
                    released.append(self._task(row))
        return released

    def release_dependents(self, completed_task_id: str,
                           include_released: bool = False) -> List[Dict[str, Any]]:
        """Release newly unblocked tasks after a task completes (idempotent)."""
        with self._session() as conn:
            row = conn.execute(
                "SELECT token_id FROM agent_tasks WHERE task_id=?", (completed_task_id,)).fetchone()
            if row is None:
                return []
            return self._release_dependents_conn(conn, row["token_id"], completed_task_id,
                                                 include_released=include_released)

    def blocked_by(self, token_id: str, task: Dict[str, Any]) -> List[str]:
        """Return dependency task ids that are not yet completed."""
        deps = list(task.get("depends_on") or [])
        if not deps:
            return []
        with self._session() as conn:
            rows = conn.execute(
                "SELECT task_id, status FROM agent_tasks WHERE token_id=? AND task_id IN (%s)"
                % ",".join("?" for _ in deps), (token_id,) + tuple(deps)).fetchall()
        statuses = {r["task_id"]: r["status"] for r in rows}
        return [d for d in deps if statuses.get(d) != "completed"]

    def claim(self, token_id: str, task_id: str, worker_id: str = "worker") -> Optional[Dict[str, Any]]:
        """Atomically claim a queued task for a worker (queued -> working)."""
        now = _now_iso()
        with self._session() as conn:
            cur = conn.execute(
                "UPDATE agent_tasks SET status='working', progress=0, stage='starting', "
                "message='Started', claimed_by=?, claimed_at=?, updated_at=?, "
                "attempts=attempts+1, next_run_at='' "
                "WHERE task_id=? AND token_id=? AND status='queued' "
                "AND (next_run_at='' OR next_run_at IS NULL OR next_run_at<=?)",
                (str(worker_id or "worker")[:80], now, now, task_id, token_id, now))
            if cur.rowcount == 0:
                return None
            conn.execute(
                "INSERT INTO agent_task_events(task_id, ts, event, detail) VALUES(?,?,?,?)",
                (task_id, now, "claimed", str(worker_id or "worker")[:80]))
            row = conn.execute("SELECT * FROM agent_tasks WHERE task_id=?", (task_id,)).fetchone()
        return self._task(row)

    def add_notification(self, token_id: str, task_id: str, kind: str, body: str = "") -> None:
        with self._session() as conn:
            self._notify_conn(conn, token_id, task_id, kind, body)

    def notifications(self, token_id: str, *, include_delivered: bool = False,
                      limit: int = 20) -> List[Dict[str, Any]]:
        sql = "SELECT * FROM agent_task_notifications WHERE token_id=?"
        params: List[Any] = [token_id]
        if not include_delivered:
            sql += " AND delivered_at=''"
        sql += " ORDER BY id DESC LIMIT ?"
        params.append(max(1, min(100, int(limit or 20))))
        with self._session() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [{"id": int(r["id"]), "task_id": r["task_id"], "kind": r["kind"],
                 "body": r["body"], "created_at": r["created_at"],
                 "delivered_at": r["delivered_at"] or None}
                for r in reversed(rows)]

    def mark_notifications_delivered(self, token_id: str, notification_ids: List[int]) -> int:
        ids = [int(x) for x in notification_ids if str(x).isdigit()]
        if not ids:
            return 0
        now = _now_iso()
        with self._session() as conn:
            cur = conn.execute(
                "UPDATE agent_task_notifications SET delivered_at=? "
                "WHERE token_id=? AND id IN (%s)" % ",".join("?" for _ in ids),
                (now, token_id) + tuple(ids))
            return int(cur.rowcount)

    def set_provider_job_id(self, token_id: str, task_id: str, job_id: str) -> None:
        self.update(token_id, task_id, provider_job_id=job_id)

    def add_event(self, task_id: str, event: str, detail: str = "") -> None:
        with self._session() as conn:
            conn.execute(
                "INSERT INTO agent_task_events (task_id, ts, event, detail) VALUES (?,?,?,?)",
                (task_id, _now_iso(), event, str(detail or "")[:2000]),
            )

    def events(self, token_id: str, task_id: str, limit: int = 50) -> Optional[List[Dict[str, Any]]]:
        if self.get(token_id, task_id) is None:
            return None
        limit = max(1, min(200, int(limit)))
        with self._session() as conn:
            rows = conn.execute(
                "SELECT ts, event, detail FROM agent_task_events WHERE task_id=? "
                "ORDER BY id DESC LIMIT ?",
                (task_id, limit),
            ).fetchall()
        return [{"ts": r["ts"], "event": r["event"], "detail": r["detail"]} for r in reversed(rows)]

    def reply(self, token_id: str, task_id: str, message: str) -> Optional[Dict[str, Any]]:
        message = str(message or "").strip()
        if not message:
            raise ValueError("message is required")
        if len(message) > 8000:
            raise ValueError("message too long (max 8000 chars)")
        task = self.get(token_id, task_id)
        if task is None:
            return None
        if task["status"] not in REPLYABLE_STATUSES:
            raise ValueError("task is %s; wait for it to finish or cancel it first" % task["status"])
        now = _now_iso()
        with self._session() as conn:
            conn.execute(
                "UPDATE agent_tasks SET status='queued', progress=0, stage='queued', "
                "message='Follow-up queued', error='', finished_at='', attempts=0, "
                "next_run_at='', updated_at=? "
                "WHERE task_id=? AND token_id=?",
                (now, task_id, token_id),
            )
            conn.execute(
                "INSERT INTO agent_task_events (task_id, ts, event, detail) VALUES (?,?,?,?)",
                (task_id, now, "reply", message[:500]),
            )
            row = conn.execute("SELECT * FROM agent_tasks WHERE task_id=?", (task_id,)).fetchone()
        return self._task(row)

    def cancel(self, token_id: str, task_id: str) -> Optional[Dict[str, Any]]:
        task = self.get(token_id, task_id)
        if task is None:
            return None
        if task["status"] not in ACTIVE_STATUSES and task["status"] != "blocked":
            return task
        now = _now_iso()
        with self._session() as conn:
            conn.execute(
                "UPDATE agent_tasks SET status='cancelled', message='Cancelled by client', "
                "finished_at=?, next_run_at='', updated_at=? WHERE task_id=? AND token_id=?",
                (now, now, task_id, token_id),
            )
            conn.execute(
                "INSERT INTO agent_task_events (task_id, ts, event, detail) VALUES (?,?,?,?)",
                (task_id, now, "cancelled", "cancelled by client"),
            )
            self._notify_conn(conn, token_id, task_id, "task_cancelled", "Cancelled by client")
            row = conn.execute("SELECT * FROM agent_tasks WHERE task_id=?", (task_id,)).fetchone()
        return self._task(row)

    def list(self, token_id: str, *, limit: int = 20,
             status: Optional[str] = None) -> List[Dict[str, Any]]:
        limit = max(1, min(50, int(limit)))
        sql = "SELECT * FROM agent_tasks WHERE token_id=?"
        params: List[Any] = [token_id]
        if status:
            if status not in STATUSES:
                raise ValueError("status must be one of %s" % ", ".join(STATUSES))
            sql += " AND status=?"
            params.append(status)
        sql += " ORDER BY created_at DESC, task_id DESC LIMIT ?"
        params.append(limit)
        with self._session() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [self._task(r) for r in rows]

    def queued_task_refs(self, *, kinds: Optional[List[str]] = None,
                         limit: int = 10) -> List[Dict[str, Any]]:
        """Return queued task ids + owners for polling workers.

        ``token_id`` is only exposed inside this internal worker helper; public
        task views and tool envelopes remain owner-scoped.
        """
        limit = max(1, min(100, int(limit)))
        now = _now_iso()
        sql = ("SELECT task_id, token_id, kind, attempts, next_run_at FROM agent_tasks "
               "WHERE status='queued' AND (next_run_at='' OR next_run_at IS NULL OR next_run_at<=?)")
        params: List[Any] = [now]
        clean_kinds = [str(k) for k in (kinds or []) if str(k or "").strip()]
        if clean_kinds:
            sql += " AND kind IN (%s)" % ",".join("?" for _ in clean_kinds)
            params.extend(clean_kinds)
        sql += " ORDER BY created_at ASC, task_id ASC LIMIT ?"
        params.append(limit)
        with self._session() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [{"task_id": r["task_id"], "token_id": r["token_id"],
                 "kind": r["kind"], "attempts": int(r["attempts"] or 0),
                 "next_run_at": r["next_run_at"] or ""} for r in rows]

    def stale_working_refs(self, *, lease_seconds: float,
                           kinds: Optional[List[str]] = None,
                           limit: int = 20) -> List[Dict[str, Any]]:
        """Working tasks whose worker stopped heart-beating for ``lease_seconds``.

        ``updated_at`` is refreshed by every progress/update call, so it acts
        as the worker heartbeat; ``claimed_at`` is the fallback for tasks that
        never reported progress.
        """
        lease = max(1.0, float(lease_seconds or 0.0))
        cutoff = _iso(time.time() - lease)
        limit = max(1, min(100, int(limit)))
        sql = ("SELECT task_id, token_id, kind, attempts, claimed_by, updated_at, claimed_at "
               "FROM agent_tasks WHERE status='working' "
               "AND COALESCE(NULLIF(updated_at, ''), NULLIF(claimed_at, ''), '') <> '' "
               "AND COALESCE(NULLIF(updated_at, ''), claimed_at) <= ?")
        params: List[Any] = [cutoff]
        clean_kinds = [str(k) for k in (kinds or []) if str(k or "").strip()]
        if clean_kinds:
            sql += " AND kind IN (%s)" % ",".join("?" for _ in clean_kinds)
            params.extend(clean_kinds)
        sql += " ORDER BY COALESCE(NULLIF(updated_at, ''), claimed_at) ASC, task_id ASC LIMIT ?"
        params.append(limit)
        with self._session() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [{"task_id": r["task_id"], "token_id": r["token_id"], "kind": r["kind"],
                 "attempts": int(r["attempts"] or 0),
                 "claimed_by": r["claimed_by"] or "",
                 "updated_at": r["updated_at"] or "",
                 "claimed_at": r["claimed_at"] or ""} for r in rows]

    def reclaim_stale_task(self, token_id: str, task_id: str, *,
                           expected_attempts: int, retry: bool,
                           next_run_at: str = "", message: str = "",
                           error: str = "") -> Optional[Dict[str, Any]]:
        """Atomically requeue or fail a stale ``working`` task.

        Guarded by ``status='working' AND attempts=expected_attempts`` so two
        workers can never reclaim the same attempt twice.
        """
        now = _now_iso()
        error = str(error or "")[:500]
        with self._session() as conn:
            row = conn.execute(
                "SELECT * FROM agent_tasks WHERE task_id=? AND token_id=?",
                (task_id, token_id)).fetchone()
            if (row is None or str(row["status"]) != "working"
                    or int(row["attempts"] or 0) != int(expected_attempts)):
                return None
            if retry:
                cur = conn.execute(
                    "UPDATE agent_tasks SET status='queued', progress=0, stage='lease_expired', "
                    "message=?, error=?, finished_at='', next_run_at=?, updated_at=? "
                    "WHERE task_id=? AND token_id=? AND status='working' AND attempts=?",
                    (str(message or "Worker lease expired; requeued")[:500], error,
                     str(next_run_at or now), now, task_id, token_id, int(expected_attempts)))
            else:
                cur = conn.execute(
                    "UPDATE agent_tasks SET status='failed', stage='lease_expired', "
                    "message=?, error=?, finished_at=?, next_run_at='', updated_at=? "
                    "WHERE task_id=? AND token_id=? AND status='working' AND attempts=?",
                    (str(message or "Failed")[:500], error, now, now,
                     task_id, token_id, int(expected_attempts)))
            if cur.rowcount == 0:
                return None
            row = conn.execute("SELECT * FROM agent_tasks WHERE task_id=?", (task_id,)).fetchone()
        return self._task(row)


class TaskContext:
    """Checkpoint helper passed to task handlers."""

    def __init__(self, store: TaskStore, token_id: str, task_id: str):
        self.store = store
        self.token_id = token_id
        self.task_id = task_id

    def cancelled(self) -> bool:
        task = self.store.get(self.token_id, self.task_id)
        return task is None or task["status"] == "cancelled"

    def check_cancelled(self) -> None:
        if self.cancelled():
            raise TaskCancelled()

    def progress(self, pct: int, stage: str = "", message: str = "") -> None:
        self.check_cancelled()
        pct = max(0, min(100, int(pct)))
        self.store.update(self.token_id, self.task_id, progress=pct, stage=stage, message=message)


class TaskWorker:
    """Single background daemon thread consuming queued tasks in order."""

    def __init__(self, store: TaskStore, handlers: Optional[Dict[str, Callable]] = None,
                 *, poll_kinds: Optional[List[str]] = None,
                 max_attempts: Optional[int] = None,
                 retry_base_seconds: Optional[float] = None,
                 retry_factor: Optional[float] = None,
                 retry_max_seconds: Optional[float] = None,
                 retry_kinds: Optional[List[str]] = None,
                 lease_seconds: Optional[float] = None,
                 lease_retry_kinds: Optional[List[str]] = None):
        self.store = store
        self.handlers: Dict[str, Callable] = dict(handlers or {})
        self.poll_kinds = list(poll_kinds) if poll_kinds is not None else None
        self.max_attempts = (
            max(1, min(10, int(max_attempts))) if max_attempts is not None
            else _env_int("PVDB_AGENT_TASK_MAX_ATTEMPTS", DEFAULT_TASK_MAX_ATTEMPTS,
                          1, 10)
        )
        try:
            self.retry_base_seconds = float(
                retry_base_seconds if retry_base_seconds is not None
                else _env_float("PVDB_AGENT_TASK_RETRY_BASE_S",
                                DEFAULT_TASK_RETRY_BASE_S, 0.0, 3600.0)
            )
        except (TypeError, ValueError):
            self.retry_base_seconds = DEFAULT_TASK_RETRY_BASE_S
        try:
            self.retry_factor = float(
                retry_factor if retry_factor is not None
                else _env_float("PVDB_AGENT_TASK_RETRY_FACTOR",
                                DEFAULT_TASK_RETRY_FACTOR, 1.0, 10.0)
            )
        except (TypeError, ValueError):
            self.retry_factor = DEFAULT_TASK_RETRY_FACTOR
        try:
            self.retry_max_seconds = float(
                retry_max_seconds if retry_max_seconds is not None
                else _env_float("PVDB_AGENT_TASK_RETRY_MAX_S",
                                DEFAULT_TASK_RETRY_MAX_S, 0.0, 86400.0)
            )
        except (TypeError, ValueError):
            self.retry_max_seconds = DEFAULT_TASK_RETRY_MAX_S
        self.retry_kinds = set(
            str(k).strip() for k in (
                retry_kinds if retry_kinds is not None
                else _retryable_kinds_from_env()
            ) if str(k or "").strip()
        )
        try:
            self.lease_seconds = max(1.0, float(
                lease_seconds if lease_seconds is not None else _lease_seconds_from_env()))
        except (TypeError, ValueError):
            self.lease_seconds = DEFAULT_TASK_LEASE_SECONDS
        self.lease_retry_kinds = set(
            str(k).strip() for k in (
                lease_retry_kinds if lease_retry_kinds is not None
                else _lease_retry_kinds_from_env()
            ) if str(k or "").strip()
        )
        self._q: "queue.Queue[str]" = queue.Queue()
        self._thread: Optional[threading.Thread] = None
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._poll_interval = 0.0
        self._next_poll = 0.0
        self._retry_heap: List[tuple] = []
        self._retry_seq = 0
        self._retry_lock = threading.Lock()

    def register(self, kind: str, fn: Callable) -> None:
        self.handlers[kind] = fn

    def enqueue(self, token_id: str, task_id: str) -> None:
        self._q.put(task_id)

    def start(self, *, poll_interval: float = 0.0) -> None:
        with self._lock:
            if self._thread and self._thread.is_alive():
                return
            self._poll_interval = max(0.0, float(poll_interval or 0.0))
            self._next_poll = 0.0
            self._stop.clear()
            self._thread = threading.Thread(target=self._loop, name="pvdb-agent-worker", daemon=True)
            self._thread.start()

    def stop(self, timeout: float = 2.0) -> None:
        self._stop.set()
        self._q.put("__stop__")
        if self._thread:
            self._thread.join(timeout=timeout)

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                task_id = self._q.get(timeout=self._next_wait_seconds())
            except queue.Empty:
                for retry_id in self._take_due_retries():
                    try:
                        self._run_one(retry_id)
                    except Exception:  # keep the daemon alive
                        pass
                now = time.monotonic()
                if (self._poll_interval > 0 and not self._stop.is_set()
                        and now >= self._next_poll):
                    self._next_poll = now + self._poll_interval
                    try:
                        self.poll_once(self.poll_kinds)
                    except Exception:  # keep the daemon alive on transient sqlite errors
                        pass
                continue
            if task_id == "__stop__":
                break
            try:
                self._run_one(task_id)
            except Exception:  # keep the worker alive; task status already updated
                pass
            finally:
                self._q.task_done()

    def _next_wait_seconds(self) -> float:
        wait = 0.2
        now = time.monotonic()
        with self._retry_lock:
            if self._retry_heap:
                wait = min(wait, max(0.01, self._retry_heap[0][0] - now))
        return wait

    def _schedule_retry(self, task_id: str, delay_seconds: float) -> None:
        due = time.monotonic() + max(0.0, float(delay_seconds or 0.0))
        with self._retry_lock:
            self._retry_seq += 1
            heapq.heappush(self._retry_heap, (due, self._retry_seq, task_id))

    def _take_due_retries(self) -> List[str]:
        now = time.monotonic()
        due_ids: List[str] = []
        with self._retry_lock:
            while self._retry_heap and self._retry_heap[0][0] <= now:
                due_ids.append(heapq.heappop(self._retry_heap)[2])
        return due_ids

    def _is_retryable(self, kind: str, attempts: int, exc: Exception) -> bool:
        if attempts >= self.max_attempts:
            return False
        if isinstance(exc, TaskRetryableError) or getattr(exc, "task_retryable", False):
            return True
        return str(kind or "") in self.retry_kinds

    def _retry_delay_seconds(self, attempts: int) -> float:
        exponent = max(0, int(attempts or 1) - 1)
        try:
            value = self.retry_base_seconds * (self.retry_factor ** exponent)
        except OverflowError:
            value = self.retry_max_seconds
        return max(0.0, min(self.retry_max_seconds, value))

    def poll_once(self, kinds: Optional[List[str]] = None,
                  limit: int = 10) -> int:
        """Claim and run queued tasks already persisted in the database.

        Production workers use this to pick up ``dispatch_task`` sessions after
        a process restart without relying on an in-memory queue.
        """
        wanted = kinds if kinds is not None else self.poll_kinds
        if wanted is None:
            wanted = list(self.handlers.keys())
        try:
            self.reclaim_stale()
        except Exception:  # recovery must never stop the queue
            pass
        refs = self.store.queued_task_refs(kinds=wanted, limit=limit)
        ran = 0
        for ref in refs:
            if self._stop.is_set():
                break
            self._run_one(ref["task_id"])
            ran += 1
        return ran

    def reclaim_stale(self, *, lease_seconds: Optional[float] = None,
                      limit: int = 20) -> int:
        """Recover ``working`` tasks abandoned by a crashed/stuck worker.

        A task whose ``updated_at`` (worker heartbeat via ``ctx.progress()``)
        is older than the lease is requeued when attempts remain and its kind
        is retryable; otherwise it is marked failed with ``stage='lease_expired'``
        so a follow-up ``reply`` can restart it explicitly.
        """
        lease = self.lease_seconds if lease_seconds is None else max(1.0, float(lease_seconds))
        try:
            refs = self.store.stale_working_refs(
                lease_seconds=lease, kinds=self.poll_kinds, limit=limit)
        except Exception:
            return 0
        recovered = 0
        for ref in refs:
            if self._stop.is_set():
                break
            task_id = ref["task_id"]
            token_id = ref["token_id"]
            kind = str(ref.get("kind") or "")
            attempts = int(ref.get("attempts") or 0)
            retryable_kind = kind in self.retry_kinds or kind in self.lease_retry_kinds
            may_retry = retryable_kind and attempts < self.max_attempts
            error = ("worker lease expired after %.0fs (claimed_by=%s, attempts=%d/%d)"
                     % (lease, ref.get("claimed_by") or "?", attempts, self.max_attempts))
            message = ("Worker lease expired; requeued (%d/%d)" % (attempts + 1, self.max_attempts)
                       if may_retry else "Failed: worker stopped responding")
            try:
                updated = self.store.reclaim_stale_task(
                    token_id, task_id, expected_attempts=attempts, retry=may_retry,
                    next_run_at=_now_iso(), message=message, error=error)
            except Exception:
                continue
            if updated is None:
                continue
            recovered += 1
            try:
                self.store.add_event(
                    task_id, "lease_expired",
                    ("requeued " if may_retry else "failed ") + error)
            except Exception:
                pass
            if may_retry:
                self._schedule_retry(task_id, 0.0)
        return recovered

    def _find_token_id(self, task_id: str) -> Optional[str]:
        with self.store._connect() as conn:
            row = conn.execute("SELECT token_id FROM agent_tasks WHERE task_id=?", (task_id,)).fetchone()
        return row["token_id"] if row else None

    def _run_one(self, task_id: str) -> None:
        token_id = self._find_token_id(task_id)
        if not token_id:
            return
        task = self.store.get(token_id, task_id)
        if task is None or task["status"] != "queued":
            return
        handler = self.handlers.get(task["kind"])
        if handler is None:
            self.store.update(token_id, task_id, status="failed",
                              error="no handler for kind %r" % task["kind"],
                              finished_at=_now_iso())
            self.store.add_event(task_id, "failed", "no handler for kind %r" % task["kind"])
            return
        claimed = self.store.claim(token_id, task_id, worker_id="pvdb-worker")
        if claimed is None:
            return
        task = claimed
        ctx = TaskContext(self.store, token_id, task_id)
        started = time.time()
        try:
            out = handler(task, ctx) or {}
            # A cancellation may have landed while the handler was finishing.
            if ctx.cancelled():
                return
            if not isinstance(out, dict):
                raise ValueError("handler must return a dict")
            self.store.update(
                token_id, task_id,
                status="completed", progress=100, stage="completed",
                message=str(out.get("message") or "Completed")[:500],
                result=str(out.get("result") or ""),
                deliverables=out.get("deliverables") or [],
                provenance=out.get("provenance") or {},
                error="", finished_at=_now_iso(),
            )
            self.store.add_event(task_id, "completed",
                                 "elapsed_seconds=%.3f" % (time.time() - started))
        except TaskCancelled:
            self.store.add_event(task_id, "cancelled", "stopped at checkpoint")
        except Exception as exc:  # noqa: BLE001 - store message for the client
            attempts = int(task.get("attempts") or 1)
            error = str(exc)[:500]
            if self._is_retryable(str(task.get("kind") or ""), attempts, exc):
                delay = self._retry_delay_seconds(attempts)
                next_run_at = _iso(time.time() + delay)
                self.store.update(
                    token_id, task_id, status="queued", progress=0,
                    stage="retry_wait",
                    message="Retry %d/%d scheduled" % (attempts + 1, self.max_attempts),
                    error=error, finished_at="", next_run_at=next_run_at,
                )
                self.store.add_event(
                    task_id, "retry_scheduled",
                    "next_attempt=%d/%d delay_seconds=%.1f error=%s" % (
                        attempts + 1, self.max_attempts, delay, error))
                self._schedule_retry(task_id, delay)
            else:
                self.store.update(token_id, task_id, status="failed",
                                  message="Failed", error=error,
                                  finished_at=_now_iso(), next_run_at="")
                self.store.add_event(task_id, "failed", error)
        finally:
            for dep_task in self.store.release_dependents(task_id, include_released=True):
                self.enqueue(token_id, dep_task["task_id"])
