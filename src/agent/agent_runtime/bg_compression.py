# -*- coding: utf-8 -*-
"""Cross-process state for background context compression.

The web tier may run several gunicorn workers (or several hosts sharing a
volume).  Background summarisation then needs two things that a plain Python
dict cannot give:

* an aggregated view of ``scheduled/saved/skipped/noop/failed`` counters in
  ``/api/agent/metrics`` regardless of which worker answers the request;
* a short-lived cross-process lease per ``owner:conversation`` so two workers
  never summarise the same conversation at the same time.

Both live in a tiny SQLite database (WAL, busy timeout) next to the other
agent stores.  Every operation degrades to an in-process fallback when the
database cannot be opened, so background compression never becomes dependent
on the stats file.
"""
from __future__ import annotations

import os
import socket
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from typing import Any, Dict, Iterator, Optional

COUNTER_KEYS = ("scheduled", "saved", "skipped", "noop", "failed")
DEFAULT_LEASE_S = 180.0
WORKER_TTL_S = 7 * 24 * 3600.0


def default_worker_id() -> str:
    return "%s:%d:%s" % (socket.gethostname(), os.getpid(), uuid.uuid4().hex[:8])


class CompressionStatsStore:
    """Per-worker counters + cross-process compression leases."""

    def __init__(self, db_path: Optional[str] = None, *,
                 worker_id: Optional[str] = None,
                 lease_s: float = DEFAULT_LEASE_S,
                 worker_ttl_s: float = WORKER_TTL_S,
                 timeout_s: float = 5.0):
        self.db_path = str(db_path) if db_path else ""
        self.worker_id = str(worker_id) if worker_id else default_worker_id()
        self.lease_s = max(1.0, float(lease_s))
        self.worker_ttl_s = max(60.0, float(worker_ttl_s))
        self.timeout_s = max(0.5, float(timeout_s))
        self._started_at = time.time()
        self._lock = threading.Lock()
        self._mem: Dict[str, int] = {k: 0 for k in COUNTER_KEYS}
        self._mem_locks = set()
        self._enabled = False
        if self.db_path:
            try:
                self._init_schema()
                self._enabled = True
            except Exception:
                self._enabled = False

    # -- sqlite plumbing -------------------------------------------------
    @contextmanager
    def _session(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, timeout=self.timeout_s)
        try:
            conn.execute("PRAGMA busy_timeout=%d" % int(self.timeout_s * 1000))
            yield conn
            conn.commit()
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        parent = os.path.dirname(self.db_path)
        if parent:
            os.makedirs(parent, exist_ok=True)
        conn = sqlite3.connect(self.db_path, timeout=self.timeout_s)
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA busy_timeout=%d" % int(self.timeout_s * 1000))
            conn.execute(
                "CREATE TABLE IF NOT EXISTS compression_workers ("
                "worker_id TEXT PRIMARY KEY, started_at REAL NOT NULL, "
                "updated_at REAL NOT NULL, scheduled INTEGER NOT NULL DEFAULT 0, "
                "saved INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0, "
                "noop INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0)")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS compression_locks ("
                "key TEXT PRIMARY KEY, worker_id TEXT NOT NULL, expires_at REAL NOT NULL)")
            now = time.time()
            conn.execute("DELETE FROM compression_workers WHERE updated_at < ?",
                         (now - self.worker_ttl_s,))
            conn.execute("DELETE FROM compression_locks WHERE expires_at <= ?", (now,))
            conn.execute(
                "INSERT INTO compression_workers(worker_id, started_at, updated_at) "
                "VALUES(?,?,?) ON CONFLICT(worker_id) DO UPDATE SET "
                "started_at=excluded.started_at, updated_at=excluded.updated_at",
                (self.worker_id, self._started_at, self._started_at))
            conn.commit()
        finally:
            conn.close()

    # -- counters --------------------------------------------------------
    def incr(self, key: str, amount: int = 1) -> None:
        """Increment one counter; the worker row stores local cumulative totals."""
        if key not in COUNTER_KEYS:
            return
        amount = int(amount)
        with self._lock:
            self._mem[key] = int(self._mem.get(key, 0)) + amount
            if not self._enabled:
                return
            try:
                with self._session() as conn:
                    conn.execute(
                        "INSERT INTO compression_workers(worker_id, started_at, updated_at, %s) "
                        "VALUES(?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET "
                        "%s=excluded.%s, updated_at=excluded.updated_at" % (key, key, key),
                        (self.worker_id, self._started_at, time.time(), self._mem[key]))
            except Exception:
                # Kept in memory; the next increment rewrites the cumulative
                # local total so the shared row self-heals.
                pass

    def snapshot(self) -> Dict[str, Any]:
        """Aggregate counters over all live workers of the shared database."""
        with self._lock:
            out: Dict[str, Any] = {k: 0 for k in COUNTER_KEYS}
            if not self._enabled:
                for k in COUNTER_KEYS:
                    out[k] = self._mem[k]
                out["workers"] = 1
                return out
            now = time.time()
            try:
                with self._session() as conn:
                    conn.execute("DELETE FROM compression_workers WHERE updated_at < ?",
                                 (now - self.worker_ttl_s,))
                    rows = conn.execute(
                        "SELECT worker_id, %s FROM compression_workers "
                        "WHERE updated_at >= ?" % ", ".join(COUNTER_KEYS),
                        (now - self.worker_ttl_s,)).fetchall()
            except Exception:
                for k in COUNTER_KEYS:
                    out[k] = self._mem[k]
                out["workers"] = 1
                return out
            seen = set()
            for row in rows:
                seen.add(str(row[0]))
                for idx, key in enumerate(COUNTER_KEYS, start=1):
                    out[key] += int(row[idx] or 0)
            out["workers"] = max(1, len(seen))
            return out

    # -- cross-process leases -------------------------------------------
    def claim(self, key: str, ttl_s: Optional[float] = None) -> bool:
        """Try to take the compression lease for ``key`` (returns True on win)."""
        lease = float(ttl_s) if ttl_s is not None else self.lease_s
        lease = max(1.0, lease)
        key = str(key)
        with self._lock:
            if not self._enabled:
                if key in self._mem_locks:
                    return False
                self._mem_locks.add(key)
                return True
            now = time.time()
            try:
                with self._session() as conn:
                    conn.execute(
                        "DELETE FROM compression_locks WHERE key = ? AND expires_at <= ?",
                        (key, now))
                    cur = conn.execute(
                        "INSERT OR IGNORE INTO compression_locks(key, worker_id, expires_at) "
                        "VALUES(?,?,?)", (key, self.worker_id, now + lease))
                    return int(cur.rowcount or 0) == 1
            except Exception:
                if key in self._mem_locks:
                    return False
                self._mem_locks.add(key)
                return True

    def release(self, key: str) -> None:
        """Release a lease held by this worker (no-op if not held)."""
        key = str(key)
        with self._lock:
            self._mem_locks.discard(key)
            if not self._enabled:
                return
            try:
                with self._session() as conn:
                    conn.execute(
                        "DELETE FROM compression_locks WHERE key = ? AND worker_id = ?",
                        (key, self.worker_id))
            except Exception:
                pass

    # -- introspection ---------------------------------------------------
    @property
    def persistent(self) -> bool:
        return bool(self._enabled)

    def close(self) -> None:
        """Release this worker's leases and forget its row."""
        with self._lock:
            self._mem_locks.clear()
            if not self._enabled:
                return
            try:
                with self._session() as conn:
                    conn.execute("DELETE FROM compression_locks WHERE worker_id = ?",
                                 (self.worker_id,))
                    conn.execute("DELETE FROM compression_workers WHERE worker_id = ?",
                                 (self.worker_id,))
            except Exception:
                pass


__all__ = ["COUNTER_KEYS", "CompressionStatsStore", "DEFAULT_LEASE_S",
           "WORKER_TTL_S", "default_worker_id"]
