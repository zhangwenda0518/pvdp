# -*- coding: utf-8 -*-
"""Deterministic next-step suggestions for a completed Agent turn.

The model is intentionally not asked to append follow-up prose to its answer.
Instead the server derives a handful of clickable follow-up prompts from the
question, the tool queries actually executed and the answer language.  This
keeps the answer itself concise while making the workspace easy to continue.
"""
from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Optional

_CJK_RE = re.compile(r"[\u3400-\u9fff]")
_QUOTED_RE = re.compile(r"[\"“”'‘’]([^\"“”'‘’]{2,80})[\"“”'‘’]")
_ACRONYM_RE = re.compile(r"\b[A-Z][A-Za-z0-9-]{1,15}V\b")

_TOPICS: List[Dict[str, Any]] = [
    {
        "id": "hosts",
        "keywords": ("host", "hosts", "host range", "宿主", "寄主"),
        "label": "Host range",
        "label_zh": "宿主范围",
        "query_en": "Show the host range of {subject} with supporting records",
        "query_zh": "查询 {subject} 的宿主范围，并列出支持记录",
    },
    {
        "id": "vectors",
        "keywords": ("vector", "vectors", "transmission", "媒介", "传播", "介体"),
        "label": "Vectors & transmission",
        "label_zh": "传播媒介",
        "query_en": "What vectors transmit {subject}, and what is the evidence?",
        "query_zh": "{subject} 的传播媒介和传播方式是什么？请给出证据",
    },
    {
        "id": "primers",
        "keywords": ("primer", "primers", "pcr", "引物", "检测"),
        "label": "Diagnostic primers",
        "label_zh": "检测引物",
        "query_en": "Find diagnostic primers for {subject}",
        "query_zh": "查找 {subject} 的检测引物",
    },
    {
        "id": "structures",
        "keywords": ("structure", "structures", "protein", "结构", "蛋白"),
        "label": "Protein structures",
        "label_zh": "蛋白结构",
        "query_en": "Show available protein structures for {subject}",
        "query_zh": "查看 {subject} 的蛋白结构覆盖情况",
    },
    {
        "id": "symptoms",
        "keywords": ("symptom", "symptoms", "disease", "症状", "病害"),
        "label": "Symptoms & disease",
        "label_zh": "症状与病害",
        "query_en": "What symptoms does {subject} cause, and which hosts are affected?",
        "query_zh": "{subject} 引起哪些症状，涉及哪些宿主？",
    },
    {
        "id": "sequences",
        "keywords": ("sequence", "sequences", "accession", "fasta", "序列", "登录号"),
        "label": "Reference sequences",
        "label_zh": "参考序列",
        "query_en": "List reference sequences for {subject}",
        "query_zh": "列出 {subject} 的参考序列",
    },
    {
        "id": "literature",
        "keywords": ("literature", "paper", "papers", "citation", "文献", "论文", "引用"),
        "label": "Key literature",
        "label_zh": "关键文献",
        "query_en": "Summarize the key literature evidence for {subject}",
        "query_zh": "总结 {subject} 的关键文献证据",
    },
    {
        "id": "control",
        "keywords": ("control", "management", "quarantine", "防控", "防治", "检疫"),
        "label": "Control & detection",
        "label_zh": "防控与检测",
        "query_en": "What control and detection measures are recorded for {subject}?",
        "query_zh": "有哪些针对 {subject} 的防控和检测措施？",
    },
]

_SUBJECT_KEYS = ("name", "virus", "species", "taxon", "subject", "query", "q",
                 "accession", "accessions")
_TOPIC_BY_ID = {topic["id"]: topic for topic in _TOPICS}


def _clip_subject(value: Any) -> str:
    if isinstance(value, (list, tuple)):
        value = value[0] if value else ""
    if isinstance(value, dict):
        for key in ("Species", "Virus Name", "virus", "name", "species", "query", "q"):
            if value.get(key):
                value = value.get(key)
                break
        else:
            value = ""
    text = " ".join(str(value or "").split()).strip(" .,;:，。；：()（）[]【】")
    if not text or len(text) < 2 or len(text) > 90:
        return ""
    # Never echo a full sentence or structured blob as a follow-up subject.
    if text.count(" ") > 9 or "{" in text or "\n" in text:
        return ""
    return text


def _subject_from_steps(steps: Optional[Iterable[Dict[str, Any]]]) -> str:
    rows = [step for step in (steps or []) if isinstance(step, dict)]
    for step in reversed(rows):
        query = step.get("query") if isinstance(step.get("query"), dict) else {}
        for key in _SUBJECT_KEYS:
            subject = _clip_subject(query.get(key))
            if subject:
                return subject
        filters = query.get("filters")
        if isinstance(filters, dict):
            for key, value in filters.items():
                if any(token in str(key).lower() for token in ("species", "virus", "name", "accession")):
                    subject = _clip_subject(value)
                    if subject:
                        return subject
    return ""


def _subject_from_question(question: str) -> str:
    match = _QUOTED_RE.search(question or "")
    if match:
        subject = _clip_subject(match.group(1))
        if subject:
            return subject
    match = _ACRONYM_RE.search(question or "")
    if match:
        return match.group(0)
    return ""


def _requested_topics(question: str, hint_kind: str) -> set:
    text = f"{question or ''} {hint_kind or ''}".lower()
    asked = set()
    for topic in _TOPICS:
        if any(keyword in text for keyword in topic["keywords"]):
            asked.add(topic["id"])
    aliases = {
        "virus_profile": set(),
        "sequence": {"sequences"},
        "primers": {"primers"},
        "structures": {"structures"},
        "literature": {"literature"},
        "control": {"control"},
    }
    asked.update(aliases.get(str(hint_kind or "").lower(), set()))
    return asked


def build_suggested_queries(
    *,
    question: str,
    answer: str = "",
    steps: Optional[Iterable[Dict[str, Any]]] = None,
    hint_kind: str = "",
    subject_hint: str = "",
    limit: int = 4,
) -> List[Dict[str, str]]:
    """Return 2-4 bounded, clickable next-step prompts (or an empty list).

    Each item is ``{"id", "label", "label_zh", "query"}``.  The text of the
    answer is never inspected for facts; this is only a navigation aid built
    from the user's question and the structured tool queries.
    """
    if not str(answer or "").strip() and not str(hint_kind or "").strip():
        return []
    subject = _clip_subject(subject_hint) or _subject_from_steps(steps) or _subject_from_question(str(question or ""))
    if not subject:
        return []
    zh = bool(_CJK_RE.search(f"{question or ''}"))
    asked = _requested_topics(str(question or ""), str(hint_kind or ""))
    out: List[Dict[str, str]] = []
    seen_queries = set()
    for topic in _TOPICS:
        if topic["id"] in asked:
            continue
        template = topic["query_zh"] if zh else topic["query_en"]
        query = template.format(subject=subject)
        if query in seen_queries:
            continue
        seen_queries.add(query)
        out.append({
            "id": topic["id"],
            "label": topic["label"],
            "label_zh": topic["label_zh"],
            "query": query,
        })
        if len(out) >= max(0, int(limit or 0)):
            break
    return out
