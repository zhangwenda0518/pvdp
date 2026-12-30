# -*- coding: utf-8 -*-
"""Publication-grouped train/eval splitting utilities for PVDP eval data.

Records are clustered on *all* identifier aliases they carry (normalized
publication id, DOI, PMID, PMCID, legacy ids, usable titles), not on a single
primary key.  This catches mixed-format leakage such as a training row that
carries ``normalized_publication_id`` while an eval row for the same work only
carries the raw DOI.  Weak aliases (titles, legacy ids, URLs) are bridged only
when they do not contradict strong identifiers, so two distinct journal papers
with truncated/identical titles are never silently merged.
"""
from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

from agent_runtime.publication_identity import (
    is_preprint_doi,
    is_usable_title_alias,
    normalize_doi,
    normalize_pmcid,
    normalize_pmid,
    normalize_title,
)

SPLIT_MANIFEST_SCHEMA = "pvdb-publication-split-manifest/1"

_WEAK_PREFIXES = ("title:", "legacy:", "url:", "route:", "slug:", "record:")


def _holders(record: Dict[str, Any]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = [record]
    src = record.get("source")
    if isinstance(src, dict):
        out.append(src)
        nested = src.get("source")
        if isinstance(nested, dict):
            out.append(nested)
    return out


def publication_key(record: Dict[str, Any]) -> str:
    """Stable publication/document identity for grouping and leakage audits.

    Priority: normalized_publication_id > DOI > PMID > PMCID > legacy
    publication_key/paper_id > normalized title > URL/route/slug.
    """
    if not isinstance(record, dict):
        return "record:unknown"
    holders = _holders(record)
    for holder in holders:
        value = str(holder.get("normalized_publication_id") or "").strip()
        if value:
            return value
    for holder in holders:
        doi = normalize_doi(holder.get("doi"))
        if doi:
            return "doi:" + doi
    for holder in holders:
        pmid = normalize_pmid(holder.get("pmid"))
        if pmid:
            return "pmid:" + pmid
    for holder in holders:
        pmcid = normalize_pmcid(holder.get("pmcid"))
        if pmcid:
            return "pmcid:" + pmcid
    for holder in holders:
        for key in ("publication_key", "paper_id"):
            value = str(holder.get(key) or "").strip()
            if value:
                return value
    for holder in holders:
        title = normalize_title(holder.get("title"))
        if title:
            return "title:" + title
    for holder in holders:
        for key in ("url", "route", "slug"):
            value = str(holder.get(key) or "").strip()
            if value:
                return "%s:%s" % (key, value.lower())
    return "record:%s" % (record.get("id") or "")


def _values(value: Any) -> List[Any]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        return [v for v in value if v not in (None, "")]
    text = str(value).strip()
    return [value] if text else []


def _record_digest(record: Dict[str, Any]) -> str:
    try:
        raw = json.dumps(record, ensure_ascii=False, sort_keys=True, default=str)
    except Exception:
        raw = str(record)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:20]


def _alias_groups(record: Dict[str, Any]) -> Tuple[Set[str], Set[str]]:
    """Return (strong_tokens, weak_tokens) for one record."""
    strong: Set[str] = set()
    weak: Set[str] = set()
    if not isinstance(record, dict):
        return strong, weak
    holders = _holders(record)
    for holder in holders:
        for key in ("normalized_publication_id", "normalized_id"):
            for value in _values(holder.get(key)):
                text = str(value).strip()
                if text:
                    strong.add(text)
        ident_blocks = []
        if isinstance(holder.get("identifiers"), dict):
            ident_blocks.append(holder["identifiers"])
        for block in ident_blocks:
            for kind, norm in (("doi", normalize_doi), ("pmid", normalize_pmid),
                               ("pmcid", normalize_pmcid)):
                for value in _values(block.get(kind)):
                    normalized = norm(value)
                    if normalized:
                        strong.add(kind + ":" + normalized)
            for value in list(_values(block.get("titles"))) + list(_values(block.get("title"))):
                title = normalize_title(value)
                if title and is_usable_title_alias(title):
                    weak.add("title:" + title)
        for kind, norm in (("doi", normalize_doi), ("pmid", normalize_pmid),
                           ("pmcid", normalize_pmcid)):
            for value in _values(holder.get(kind)):
                normalized = norm(value)
                if normalized:
                    strong.add(kind + ":" + normalized)
        for key in ("publication_key", "paper_id"):
            for value in _values(holder.get(key)):
                text = str(value).strip()
                if text:
                    weak.add("legacy:" + text)
        for value in _values(holder.get("title")):
            title = normalize_title(value)
            if title and is_usable_title_alias(title):
                weak.add("title:" + title)
        for key in ("url", "route", "slug"):
            for value in _values(holder.get(key)):
                text = str(value).strip().lower()
                if text:
                    weak.add("%s:%s" % (key, text))
    return strong, weak


def publication_aliases(record: Dict[str, Any]) -> List[str]:
    """Every identifier alias a record can be matched on (sorted, stable)."""
    strong, weak = _alias_groups(record)
    return sorted(strong | weak)


class _DisjointSet:
    def __init__(self) -> None:
        self.parent: Dict[str, str] = {}

    def add(self, token: str) -> None:
        if token not in self.parent:
            self.parent[token] = token

    def find(self, token: str) -> str:
        self.add(token)
        root = token
        while self.parent[root] != root:
            root = self.parent[root]
        while self.parent[token] != token:
            nxt = self.parent[token]
            self.parent[token] = root
            token = nxt
        return root

    def union(self, a: str, b: str) -> str:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[rb] = ra
        return ra


class _ClusterIndex:
    """Union-find clusters over every alias carried by a set of records."""

    def __init__(self, records: List[Dict[str, Any]]) -> None:
        self.dsu = _DisjointSet()
        self.records = records
        self.record_strong: List[List[str]] = []
        self.record_tokens: List[List[str]] = []
        for idx, record in enumerate(records):
            strong, weak = _alias_groups(record)
            if not strong and not weak:
                strong.add("record:" + _record_digest(record))
            strong_list = sorted(strong)
            weak_list = sorted(weak)
            for token in strong_list + weak_list:
                self.dsu.add(token)
            # Strong identifiers on one record describe the same work.
            for token in strong_list[1:]:
                self.dsu.union(strong_list[0], token)
            # A record without strong identifiers: bind its weak tokens.
            if not strong_list and weak_list:
                for token in weak_list[1:]:
                    self.dsu.union(weak_list[0], token)
            self.record_strong.append(strong_list)
            self.record_tokens.append(strong_list + weak_list)
        self._bridge_weak_aliases()
        self.clusters: Dict[str, Dict[str, Any]] = {}
        self.record_cluster: Dict[int, str] = {}
        self._build_clusters()

    def _record_root(self, idx: int) -> str:
        strong = self.record_strong[idx]
        if strong:
            return self.dsu.find(strong[0])
        return self.dsu.find(self.record_tokens[idx][0])

    def _root_tokens(self) -> Dict[str, Set[str]]:
        out: Dict[str, Set[str]] = defaultdict(set)
        for idx in range(len(self.records)):
            root = self._record_root(idx)
            for token in self.record_tokens[idx]:
                self.dsu.add(token)
                out[root].add(token)
                out[self.dsu.find(token)].add(token)
        return out

    @staticmethod
    def _signature(tokens: Iterable[str]) -> Dict[str, Set[str]]:
        nids: Set[str] = set()
        journal: Set[str] = set()
        pmids: Set[str] = set()
        for token in tokens:
            if token.startswith("doi:"):
                doi = token[4:]
                if not is_preprint_doi(doi):
                    journal.add(doi)
            elif token.startswith("pmid:"):
                pmids.add(token[5:])
            elif not token.startswith(_WEAK_PREFIXES):
                nids.add(token)
        return {"nids": nids, "journal_dois": journal, "pmids": pmids}

    @staticmethod
    def _compatible(sig_a: Dict[str, Set[str]], sig_b: Dict[str, Set[str]]) -> bool:
        for key in ("nids", "journal_dois", "pmids"):
            a, b = sig_a[key], sig_b[key]
            if a and b and a != b:
                return False
        return True

    def _bridge_weak_aliases(self) -> None:
        # Map every weak token to the current roots of the records that carry it.
        weak_to_roots: Dict[str, Set[str]] = defaultdict(set)
        for idx, tokens in enumerate(self.record_tokens):
            root = self._record_root(idx)
            for token in tokens:
                if token.startswith(_WEAK_PREFIXES):
                    weak_to_roots[token].add(root)
        root_tokens = self._root_tokens()
        for token in sorted(weak_to_roots):
            roots = sorted({self.dsu.find(r) for r in weak_to_roots[token]})
            if len(roots) < 2:
                continue
            root_tokens = self._root_tokens()
            sigs = [self._signature(root_tokens.get(r, set())) for r in roots]
            compatible = True
            for i in range(len(sigs)):
                for j in range(i + 1, len(sigs)):
                    if not self._compatible(sigs[i], sigs[j]):
                        compatible = False
                        break
                if not compatible:
                    break
            if compatible:
                for r in roots[1:]:
                    self.dsu.union(roots[0], r)
                self.dsu.union(roots[0], token)

    def _build_clusters(self) -> None:
        grouped: Dict[str, Set[str]] = defaultdict(set)
        for idx in range(len(self.records)):
            root = self.dsu.find(self._record_root(idx))
            for token in self.record_tokens[idx]:
                grouped[root].add(token)
            self.record_cluster[idx] = root
        for root, tokens in grouped.items():
            self.clusters[root] = {
                "root": root,
                "tokens": tokens,
                "signature": self._signature(tokens),
                "key": self._cluster_key(tokens),
            }

    @staticmethod
    def _cluster_key(tokens: Set[str]) -> str:
        nids = sorted(
            t for t in tokens
            if not t.startswith(_WEAK_PREFIXES) and not t.startswith(("doi:", "pmid:", "pmcid:")))
        if nids:
            return nids[0]
        dois = sorted(t[4:] for t in tokens if t.startswith("doi:"))
        journal = [d for d in dois if not is_preprint_doi(d)]
        if journal:
            return "doi:" + journal[0]
        if dois:
            return "doi:" + dois[0]
        for prefix in ("pmid:", "pmcid:"):
            hits = sorted(t for t in tokens if t.startswith(prefix))
            if hits:
                return hits[0]
        return sorted(tokens)[0]


def _bucket(key: str, seed: str) -> float:
    digest = hashlib.sha256((str(seed) + "|" + str(key)).encode("utf-8")).hexdigest()
    return int(digest[:8], 16) / float(0xFFFFFFFF)


def _holdout_set(holdout_ids: Optional[Iterable[str]]) -> Set[str]:
    return {str(x).strip() for x in (holdout_ids or []) if str(x).strip()}


def split_records_with_manifest(
    records: Iterable[Dict[str, Any]],
    *,
    eval_ratio: float = 0.1,
    seed: str = "20261230",
    holdout_ids: Optional[Iterable[str]] = None,
    strict_holdout: bool = True,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], Dict[str, Any]]:
    """Deterministic publication-grouped split with an auditable manifest.

    Every row sharing any compatible publication alias lands on the same side.
    Keys listed in holdout_ids are forced into eval; when ``strict_holdout`` is
    true (default) a pinned id that matches no record fails loudly instead of
    silently leaving the eval set un-pinned.
    """
    ratio = max(0.0, min(0.9, float(eval_ratio)))
    pinned = _holdout_set(holdout_ids)
    rows = [r for r in (records or []) if isinstance(r, dict)]
    index = _ClusterIndex(rows)
    matched_tokens: Set[str] = set()
    side: Dict[str, str] = {}
    for root, cluster in sorted(index.clusters.items(), key=lambda kv: kv[1]["key"]):
        tokens = cluster["tokens"]
        hits = tokens & pinned
        matched_tokens |= hits
        if hits:
            picked = "eval"
        else:
            picked = "eval" if _bucket(cluster["key"], seed) < ratio else "train"
        side[root] = picked
    missing = sorted(pinned - matched_tokens)
    train: List[Dict[str, Any]] = []
    ev: List[Dict[str, Any]] = []
    train_roots: Set[str] = set()
    eval_roots: Set[str] = set()
    for idx, record in enumerate(rows):
        root = index.record_cluster[idx]
        if side.get(root) == "eval":
            ev.append(record)
            eval_roots.add(root)
        else:
            train.append(record)
            train_roots.add(root)
    manifest = {
        "schema": SPLIT_MANIFEST_SCHEMA,
        "algorithm": "sha256_bucket_v1",
        "group_by": "normalized_publication_id",
        "alias_grouping": "all_identifier_aliases_v2",
        "seed": str(seed),
        "eval_ratio": ratio,
        "pinned_holdout_ids": sorted(pinned),
        "pinned_holdout_count": len(pinned),
        "pinned_holdout_matched": sorted(pinned & matched_tokens),
        "pinned_holdout_missing": missing,
        "strict_holdout": bool(strict_holdout),
        "records": len(rows),
        "train_records": len(train),
        "eval_records": len(ev),
        "publications": len(index.clusters),
        "train_publications": len(train_roots),
        "eval_publications": len(eval_roots),
    }
    if strict_holdout and missing:
        raise ValueError(
            "pinned holdout id(s) not found in split source: " + ", ".join(missing))
    return train, ev, manifest


def split_records(records: Iterable[Dict[str, Any]], *, eval_ratio: float = 0.1,
                  seed: str = "20261230",
                  holdout_ids: Optional[Iterable[str]] = None,
                  strict_holdout: bool = True) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    train, ev, _manifest = split_records_with_manifest(
        records, eval_ratio=eval_ratio, seed=seed, holdout_ids=holdout_ids,
        strict_holdout=strict_holdout)
    return train, ev


def _side_matches(train_clusters: List[Dict[str, Any]],
                  eval_clusters: List[Dict[str, Any]]) -> Tuple[List[Tuple[int, int, str]], List[str]]:
    """Return (compatible matches, weak title collisions that were rejected)."""
    token_map_train: Dict[str, List[int]] = defaultdict(list)
    token_map_eval: Dict[str, List[int]] = defaultdict(list)
    for i, cluster in enumerate(train_clusters):
        for token in cluster["tokens"]:
            token_map_train[token].append(i)
    for j, cluster in enumerate(eval_clusters):
        for token in cluster["tokens"]:
            token_map_eval[token].append(j)
    matched: Dict[Tuple[int, int], str] = {}
    rejected: Set[str] = set()
    for token in sorted(set(token_map_train) & set(token_map_eval)):
        is_weak = token.startswith(_WEAK_PREFIXES)
        for i in token_map_train[token]:
            for j in token_map_eval[token]:
                if is_weak:
                    sig_a = train_clusters[i]["signature"]
                    sig_b = eval_clusters[j]["signature"]
                    if not _ClusterIndex._compatible(sig_a, sig_b):
                        rejected.add(token)
                        continue
                if (i, j) not in matched:
                    matched[(i, j)] = token
    return [(i, j, tok) for (i, j), tok in matched.items()], sorted(rejected)


def leakage_report(train: Iterable[Dict[str, Any]],
                   eval_rows: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
    """Report publication-level overlap between two datasets using all aliases.

    Overlap is computed on identifier aliases, so a row carrying only a
    normalized id and another row carrying only the raw DOI for the same work
    are still detected as leakage.  Weak alias matches (titles etc.) are
    ignored when the two clusters carry conflicting strong identifiers.
    """
    train_list = [r for r in (train or []) if isinstance(r, dict)]
    eval_list = [r for r in (eval_rows or []) if isinstance(r, dict)]
    train_index = _ClusterIndex(train_list)
    eval_index = _ClusterIndex(eval_list)
    train_clusters = list(train_index.clusters.values())
    eval_clusters = list(eval_index.clusters.values())
    matches, rejected = _side_matches(train_clusters, eval_clusters)
    overlap_keys = sorted({tok for _i, _j, tok in matches})
    overlap_nids: Set[str] = set()
    for i, _j, _tok in matches:
        overlap_nids |= set(train_clusters[i]["signature"]["nids"])
    return {
        "train_records": len(train_list),
        "eval_records": len(eval_list),
        "train_publications": len(train_clusters),
        "eval_publications": len(eval_clusters),
        "overlap_publications": len({(i, j) for i, j, _tok in matches}),
        "overlap_normalized_publication_ids": sorted(overlap_nids)[:50],
        "overlap_keys": overlap_keys[:50],
        "rejected_weak_collisions": len(rejected),
        "leakage": bool(matches),
    }
