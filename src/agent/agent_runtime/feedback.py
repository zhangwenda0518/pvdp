# -*- coding: utf-8 -*-
"""User feedback loop for the PVDP agent.

Users can rate an answer thumbs-up / thumbs-down (optionally with a reason and
a short comment).  Every rating is attributed to the tools that produced that
answer, and each tool's live health score receives a bounded feedback bias
(``ToolHealthStore.record_feedback``).  Because retrieval
(``tool_intelligence.retrieve_tools``) and route enrichment rank candidates by
``similarity x health``, confirmed tools move up and repeatedly disappointing
tools move down automatically -- no hard-coded ``if/else``.

Design rules
------------
* No raw user question/answer text is stored; only the short free-text comment
  a user explicitly writes, bounded to ``MAX_COMMENT_CHARS``.
* One rating per (owner, assistant message); re-voting updates the row and
  reverses the previous tool attribution before applying the new one.
* The store is a small SQLite database next to the other agent stores and is
  safe for multi-threaded Flask workers.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import tempfile
import threading
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

FEEDBACK_RATINGS = ("up", "down")
FEEDBACK_REASONS = (
    "wrong_answer", "missing_evidence", "citation_issue", "tool_error",
    "outdated", "confusing", "other", "helpful",
    "implicit_repeat", "implicit_regenerate",
)
NEGATIVE_REASONS = frozenset({
    "wrong_answer", "missing_evidence", "citation_issue", "tool_error",
    "outdated", "confusing", "other",
})
MAX_COMMENT_CHARS = 1000
MAX_ATTRIBUTED_TOOLS = 12
# Comment-theme clustering knobs (deterministic, no LLM / embedding needed).
CLUSTER_SIMILARITY = 0.42
CLUSTER_SAMPLE_CHARS = 120
CLUSTER_MAX_COMMENTS = 500
CLUSTER_MAX_SAMPLES = 2
# Internal book-keeping tools are never blamed/credited by user feedback.
ATTRIBUTION_SKIP_TOOLS = frozenset({"todo_write", "tool_search"})

_EN_CLUSTER_STOPWORDS = frozenset({
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "but", "not", "you", "your", "have", "has", "had", "too", "very", "can",
    "could", "would", "should", "its", "into", "than", "then", "them", "they",
    "there", "here", "what", "when", "which", "who", "why", "how", "all", "any",
    "also", "been", "being", "more", "most", "some", "such", "only", "just",
    "about", "over", "under", "again", "once", "out", "off",
})


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _owner_hash(owner: Any) -> str:
    return hashlib.sha256(str(owner or "").encode("utf-8")).hexdigest()[:24]


def normalize_rating(value: Any) -> str:
    if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 5:
        return "up" if value >= 4 else "down"
    rating = str(value or "").strip().lower()
    if rating not in FEEDBACK_RATINGS:
        raise ValueError("rating must be 'up', 'down' or an integer 1-5")
    return rating


def normalize_reason(value: Any, rating: str = "") -> str:
    reason = str(value or "").strip().lower()
    if reason not in FEEDBACK_REASONS:
        if rating == "up":
            return "helpful"
        return reason[:32] if reason else "other"
    if rating == "up" and reason in NEGATIVE_REASONS:
        return "helpful"
    if rating == "down" and reason == "helpful":
        return "other"
    return reason


def clean_comment(value: Any) -> str:
    text = " ".join(str(value or "").split())
    return text[:MAX_COMMENT_CHARS]


def tools_from_message_meta(meta: Any) -> List[str]:
    """Extract the ordered unique tool names that produced an answer."""
    if not isinstance(meta, dict):
        return []
    names: List[str] = []
    for step in meta.get("steps") or []:
        if not isinstance(step, dict):
            continue
        name = str(step.get("tool") or step.get("name") or "").strip()
        if not name or name in ATTRIBUTION_SKIP_TOOLS:
            continue
        if name not in names:
            names.append(name)
        if len(names) >= MAX_ATTRIBUTED_TOOLS:
            break
    return names


def primary_source_from_meta(meta: Any) -> str:
    if not isinstance(meta, dict):
        return ""
    direct = meta.get("primary_source")
    if isinstance(direct, str) and direct.strip():
        return direct.strip()[:40]
    route = meta.get("tool_route")
    if isinstance(route, dict):
        value = route.get("primary_source")
        if isinstance(value, str) and value.strip():
            return value.strip()[:40]
    return ""


class FeedbackStore:
    """SQLite persistence for per-message feedback + tool attribution."""

    def __init__(self, db_path: str):
        self.db_path = str(db_path)
        parent = Path(self.db_path).parent
        if str(parent):
            parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=15000")
        return conn

    @contextmanager
    def _session(self):
        with self._lock:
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
                CREATE TABLE IF NOT EXISTS agent_feedback (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    owner_key TEXT NOT NULL,
                    conversation_id TEXT NOT NULL DEFAULT '',
                    message_id INTEGER,
                    request_id TEXT NOT NULL DEFAULT '',
                    rating TEXT NOT NULL,
                    reason TEXT NOT NULL DEFAULT 'other',
                    comment TEXT NOT NULL DEFAULT '',
                    source TEXT NOT NULL DEFAULT 'web',
                    implicit INTEGER NOT NULL DEFAULT 0,
                    primary_source TEXT NOT NULL DEFAULT '',
                    tools_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_feedback_msg "
                "ON agent_feedback(owner_key, message_id) WHERE message_id IS NOT NULL"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_agent_feedback_conv "
                "ON agent_feedback(owner_key, conversation_id)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_agent_feedback_created "
                "ON agent_feedback(created_at)"
            )

    # -- writes ----------------------------------------------------------
    def record(self, owner: Any, *, rating: Any, reason: Any = "", comment: Any = "",
               source: Any = "web", implicit: bool = False,
               conversation_id: Any = "", message_id: Any = None,
               request_id: Any = "", tools: Optional[Iterable[Any]] = None,
               primary_source: Any = "") -> Dict[str, Any]:
        """Insert or update a rating; returns the row plus the previous vote."""
        value = normalize_rating(rating)
        reason_key = normalize_reason(reason, value)
        text = clean_comment(comment)
        key = _owner_hash(owner)
        cid = str(conversation_id or "")[:80]
        rid = str(request_id or "")[:80]
        src = str(source or "web").strip().lower()[:24] or "web"
        try:
            mid = int(message_id) if message_id is not None and str(message_id).strip() != "" else None
        except (TypeError, ValueError):
            mid = None
        clean_tools: List[str] = []
        for name in tools or []:
            name = str(name or "").strip()[:80]
            if name and name not in ATTRIBUTION_SKIP_TOOLS and name not in clean_tools:
                clean_tools.append(name)
            if len(clean_tools) >= MAX_ATTRIBUTED_TOOLS:
                break
        psource = str(primary_source or "").strip()[:40]
        now = _now_iso()
        previous: Optional[Dict[str, Any]] = None
        tools_json = json.dumps(clean_tools, ensure_ascii=False)
        with self._session() as conn:
            existing = None
            if mid is not None:
                existing = conn.execute(
                    "SELECT * FROM agent_feedback WHERE owner_key=? AND message_id=?",
                    (key, mid)).fetchone()
            if existing is not None:
                previous = self._row(existing)
                conn.execute(
                    "UPDATE agent_feedback SET rating=?, reason=?, comment=?, source=?, "
                    "implicit=?, conversation_id=?, request_id=?, tools_json=?, "
                    "primary_source=?, updated_at=? WHERE id=?",
                    (value, reason_key, text, src, 1 if implicit else 0,
                     cid or existing["conversation_id"], rid or existing["request_id"],
                     tools_json, psource or existing["primary_source"], now,
                     int(existing["id"])))
                row_id = int(existing["id"])
            else:
                cur = conn.execute(
                    "INSERT INTO agent_feedback(owner_key, conversation_id, message_id, "
                    "request_id, rating, reason, comment, source, implicit, primary_source, "
                    "tools_json, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (key, cid, mid, rid, value, reason_key, text, src,
                     1 if implicit else 0, psource, tools_json, now, now))
                row_id = int(cur.lastrowid)
            row = conn.execute("SELECT * FROM agent_feedback WHERE id=?", (row_id,)).fetchone()
        current = self._row(row)
        return {"feedback": current, "previous": previous,
                "changed": previous is None or previous.get("rating") != value
                or previous.get("tools") != current.get("tools")}

    # -- reads -----------------------------------------------------------
    @staticmethod
    def _row(row: sqlite3.Row) -> Dict[str, Any]:
        try:
            tools = json.loads(row["tools_json"] or "[]")
        except ValueError:
            tools = []
        return {
            "id": int(row["id"]),
            "conversation_id": row["conversation_id"] or "",
            "message_id": int(row["message_id"]) if row["message_id"] is not None else None,
            "request_id": row["request_id"] or "",
            "rating": row["rating"],
            "reason": row["reason"],
            "comment": row["comment"] or "",
            "source": row["source"] or "web",
            "implicit": bool(row["implicit"]),
            "primary_source": row["primary_source"] or "",
            "tools": tools if isinstance(tools, list) else [],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def by_conversation(self, owner: Any, conversation_id: Any) -> Dict[str, Dict[str, Any]]:
        key = _owner_hash(owner)
        cid = str(conversation_id or "")
        if not cid:
            return {}
        with self._session() as conn:
            rows = conn.execute(
                "SELECT * FROM agent_feedback WHERE owner_key=? AND conversation_id=? "
                "AND message_id IS NOT NULL ORDER BY id ASC", (key, cid)).fetchall()
        out: Dict[str, Dict[str, Any]] = {}
        for row in rows:
            item = self._row(row)
            out[str(item["message_id"])] = {
                "rating": item["rating"], "reason": item["reason"],
                "comment": item["comment"], "tools": item["tools"],
            }
        return out

    def summary(self, *, recent_limit: int = 10) -> Dict[str, Any]:
        """Aggregate counts for operators (no user identifiers exposed)."""
        limit = max(0, min(50, int(recent_limit)))
        with self._session() as conn:
            rows = conn.execute(
                "SELECT rating, reason, tools_json, primary_source FROM agent_feedback"
            ).fetchall()
            recent = []
            if limit:
                recent = conn.execute(
                    "SELECT rating, reason, comment, tools_json, created_at FROM agent_feedback "
                    "ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        total = len(rows)
        up = sum(1 for r in rows if r["rating"] == "up")
        down = total - up
        by_reason: Dict[str, int] = {}
        tool_stats: Dict[str, Dict[str, int]] = {}
        by_source: Dict[str, int] = {}
        for r in rows:
            reason = str(r["reason"] or "other")
            by_reason[reason] = by_reason.get(reason, 0) + 1
            ps = str(r["primary_source"] or "")
            if ps:
                by_source[ps] = by_source.get(ps, 0) + 1
            try:
                tools = json.loads(r["tools_json"] or "[]")
            except ValueError:
                tools = []
            for name in tools if isinstance(tools, list) else []:
                entry = tool_stats.setdefault(str(name), {"up": 0, "down": 0})
                if r["rating"] == "up":
                    entry["up"] += 1
                else:
                    entry["down"] += 1
        tool_rows = []
        for name, counts in tool_stats.items():
            n = counts["up"] + counts["down"]
            tool_rows.append({
                "name": name, "up": counts["up"], "down": counts["down"],
                "total": n, "net": counts["up"] - counts["down"],
                "satisfaction": round(counts["up"] / n, 4) if n else 0.0,
            })
        tool_rows.sort(key=lambda item: (item["net"], item["total"], item["name"]))
        recent_items = []
        for r in recent:
            try:
                rtools = json.loads(r["tools_json"] or "[]")
            except ValueError:
                rtools = []
            recent_items.append({"rating": r["rating"], "reason": r["reason"],
                                 "comment": r["comment"] or "",
                                 "tools": rtools if isinstance(rtools, list) else [],
                                 "created_at": r["created_at"]})
        return {
            "total": total, "positive": up, "negative": down,
            "satisfaction_rate": round(up / total, 4) if total else 0.0,
            "by_reason": by_reason, "by_primary_source": by_source,
            "tools": tool_rows,
            "recent": recent_items,
        }

    def reset(self) -> int:
        with self._session() as conn:
            cur = conn.execute("DELETE FROM agent_feedback")
            return int(cur.rowcount or 0)

    def comment_rows(self, *, limit: int = CLUSTER_MAX_COMMENTS) -> List[Dict[str, Any]]:
        """Most recent non-empty comments with their vote context."""
        cap = max(1, min(2000, int(limit)))
        with self._session() as conn:
            rows = conn.execute(
                "SELECT rating, reason, comment, tools_json, primary_source, created_at "
                "FROM agent_feedback WHERE comment IS NOT NULL AND TRIM(comment) <> '' "
                "ORDER BY id DESC LIMIT ?", (cap,)).fetchall()
        out: List[Dict[str, Any]] = []
        for r in rows:
            try:
                tools = json.loads(r["tools_json"] or "[]")
            except ValueError:
                tools = []
            out.append({
                "rating": r["rating"], "reason": r["reason"],
                "comment": r["comment"] or "",
                "tools": tools if isinstance(tools, list) else [],
                "primary_source": r["primary_source"] or "",
                "created_at": r["created_at"] or "",
            })
        return out

    def comment_clusters(self, *, min_count: int = 1, max_clusters: int = 20,
                         limit: int = CLUSTER_MAX_COMMENTS) -> List[Dict[str, Any]]:
        """Group free-text comments into recurring themes (see cluster_comments)."""
        return cluster_comments(self.comment_rows(limit=limit),
                                min_count=min_count, max_clusters=max_clusters)

    def write_cluster_snapshot(self, path: Any, *, min_count: int = 1,
                               max_clusters: int = 50,
                               limit: int = CLUSTER_MAX_COMMENTS) -> Dict[str, Any]:
        """Atomically persist comment themes for other processes (AgentLoop)."""
        clusters = self.comment_clusters(min_count=min_count,
                                         max_clusters=max_clusters, limit=limit)
        payload = {"generated_at": _now_iso(), "min_count": max(1, int(min_count)),
                   "clusters": clusters}
        target = Path(path)
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass
        tmp = "%s.tmp.%d.%d" % (str(target), os.getpid(), threading.get_ident())
        try:
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(payload, fh, ensure_ascii=False)
            os.replace(tmp, target)
        finally:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass
        return payload


def apply_feedback_to_tools(tools: Iterable[Any], *, positive: bool,
                            delta: int = 1, health: Any = None) -> Dict[str, Any]:
    """Push a feedback vote (+1/-1) into the live tool health store."""
    try:
        from .tool_intelligence import TOOL_HEALTH
    except Exception:  # pragma: no cover - import cycle guard
        TOOL_HEALTH = None  # type: ignore[assignment]
    store = health if health is not None else TOOL_HEALTH
    if store is None:
        return {}
    applied: Dict[str, Any] = {}
    for name in tools or []:
        name = str(name or "").strip()
        if not name or name in ATTRIBUTION_SKIP_TOOLS:
            continue
        try:
            res = store.record_feedback(name, positive=bool(positive), delta=int(delta))
        except Exception:
            continue
        if res:
            applied[name] = {"health": res.get("health"),
                             "feedback_bias": res.get("feedback_bias")}
    return applied


def revert_feedback_vote(record: Optional[Dict[str, Any]], *, health: Any = None) -> Dict[str, Any]:
    """Undo a previously applied vote (used when a user changes their rating)."""
    if not isinstance(record, dict):
        return {}
    tools = record.get("tools") or []
    positive = record.get("rating") == "up"
    return apply_feedback_to_tools(tools, positive=positive, delta=-1, health=health)


# ---------------------------------------------------------------------------
# Free-text comment clustering -> compact themes for prompt injection
# ---------------------------------------------------------------------------
def _cluster_tokens(text: Any) -> set:
    low = str(text or "").lower()
    tokens = set()
    for word in re.findall(r"[a-z0-9_]{3,}", low):
        if word not in _EN_CLUSTER_STOPWORDS and not word.isdigit():
            tokens.add(word)
    for seg in re.findall(r"[\u4e00-\u9fff]+", low):
        if len(seg) == 1:
            tokens.add(seg)
        for i in range(len(seg) - 1):
            tokens.add(seg[i:i + 2])
    return tokens


def _dice_similarity(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    if not inter:
        return 0.0
    return (2.0 * inter) / float(len(a) + len(b))


def cluster_comments(rows: Iterable[Dict[str, Any]], *, min_count: int = 1,
                     max_clusters: int = 20,
                     threshold: float = CLUSTER_SIMILARITY) -> List[Dict[str, Any]]:
    """Deterministically group free-text comments into recurring themes.

    Comments are tokenised into lower-case Latin words (stop-words removed) and
    CJK character bigrams, then clustered by single-linkage Dice similarity.
    Each cluster carries vote counts, reasons, attributed tools/sources,
    top tokens and up to two truncated sample comments.
    """
    prepared: List[Dict[str, Any]] = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        comment = clean_comment(row.get("comment"))
        if not comment:
            continue
        tokens = _cluster_tokens(comment)
        if not tokens:
            continue
        tools = [str(t).strip() for t in (row.get("tools") or []) if str(t or "").strip()]
        prepared.append({
            "comment": comment, "tokens": tokens,
            "rating": str(row.get("rating") or "").strip().lower(),
            "reason": str(row.get("reason") or "").strip().lower(),
            "tools": tools[:MAX_ATTRIBUTED_TOOLS],
            "source": str(row.get("primary_source") or "").strip(),
            "created_at": str(row.get("created_at") or ""),
        })
    # Oldest first so the seed (and therefore the cluster id) is deterministic.
    prepared.sort(key=lambda r: (r["created_at"], r["comment"]))
    groups: List[Dict[str, Any]] = []
    for item in prepared:
        best_idx, best_sim = -1, 0.0
        for idx, grp in enumerate(groups):
            sim = max((_dice_similarity(item["tokens"], member)
                       for member in grp["token_sets"]), default=0.0)
            if sim > best_sim:
                best_idx, best_sim = idx, sim
        if best_idx >= 0 and best_sim >= float(threshold):
            groups[best_idx]["items"].append(item)
            groups[best_idx]["token_sets"].append(item["tokens"])
        else:
            groups.append({"items": [item], "token_sets": [item["tokens"]]})
    out: List[Dict[str, Any]] = []
    floor = max(1, int(min_count))
    for grp in groups:
        items = grp["items"]
        if len(items) < floor:
            continue
        up = sum(1 for i in items if i["rating"] == "up")
        down = sum(1 for i in items if i["rating"] == "down")
        reasons = Counter(i["reason"] for i in items if i["reason"])
        tools_c: Counter = Counter(t for i in items for t in i["tools"])
        sources_c: Counter = Counter(i["source"] for i in items if i["source"])
        keywords_c: Counter = Counter(tok for i in items for tok in i["tokens"])
        samples: List[str] = []
        seen = set()
        for i in items:
            norm = i["comment"].lower()
            if norm in seen:
                continue
            seen.add(norm)
            text = i["comment"]
            if len(text) > CLUSTER_SAMPLE_CHARS:
                text = text[:CLUSTER_SAMPLE_CHARS - 1].rstrip() + "…"
            samples.append(text)
            if len(samples) >= CLUSTER_MAX_SAMPLES:
                break
        seed = items[0]["comment"].lower()
        cid = "fc_" + hashlib.sha1(seed.encode("utf-8")).hexdigest()[:10]
        if down > up:
            rating = "negative"
        elif up > down:
            rating = "positive"
        else:
            rating = "mixed"
        out.append({
            "id": cid, "count": len(items), "up": up, "down": down, "rating": rating,
            "reasons": dict(reasons.most_common(4)),
            "tools": [name for name, _ in tools_c.most_common(5)],
            "sources": [name for name, _ in sources_c.most_common(3)],
            "keywords": [kw for kw, _ in keywords_c.most_common(5)],
            "samples": samples,
            "first_seen": items[0]["created_at"], "last_seen": items[-1]["created_at"],
        })
    out.sort(key=lambda c: (-int(c["count"]), -int(c["down"]), str(c["id"])))
    return out[:max(1, int(max_clusters))]


def default_clusters_path() -> str:
    """Snapshot location: explicit env, else beside the feedback DB, else temp."""
    raw = (os.environ.get("PVDB_AGENT_FEEDBACK_CLUSTERS") or "").strip()
    if raw:
        return raw
    db = (os.environ.get("PVDB_AGENT_FEEDBACK_DB") or "").strip()
    if db:
        return str(Path(db).with_name("agent_feedback_clusters.json"))
    return os.path.join(tempfile.gettempdir(), "pvdb_agent_feedback_clusters.json")


def load_comment_clusters(path: Any = None, *, max_clusters: int = 50) -> List[Dict[str, Any]]:
    """Read the persisted cluster snapshot; never raises on missing/bad files."""
    target = Path(path) if path else Path(default_clusters_path())
    try:
        raw = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    clusters = raw.get("clusters") if isinstance(raw, dict) else raw
    if not isinstance(clusters, list):
        return []
    out = [c for c in clusters if isinstance(c, dict)]
    return out[:max(1, int(max_clusters))]


def select_feedback_clusters(clusters: Iterable[Dict[str, Any]], *,
                             tools: Iterable[Any] = (),
                             sources: Iterable[Any] = (),
                             limit: int = 3, min_count: int = 2) -> List[Dict[str, Any]]:
    """Pick repeated themes relevant to the current candidate tools/sources.

    Tool-attributed themes require at least one attributed tool in ``tools``;
    source-only themes require a matching source; themes without attribution
    apply generally (answer-level complaints such as missing citations).
    """
    tool_set = {str(t).strip() for t in (tools or []) if str(t or "").strip()}
    source_set = {str(s).strip() for s in (sources or []) if str(s or "").strip()}
    floor = max(1, int(min_count))
    picked: List[Dict[str, Any]] = []
    for cl in clusters or []:
        if not isinstance(cl, dict) or int(cl.get("count") or 0) < floor:
            continue
        ctools = {str(t).strip() for t in (cl.get("tools") or []) if str(t or "").strip()}
        csources = {str(s).strip() for s in (cl.get("sources") or []) if str(s or "").strip()}
        if ctools:
            if not (ctools & tool_set):
                continue
        elif csources:
            if not (csources & source_set):
                continue
        picked.append(cl)
    picked.sort(key=lambda c: (-int(c.get("down") or 0), -int(c.get("count") or 0),
                                str(c.get("id") or "")))
    return picked[:max(0, int(limit))]


__all__ = [
    "ATTRIBUTION_SKIP_TOOLS", "FEEDBACK_RATINGS", "FEEDBACK_REASONS",
    "FeedbackStore", "MAX_ATTRIBUTED_TOOLS", "MAX_COMMENT_CHARS",
    "NEGATIVE_REASONS", "apply_feedback_to_tools", "clean_comment",
    "cluster_comments", "default_clusters_path", "load_comment_clusters",
    "select_feedback_clusters",
    "normalize_rating", "normalize_reason", "primary_source_from_meta",
    "revert_feedback_vote", "tools_from_message_meta",
]
