# -*- coding: utf-8 -*-
"""Tests for analysis-tool AI Summary (POST /api/tools/ai-summary)."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT / "src" / "tools" / "virus_primer"
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

import tool_ai_summary as tas  # noqa: E402


def _req(**kw):
    body = {
        "tool": "virus_extract",
        "tool_name": "Virus-Extract (Kun-peng WASM)",
        "tool_description": "Classifies reads against the plant-virus reference and extracts viral reads.",
        "lang": "en",
        "inputs": {"Sample (%)": "100% (all reads)", "Max pairs/reads (0 = all)": "0"},
        "result_text": "## Viral reads / extracted FASTA\n| Input records | 1000 |\n| Viral records | 746 |\n| Viral rate | 74.6% |\nTop species: Potyvirus yituberosi 265",
    }
    body.update(kw)
    return body


def test_normalize_request_requires_result_and_bounds_text():
    req = tas.normalize_request(_req())
    assert req["tool"] == "virus_extract"
    assert req["lang"] == "en"
    try:
        tas.normalize_request({"tool": "virus_extract", "result_text": "  "})
    except ValueError as exc:
        assert "result_text" in str(exc)
    else:
        raise AssertionError("empty result must be rejected")
    try:
        tas.normalize_request({"tool": "Bad Tool!", "result_text": "x"})
    except ValueError:
        pass
    else:
        raise AssertionError("invalid tool id must be rejected")
    long = tas.normalize_request(_req(result_text="x" * (tas.MAX_RESULT_CHARS + 500)))
    assert len(long["result_text"]) <= tas.MAX_RESULT_CHARS


def test_generate_summary_validates_llm_json_into_five_sections():
    seen = {}

    def forwarder(payload):
        seen["payload"] = payload
        content = json.dumps({
            "background": "Background text",
            "input": "Input text",
            "method": "Method text",
            "output": "Output text",
            "discussion": "Discussion text",
        })
        return 200, {"choices": [{"message": {"content": content}}]}

    out = tas.generate_summary(forwarder, tas.normalize_request(_req()))
    assert out["generated_by"] == "llm"
    assert all(out[k] for k in tas.SUMMARY_FIELDS)
    msgs = seen["payload"]["messages"]
    assert "Virus-Extract" in msgs[0]["content"] or "Virus-Extract" in msgs[1]["content"]
    assert "Viral rate" in msgs[1]["content"]
    assert "Sample (%)" in msgs[1]["content"]
    assert seen["payload"]["stream"] is False


def test_generate_summary_falls_back_on_bad_json_or_provider_error():
    bad = tas.generate_summary(lambda p: (200, {"choices": [{"message": {"content": "not json"}}]}),
                               tas.normalize_request(_req(lang="zh")))
    assert bad["generated_by"] == "deterministic_fallback"
    assert all(bad[k] for k in tas.SUMMARY_FIELDS)
    assert "74.6%" in bad["output"] or "746" in bad["output"]

    def boom(payload):
        raise RuntimeError("upstream down")

    down = tas.generate_summary(boom, tas.normalize_request(_req()))
    assert down["generated_by"] == "deterministic_fallback"
    assert all(down[k] for k in tas.SUMMARY_FIELDS)
    assert tas.generate_summary(None, tas.normalize_request(_req()))["generated_by"] == "deterministic_fallback"


def test_generate_summary_retries_truncated_reply_with_larger_budget():
    """A reply cut off by max_tokens (e.g. reasoning models) is retried once."""
    budgets = []

    def forwarder(payload):
        budgets.append(payload["max_tokens"])
        if len(budgets) == 1:
            # truncated JSON exactly as produced when finish_reason == "length"
            return 200, {"choices": [{"finish_reason": "length", "message": {"content":
                '{"background": "b", "input": "i", "method": "m", "output": "o", "discu'}}]}
        content = json.dumps({
            "background": "Background text", "input": "Input text", "method": "Method text",
            "output": "Output text", "discussion": "Discussion text",
        })
        return 200, {"choices": [{"finish_reason": "stop", "message": {"content": content}}]}

    out = tas.generate_summary(forwarder, tas.normalize_request(_req()))
    assert out["generated_by"] == "llm"
    assert all(out[k] for k in tas.SUMMARY_FIELDS)
    assert len(budgets) == 2 and budgets[1] > budgets[0]


def test_http_endpoint_registered_under_api_tools_not_agent():
    try:
        import ui_copilot  # noqa: E402
        from flask import Flask  # noqa: E402
    except Exception as exc:  # pragma: no cover
        import pytest
        pytest.skip("flask/ui_copilot unavailable: %s" % exc)
    calls = []

    def fake_forward(payload):
        calls.append(payload)
        return 200, {"choices": [{"message": {"content": json.dumps({
            "background": "b", "input": "i", "method": "m", "output": "o", "discussion": "d"})}}]}

    app = Flask(__name__)
    cfg = {"PVDB_UI_COPILOT_LOG": str(ROOT / "tests" / "_tmp_tool_summary_audit.jsonl")}
    try:
        ui_copilot.register_ui_copilot_routes(app, config=cfg, llm_forwarder=fake_forward)
        rules = {str(r.rule) for r in app.url_map.iter_rules()}
        assert "/api/tools/ai-summary" in rules
        assert "/api/tools/ai-summary" not in {r for r in rules if r.startswith("/api/agent/")}
        client = app.test_client()
        resp = client.post("/api/tools/ai-summary", json=_req())
        assert resp.status_code == 200, resp.get_data(as_text=True)
        data = resp.get_json()
        assert data["ok"] is True and data["summary"]["generated_by"] == "llm"
        assert len(calls) == 1
        bad = client.post("/api/tools/ai-summary", json={"tool": "virus_extract", "result_text": ""})
        assert bad.status_code == 400
    finally:
        p = ROOT / "tests" / "_tmp_tool_summary_audit.jsonl"
        if p.exists():
            p.unlink()
