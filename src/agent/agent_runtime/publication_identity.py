# -*- coding: utf-8 -*-
"""Canonical publication identity for PVDP literature and QA datasets.

A normalized publication identity is an opaque, deterministic ID derived from
the strongest available bibliographic anchor (DOI > PMID > PMCID > title).
Records are clustered with a union-find over DOI/PMID/PMCID/title aliases so
that an identifier-only record and a record carrying several identifiers are
collapsed into the same publication cluster.

This module is deliberately dependency-free and side-effect free. It is used
by the dataset builder, train/eval split utilities and audit scripts.
"""
from __future__ import annotations

import hashlib
import re
import unicodedata
from collections import defaultdict
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

SCHEMA = "pvdb-publication-identity/1"
ID_PREFIX = "npub_"
ID_DISPLAY_LEN = 24

PREPRINT_DOI_PREFIXES = (
    "10.1101/",    # bioRxiv / medRxiv
    "10.21203/",   # Research Square
    "10.48550/",   # arXiv
    "10.31219/",   # OSF Preprints
    "10.2139/",    # SSRN
    "10.20944/",   # Preprints.org
)

_GENERIC_TITLES = {
    "editorial", "erratum", "corrigendum", "correction", "retraction",
    "preface", "introduction", "book review", "letter", "reply", "response",
    "in this issue", "front matter", "back matter",
}

_WS_RE = re.compile(r"\s+")
_DOI_URL_RE = re.compile(r"^https?://(?:dx\.)?doi\.org/", re.I)
_PMID_URL_RE = re.compile(
    r"^https?://(?:www\.)?pubmed\.ncbi\.nlm\.nih\.gov/(?:pmid/)?(\d{1,12})(?:[/?#].*)?$",
    re.I,
)
_PMCID_URL_RE = re.compile(r"^https?://(?:www\.)?ncbi\.nlm\.nih\.gov/pmc/articles/", re.I)


def _text(value: Any) -> str:
    if value is None:
        return ""
    return _WS_RE.sub(" ", str(value).strip())


def normalize_doi(value: Any) -> str:
    """Normalize a DOI to bare lower-case form without URL/doi: prefixes."""
    text = _text(value)
    if not text:
        return ""
    text = _DOI_URL_RE.sub("", text)
    text = re.sub(r"^doi\s*[:：]\s*", "", text, flags=re.I)
    text = text.strip().strip(".,;").lower()
    return text


def normalize_pmid(value: Any) -> str:
    """Return the numeric PMID portion, or an empty string."""
    text = _text(value)
    if not text:
        return ""
    url_match = _PMID_URL_RE.match(text)
    if url_match:
        return url_match.group(1)
    if re.match(r"^pmc\s*[:：]?\s*\d+$", text, flags=re.I):
        return ""
    text = re.sub(r"^pmid\s*[:：]?\s*", "", text, flags=re.I)
    match = re.search(r"(\d{1,12})", text)
    return match.group(1) if match else ""


def normalize_pmcid(value: Any) -> str:
    """Return an upper-case PMC accession such as PMC1234567."""
    text = _text(value).upper()
    if not text:
        return ""
    text = _PMCID_URL_RE.sub("", text)
    text = text.strip().strip("/.,;")
    match = re.search(r"(?:PMC)?\s*[:：]?\s*(\d{1,12})", text)
    return ("PMC" + match.group(1)) if match else ""


def normalize_title(value: Any) -> str:
    """Conservative title normalization used only as a fallback alias.

    NFKC + case folding normalizes width/case. Punctuation is replaced by
    spaces, while CJK characters are preserved.
    """
    text = unicodedata.normalize("NFKC", _text(value)).casefold()
    text = "".join(
        ch for ch in unicodedata.normalize("NFKD", text)
        if not unicodedata.combining(ch)
    )
    text = re.sub(r"[^a-z0-9\u4e00-\u9fff]+", " ", text)
    return _WS_RE.sub(" ", text).strip()


def is_usable_title_alias(normalized_title: str) -> bool:
    """Guard against linking unrelated records through generic titles."""
    text = _text(normalized_title)
    if not text or text in _GENERIC_TITLES:
        return False
    if len(text) < 12:
        return False
    tokens = text.split()
    cjk_chars = len(re.findall(r"[\u4e00-\u9fff]", text))
    return len(tokens) >= 2 or cjk_chars >= 6


def is_preprint_doi(value: Any) -> bool:
    doi = normalize_doi(value)
    return any(doi.startswith(prefix) for prefix in PREPRINT_DOI_PREFIXES)


def identifier_tokens(*, doi: Any = None, pmid: Any = None, pmcid: Any = None,
                      title: Any = None, fallback: Any = None) -> Tuple[List[str], Dict[str, Any]]:
    """Return (union tokens, normalized identifier payload) for one record."""
    d = normalize_doi(doi)
    p = normalize_pmid(pmid)
    c = normalize_pmcid(pmcid)
    t = normalize_title(title)
    identifiers: Dict[str, Any] = {
        "doi": d,
        "pmid": p,
        "pmcid": c,
        "title": t,
    }
    tokens: List[str] = []
    if d:
        tokens.append("doi:" + d)
    if p:
        tokens.append("pmid:" + p)
    if c:
        tokens.append("pmcid:" + c)
    if t and is_usable_title_alias(t):
        tokens.append("title:" + t)
    elif t and not tokens:
        # Title-only records with short/generic titles still need a stable
        # self token so they are not dropped. This weak token is only added
        # when no DOI/PMID/PMCID exists, minimizing false cross-links.
        tokens.append("title_weak:" + t)
    if not tokens:
        seed = _text(fallback) or "|".join((d, p, c, t)) or "unknown"
        digest = hashlib.sha256(("pvdb-publication-fallback|" + seed).encode("utf-8")).hexdigest()
        tokens.append("opaque:" + digest[:24])
    return tokens, identifiers


def publication_tokens_from_row(row: Dict[str, Any], *, fallback: Any = None) -> List[str]:
    """Collect every identifier alias carried by a publication row.

    Top-level DOI/PMID/PMCID/title fields are the canonical display values;
    older or enriched rows may additionally carry ``titles`` and an
    ``identifiers`` object with all merged aliases.  Carry-over logic must
    inspect all of them, otherwise a second rebuild silently loses aliases.
    """
    if not isinstance(row, dict):
        return []
    tokens, _ = identifier_tokens(
        doi=row.get("doi"), pmid=row.get("pmid"), pmcid=row.get("pmcid"),
        title=row.get("title"), fallback=fallback,
    )
    collected = set(tokens)
    alias_titles: List[Any] = []
    top_titles = row.get("titles")
    if isinstance(top_titles, list):
        alias_titles.extend(top_titles)
    elif top_titles:
        alias_titles.append(top_titles)
    identifiers = row.get("identifiers")
    if isinstance(identifiers, dict):
        for kind in ("doi", "pmid", "pmcid"):
            values = identifiers.get(kind)
            if not isinstance(values, list):
                values = [values] if values else []
            for value in values:
                if kind == "doi":
                    extra, _ = identifier_tokens(doi=value)
                elif kind == "pmid":
                    extra, _ = identifier_tokens(pmid=value)
                else:
                    extra, _ = identifier_tokens(pmcid=value)
                collected.update(extra)
        nested_titles = identifiers.get("titles")
        if isinstance(nested_titles, list):
            alias_titles.extend(nested_titles)
        elif nested_titles:
            alias_titles.append(nested_titles)
        nested_title = identifiers.get("title")
        if isinstance(nested_title, list):
            alias_titles.extend(nested_title)
        elif nested_title:
            alias_titles.append(nested_title)
    for alias in alias_titles:
        extra, _ = identifier_tokens(title=alias)
        collected.update(extra)
    return sorted(t for t in collected if t)


def canonical_anchor(identifiers: Dict[str, Any]) -> str:
    """Select a deterministic anchor, preferring a journal DOI over preprint DOI."""
    dois = sorted({normalize_doi(x) for x in identifiers.get("doi", []) if normalize_doi(x)})
    if dois:
        journal = [d for d in dois if not is_preprint_doi(d)]
        return "doi:" + sorted(journal or dois)[0]
    pmids = sorted({normalize_pmid(x) for x in identifiers.get("pmid", []) if normalize_pmid(x)})
    if pmids:
        return "pmid:" + pmids[0]
    pmcids = sorted({normalize_pmcid(x) for x in identifiers.get("pmcid", []) if normalize_pmcid(x)})
    if pmcids:
        return "pmcid:" + pmcids[0]
    titles = sorted({_text(x) for x in identifiers.get("title", []) if _text(x)})
    if titles:
        return "title:" + titles[0]
    weak = sorted({_text(x) for x in identifiers.get("title_weak", []) if _text(x)})
    if weak:
        return "title:" + weak[0]
    opaque = sorted({_text(x) for x in identifiers.get("opaque", []) if _text(x)})
    if opaque:
        return "opaque:" + opaque[0]
    return "opaque:unknown"


def public_id_for_anchor(anchor: str) -> str:
    digest = hashlib.sha256(("pvdb-publication-v1|" + str(anchor)).encode("utf-8")).hexdigest()
    return ID_PREFIX + digest[:ID_DISPLAY_LEN]


class PublicationIdentityIndex:
    """Union-find publication clusterer with conflict-aware title bridging.

    Strong identifiers (DOI/PMID/PMCID) carried by the same record always
    belong to one work.  Normalized titles are only used as bridges when they
    do not contradict strong identifiers: a preprint title may join the
    journal version, but two different journal-indexed DOIs that merely share
    a title are kept apart and reported as an identity conflict.
    """

    STRONG_PREFIXES = ("doi:", "pmid:", "pmcid:")

    def __init__(self) -> None:
        self._parent: Dict[str, str] = {}
        self._rank: Dict[str, int] = {}
        self._tokens: List[str] = []
        self._records: List[Tuple[str, ...]] = []
        self.last_conflicts: List[Dict[str, Any]] = []

    def _ensure(self, token: str) -> None:
        if token not in self._parent:
            self._parent[token] = token
            self._rank[token] = 0
            self._tokens.append(token)

    def find(self, token: str) -> str:
        token = str(token)
        if token not in self._parent:
            self._ensure(token)
        root = token
        while self._parent[root] != root:
            root = self._parent[root]
        while self._parent[token] != token:
            nxt = self._parent[token]
            self._parent[token] = root
            token = nxt
        return root

    def union(self, a: str, b: str) -> str:
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return ra
        if self._rank.get(ra, 0) < self._rank.get(rb, 0):
            ra, rb = rb, ra
        self._parent[rb] = ra
        if self._rank.get(ra, 0) == self._rank.get(rb, 0):
            self._rank[ra] = self._rank.get(ra, 0) + 1
        return ra

    def add(self, *, doi: Any = None, pmid: Any = None, pmcid: Any = None,
            title: Any = None, fallback: Any = None) -> Tuple[str, ...]:
        tokens, _ = identifier_tokens(doi=doi, pmid=pmid, pmcid=pmcid,
                                      title=title, fallback=fallback)
        for token in tokens:
            self._ensure(token)
        # Bind identifiers carried by the same record immediately.  Title
        # tokens are bridged later with conflict checks in _bridge_titles().
        anchors = [t for t in tokens if not t.startswith("title:")]
        if anchors:
            for token in anchors[1:]:
                self.union(anchors[0], token)
        self._records.append(tuple(tokens))
        return tuple(tokens)

    def _record_root(self, tokens: Sequence[str]) -> str:
        for token in tokens:
            if not str(token).startswith("title:"):
                return self.find(token)
        return self.find(tokens[0]) if tokens else ""

    def _build_title_roots(self) -> Dict[str, set]:
        out: Dict[str, set] = defaultdict(set)
        for tokens in self._records:
            root = self._record_root(tokens)
            if not root:
                continue
            for token in tokens:
                if str(token).startswith("title:"):
                    out[token].add(root)
        return dict(out)

    def _bridge_titles(self) -> List[Dict[str, Any]]:
        conflicts: List[Dict[str, Any]] = []
        # Titles seen in only one cluster can safely become aliases of it.
        title_roots = self._build_title_roots()
        for title, roots in sorted(title_roots.items()):
            if len(roots) == 1:
                self.union(title, next(iter(roots)))
        pending = sorted(t for t, roots in title_roots.items() if len(roots) > 1)
        for title in pending:
            title_roots = self._build_title_roots()
            roots = set(title_roots.get(title) or ())
            if len(roots) <= 1:
                if len(roots) == 1:
                    self.union(title, next(iter(roots)))
                continue
            root_tokens: Dict[str, set] = defaultdict(set)
            for token in self._tokens:
                root_tokens[self.find(token)].add(token)
            strong_roots = [
                r for r in sorted(roots)
                if any(t.startswith(self.STRONG_PREFIXES)
                       for t in root_tokens.get(r, ()))
            ]
            journal_dois = sorted({
                t[4:] for r in strong_roots for t in root_tokens.get(r, ())
                if t.startswith("doi:") and not is_preprint_doi(t[4:])
            })
            pmids = sorted({
                t[5:] for r in strong_roots for t in root_tokens.get(r, ())
                if t.startswith("pmid:")
            })
            compatible = (
                len(strong_roots) <= 1
                or (len(journal_dois) <= 1 and len(pmids) <= 1)
            )
            if compatible:
                target = strong_roots[0] if strong_roots else sorted(roots)[0]
                for root in sorted(roots):
                    self.union(target, root)
                self.union(title, target)
            else:
                reason = (
                    "multiple_journal_dois_share_title"
                    if len(journal_dois) > 1
                    else "conflicting_pmids_share_title"
                )
                conflicts.append({
                    "title_token": title,
                    "title": title.split(":", 1)[1] if ":" in title else title,
                    "reason": reason,
                    "journal_dois": journal_dois,
                    "pmids": pmids,
                    "roots": sorted(roots),
                })
        return conflicts

    def root_for(self, tokens: Sequence[str]) -> Optional[str]:
        # Title aliases are intentionally not authoritative: a conflicted
        # title may be attached to several distinct clusters.  Resolve via
        # strong/weak (non-title) tokens whenever the record carries them.
        candidates = [t for t in tokens if not str(t).startswith("title:")] or list(tokens)
        known = [t for t in candidates if t in self._parent]
        if not known:
            return None
        root = self.find(known[0])
        for token in known[1:]:
            if self.find(token) != root:
                return None
        return root

    def _clusters(self) -> Dict[str, Dict[str, Any]]:
        conflicts = self._bridge_titles()
        self.last_conflicts = list(conflicts)
        record_roots = {self._record_root(tokens) for tokens in self._records}
        record_roots.discard("")
        grouped: Dict[str, set] = defaultdict(set)
        for token in self._tokens:
            root = self.find(token)
            if root in record_roots:
                grouped[root].add(token)
        conflicts_by_root: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for conflict in conflicts:
            for root in conflict.get("roots") or []:
                conflicts_by_root[self.find(root)].append(conflict)
        out: Dict[str, Dict[str, Any]] = {}
        for root, token_set in grouped.items():
            identifiers: Dict[str, List[str]] = {
                "doi": [], "pmid": [], "pmcid": [], "title": [], "title_weak": [], "opaque": [],
            }
            for token in sorted(token_set):
                kind, _, value = token.partition(":")
                if kind in identifiers and value and value not in identifiers[kind]:
                    identifiers[kind].append(value)
            anchor = canonical_anchor(identifiers)
            out[root] = {
                "tokens": sorted(token_set),
                "identifiers": identifiers,
                "canonical_identifier": anchor,
                "conflicts": conflicts_by_root.get(root, []),
            }
        return out

    @staticmethod
    def _previous_index(
        previous_publications: Optional[Iterable[Dict[str, Any]]],
    ) -> Tuple[Dict[str, set], List[str]]:
        token_to_old_ids: Dict[str, set] = defaultdict(set)
        for row in previous_publications or []:
            if not isinstance(row, dict):
                continue
            old_id = _text(row.get("normalized_publication_id"))
            if not old_id:
                continue
            for token in publication_tokens_from_row(row, fallback=row.get("paper_id")):
                token_to_old_ids[token].add(old_id)
        duplicates = sorted({
            old_id
            for ids in token_to_old_ids.values()
            if len(ids) > 1
            for old_id in ids
        })
        return dict(token_to_old_ids), duplicates

    def finalize(self, previous_publications: Optional[Iterable[Dict[str, Any]]] = None) -> List[Dict[str, Any]]:
        clusters = self._clusters()
        token_to_old, previous_conflicts = self._previous_index(previous_publications)
        items: List[Dict[str, Any]] = []
        for root, cluster in clusters.items():
            candidates = sorted({
                old_id
                for token in cluster["tokens"]
                for old_id in token_to_old.get(token, set())
            })
            anchor = cluster["canonical_identifier"]
            anchor_id = public_id_for_anchor(anchor)
            desired = ""
            if candidates:
                desired = anchor_id if anchor_id in candidates else candidates[0]
            items.append({
                "root": root, "cluster": cluster, "candidates": candidates,
                "anchor": anchor, "anchor_id": anchor_id, "desired": desired,
                "normalized_id": "", "merged": [],
            })
        # Resolve previous-id claims deterministically: when one old id is
        # claimed by several clusters (e.g. a legacy title merge that is now
        # split into two journal papers), the cluster whose canonical anchor
        # generated that id keeps it; the others fall back to their own
        # anchor-derived id.
        claims: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for item in items:
            if item["desired"]:
                claims[item["desired"]].append(item)
        for old_id, claimants in claims.items():
            ranked = sorted(
                claimants,
                key=lambda it: (0 if it["anchor_id"] == old_id else 1, it["anchor"],
                                it["root"]))
            ranked[0]["normalized_id"] = old_id
            ranked[0]["merged"] = list(ranked[0]["candidates"])
        used: set = {it["normalized_id"] for it in items if it["normalized_id"]}
        for item in sorted(items, key=lambda it: (it["anchor"], it["root"])):
            if item["normalized_id"]:
                continue
            normalized_id = item["anchor_id"]
            if normalized_id in used:
                suffix = 1
                while True:
                    candidate = public_id_for_anchor(
                        "%s|disambiguated:%d" % (item["anchor"], suffix))
                    if candidate not in used:
                        normalized_id = candidate
                        break
                    suffix += 1
            item["normalized_id"] = normalized_id
            used.add(normalized_id)
        rows: List[Dict[str, Any]] = []
        for item in items:
            root = item["root"]
            cluster = item["cluster"]
            conflict_list = list(cluster.get("conflicts") or [])
            rows.append({
                "root": root,
                "normalized_publication_id": item["normalized_id"],
                "canonical_identifier": item["anchor"],
                "identifiers": cluster["identifiers"],
                "tokens": cluster["tokens"],
                "merged_previous_ids": item["merged"],
                "previous_id_conflicts": previous_conflicts,
                "identity_conflict": bool(conflict_list),
                "conflict_details": conflict_list,
            })
        rows.sort(key=lambda r: (r["canonical_identifier"], r["normalized_publication_id"]))
        return rows
