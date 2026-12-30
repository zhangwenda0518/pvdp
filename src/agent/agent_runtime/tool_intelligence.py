# -*- coding: utf-8 -*-
"""Tool intelligence for the PVDP agent.

Four self-contained building blocks that let the agent *decide* which tool to
call instead of hard-coding ``if/else`` branches per question:

1. :func:`retrieve_tools` — a dependency-free hashing embedding over tool
   name/title/description/schema, ranked by ``similarity x live health``.
2. :func:`select_top_tools_with_llm` — an LLM selector over the Top-N
   candidates (validated against the candidate list, deterministic fallback).
3. :class:`ToolHealthStore` — thread-safe per-tool call statistics (success
   rate, average latency, consecutive failures, EWMA) and a dynamic health
   score used to re-rank candidates; optional JSON persistence.
4. :func:`parallel_query_sources` / :func:`merge_source_payloads` — call
   several read-only data sources concurrently and merge rows by identifier.
5. :func:`auto_execute_readonly_plan` — run high-confidence read-only
   ``local_pvdp`` / ``mcp_*`` execution-plan steps concurrently and expose
   compact evidence/observed entries; side-effecting tools are never auto-run.

Everything here is standard-library only and safe to import anywhere in the
runtime.  State is in-process (plus an optional JSON snapshot on disk).
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import tempfile
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, wait
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from .registry import CallContext, Tool, ToolRegistry
from .tool_search import TOOL_SEARCH_NAME

EMBEDDING_DIM = 1024
MIN_SIMILARITY = 0.05
SIMILARITY_WEIGHT = 0.8
HEALTH_WEIGHT = 0.2
TOP_K_DEFAULT = 5
CANDIDATES_K_DEFAULT = 12
HEALTH_PRIOR = 0.6
HEALTH_EWMA_ALPHA = 0.25
HEALTH_LATENCY_SCALE_MS = 1500.0
# Largest health shift user feedback can add/subtract (bounded so a handful of
# votes can re-rank near-ties without overriding real success/latency stats).
FEEDBACK_MAX_BIAS = 0.30
FEEDBACK_PRIOR_WEIGHT = 2.0

_WORD_RE = re.compile(r"[a-z0-9]+")
_CJK_RUN_RE = re.compile(r"[\u4e00-\u9fff]+")
_CAMEL_RE = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")
_TOOL_NAME_RE = re.compile(r"[a-z][a-z0-9_]{1,60}")


# ---------------------------------------------------------------------------
# 1. Hashing embedding
# ---------------------------------------------------------------------------
def _iter_features(text: str) -> List[Tuple[str, float]]:
    raw = _CAMEL_RE.sub(" ", str(text or ""))
    if not raw.strip():
        return []
    raw = raw.lower()
    feats: List[Tuple[str, float]] = []
    for match in _WORD_RE.finditer(raw):
        feats.append(("w:" + match.group(0), 1.0))
    for match in _CJK_RUN_RE.finditer(raw):
        run = match.group(0)
        for ch in run:
            feats.append(("c:" + ch, 0.15))
        for i in range(len(run) - 1):
            feats.append(("b:" + run[i:i + 2], 0.55))
    return feats


def _bucket(token: str, dim: int) -> Tuple[int, float]:
    digest = hashlib.blake2b(token.encode("utf-8"), digest_size=8).digest()
    idx = int.from_bytes(digest[:4], "big") % max(1, dim)
    sign = 1.0 if (digest[4] & 1) else -1.0
    return idx, sign


def _hashed_vector(text: str, weight: float = 1.0, dim: int = EMBEDDING_DIM) -> Dict[int, float]:
    feats = _iter_features(text)
    if not feats:
        return {}
    counts: Dict[str, int] = {}
    base: Dict[str, float] = {}
    for tok, w in feats:
        counts[tok] = counts.get(tok, 0) + 1
        base[tok] = w
    vec: Dict[int, float] = {}
    for tok, count in counts.items():
        idx, sign = _bucket(tok, dim)
        val = base[tok] * (1.0 + math.log(count)) * weight * sign
        vec[idx] = vec.get(idx, 0.0) + val
    return _l2_normalize_sparse(vec)


def _l2_normalize_sparse(vec: Dict[int, float]) -> Dict[int, float]:
    norm = math.sqrt(sum(v * v for v in vec.values()))
    if norm <= 0.0:
        return {}
    return {k: v / norm for k, v in vec.items() if abs(v) > 1e-12}


def _sparse_cosine(a: Dict[int, float], b: Dict[int, float]) -> float:
    if not a or not b:
        return 0.0
    if len(a) > len(b):
        a, b = b, a
    dot = 0.0
    for key, value in a.items():
        other = b.get(key)
        if other:
            dot += value * other
    return dot


def embed_text(text: str, *, dim: int = EMBEDDING_DIM) -> List[float]:
    """Deterministic hashing embedding (feature hashing + L2 norm)."""
    sparse = _hashed_vector(text, 1.0, dim)
    dense = [0.0] * dim
    for idx, value in sparse.items():
        dense[idx] = value
    return dense


def embedding_similarity(a: Sequence[float], b: Sequence[float]) -> float:
    """Cosine similarity for two normalized dense embeddings from embed_text."""
    if not a or not b:
        return 0.0
    return float(sum(x * y for x, y in zip(a, b)))


# Bilingual query-expansion lexicon: PVDP tool descriptions are written in
# English while users often ask in Chinese.  Each surface term appends its
# English domain vocabulary to the query embedding (deterministic synonym
# expansion; data, not per-question branching).
_QUERY_EXPANSIONS: Tuple[Tuple[str, str], ...] = (
    ("宿主", "host hosts"), ("寄主", "host host plant"),
    ("媒介", "vector"), ("介体", "vector"), ("传毒", "vector insect"),
    ("昆虫", "insect vector"),
    ("引物", "primer primers"), ("检测", "detection diagnostic primer"),
    ("诊断", "diagnostic detection"),
    ("病害", "disease diseases"), ("疾病", "disease diseases"),
    ("症状", "symptom symptoms"), ("表型", "symptom phenotype"),
    ("防控", "control measures"), ("防治", "control measures"),
    ("防控措施", "control measures"), ("防治措施", "control measures"),
    ("结构", "structure structures"), ("三维", "structure"),
    ("序列", "sequence sequences"), ("基因组", "genome sequence"),
    ("核酸", "sequence"), ("比对", "alignment similarity"),
    ("相似性", "similarity"), ("同源性", "similarity"),
    ("分类", "taxonomy classification"), ("分类学", "taxonomy"),
    ("分类地位", "taxonomy classification taxon"),
    ("历史", "history release"), ("曾用名", "previous names synonym"),
    ("旧名", "previous names synonym"), ("更名", "renamed"),
    ("改名", "renamed"), ("修订", "revision release"),
    ("文献", "literature citations papers"), ("论文", "papers literature"),
    ("文章", "papers literature"), ("出版物", "works literature"),
    ("最新", "recent latest"), ("近期", "recent"), ("最近", "recent latest"),
    ("蛋白", "protein"), ("蛋白质", "protein"), ("氨基酸", "amino acid"),
    ("结构域", "domain family"), ("功能域", "domain family"),
    ("无序区", "disorder disordered"), ("无序", "disorder disordered"),
    ("固有无序", "intrinsically disordered"), ("内在无序", "intrinsically disordered"),
    ("互作", "interaction interactions"), ("相互作用", "interaction interactions"),
    ("直系同源", "ortholog orthology"), ("旁系同源", "paralog paralogy"),
    ("同源", "ortholog paralog"),
    ("注释", "annotation"), ("功能", "function"),
    ("统计", "count counts aggregate"), ("数量", "count counts"),
    ("多少", "how many count"), ("计数", "count counts"),
    ("总数", "total count"), ("记录数", "record count"),
    ("记录", "record records rows"), ("条目", "records rows items"),
    ("分布", "distribution geographic map"), ("地理", "geographic map"),
    ("地图", "map geographic"), ("排名", "rank ranking top"),
    ("排行", "rank ranking top"), ("排序", "rank sort"),
    ("比较", "compare comparison"), ("对比", "compare comparison"),
    ("占比", "percentage proportion"), ("比例", "proportion percentage"),
    ("百分比", "percentage"), ("平均", "average mean"),
    ("覆盖", "coverage"), ("覆盖率", "coverage"),
    ("数据", "data dataset"), ("数据集", "dataset data"),
    ("数据库", "database"), ("档案", "profile"),
    ("概况", "profile overview summary"), ("概览", "overview summary"),
    ("简介", "profile overview"), ("画像", "profile"),
    ("搜索", "search query"), ("查询", "query search"),
    ("查找", "search lookup"), ("检索", "search query retrieval"),
    ("获取", "get fetch"), ("查看", "get read view"),
    ("列表", "list catalog"), ("列出", "list"),
    ("系统发育", "phylogeny phylogenetic"), ("进化", "phylogeny evolution"),
    ("提交", "submit"), ("任务", "task job"), ("作业", "job task"),
    ("分析", "analysis analyze"), ("状态", "status"),
    ("结果", "result results"), ("取消", "cancel"),
    ("重试", "retry"), ("恢复", "resume"), ("导出", "export"),
    ("报告", "report"), ("监测", "surveillance sra"),
    ("样本", "sample sra"), ("病毒", "virus viral"),
    ("植物", "plant"), ("队列", "cohort"), ("群组", "cohort"),
    ("过滤", "filter"), ("筛选", "filter"),
    ("字段", "field schema"), ("知识库", "knowledge base"),
    ("知识", "knowledge"), ("全文", "fulltext full text"),
    ("摘要", "abstract summary"), ("图片", "photo image"),
    ("照片", "photo image"), ("可视化", "visual dashboard chart"),
    ("图表", "chart dashboard"), ("视图", "view"),
    ("网站", "website page"), ("页面", "page website"),
    ("计算", "compute workspace"), ("工作区", "workspace"),
    ("工具", "tool tools"), ("名称", "name names resolve"),
    ("基因", "gene"), ("化合物", "compound compounds"),
    ("药物", "drug compounds"), ("对接", "docking"),
    ("候选", "candidate candidates"), ("发现", "discovery"),
    ("how many", "count aggregate total"), ("number of", "count aggregate total"),
    ("latest", "recent"), ("recent", "latest recent"),
    ("structure", "structures"), ("primer", "primers"),
    ("host", "hosts"), ("disease", "diseases"),
)

_QUERY_CACHE_MAX = 256
_QUERY_CACHE: "OrderedDict[str, Tuple[Dict[int, float], frozenset]]" = OrderedDict()
_QUERY_LOCK = threading.RLock()


def expand_query(query: str) -> str:
    """Append English domain vocabulary for Chinese (or shorthand) terms."""
    raw = " ".join(str(query or "").split())
    if not raw:
        return ""
    low = raw.lower()
    extras: List[str] = []
    seen = set()
    for term, expansion in _QUERY_EXPANSIONS:
        hit = (term in low) if term.isascii() else (term in raw)
        if hit and expansion not in seen:
            seen.add(expansion)
            extras.append(expansion)
    if not extras:
        return raw
    return raw + " " + " ".join(extras)


def _query_bundle(query: str) -> Tuple[Dict[int, float], frozenset]:
    """Return ``(embedding vector, exact feature tokens)`` for a query."""
    key = " ".join(str(query or "").split()).lower()
    if not key:
        return {}, frozenset()
    with _QUERY_LOCK:
        cached = _QUERY_CACHE.get(key)
        if cached is not None:
            _QUERY_CACHE.move_to_end(key)
            return cached
    expanded = expand_query(key)
    vec = _hashed_vector(expanded, 1.0, EMBEDDING_DIM)
    tokens = frozenset(tok for tok, _w in _iter_features(expanded))
    bundle = (vec, tokens)
    with _QUERY_LOCK:
        _QUERY_CACHE[key] = bundle
        if len(_QUERY_CACHE) > _QUERY_CACHE_MAX:
            _QUERY_CACHE.popitem(last=False)
    return bundle


def _capability_text(tool: Tool) -> str:
    tags: List[str] = []
    if tool.read_only and not tool.destructive:
        tags.append("read_only readonly query lookup retrieve evidence")
    else:
        tags.append("write mutate submit action")
    tags.append(str(tool.cost_class or "free"))
    if tool.destructive:
        tags.append("destructive delete remove")
    name = str(tool.name or "")
    if name.startswith("mcp_"):
        parts = name.split("_")
        if len(parts) > 1:
            tags.append("mcp external " + parts[1])
    else:
        tags.append("pvd pvdp local")
    return " ".join(tags)


def _tool_vector(tool: Tool) -> Dict[int, float]:
    props = []
    schema = getattr(tool, "input_schema", None)
    if isinstance(schema, dict) and isinstance(schema.get("properties"), dict):
        props = [str(k) for k in schema["properties"].keys()]
    fields = [(str(tool.name or "").replace("_", " "), 3.0), (str(tool.title or ""), 2.2),
              (str(tool.description or ""), 1.5), (_capability_text(tool), 1.0),
              (" ".join(props), 0.6)]
    vec: Dict[int, float] = {}
    for text, weight in fields:
        part = _hashed_vector(text, weight, EMBEDDING_DIM)
        for idx, value in part.items():
            vec[idx] = vec.get(idx, 0.0) + value
    return _l2_normalize_sparse(vec)


_VECTOR_CACHE_MAX = 2048
_VECTOR_CACHE: Dict[str, Tuple[str, Dict[int, float]]] = {}
_TOKEN_CACHE: Dict[str, Tuple[str, frozenset]] = {}
_VECTOR_LOCK = threading.RLock()


def _tool_signature(tool: Tool) -> str:
    schema = getattr(tool, "input_schema", None) or {}
    try:
        schema_text = json.dumps(schema, ensure_ascii=False, sort_keys=True)[:4000]
    except (TypeError, ValueError):
        schema_text = ""
    return "|".join([str(tool.name or ""), str(tool.title or ""), str(tool.description or ""),
                     str(bool(tool.read_only)), str(bool(tool.destructive)),
                     str(tool.cost_class or ""), schema_text])


def _cached_tool_vector(tool: Tool) -> Dict[int, float]:
    name = str(tool.name or "")
    sig = _tool_signature(tool)
    with _VECTOR_LOCK:
        entry = _VECTOR_CACHE.get(name)
        if entry is not None and entry[0] == sig:
            return entry[1]
    vec = _tool_vector(tool)
    with _VECTOR_LOCK:
        if len(_VECTOR_CACHE) >= _VECTOR_CACHE_MAX and name not in _VECTOR_CACHE:
            _VECTOR_CACHE.clear()
        _VECTOR_CACHE[name] = (sig, vec)
    return vec


def _tool_feature_text(tool: Tool) -> str:
    props = []
    schema = getattr(tool, "input_schema", None)
    if isinstance(schema, dict) and isinstance(schema.get("properties"), dict):
        props = [str(k) for k in schema["properties"].keys()]
    return "\n".join([str(tool.name or "").replace("_", " "), str(tool.title or ""),
                      str(tool.description or ""), _capability_text(tool), " ".join(props)])


def _cached_tool_tokens(tool: Tool) -> frozenset:
    """Exact feature tokens of a tool (lexical gate against hash collisions)."""
    name = str(tool.name or "")
    sig = _tool_signature(tool)
    with _VECTOR_LOCK:
        entry = _TOKEN_CACHE.get(name)
        if entry is not None and entry[0] == sig:
            return entry[1]
    tokens = frozenset(tok for tok, _w in _iter_features(_tool_feature_text(tool)))
    with _VECTOR_LOCK:
        if len(_TOKEN_CACHE) >= _VECTOR_CACHE_MAX and name not in _TOKEN_CACHE:
            _TOKEN_CACHE.clear()
        _TOKEN_CACHE[name] = (sig, tokens)
    return tokens


# ---------------------------------------------------------------------------
# 2. Tool health store (dynamic score + call statistics)
# ---------------------------------------------------------------------------
def _new_health_stats() -> Dict[str, Any]:
    return {
        "calls": 0, "successes": 0, "failures": 0,
        "total_latency_ms": 0.0, "avg_latency_ms": 0.0,
        "ewma_success_rate": None, "ewma_latency_ms": None,
        "consecutive_failures": 0, "degraded": False,
        "last_error": "", "last_error_at": 0.0,
        "last_called_at": 0.0, "last_success_at": 0.0,
        "feedback_up": 0, "feedback_down": 0, "feedback_bias": 0.0,
    }


def _default_health_path() -> str:
    raw = (os.environ.get("PVDB_AGENT_TOOL_HEALTH_FILE") or "").strip()
    if raw:
        return raw
    return os.path.join(tempfile.gettempdir(), "pvdb_agent_tool_health.json")


class ToolHealthStore:
    """Thread-safe per-tool success/latency statistics with a dynamic score."""

    def __init__(self, *, prior: float = HEALTH_PRIOR,
                 persist_path: Optional[str] = None,
                 max_entries: int = 500):
        self.prior = float(prior)
        self.max_entries = max(16, int(max_entries))
        self._persist_path = Path(persist_path) if persist_path else None
        self._lock = threading.RLock()
        self._stats: Dict[str, Dict[str, Any]] = {}
        self._dirty = 0
        self._last_flush = time.time()
        if self._persist_path is not None:
            self._load()

    # -- persistence -----------------------------------------------------
    def _load(self) -> None:
        path = self._persist_path
        if path is None or not path.is_file():
            return
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            return
        tools = data.get("tools") if isinstance(data, dict) else None
        if not isinstance(tools, dict):
            return
        with self._lock:
            for name, raw in tools.items():
                if not isinstance(raw, dict) or not isinstance(name, str):
                    continue
                st = _new_health_stats()
                for key in st:
                    if key in raw:
                        st[key] = raw[key]
                self._stats[name] = st

    def flush(self, *, force: bool = False) -> None:
        path = self._persist_path
        if path is None:
            return
        with self._lock:
            if not force and self._dirty < 25 and (time.time() - self._last_flush) < 10.0:
                return
            snapshot = {"version": 1, "updated_at": time.time(),
                        "tools": {k: dict(v) for k, v in self._stats.items()}}
            self._dirty = 0
            self._last_flush = time.time()
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(path.suffix + ".tmp")
            tmp.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, path)
        except OSError:
            pass

    # -- scoring ---------------------------------------------------------
    def _score_locked(self, st: Optional[Dict[str, Any]]) -> float:
        if not st or int(st.get("calls") or 0) <= 0:
            bias = float(st.get("feedback_bias") or 0.0) if st else 0.0
            return round(max(0.0, min(1.0, self.prior + bias)), 4)
        calls = int(st.get("calls") or 0)
        success_rate = float(st.get("successes") or 0) / float(calls)
        ewma = st.get("ewma_success_rate")
        ewma_val = success_rate if ewma is None else float(ewma)
        succ = 0.5 * success_rate + 0.5 * ewma_val
        latency = st.get("ewma_latency_ms")
        lat_ms = float(latency if latency is not None else (st.get("avg_latency_ms") or 0.0))
        latency_part = 1.0 / (1.0 + max(0.0, lat_ms) / HEALTH_LATENCY_SCALE_MS)
        score = 0.70 * succ + 0.20 * latency_part + 0.10
        score -= min(0.60, 0.15 * int(st.get("consecutive_failures") or 0))
        score += float(st.get("feedback_bias") or 0.0)
        return round(max(0.0, min(1.0, score)), 4)

    def score(self, name: str) -> float:
        with self._lock:
            return self._score_locked(self._stats.get(str(name or "")))

    def circuit_open(self, name: str, *, threshold: int = 3,
                     cooldown_s: float = 30.0) -> bool:
        """Return whether a repeatedly failing tool should be temporarily skipped."""
        with self._lock:
            st = self._stats.get(str(name or ""))
            if not st or int(st.get("consecutive_failures") or 0) < max(1, int(threshold)):
                return False
            last = float(st.get("last_error_at") or 0.0)
        return bool(last and (time.time() - last) < max(0.0, float(cooldown_s)))

    # -- recording -------------------------------------------------------
    def record(self, name: str, *, success: bool, latency_ms: float = 0.0,
               error_code: str = "") -> Dict[str, Any]:
        name = str(name or "").strip()
        if not name:
            return {}
        now = time.time()
        lat = max(0.0, float(latency_ms or 0.0))
        with self._lock:
            st = self._stats.get(name)
            if st is None:
                if len(self._stats) >= self.max_entries:
                    # evict the least recently called entry
                    victim = min(self._stats, key=lambda k: float(
                        self._stats[k].get("last_called_at") or 0.0))
                    self._stats.pop(victim, None)
                st = _new_health_stats()
                self._stats[name] = st
            st["calls"] = int(st.get("calls") or 0) + 1
            if success:
                st["successes"] = int(st.get("successes") or 0) + 1
                st["consecutive_failures"] = 0
                st["last_success_at"] = now
            else:
                st["failures"] = int(st.get("failures") or 0) + 1
                st["consecutive_failures"] = int(st.get("consecutive_failures") or 0) + 1
                st["last_error"] = str(error_code or "error")[:120]
                st["last_error_at"] = now
            st["total_latency_ms"] = float(st.get("total_latency_ms") or 0.0) + lat
            st["avg_latency_ms"] = round(st["total_latency_ms"] / st["calls"], 2)
            prev_lat = st.get("ewma_latency_ms")
            st["ewma_latency_ms"] = round(
                lat if prev_lat is None else
                HEALTH_EWMA_ALPHA * lat + (1.0 - HEALTH_EWMA_ALPHA) * float(prev_lat), 2)
            prev_succ = st.get("ewma_success_rate")
            hit = 1.0 if success else 0.0
            st["ewma_success_rate"] = round(
                hit if prev_succ is None else
                HEALTH_EWMA_ALPHA * hit + (1.0 - HEALTH_EWMA_ALPHA) * float(prev_succ), 4)
            st["last_called_at"] = now
            success_rate = float(st["successes"]) / float(st["calls"])
            st["degraded"] = bool(
                st["consecutive_failures"] >= 3
                or (st["calls"] >= 4 and success_rate < 0.5))
            self._dirty += 1
            result = self._summary_locked(name, st)
            if self._dirty >= 25 or (time.time() - self._last_flush) >= 10.0:
                self.flush(force=True)
            return result

    def _entry_locked(self, name: str) -> Dict[str, Any]:
        st = self._stats.get(name)
        if st is None:
            if len(self._stats) >= self.max_entries:
                victim = min(self._stats, key=lambda k: float(
                    max(self._stats[k].get("last_called_at") or 0.0,
                        self._stats[k].get("last_feedback_at") or 0.0)))
                self._stats.pop(victim, None)
            st = _new_health_stats()
            self._stats[name] = st
        return st

    def record_feedback(self, name: str, *, positive: bool,
                        delta: int = 1) -> Dict[str, Any]:
        """Apply a user vote (+1) or its reversal (-1) to a tool's health bias.

        The bias is a signed net-satisfaction ratio scaled by sample size and
        capped at ``FEEDBACK_MAX_BIAS`` so a couple of votes nudge the ranking
        without overwhelming measured success/latency statistics.
        """
        name = str(name or "").strip()
        if not name:
            return {}
        step = int(delta or 0)
        if step == 0:
            return self.get(name)
        with self._lock:
            st = self._entry_locked(name)
            key = "feedback_up" if positive else "feedback_down"
            st[key] = max(0, int(st.get(key) or 0) + step)
            up = int(st.get("feedback_up") or 0)
            down = int(st.get("feedback_down") or 0)
            votes = up + down
            if votes > 0:
                net = float(up - down) / float(votes)
                confidence = float(votes) / (float(votes) + FEEDBACK_PRIOR_WEIGHT)
                bias = FEEDBACK_MAX_BIAS * net * confidence
            else:
                bias = 0.0
            st["feedback_bias"] = round(bias, 4)
            st["last_feedback_at"] = time.time()
            self._dirty += 1
            result = self._summary_locked(name, st)
            if self._dirty >= 25 or (time.time() - self._last_flush) >= 10.0:
                self.flush(force=True)
            return result

    def feedback_notes(self, names: Optional[Iterable[str]] = None, *,
                       max_notes: int = 4) -> List[str]:
        """Human-readable warnings for tools users repeatedly rated down."""
        with self._lock:
            candidates = list(names) if names is not None else list(self._stats.keys())
            rows = []
            for n in candidates:
                st = self._stats.get(str(n))
                if not st:
                    continue
                down = int(st.get("feedback_down") or 0)
                up = int(st.get("feedback_up") or 0)
                bias = float(st.get("feedback_bias") or 0.0)
                if down >= 2 and down > up and bias <= -0.05:
                    rows.append((bias, str(n), up, down))
            rows.sort(key=lambda item: (item[0], item[1]))
        notes = []
        for bias, n, up, down in rows[:max(0, int(max_notes))]:
            notes.append(
                "%s had %d thumbs-down vs %d thumbs-up from users (health %+.2f): "
                "treat its output with extra checking or prefer an alternative source"
                % (n, down, up, bias))
        return notes

    def _summary_locked(self, name: str, st: Dict[str, Any]) -> Dict[str, Any]:
        calls = int(st.get("calls") or 0)
        item = dict(st)
        item["name"] = name
        item["calls"] = calls
        item["success_rate"] = round(float(st.get("successes") or 0) / calls, 4) if calls else 0.0
        item["health"] = self._score_locked(st)
        return item

    def get(self, name: str) -> Dict[str, Any]:
        with self._lock:
            st = self._stats.get(str(name or ""))
            if st is None:
                return {"name": str(name or ""), "calls": 0, "successes": 0, "failures": 0,
                        "success_rate": 0.0, "avg_latency_ms": 0.0,
                        "total_latency_ms": 0.0, "consecutive_failures": 0,
                        "degraded": False, "health": self.prior, "last_error": ""}
            return self._summary_locked(str(name), st)

    def snapshot(self) -> Dict[str, Dict[str, Any]]:
        with self._lock:
            return {name: self._summary_locked(name, st) for name, st in self._stats.items()}

    def ranking(self, names: Optional[Iterable[str]] = None) -> List[Tuple[str, float]]:
        with self._lock:
            keys = list(names) if names is not None else list(self._stats.keys())
            rows = [(str(n), self._score_locked(self._stats.get(str(n)))) for n in keys]
        rows.sort(key=lambda item: (-item[1], item[0]))
        return rows

    def reset(self, name: Optional[str] = None) -> None:
        with self._lock:
            if name is None:
                self._stats.clear()
            else:
                self._stats.pop(str(name), None)
            self._dirty = self.max_entries  # force the next flush
            self.flush(force=True)


TOOL_HEALTH = ToolHealthStore(persist_path=_default_health_path())


# ---------------------------------------------------------------------------
# 3. Embedding retrieval over tool descriptions
# ---------------------------------------------------------------------------
def _short(text: Any, limit: int = 160) -> str:
    value = " ".join(str(text or "").split())
    if len(value) <= limit:
        return value
    return value[:max(1, limit - 1)].rstrip() + "…"


def retrieve_tools(query: str, tools: Iterable[Any], *,
                   top_k: int = 8,
                   health: Optional[ToolHealthStore] = None,
                   min_similarity: float = MIN_SIMILARITY,
                   similarity_weight: float = SIMILARITY_WEIGHT,
                   health_weight: float = HEALTH_WEIGHT) -> List[Dict[str, Any]]:
    """Rank tools by embedding similarity blended with live health."""
    store = health if isinstance(health, ToolHealthStore) else TOOL_HEALTH
    qvec, qtokens = _query_bundle(query)
    if not qvec or not qtokens:
        return []
    take = max(1, int(top_k or 8))
    rows: List[Dict[str, Any]] = []
    for tool in tools or []:
        name = str(getattr(tool, "name", "") or "")
        if not name or name == TOOL_SEARCH_NAME:
            continue
        # lexical gate: a hash-collision-only match is not a retrieval hit
        if not (qtokens & _cached_tool_tokens(tool)):
            continue
        sim = max(0.0, min(1.0, _sparse_cosine(qvec, _cached_tool_vector(tool))))
        if sim < float(min_similarity or 0.0):
            continue
        hs = store.score(name)
        final = float(similarity_weight) * sim + float(health_weight) * hs
        rows.append({
            "name": name,
            "title": _short(getattr(tool, "title", "") or name, 120),
            "description": _short(getattr(tool, "description", ""), 160),
            "score": round(final, 4),
            "similarity": round(sim, 4),
            "health": hs,
            "read_only": bool(getattr(tool, "read_only", True)),
            "cost_class": str(getattr(tool, "cost_class", "free") or "free"),
        })
    rows.sort(key=lambda item: (-item["score"], -item["similarity"], item["name"]))
    return rows[:take]


# ---------------------------------------------------------------------------
# 4. LLM selector over the Top-N candidates
# ---------------------------------------------------------------------------
SELECTION_STATS: Dict[str, int] = {"llm_calls": 0, "llm_ok": 0, "fallback": 0, "cache_hits": 0}
_SELECTION_LOCK = threading.Lock()
_SELECT_CACHE_MAX = 128
_SELECT_CACHE: "OrderedDict[Tuple[str, Tuple[str, ...], int], Dict[str, Any]]" = OrderedDict()

_SELECT_SYSTEM_PROMPT = (
    "You pick which candidate tools to call for the user's question. "
    "Return ONLY compact JSON: {\"tools\": [\"tool_name\", ...]} with at most %d names, "
    "most useful first. Use only names from the candidate list. Include a tool only when it "
    "is actually needed to answer; prefer read-only tools; return {\"tools\": []} if none apply."
)


def _reply_text(reply: Any) -> str:
    if isinstance(reply, str):
        return reply
    if isinstance(reply, dict):
        content = reply.get("content")
        if isinstance(content, str):
            return content
        if content is not None:
            try:
                return json.dumps(content, ensure_ascii=False)
            except (TypeError, ValueError):
                return str(content)
    return str(reply or "")


def _json_candidates(text: str) -> List[Any]:
    found: List[Any] = []
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", stripped)
        stripped = re.sub(r"\s*```$", "", stripped)
    probes = [stripped]
    obj = re.search(r"\{.*\}", stripped, re.DOTALL)
    if obj:
        probes.append(obj.group(0))
    arr = re.search(r"\[.*\]", stripped, re.DOTALL)
    if arr:
        probes.append(arr.group(0))
    for probe in probes:
        probe = probe.strip()
        if not probe:
            continue
        try:
            value = json.loads(probe)
        except (TypeError, ValueError):
            continue
        if isinstance(value, (dict, list)):
            found.append(value)
    return found


def _names_from_json(value: Any) -> Optional[List[Any]]:
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        for key in ("tools", "selected", "names", "tool_names"):
            item = value.get(key)
            if isinstance(item, list):
                return item
            if isinstance(item, str):
                return [item]
    return None


def parse_tool_selection(text: str, allowed_names: Sequence[str], *,
                         max_tools: int = 5) -> List[str]:
    """Extract validated tool names from an LLM reply (JSON first, then scan)."""
    allowed = [str(n) for n in allowed_names if str(n or "").strip()]
    allowed_set = set(allowed)
    limit = max(1, int(max_tools or 5))
    raw_names: Optional[List[Any]] = None
    for value in _json_candidates(str(text or "")):
        names = _names_from_json(value)
        if names is not None:
            raw_names = names
            break
    chosen: List[str] = []
    if raw_names is not None:
        for item in raw_names:
            name = item.get("name") if isinstance(item, dict) else item
            name = str(name or "").strip().lower()
            if name in allowed_set and name not in chosen:
                chosen.append(name)
            if len(chosen) >= limit:
                break
        return chosen
    # Non-JSON reply: accept only exact candidate names mentioned in the text.
    seen: Dict[int, str] = {}
    for match in _TOOL_NAME_RE.finditer(str(text or "").lower()):
        name = match.group(0)
        if name in allowed_set and name not in chosen and match.start() not in seen:
            seen[match.start()] = name
            chosen.append(name)
        if len(chosen) >= limit:
            break
    return chosen


def select_top_tools_with_llm(question: str, candidates: Sequence[Dict[str, Any]],
                              llm: Any, *, max_tools: int = TOP_K_DEFAULT,
                              use_cache: bool = True) -> Dict[str, Any]:
    """Ask ``llm`` to choose among retrieved candidates; validate + fall back."""
    limit = max(1, min(10, int(max_tools or TOP_K_DEFAULT)))
    cand_list = [c for c in (candidates or []) if isinstance(c, dict) and c.get("name")]
    names = [str(c["name"]) for c in cand_list]
    fallback = names[:limit]
    if not llm or not callable(llm) or not names:
        return {"tools": fallback, "method": "embedding",
                "used_fallback": False, "reason": "selector_not_used"}
    if len(names) <= 1:
        return {"tools": fallback, "method": "embedding",
                "used_fallback": False, "reason": "single_candidate"}
    q_norm = " ".join(str(question or "").split()).lower()[:400]
    cache_key = (q_norm, tuple(names), limit)
    if use_cache:
        with _SELECTION_LOCK:
            cached = _SELECT_CACHE.get(cache_key)
            if cached is not None:
                _SELECT_CACHE.move_to_end(cache_key)
                SELECTION_STATS["cache_hits"] += 1
                return dict(cached)
    lines = ["Candidate tools (retrieved by embedding similarity; health is 0..1 live reliability):"]
    for i, cand in enumerate(cand_list[:12], 1):
        lines.append("%d. %s | health=%.2f | %s" % (
            i, cand["name"], float(cand.get("health") or 0.0),
            _short(cand.get("description") or cand.get("title") or "", 120)))
    messages = [
        {"role": "system", "content": _SELECT_SYSTEM_PROMPT % limit},
        {"role": "user", "content": "Question: %s\n\n%s" % (str(question or "")[:1200], "\n".join(lines))},
    ]
    with _SELECTION_LOCK:
        SELECTION_STATS["llm_calls"] += 1
    try:
        reply = llm(messages, [])
    except Exception as exc:  # selector failure must never break the turn
        with _SELECTION_LOCK:
            SELECTION_STATS["fallback"] += 1
        return {"tools": fallback, "method": "embedding", "used_fallback": True,
                "reason": "llm_error: %s" % type(exc).__name__}
    chosen = parse_tool_selection(_reply_text(reply), names, max_tools=limit)
    if not chosen:
        with _SELECTION_LOCK:
            SELECTION_STATS["fallback"] += 1
        return {"tools": fallback, "method": "embedding", "used_fallback": True,
                "reason": "no_valid_selection"}
    result = {"tools": chosen, "method": "llm", "used_fallback": False, "reason": ""}
    with _SELECTION_LOCK:
        SELECTION_STATS["llm_ok"] += 1
        if use_cache:
            _SELECT_CACHE[cache_key] = dict(result)
            if len(_SELECT_CACHE) > _SELECT_CACHE_MAX:
                _SELECT_CACHE.popitem(last=False)
    return result


def clear_selection_cache() -> None:
    with _SELECTION_LOCK:
        _SELECT_CACHE.clear()


# ---------------------------------------------------------------------------
# 5. Route enrichment (embedding + health + optional LLM selection)
# ---------------------------------------------------------------------------
def _env_flag(name: str, default: bool = False) -> bool:
    raw = (os.environ.get(name) or "").strip().lower()
    if not raw:
        return default
    return raw not in ("0", "false", "no", "off")


def _env_int(name: str, default: int, lo: int, hi: int) -> int:
    try:
        value = int(float(os.environ.get(name) or default))
    except (TypeError, ValueError):
        value = default
    return max(lo, min(hi, value))


def enrich_tool_route(question: str, registry: ToolRegistry,
                      decision: Optional[Dict[str, Any]] = None, *,
                      llm: Any = None,
                      top_k: int = TOP_K_DEFAULT,
                      candidate_k: int = CANDIDATES_K_DEFAULT,
                      health: Optional[ToolHealthStore] = None,
                      use_llm_selector: Optional[bool] = None,
                      feedback_clusters: Optional[Iterable[Dict[str, Any]]] = None
                      ) -> Dict[str, Any]:
    """Attach embedding-retrieved Top-K candidates + live health to a route."""
    store = health if isinstance(health, ToolHealthStore) else TOOL_HEALTH
    out: Dict[str, Any] = dict(decision) if isinstance(decision, dict) else {}
    preactivate = [str(n) for n in (out.get("preactivate") or []) if str(n or "").strip()]
    out["preactivate"] = preactivate
    text = str(question or "").strip()
    tools = registry.tools() if registry is not None else []
    if not text or not tools:
        out.setdefault("retrieved_tools", [])
        out.setdefault("top_tools", [])
        out["selection"] = {"method": "embedding", "candidates": 0, "top_k": int(top_k)}
        return out
    limit = max(1, int(top_k or TOP_K_DEFAULT))
    retrieved = retrieve_tools(text, tools, top_k=max(limit, int(candidate_k or limit)),
                               health=store)
    out["retrieved_tools"] = retrieved
    if not retrieved:
        out["top_tools"] = []
        out["tool_health"] = {}
        out["selection"] = {"method": "embedding", "candidates": 0, "top_k": limit}
        return out
    selector_on = (_env_flag("PVDB_AGENT_LLM_TOOL_SELECT", False)
                   if use_llm_selector is None else bool(use_llm_selector))
    selection: Dict[str, Any] = {"method": "embedding", "candidates": len(retrieved),
                                 "top_k": limit}
    if selector_on and callable(llm):
        picked = select_top_tools_with_llm(text, retrieved, llm, max_tools=limit)
        top_names = [str(n) for n in (picked.get("tools") or [])]
        selection["method"] = str(picked.get("method") or "embedding")
        selection["used_fallback"] = bool(picked.get("used_fallback"))
        if picked.get("reason"):
            selection["reason"] = str(picked["reason"])
        if not top_names:
            top_names = [r["name"] for r in retrieved[:limit]]
    else:
        top_names = [r["name"] for r in retrieved[:limit]]
    out["top_tools"] = top_names
    out["tool_health"] = {name: store.score(name) for name in top_names}
    out["selection"] = selection
    try:
        notes = store.feedback_notes([r["name"] for r in retrieved])
    except Exception:
        notes = []
    if notes:
        out["feedback_notes"] = notes
    # Free-text feedback themes: repeated comments that match the candidate
    # tools/sources of this question (or general answer-level complaints).
    try:
        from .feedback import load_comment_clusters, select_feedback_clusters
        raw_clusters = (list(feedback_clusters) if feedback_clusters is not None
                        else load_comment_clusters())
        ctx_tools = {r["name"] for r in retrieved}
        ctx_tools.update(str(n) for n in preactivate if n)
        ctx_tools.update(str(n) for n in (out.get("recommended_tools") or []) if n)
        ctx_sources = {str(out.get("primary_source") or "")}
        ctx_sources.update(str(s) for s in (out.get("secondary_sources") or []) if s)
        ctx_sources.update(str(s) for s in (out.get("sources") or []) if s)
        ctx_sources.discard("")
        clusters = select_feedback_clusters(
            raw_clusters, tools=ctx_tools, sources=ctx_sources,
            limit=_env_int("PVDB_AGENT_FEEDBACK_CLUSTER_MAX", 3, 1, 6),
            min_count=_env_int("PVDB_AGENT_FEEDBACK_CLUSTER_MIN", 2, 1, 50))
    except Exception:
        clusters = []
    if clusters:
        out["feedback_clusters"] = clusters
    # NOTE: the shortlist is advisory.  Hidden long-tail tools keep their lazy
    # contract (schemas stay out of context until `tool_search` activates
    # them); already-exposed/core tools can be called directly by the model.
    return out


# ---------------------------------------------------------------------------
# 6. Parallel multi-source calls + result merging
# ---------------------------------------------------------------------------
_ROW_LIST_KEYS = ("results", "items", "rows", "records", "hits", "entries",
                  "matches", "documents", "merged", "data")
# Strong identifiers first (accession / id / doi / pmid); name & title are the
# last-resort human keys before falling back to a content hash.
_ROW_ID_KEYS = ("accession", "id", "key", "doi", "pmid", "name", "title")


def _extract_rows(payload: Any) -> List[Any]:
    if isinstance(payload, list):
        return list(payload)
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except (TypeError, ValueError):
            return []
    if not isinstance(payload, dict):
        return []
    data: Any = payload
    if isinstance(payload.get("data"), (dict, list)):
        data = payload["data"]
    if isinstance(data, list):
        return list(data)
    if isinstance(data, dict):
        for key in _ROW_LIST_KEYS:
            value = data.get(key)
            if isinstance(value, list) and value:
                return list(value)
            if key == "data" and isinstance(value, dict):
                for inner in _ROW_LIST_KEYS:
                    nested = value.get(inner)
                    if isinstance(nested, list) and nested:
                        return list(nested)
        if len(data) == 1 and isinstance(next(iter(data.values())), list):
            only = next(iter(data.values()))
            if only:
                return list(only)
        if data:
            return [data]
    return []


def _clean_id(value: Any) -> str:
    if isinstance(value, bool) or value is None:
        return ""
    if isinstance(value, (str, int, float)):
        return str(value).strip().lower()
    return ""


def _row_identifiers(row: Any) -> List[Tuple[str, str]]:
    """All identifiers of a row (priority order); any shared one means same row."""
    if not isinstance(row, dict):
        try:
            blob = json.dumps(row, ensure_ascii=False, sort_keys=True)
        except (TypeError, ValueError):
            blob = str(row)
        return [("raw", blob[:240])]
    lowered: Dict[str, Any] = {}
    for key, value in row.items():
        lowered.setdefault(str(key).lower(), value)
    idents: List[Tuple[str, str]] = []
    seen = set()
    for field in _ROW_ID_KEYS:
        val = _clean_id(lowered.get(field))
        if val and (field, val) not in seen:
            seen.add((field, val))
            idents.append((field, val))
    for alias, canonical in (("accessions", "accession"), ("uniprot_id", "accession"),
                             ("accession_number", "accession"), ("virus_id", "virus_id"),
                             ("taxid", "taxid"), ("pmid", "pmid"), ("doi", "doi")):
        value = lowered.get(alias)
        values = value if isinstance(value, list) else [value]
        for item in values:
            val = _clean_id(item)
            if val and (canonical, val) not in seen:
                seen.add((canonical, val))
                idents.append((canonical, val))
    if idents:
        return idents
    try:
        blob = json.dumps(row, ensure_ascii=False, sort_keys=True, default=str)
    except (TypeError, ValueError):
        blob = str(row)
    return [("row", hashlib.blake2b(blob.encode("utf-8"), digest_size=16).hexdigest())]


def _error_summary(payload: Any) -> Dict[str, Any]:
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except (TypeError, ValueError):
            return {"code": "error", "message": _short(payload, 200)}
    if isinstance(payload, dict):
        err = payload.get("error")
        if isinstance(err, dict):
            return {"code": str(err.get("code") or "error"),
                    "message": _short(err.get("message"), 200)}
        if isinstance(err, str):
            return {"code": "error", "message": _short(err, 200)}
    return {"code": "error", "message": _short(payload, 200)}


def merge_source_payloads(sources: Sequence[Dict[str, Any]], *,
                          max_items: int = 200) -> Dict[str, Any]:
    """Merge rows from several tool payloads, de-duplicating by identifier.

    Each input item is ``{"source": tool_name, "ok": bool, "payload": ...}``.
    """
    merged: List[Dict[str, Any]] = []
    index: Dict[Tuple[str, str], int] = {}
    source_names: List[str] = []
    source_counts: Dict[str, int] = {}
    errors: List[Dict[str, Any]] = []
    duplicates = 0
    limit = max(1, int(max_items or 200))
    for item in sources or []:
        if not isinstance(item, dict):
            continue
        source = str(item.get("source") or item.get("tool") or "unknown")
        payload = item.get("payload")
        ok = item.get("ok")
        if ok is None:
            ok = not bool(item.get("is_error", False))
        if not ok:
            err = _error_summary(payload)
            err["source"] = source
            errors.append(err)
            continue
        if source not in source_names:
            source_names.append(source)
        rows = _extract_rows(payload)
        source_counts[source] = source_counts.get(source, 0) + len(rows)
        for row in rows:
            idents = _row_identifiers(row)
            pos = None
            for ident in idents:
                if ident in index:
                    pos = index[ident]
                    break
            if pos is not None:
                duplicates += 1
                existing = merged[pos]
                srcs = existing.setdefault("_sources", [source])
                if source not in srcs:
                    srcs.append(source)
                if isinstance(row, dict):
                    for field, value in row.items():
                        if field == "_sources":
                            continue
                        if field not in existing or existing[field] in (None, "", [], {}):
                            existing[field] = value
                for ident in idents:
                    index.setdefault(ident, pos)
                continue
            if len(merged) >= limit:
                continue
            if isinstance(row, dict):
                entry = dict(row)
                entry["_sources"] = [source]
            else:
                entry = {"value": row, "_sources": [source]}
            pos = len(merged)
            for ident in idents:
                index[ident] = pos
            merged.append(entry)
    return {
        "merged": merged,
        "count": len(merged),
        "sources": source_names,
        "source_counts": source_counts,
        "duplicates": duplicates,
        "errors": errors,
    }


# friendly alias for callers that think of it as merging tool results
merge_results = merge_source_payloads


def _payload_error_code(payload: Any, is_error: bool, default: str = "error") -> str:
    if not is_error:
        return ""
    if isinstance(payload, dict):
        err = payload.get("error")
        if isinstance(err, dict) and err.get("code"):
            return str(err.get("code"))
    if isinstance(payload, str):
        try:
            parsed = json.loads(payload)
        except (TypeError, ValueError):
            return default
        if isinstance(parsed, dict) and isinstance(parsed.get("error"), dict):
            return str(parsed["error"].get("code") or default)
    return default


# ---------------------------------------------------------------------------
# 6b. High-confidence read-only execution-plan prefetch
# ---------------------------------------------------------------------------
AUTO_READONLY_SOURCES = ("local_pvdp", "mcp_protein")
AUTO_READONLY_MIN_SCORE = 0.8
AUTO_READONLY_MAX_STEPS = 4
AUTO_READONLY_SIDE_EFFECT_TOOLS = frozenset({
    "design_primers", "submit_analysis", "submit_task", "local_browser_tool",
    "compute_run_python", "similarity_search", "classify_contigs",
    "build_ncbi_submission", "todo_write", "compact",
})
_AUTO_ACCESSION_RE = re.compile(
    r"\b(?:[A-Z]{1,4}_?\d{5,}(?:\.\d{1,2})?|"
    r"[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\b")
_AUTO_FAMILY_RE = re.compile(r"\b([A-Z][a-z]+viridae)\b")
_AUTO_ACRONYM_RE = re.compile(r"\b[A-Z][A-Z0-9]{1,9}\b")
_AUTO_VIRUS_NAME_RE = re.compile(
    r"\b([A-Za-z][A-Za-z-]+(?:\s+[A-Za-z][A-Za-z-]+){0,5}\s+(?:virus|viroid))\b",
    re.IGNORECASE)
_AUTO_ACRONYM_STOP = frozenset({
    "PVDP", "PVDB", "API", "MCP", "ICTV", "PCR", "QPCR", "RTPCR", "LAMP",
    "DNA", "RNA", "PDB", "SRA", "DOI", "PMID", "URL", "FASTA", "FASTQ",
    "WASM", "MEGAHIT", "SPADES", "CSV", "JSON", "TSV", "HTML", "HTTP",
    "HTTPS", "PAGE", "TOP", "USE", "AVOID", "HELP", "SHOW", "FIND",
})


def _env_float(name: str, default: float, lo: float, hi: float) -> float:
    raw = str(os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return default
    if value != value:
        return default
    return max(lo, min(hi, value))


def _auto_extract_context(question: str) -> Dict[str, Any]:
    text = str(question or "").strip()
    accessions = list(dict.fromkeys(_AUTO_ACCESSION_RE.findall(text)))
    fam_match = _AUTO_FAMILY_RE.search(text)
    family = fam_match.group(1) if fam_match else ""
    acronyms = []
    for token in _AUTO_ACRONYM_RE.findall(text):
        upper = token.upper()
        if upper in _AUTO_ACRONYM_STOP or token in accessions:
            continue
        if len(upper) < 3 or upper.isdigit():
            continue
        if upper not in acronyms:
            acronyms.append(upper)
    virus_match = _AUTO_VIRUS_NAME_RE.search(text)
    virus_name = " ".join(virus_match.group(1).split()) if virus_match else ""
    cleaned = re.sub(
        r"^\s*(?:please\s+|can\s+you\s+|could\s+you\s+|帮我|请|麻烦|"
        r"查询一下|查询|查一下|查|找一下|找|看看|search\s+(?:for\s+)?|find\s+|look\s+up\s+)",
        "", text, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()[:200]
    entity = acronyms[0] if acronyms else (virus_name if virus_name else "")
    return {
        "accessions": accessions,
        "family": family,
        "acronyms": acronyms,
        "virus_name": virus_name,
        "entity": entity,
        "query": entity or virus_name or cleaned,
        "cleaned": cleaned,
    }


def _auto_filter_args(candidate: Dict[str, Any], props: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(props, dict) or not props:
        return dict(candidate)
    return {k: v for k, v in candidate.items()
            if k in props and v not in (None, "")}


def _auto_args_for_tool(tool: Tool, question: str,
                        ctx: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], str]:
    """Derive minimal arguments from the question; never guess dataset/key ids."""
    name = str(getattr(tool, "name", "") or "")
    schema = getattr(tool, "input_schema", None)
    schema = schema if isinstance(schema, dict) else {}
    props = schema.get("properties") if isinstance(schema.get("properties"), dict) else {}
    required = [str(k) for k in (schema.get("required") or []) if isinstance(k, str)]
    accessions = list(ctx.get("accessions") or [])
    family = str(ctx.get("family") or "")
    entity = str(ctx.get("entity") or "")
    query = str(ctx.get("query") or "")
    virus_name = str(ctx.get("virus_name") or "")
    low_name = name.lower()

    def ok(candidate: Dict[str, Any]) -> Tuple[Dict[str, Any], str]:
        return _auto_filter_args(candidate, props), ""

    def fail(reason: str) -> Tuple[None, str]:
        return None, reason

    # Deterministic local tools whose required inputs are known from the question.
    if name == "virus_profile":
        if not entity:
            return fail("missing_required_arg:name")
        return ok({"name": entity})
    if name == "get_structures":
        if family:
            return ok({"family": family})
        if entity:
            return ok({"name": entity})
        return fail("missing_required_arg:name_or_family")
    if name == "find_viruses_with_structures":
        if family:
            return ok({"family": family})
        return fail("missing_required_arg:family")
    if name == "get_molecular_phylogeny":
        if not family:
            return fail("missing_required_arg:family")
        return ok({"family": family})
    if name == "resolve_virus_name":
        if not query:
            return fail("missing_required_arg:query")
        return ok({"query": query})
    if name in ("search_primers", "search_diseases", "get_control_measures"):
        if not query:
            return fail("missing_required_arg:q")
        return ok({"q": query[:200]})
    if name == "get_sequence":
        if not accessions:
            return fail("missing_required_arg:accessions")
        return ok({"accessions": ",".join(accessions[:20])})
    if name == "get_similarity_result":
        m = re.search(r"\bsim_[0-9a-f]{32}\b", str(question or ""), re.IGNORECASE)
        if not m:
            return fail("missing_required_arg:search_id")
        return ok({"search_id": m.group(0)})
    if name in ("similarity_search", "sequence_stats"):
        return fail("missing_required_arg:sequences")
    if name in ("list_analysis_tools", "sra_summary"):
        return {}, ""
    if name == "onekp_association":
        if not entity:
            return fail("missing_required_arg:virus")
        return ok({"virus": entity})
    # Opaque identifiers (dataset ids, record keys, paths) are never guessed.
    if name in ("aggregate_dataset", "dataset_query", "get_record", "cohort_report"):
        return fail("missing_required_arg:dataset")
    if name == "fetch_document":
        return fail("missing_required_arg:path")
    if name == "global_search":
        if not query:
            return fail("missing_required_arg:q")
        return ok({"q": query[:200]})

    # MCP servers publish different field names; map only required/known fields.
    if low_name.startswith("mcp_"):
        candidate: Dict[str, Any] = {}
        missing: List[str] = []
        for key in required:
            lk = key.lower()
            if "accession" in lk or lk in ("uniprot_id", "protein_id", "uniprot"):
                if not accessions:
                    missing.append(key)
                else:
                    candidate[key] = accessions[0]
            elif "query" in lk or "keyword" in lk or lk in ("q", "search", "term", "text", "search_term"):
                if not query:
                    missing.append(key)
                else:
                    candidate[key] = query
            elif lk in ("protein", "id") and accessions:
                candidate[key] = accessions[0]
            elif lk in ("name", "virus", "protein", "protein_name", "taxon", "organism"):
                if not (entity or virus_name or query):
                    missing.append(key)
                else:
                    candidate[key] = entity or virus_name or query
            elif lk == "family" or lk.endswith("_family"):
                if not family:
                    missing.append(key)
                else:
                    candidate[key] = family
            elif lk in ("sequence", "sequences", "protein_sequence", "fasta"):
                return fail("missing_required_arg:" + key)
            else:
                missing.append(key)
        if missing:
            return fail("missing_required_arg:" + ",".join(missing))
        if not required:
            for key in ("query", "q", "keyword", "search"):
                if key in props and query:
                    candidate[key] = query
                    break
            if not candidate and props:
                return fail("missing_required_arg")
        return ok(candidate)

    # Generic schema-driven fallback for other read-only local tools. Dataset
    # ids, record keys, sequences and other opaque inputs are never guessed.
    candidate = {}
    for key in required:
        lk = key.lower()
        if lk in ("q", "query", "keyword", "search", "term"):
            if not query:
                return fail("missing_required_arg:" + key)
            candidate[key] = query[:200]
        elif lk in ("name", "virus", "virus_name"):
            if not entity:
                return fail("missing_required_arg:" + key)
            candidate[key] = entity
        elif lk == "family":
            if not family:
                return fail("missing_required_arg:" + key)
            candidate[key] = family
        elif "accession" in lk:
            if not accessions:
                return fail("missing_required_arg:" + key)
            candidate[key] = accessions[0]
        else:
            return fail("missing_required_arg:" + key)
    if required:
        return ok(candidate)
    if not props:
        return {}, ""
    return fail("missing_required_arg")


def _auto_evidence_summary(tool_name: str, payload: Any, ok: bool) -> str:
    if not ok:
        code = _payload_error_code(payload, True)
        message = ""
        if isinstance(payload, dict) and isinstance(payload.get("error"), dict):
            message = str(payload["error"].get("message") or "")
        text = "%s: error %s%s" % (tool_name, code, (" — " + message[:180]) if message else "")
        return text[:420]
    rows = _extract_rows(payload)
    total = None
    if isinstance(payload, dict):
        data = payload.get("data")
        if isinstance(data, dict):
            meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
            for cand in (meta.get("total"), data.get("total")):
                if isinstance(cand, int) and not isinstance(cand, bool):
                    total = cand
                    break
    preview_obj = rows[:2] if rows else payload
    try:
        preview = json.dumps(preview_obj, ensure_ascii=False, separators=(",", ":"), default=str)
    except (TypeError, ValueError):
        preview = str(preview_obj)
    if len(preview) > 360:
        preview = preview[:359] + "…"
    count = len(rows)
    total_txt = (" of %d" % total) if isinstance(total, int) and total > count else ""
    return ("%s: ok, %d row(s)%s; %s" % (tool_name, count, total_txt, preview))[:480]


def auto_execute_readonly_plan(question: str, decision: Optional[Dict[str, Any]],
                               registry: ToolRegistry, *,
                               enabled: Optional[bool] = None,
                               min_primary_score: Optional[float] = None,
                               timeout_s: Optional[float] = None,
                               max_workers: int = 4,
                               max_steps: int = AUTO_READONLY_MAX_STEPS,
                               health: Optional[ToolHealthStore] = None,
                               ctx: Optional[CallContext] = None,
                               extra_context: Optional[Dict[str, Any]] = None
                               ) -> Dict[str, Any]:
    """Auto-run high-confidence, read-only ``local_pvdp`` / ``mcp_*`` plan steps.

    Only deterministic router hits whose primary source score meets the
    confidence threshold are considered. Read-only/non-destructive tools with
    derivable arguments are executed concurrently through
    :func:`parallel_query_sources`; side-effecting tools stay skipped so the
    normal model/confirmation flow handles them. Results are returned as
    evidence packets + observed entries ready for context injection.
    """
    if enabled is None:
        enabled = _env_flag("PVDB_AGENT_AUTO_EXECUTE_READONLY", True)
    threshold = (float(min_primary_score) if min_primary_score is not None
                 else _env_float("PVDB_AGENT_AUTO_EXECUTE_MIN_SCORE",
                                 AUTO_READONLY_MIN_SCORE, 0.0, 10.0))
    base: Dict[str, Any] = {
        "enabled": bool(enabled), "status": "skipped", "reason": "",
        "threshold": threshold, "primary_source": None, "primary_score": 0.0,
        "called": [], "calls": [], "skipped": [], "blocked_side_effect": [],
        "evidence": [], "observed": [], "auto_steps": [], "merge": {},
        "elapsed_ms": 0.0,
    }
    if not enabled:
        base["reason"] = "disabled_by_config"
        return base
    decision = decision if isinstance(decision, dict) else {}
    plan = [s for s in (decision.get("execution_plan") or []) if isinstance(s, dict)]
    if not plan or registry is None:
        base["reason"] = "no_execution_plan"
        return base
    primary = decision.get("primary_source")
    scores = decision.get("source_scores") if isinstance(decision.get("source_scores"), dict) else {}
    primary_score = float(scores.get(primary) or 0.0) if primary else 0.0
    base["primary_source"] = primary
    base["primary_score"] = round(primary_score, 2)
    if primary not in AUTO_READONLY_SOURCES:
        base["reason"] = "primary_source_not_eligible"
        return base
    if primary_score < threshold:
        base["reason"] = "low_confidence"
        return base

    ctx = _auto_extract_context(question)
    calls: List[Dict[str, Any]] = []
    skipped: List[Dict[str, Any]] = []
    blocked: List[Dict[str, Any]] = []
    seen: set = set()
    for step in plan[:10]:
        tool_name = str(step.get("tool") or "").strip()
        if not tool_name or tool_name in seen:
            continue
        step_no = step.get("step")
        if not step.get("available", True):
            skipped.append({"step": step_no, "tool": tool_name, "reason": "unavailable"})
            continue
        tool = registry.get(tool_name)
        if tool is None:
            skipped.append({"step": step_no, "tool": tool_name, "reason": "unknown_tool"})
            continue
        source = str(step.get("source") or ("mcp_protein" if tool_name.startswith("mcp_") else "local_pvdp"))
        if tool_name in AUTO_READONLY_SIDE_EFFECT_TOOLS or not tool.read_only or tool.destructive:
            blocked.append({"step": step_no, "tool": tool_name,
                            "reason": "side_effect_requires_confirmation"})
            continue
        if not (source in AUTO_READONLY_SOURCES or tool_name.startswith("mcp_")):
            skipped.append({"step": step_no, "tool": tool_name,
                            "reason": "source_not_auto_eligible"})
            continue
        if float(scores.get(source) or 0.0) < threshold:
            skipped.append({"step": step_no, "tool": tool_name, "reason": "low_source_score"})
            continue
        args, reason = _auto_args_for_tool(tool, str(question or ""), ctx)
        if args is None:
            skipped.append({"step": step_no, "tool": tool_name, "reason": reason})
            continue
        seen.add(tool_name)
        calls.append({"tool": tool_name, "args": args})
        if len(calls) >= max(1, int(max_steps or AUTO_READONLY_MAX_STEPS)):
            break
    base["skipped"] = skipped
    base["blocked_side_effect"] = blocked
    if not calls:
        base["reason"] = "no_safe_readonly_calls"
        return base

    timeout = (float(timeout_s) if timeout_s is not None
               else _env_float("PVDB_AGENT_AUTO_EXECUTE_TIMEOUT_S", 20.0, 0.1, 120.0))
    parallel_ctx = ctx if isinstance(ctx, CallContext) else CallContext(
        token_id="tool-intelligence",
        snapshot=getattr(registry, "snapshot", None))
    if isinstance(extra_context, dict) and extra_context:
        merged_extra = dict(parallel_ctx.extra or {})
        merged_extra.update(extra_context)
        parallel_ctx = CallContext(
            token_id=parallel_ctx.token_id, request_id=parallel_ctx.request_id,
            snapshot=parallel_ctx.snapshot, source=parallel_ctx.source,
            max_chars=parallel_ctx.max_chars, extra=merged_extra)
    result = parallel_query_sources(
        registry, calls, ctx=parallel_ctx, timeout_s=timeout,
        max_workers=max(1, min(int(max_workers or 4), len(calls))),
        include_outcomes=True, health=health)
    outcomes = result.get("outcomes") if isinstance(result.get("outcomes"), list) else []
    evidence: List[Dict[str, Any]] = []
    observed: List[Dict[str, Any]] = []
    auto_steps: List[Dict[str, Any]] = []
    call_rows: List[Dict[str, Any]] = []
    for i, call in enumerate(calls):
        tool_name = call["tool"]
        args = call["args"]
        outcome = outcomes[i] if i < len(outcomes) and isinstance(outcomes[i], dict) else {}
        ok = bool(outcome.get("ok"))
        payload = outcome.get("payload")
        elapsed = outcome.get("elapsed_ms")
        summary = _auto_evidence_summary(tool_name, payload, ok)
        try:
            text = json.dumps(payload, ensure_ascii=False, default=str)
        except (TypeError, ValueError):
            text = str(payload)
        evidence.append({
            "tool": tool_name,
            "source": "mcp_protein" if tool_name.startswith("mcp_") else "local_pvdp",
            "ok": ok, "summary": summary, "elapsed_ms": elapsed,
        })
        observed.append({
            "tool": tool_name, "arguments": args, "payload": payload,
            "text": text, "is_error": not ok,
        })
        try:
            from .tool_presentation import _build_display, _tool_evidence
            display = _build_display(tool_name, text)
            ev_meta = _tool_evidence(text)
        except Exception:
            display, ev_meta = {}, {}
        auto_steps.append({
            "step": 0, "tool": tool_name, "args_keys": sorted(args.keys()),
            "query": {}, "is_error": not ok, "result_preview": text[:400],
            "result_chars": len(text), "evidence": ev_meta, "display": display,
            "elapsed_ms": elapsed, "auto": True,
        })
        rows = _extract_rows(payload)
        call_rows.append({
            "tool": tool_name, "args": args, "ok": ok,
            "elapsed_ms": elapsed, "rows": len(rows),
            "error_code": _payload_error_code(payload, not ok),
        })
    base.update({
        "status": "executed" if any(r.get("ok") for r in call_rows) else "error",
        "reason": "high_confidence_readonly_plan" if any(r.get("ok") for r in call_rows) else "all_calls_failed",
        "called": [c["tool"] for c in calls],
        "calls": call_rows,
        "evidence": evidence,
        "observed": observed,
        "auto_steps": auto_steps,
        "merge": {
            "count": result.get("count"),
            "sources": list(result.get("sources") or []),
            "source_counts": dict(result.get("source_counts") or {}),
            "duplicates": result.get("duplicates"),
            "errors": list(result.get("errors") or []),
            "elapsed_ms": result.get("elapsed_ms"),
        },
        "elapsed_ms": result.get("elapsed_ms") or 0.0,
    })
    return base


def public_auto_execution(auto: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Return the compact, JSON-safe summary of an auto-execution result."""
    if not isinstance(auto, dict):
        return {}
    return {
        "enabled": bool(auto.get("enabled")),
        "status": auto.get("status"),
        "reason": auto.get("reason"),
        "threshold": auto.get("threshold"),
        "primary_source": auto.get("primary_source"),
        "primary_score": auto.get("primary_score"),
        "called": list(auto.get("called") or []),
        "calls": [dict(x) for x in (auto.get("calls") or []) if isinstance(x, dict)],
        "skipped": [dict(x) for x in (auto.get("skipped") or []) if isinstance(x, dict)],
        "blocked_side_effect": [dict(x) for x in (auto.get("blocked_side_effect") or [])
                                if isinstance(x, dict)],
        "evidence": [{"tool": e.get("tool"), "source": e.get("source"),
                      "ok": e.get("ok"), "elapsed_ms": e.get("elapsed_ms"),
                      "summary": str(e.get("summary") or "")[:240]}
                     for e in (auto.get("evidence") or []) if isinstance(e, dict)],
        "merge": dict(auto.get("merge") or {}),
        "elapsed_ms": auto.get("elapsed_ms"),
    }


def parallel_query_sources(registry: ToolRegistry, calls: Sequence[Dict[str, Any]], *,
                           ctx: Optional[CallContext] = None,
                           timeout_s: float = 30.0,
                           max_workers: int = 4,
                           max_items: int = 200,
                           health: Optional[ToolHealthStore] = None,
                           include_outcomes: bool = False) -> Dict[str, Any]:
    """Call several read-only tools concurrently and merge their rows.

    ``calls`` items: ``{"tool": name, "args": {...}}`` (``name``/``arguments``
    are accepted as aliases).  Non read-only or destructive tools are refused
    without being executed.  Each executed call updates the health store.
    ``include_outcomes=True`` additionally returns the per-source outcome
    payloads for audit/evidence injection.
    """
    store = health if isinstance(health, ToolHealthStore) else TOOL_HEALTH
    started = time.perf_counter()
    normalized: List[Tuple[str, Dict[str, Any]]] = []
    for raw in calls or []:
        if not isinstance(raw, dict):
            continue
        name = str(raw.get("tool") or raw.get("name") or "").strip()
        args = raw.get("args") if isinstance(raw.get("args"), dict) else raw.get("arguments")
        normalized.append((name, args if isinstance(args, dict) else {}))
    outcomes: List[Optional[Dict[str, Any]]] = [None] * len(normalized)
    runnable: List[int] = []
    for i, (name, _args) in enumerate(normalized):
        tool = registry.get(name) if registry is not None else None
        if tool is None:
            outcomes[i] = {"source": name or "unknown", "ok": False, "payload": {
                "error": {"code": "unknown_tool", "message": "unknown tool %s" % name}}}
            continue
        if not tool.read_only or tool.destructive or name in (TOOL_SEARCH_NAME,):
            outcomes[i] = {"source": name, "ok": False, "payload": {
                "error": {"code": "tool_not_allowed",
                          "message": "parallel source calls allow read-only, non-destructive tools only"}}}
            continue
        runnable.append(i)
    base_ctx = ctx if isinstance(ctx, CallContext) else CallContext(
        token_id="tool-intelligence", source=getattr(registry, "source", "PVDP API v1"),
        snapshot=getattr(registry, "snapshot", None))

    def _run(i: int) -> Dict[str, Any]:
        name, args = normalized[i]
        local_ctx = CallContext(token_id=base_ctx.token_id, request_id=base_ctx.request_id,
                                snapshot=base_ctx.snapshot, source=base_ctx.source,
                                max_chars=base_ctx.max_chars, extra=dict(base_ctx.extra))
        t0 = time.perf_counter()
        try:
            text, is_error = registry.call(name, args, local_ctx)
        except Exception as exc:  # registry.call normally catches everything
            text = json.dumps({"error": {"code": "internal_error",
                                         "message": type(exc).__name__}})
            is_error = True
        elapsed = (time.perf_counter() - t0) * 1000.0
        try:
            payload: Any = json.loads(text)
        except (TypeError, ValueError):
            payload = text
        store.record(name, success=not is_error, latency_ms=elapsed,
                     error_code=_payload_error_code(payload, is_error))
        return {"source": name, "ok": not is_error, "payload": payload,
                "elapsed_ms": round(elapsed, 1)}

    if runnable:
        workers = max(1, min(int(max_workers or 4), len(runnable)))
        pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="parallel-src")
        try:
            futures = {pool.submit(_run, i): i for i in runnable}
            done, pending = wait(futures, timeout=max(0.05, float(timeout_s or 0.0)))
            for fut, i in futures.items():
                name = normalized[i][0]
                if fut in pending:
                    outcomes[i] = {"source": name, "ok": False, "payload": {
                        "error": {"code": "tool_timeout",
                                  "message": "parallel source call exceeded %.1fs" % timeout_s}}}
                    store.record(name, success=False, latency_ms=float(timeout_s) * 1000.0,
                                 error_code="tool_timeout")
                    continue
                try:
                    outcomes[i] = fut.result()
                except Exception as exc:  # defensive
                    outcomes[i] = {"source": name, "ok": False, "payload": {
                        "error": {"code": "internal_error", "message": type(exc).__name__}}}
                    store.record(name, success=False, latency_ms=0.0,
                                 error_code="internal_error")
        finally:
            pool.shutdown(wait=False)
    merged = merge_source_payloads([o for o in outcomes if o is not None],
                                   max_items=max_items)
    merged["elapsed_ms"] = round((time.perf_counter() - started) * 1000.0, 1)
    merged["called"] = [name for name, _args in normalized]
    if include_outcomes:
        merged["outcomes"] = [
            {
                "source": item.get("source"),
                "ok": bool(item.get("ok")),
                "elapsed_ms": item.get("elapsed_ms"),
                "payload": item.get("payload"),
            }
            for item in outcomes if isinstance(item, dict)
        ]
    return merged


__all__ = [
    "EMBEDDING_DIM", "FEEDBACK_MAX_BIAS", "MIN_SIMILARITY", "SELECTION_STATS", "TOOL_HEALTH",
    "ToolHealthStore", "clear_selection_cache", "embed_text", "embedding_similarity",
    "expand_query",
    "enrich_tool_route", "merge_results", "merge_source_payloads",
    "auto_execute_readonly_plan", "public_auto_execution",
    "parallel_query_sources", "parse_tool_selection", "retrieve_tools",
    "select_top_tools_with_llm",
]
