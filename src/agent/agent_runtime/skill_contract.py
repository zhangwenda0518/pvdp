# -*- coding: utf-8 -*-
"""Static and runtime contract for built-in PVDP Agent Skills (v2).

The contract keeps skill metadata machine-checkable and prevents the verbose
Markdown instructions from silently drifting away from runtime limits, data
provenance rules, or mutation policy.  It deliberately uses the same flat
``key: value`` front matter understood by ``skills.py``.
"""
from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Tuple

CONTRACT_VERSION = "pvdp-skill-contract/2"
SCHEMA_ID = "pvdp-skill-contract"

# These limits are shared with the runtime and the static linter.
MAX_DESCRIPTION_CHARS = 320
MAX_KEYWORDS = 24
MAX_INJECT_CHARS = 5600

REQUIRED_CONTRACT_FIELDS = (
    "contract_version",
    "scope",
    "evidence_policy",
    "citation_policy",
    "mutation_policy",
)

SCOPES = frozenset({
    "database",
    "page",
    "literature",
    "evidence",
    "data_quality",
    "workflow",
    "visualization",
    "project",
    "tool",
    "writing",
    "research",
    "code",
})

EVIDENCE_POLICIES = frozenset({"required", "conditional", "none"})
CITATION_POLICIES = frozenset({"tool_ids", "identifiers", "provenance", "none"})
MUTATION_POLICIES = frozenset({"read_only", "confirm_required"})

_ALLOWED = {
    "scope": SCOPES,
    "evidence_policy": EVIDENCE_POLICIES,
    "citation_policy": CITATION_POLICIES,
    "mutation_policy": MUTATION_POLICIES,
}

_FIELD_RE = re.compile(r"^([a-z][a-z0-9_]*)\s*:\s*(.*)$")


def parse_frontmatter_value(raw: str) -> str:
    """Return a flat scalar value; quotes are stripped like the runtime parser."""
    value = str(raw or "").strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        value = value[1:-1]
    return value


def flat_frontmatter(text: str) -> Tuple[Dict[str, str], str]:
    """Parse only top-level scalar front matter, matching ``skills.py``."""
    raw = str(text or "").replace("\r\n", "\n").replace("\r", "\n")
    if not raw.startswith("---"):
        return {}, raw
    parts = raw.split("\n---", 1)
    if len(parts) != 2:
        return {}, raw
    head = parts[0][3:]
    body = parts[1]
    if body.startswith("\n"):
        body = body[1:]
    meta: Dict[str, str] = {}
    for line in head.splitlines():
        if not line or line[0].isspace():
            continue
        match = _FIELD_RE.match(line)
        if not match:
            continue
        meta[match.group(1).lower()] = parse_frontmatter_value(match.group(2))
    return meta, body


def contract_from_meta(meta: Dict[str, Any]) -> Dict[str, str]:
    """Return the normalized v2 contract fields found in flat front matter."""
    return {
        "contract_version": str((meta or {}).get("contract_version") or "").strip(),
        "scope": str((meta or {}).get("scope") or "").strip(),
        "evidence_policy": str((meta or {}).get("evidence_policy") or "").strip(),
        "citation_policy": str((meta or {}).get("citation_policy") or "").strip(),
        "mutation_policy": str((meta or {}).get("mutation_policy") or "").strip(),
    }


def validate_contract(meta: Dict[str, Any], *, require_v2: bool = True) -> Tuple[List[str], List[str], Dict[str, str]]:
    """Validate contract metadata.

    Returns ``(errors, warnings, contract)``.  With ``require_v2=False`` an
    absent contract is accepted for backwards compatibility with user-created
    custom skills and legacy test fixtures.
    """
    meta = dict(meta or {})
    contract = contract_from_meta(meta)
    errors: List[str] = []
    warnings: List[str] = []
    version = contract["contract_version"]
    if not version:
        if require_v2:
            errors.append("missing contract_version (expected %s)" % CONTRACT_VERSION)
        return errors, warnings, contract
    if version != CONTRACT_VERSION:
        errors.append("unsupported contract_version %r (expected %s)" % (version, CONTRACT_VERSION))
        return errors, warnings, contract
    for field in REQUIRED_CONTRACT_FIELDS:
        value = contract.get(field) or ""
        if not value:
            errors.append("missing %s for %s" % (field, CONTRACT_VERSION))
            continue
        allowed = _ALLOWED.get(field)
        if allowed is not None and value not in allowed:
            errors.append("invalid %s %r (allowed: %s)" % (
                field, value, ", ".join(sorted(allowed))))

    # Runtime and linter share these budgets; exceeding them means the model
    # sees a silently truncated description/body.
    desc = str(meta.get("description") or "").strip()
    if len(desc) > MAX_DESCRIPTION_CHARS:
        warnings.append("description is %d chars (>%d; runtime truncates)" % (
            len(desc), MAX_DESCRIPTION_CHARS))
    keywords = [k.strip() for k in re.split(r"[,;]+", str(meta.get("keywords") or "")) if k.strip()]
    if not keywords:
        errors.append("missing keywords for %s" % CONTRACT_VERSION)
    elif len(keywords) > MAX_KEYWORDS:
        errors.append("too many keywords (%d > %d)" % (len(keywords), MAX_KEYWORDS))
    return errors, warnings, contract


def contract_tag(contract: Dict[str, Any]) -> str:
    """Compact, prompt-safe contract line for an injected v2 skill."""
    version = str((contract or {}).get("contract_version") or "")
    if version != CONTRACT_VERSION:
        return ""
    fields = (
        ("scope", "scope"),
        ("evidence_policy", "evidence"),
        ("citation_policy", "citation"),
        ("mutation_policy", "mutation"),
    )
    parts = [version]
    for key, label in fields:
        value = str((contract or {}).get(key) or "")
        if value:
            parts.append("%s=%s" % (label, value))
    return "[skill contract: " + " | ".join(parts) + "]"


def contract_payload(contract: Dict[str, Any]) -> Dict[str, Any]:
    """Public JSON-safe copy used in tool receipts and tests."""
    out = {key: str((contract or {}).get(key) or "") for key in REQUIRED_CONTRACT_FIELDS}
    return out


__all__ = [
    "CONTRACT_VERSION",
    "SCHEMA_ID",
    "MAX_DESCRIPTION_CHARS",
    "MAX_KEYWORDS",
    "MAX_INJECT_CHARS",
    "REQUIRED_CONTRACT_FIELDS",
    "SCOPES",
    "EVIDENCE_POLICIES",
    "CITATION_POLICIES",
    "MUTATION_POLICIES",
    "flat_frontmatter",
    "contract_from_meta",
    "validate_contract",
    "contract_tag",
    "contract_payload",
]
