# -*- coding: utf-8 -*-
"""Optional MCP client: attach read-only tools from external MCP servers.

Configuration (``PVDB_AGENT_MCP_SERVERS`` env var or the same key in agent
config) is a JSON string (or path to a JSON file) holding a list of servers::

    [{"name": "pubmed-mcp", "url": "https://example.org/mcp",
      "read_only": true, "token_env": "PUBMED_MCP_TOKEN", "timeout": 15}]

When no configuration is supplied, the bundled ``mcp_servers.default.json``
(sitting next to this module) is used; it carries the public UniProt, MobiDB
and InterPro Streamable-HTTP servers.  Set ``PVDB_AGENT_MCP_SERVERS=[]`` (or
pass an empty list in agent config) to disable the defaults explicitly.

For every configured server the client performs the MCP Streamable-HTTP
handshake (``initialize`` -> ``notifications/initialized`` -> ``tools/list``)
and registers each remote tool as ``mcp_<server>_<tool>`` in the local
registry.  Remote tool calls are executed through ``tools/call`` with the
standard JSON-RPC 2.0 envelope.  Failures are fail-open: an unreachable server
simply contributes no tools and never breaks the local registry.

Discovered tool lists (and the initialized session client) are cached per
process for ``PVDB_AGENT_MCP_CACHE_TTL_S`` seconds (default 600) so a web chat
turn does not re-handshake with every external server; expired entries keep
serving their stale catalog while refreshing in the background.

This is a client complement to the existing hosted MCP server
(``mcp_http.py``), whose tool definitions remain the 101-tool local registry.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import requests

from .envelope import ToolError
from .registry import Tool, ToolRegistry

PROTOCOL_VERSION = "2025-03-26"
DEFAULT_TIMEOUT = 15.0
MAX_TOOL_NAME = 60
DEFAULT_CACHE_TTL_S = 600.0
REFRESH_BACKOFF_S = 30.0
DEFAULT_SERVERS_FILE = Path(__file__).resolve().with_name("mcp_servers.default.json")

_MCP_CACHE: Dict[str, Dict[str, Any]] = {}
_MCP_CACHE_LOCKS: Dict[str, threading.Lock] = {}
_MCP_CACHE_GUARD = threading.RLock()
_MCP_DISCOVERY_GUARD = threading.RLock()
_MCP_DISCOVERY_STATUS: Dict[str, Any] = {"servers": {}, "last_discovered_at": 0.0}


def _raw_server_config(value: Any = None) -> Any:
    """Return the caller's raw config value, or None when nothing was set."""
    raw: Any = None
    if isinstance(value, dict):
        if isinstance(value.get("servers"), list):
            return value  # already in {"servers": [...]} document shape
        if "PVDB_AGENT_MCP_SERVERS" in value:
            raw = value.get("PVDB_AGENT_MCP_SERVERS")
        else:
            raw = os.environ.get("PVDB_AGENT_MCP_SERVERS")
    elif value is not None:
        raw = value
    else:
        raw = os.environ.get("PVDB_AGENT_MCP_SERVERS")
    if isinstance(raw, str) and not raw.strip():
        return None
    return raw


def load_server_configs(value: Any = None) -> List[Dict[str, Any]]:
    """Parse MCP server configuration from a JSON string/file or a Python value.

    With no explicit value (and no env/config key) the bundled defaults in
    ``mcp_servers.default.json`` apply.  Passing ``[]`` or ``"[]"`` disables
    every server, including the bundled defaults.
    """
    raw = _raw_server_config(value)
    if raw is None:
        raw = str(DEFAULT_SERVERS_FILE)
    data: Any = None
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return []
        if os.path.isfile(text):
            try:
                with open(text, encoding="utf-8") as fh:
                    text = fh.read()
            except OSError:
                return []
        try:
            data = json.loads(text)
        except ValueError:
            return []
    else:
        data = raw
    if isinstance(data, dict):
        data = data.get("servers") or []
    if not isinstance(data, list):
        return []
    out: List[Dict[str, Any]] = []
    seen = set()
    for item in data:
        if not isinstance(item, dict):
            continue
        name = re.sub(r"[^a-z0-9_]+", "_", str(item.get("name") or "").strip().lower()).strip("_")
        url = str(item.get("url") or "").strip()
        if not name or not url or not re.match(r"^https?://", url):
            continue
        if name in seen:
            continue
        seen.add(name)
        try:
            timeout = float(item.get("timeout") or DEFAULT_TIMEOUT)
        except (TypeError, ValueError):
            timeout = DEFAULT_TIMEOUT
        exclude_raw = item.get("exclude_tools", item.get("exclude")) or []
        if isinstance(exclude_raw, str):
            exclude_raw = [exclude_raw]
        if not isinstance(exclude_raw, (list, tuple, set)):
            exclude_raw = []
        exclude_tools = []
        for entry in exclude_raw:
            cleaned = str(entry or "").strip().lower()
            if cleaned and cleaned not in exclude_tools:
                exclude_tools.append(cleaned)
        out.append({
            "name": name,
            "url": url,
            "read_only": bool(item.get("read_only", True)),
            "token": str(item.get("token") or "").strip(),
            "token_env": str(item.get("token_env") or "").strip(),
            "timeout": max(1.0, min(60.0, timeout)),
            "exclude_tools": exclude_tools,
        })
    return out


class McpHttpClient:
    """Minimal synchronous MCP Streamable-HTTP client (JSON or SSE responses)."""

    def __init__(self, url: str, *, name: str = "mcp", timeout: float = DEFAULT_TIMEOUT,
                 token: str = "", token_env: str = ""):
        self.url = str(url)
        self.name = str(name or "mcp")
        self.timeout = max(1.0, min(60.0, float(timeout or DEFAULT_TIMEOUT)))
        self.token = str(token or "")
        self.token_env = str(token_env or "")
        self._session_id = ""
        self._initialized = False
        self._lock = threading.RLock()
        self._next_id = 0

    def _headers(self) -> Dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": PROTOCOL_VERSION,
        }
        token = self.token or (os.environ.get(self.token_env, "") if self.token_env else "")
        if token:
            headers["Authorization"] = "Bearer " + token
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        return headers

    @staticmethod
    def _parse_sse(text: str, want_id: Any = None) -> Optional[Dict[str, Any]]:
        found = None
        for line in str(text or "").splitlines():
            if not line.startswith("data:"):
                continue
            chunk = line[5:].strip()
            if not chunk:
                continue
            try:
                obj = json.loads(chunk)
            except ValueError:
                continue
            if not isinstance(obj, dict):
                continue
            if want_id is None or obj.get("id") == want_id:
                found = obj
                if want_id is not None and obj.get("id") == want_id:
                    break
        return found

    def _post(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        try:
            resp = requests.post(self.url, json=payload, headers=self._headers(),
                                 timeout=self.timeout)
        except requests.RequestException as exc:
            raise ToolError("upstream_unavailable",
                            "MCP server %s unreachable: %s" % (self.name, type(exc).__name__)) from exc
        sid = resp.headers.get("Mcp-Session-Id") if hasattr(resp, "headers") else None
        if sid:
            self._session_id = sid
        if resp.status_code >= 400:
            raise ToolError("upstream_error",
                            "MCP server %s returned HTTP %d" % (self.name, resp.status_code))
        if resp.status_code == 202 or not (resp.content or b"").strip():
            return {}
        ctype = (resp.headers.get("Content-Type") or "").lower() if hasattr(resp, "headers") else ""
        if "text/event-stream" in ctype:
            parsed = self._parse_sse(resp.text, payload.get("id"))
            if parsed is None:
                raise ToolError("upstream_error",
                                "MCP server %s returned no matching SSE response" % self.name)
            return parsed
        try:
            data = resp.json()
        except ValueError as exc:
            raise ToolError("upstream_error",
                            "MCP server %s returned non-JSON" % self.name) from exc
        if not isinstance(data, dict):
            raise ToolError("upstream_error",
                            "MCP server %s returned an unexpected payload" % self.name)
        return data

    def _rpc(self, method: str, params: Optional[Dict[str, Any]] = None) -> Any:
        with self._lock:
            self._next_id += 1
            req_id = self._next_id
            resp = self._post({"jsonrpc": "2.0", "id": req_id, "method": method,
                               "params": params or {}})
        if isinstance(resp, dict) and resp.get("error"):
            err = resp["error"]
            message = err.get("message") if isinstance(err, dict) else str(err)
            raise ToolError("upstream_error",
                            "MCP %s %s failed: %s" % (self.name, method, str(message)[:240]))
        return resp.get("result") if isinstance(resp, dict) else None

    def initialize(self) -> None:
        with self._lock:
            if self._initialized:
                return
            self._rpc("initialize", {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "pvdb-agent", "version": "1.0"},
            })
            try:
                self._post({"jsonrpc": "2.0", "method": "notifications/initialized",
                            "params": {}})
            except Exception:
                pass
            self._initialized = True

    def list_tools(self) -> List[Dict[str, Any]]:
        self.initialize()
        tools: List[Dict[str, Any]] = []
        cursor = None
        for _ in range(5):
            params = {"cursor": cursor} if cursor else {}
            result = self._rpc("tools/list", params)
            if not isinstance(result, dict):
                break
            for item in result.get("tools") or []:
                if isinstance(item, dict) and item.get("name"):
                    tools.append(item)
            cursor = result.get("nextCursor")
            if not cursor:
                break
        return tools

    def call_tool(self, name: str, arguments: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        self.initialize()
        params = {"name": name, "arguments": arguments or {}}
        try:
            result = self._rpc("tools/call", params)
        except ToolError as exc:
            message = str(exc)
            stale_session = ("HTTP 400" in message or "HTTP 404" in message
                             or "HTTP 409" in message)
            if not (stale_session and self._session_id):
                raise
            with self._lock:
                self._session_id = ""
                self._initialized = False
            self.initialize()
            result = self._rpc("tools/call", params)
        content = result.get("content") if isinstance(result, dict) else None
        texts: List[str] = []
        if isinstance(content, list):
            for item in content:
                if not isinstance(item, dict):
                    continue
                if item.get("type") == "text":
                    texts.append(str(item.get("text") or ""))
                elif item.get("type") == "resource":
                    resource = item.get("resource") if isinstance(item.get("resource"), dict) else {}
                    texts.append(str(resource.get("text") or ""))
        text = "\n".join(t for t in texts if t)
        return {
            "server": self.name,
            "tool": name,
            "is_error": bool(result.get("isError")) if isinstance(result, dict) else False,
            "text": text[:20000],
            "content": content if isinstance(content, list) else [],
        }


def _client_tool_name(server_name: str, remote_name: str) -> str:
    clean_server = re.sub(r"[^a-z0-9_]+", "_", str(server_name or "").lower()).strip("_")
    clean_tool = re.sub(r"[^a-z0-9_]+", "_", str(remote_name or "").lower()).strip("_")
    raw = re.sub(r"_+", "_", "mcp_%s_%s" % (clean_server, clean_tool)).strip("_")
    if len(raw) > MAX_TOOL_NAME:
        raw = raw[:MAX_TOOL_NAME].rstrip("_")
    if not re.match(r"^[a-z][a-z0-9_]{1,60}$", raw):
        raw = ("mcp_" + re.sub(r"[^a-z0-9_]+", "_", clean_server + "_" + clean_tool))[:MAX_TOOL_NAME]
    return raw or "mcp_tool"


def _cache_ttl() -> float:
    raw = (os.environ.get("PVDB_AGENT_MCP_CACHE_TTL_S") or "").strip()
    if not raw:
        return DEFAULT_CACHE_TTL_S
    try:
        return max(0.0, min(86400.0, float(raw)))
    except ValueError:
        return DEFAULT_CACHE_TTL_S


def _cache_key(cfg: Dict[str, Any]) -> str:
    return "%s|%s|%s" % (cfg.get("name"), cfg.get("url"), cfg.get("token_env") or "")


def _cache_client(cfg: Dict[str, Any], timeout: float) -> McpHttpClient:
    return McpHttpClient(cfg["url"], name=cfg["name"], timeout=cfg.get("timeout") or timeout,
                         token=cfg.get("token", ""), token_env=cfg.get("token_env", ""))


def _store_cache(key: str, client: Any, tools: List[Dict[str, Any]]) -> None:
    now = time.time()
    entry = {
        "client": client,
        "tools": tools,
        "fetched_at": now,
        "expires_at": now + _cache_ttl(),
        "refreshing": False,
        "retry_after": 0.0,
    }
    with _MCP_CACHE_GUARD:
        _MCP_CACHE[key] = entry


def _background_refresh(key: str, cfg: Dict[str, Any], timeout: float) -> None:
    try:
        client = _cache_client(cfg, timeout)
        tools = client.list_tools()
    except Exception:
        with _MCP_CACHE_GUARD:
            entry = _MCP_CACHE.get(key)
            if entry is not None:
                entry["refreshing"] = False
                entry["retry_after"] = time.time() + REFRESH_BACKOFF_S
        return
    _store_cache(key, client, tools)


def _cached_client_and_tools(cfg: Dict[str, Any], timeout: float):
    """Return ``(client, tools)`` from the process cache or discover them once.

    An expired entry keeps serving its stale tool list immediately while a
    single background thread refreshes it (or retries after a short backoff),
    so a slow upstream never blocks a chat turn after the first discovery.
    """
    key = _cache_key(cfg)
    now = time.time()
    with _MCP_CACHE_GUARD:
        entry = _MCP_CACHE.get(key)
        if entry is not None and entry["expires_at"] > now:
            return entry["client"], entry["tools"]
        if entry is not None:
            if not entry.get("refreshing") and now >= float(entry.get("retry_after") or 0.0):
                entry["refreshing"] = True
                threading.Thread(
                    target=_background_refresh, args=(key, cfg, timeout),
                    name="mcp-refresh-%s" % cfg.get("name", "server"), daemon=True,
                ).start()
            return entry["client"], entry["tools"]
        lock = _MCP_CACHE_LOCKS.setdefault(key, threading.Lock())
    with lock:
        with _MCP_CACHE_GUARD:
            entry = _MCP_CACHE.get(key)
            if entry is not None and entry["expires_at"] > time.time():
                return entry["client"], entry["tools"]
        client = _cache_client(cfg, timeout)
        tools = client.list_tools()
        _store_cache(key, client, tools)
        return client, tools


def clear_cache() -> None:
    """Drop all cached external-MCP sessions (used by tests and hot reloads)."""
    with _MCP_CACHE_GUARD:
        _MCP_CACHE.clear()
        _MCP_CACHE_LOCKS.clear()
    with _MCP_DISCOVERY_GUARD:
        _MCP_DISCOVERY_STATUS["servers"] = {}
        _MCP_DISCOVERY_STATUS["last_discovered_at"] = 0.0


def discover_mcp_servers(config: Any = None, *,
                         clients: Optional[Dict[str, Any]] = None,
                         timeout: float = DEFAULT_TIMEOUT) -> List[Dict[str, Any]]:
    """Auto-discover configured MCP servers in parallel and record diagnostics.

    Every configured server gets a diagnostic record (ok / tool_count /
    tool_names / error / elapsed_ms).  Failures are fail-open: an unreachable
    server yields ``ok=False`` and never raises.  The latest snapshot is kept
    in-process and readable through :func:`mcp_discovery_status`.
    """
    configs = load_server_configs(config)
    if not configs:
        with _MCP_DISCOVERY_GUARD:
            _MCP_DISCOVERY_STATUS["servers"] = {}
            _MCP_DISCOVERY_STATUS["last_discovered_at"] = time.time()
        return []

    def _discover_one(cfg: Dict[str, Any]) -> Dict[str, Any]:
        started = time.perf_counter()
        try:
            injected = clients.get(cfg["name"]) if isinstance(clients, dict) else None
            if injected is not None:
                client, tools = injected, injected.list_tools()
            else:
                client, tools = _cached_client_and_tools(cfg, cfg.get("timeout") or timeout)
        except Exception as exc:
            return {
                "name": cfg["name"], "url": cfg["url"], "ok": False,
                "tool_count": 0, "tool_names": [], "tool_remote_names": [],
                "error": "%s: %s" % (type(exc).__name__, str(exc)[:160]),
                "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 1),
                "_client": None, "_tools": [],
            }
        tool_list = [t for t in (tools or []) if isinstance(t, dict)]
        excluded = {str(n).strip().lower() for n in (cfg.get("exclude_tools") or [])}
        local_names: List[str] = []
        remote_names: List[str] = []
        for spec in tool_list:
            remote_name = str(spec.get("name") or "").strip()
            if not remote_name or remote_name.lower() in excluded:
                continue
            remote_names.append(remote_name)
            local_names.append(_client_tool_name(cfg["name"], remote_name))
        return {
            "name": cfg["name"], "url": cfg["url"], "ok": True,
            "tool_count": len(local_names), "tool_names": local_names,
            "tool_remote_names": remote_names, "error": "",
            "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 1),
            "_client": client, "_tools": tool_list,
        }

    if len(configs) > 1 and clients is None:
        with ThreadPoolExecutor(max_workers=min(4, len(configs)),
                                thread_name_prefix="mcp-discover") as pool:
            results = list(pool.map(_discover_one, configs))
    else:
        results = [_discover_one(cfg) for cfg in configs]
    public = {r["name"]: {k: v for k, v in r.items() if not k.startswith("_")}
              for r in results}
    with _MCP_DISCOVERY_GUARD:
        _MCP_DISCOVERY_STATUS["servers"] = public
        _MCP_DISCOVERY_STATUS["last_discovered_at"] = time.time()
    return results


def mcp_discovery_status() -> Dict[str, Any]:
    """Latest MCP auto-discovery snapshot (server diagnostics, no secrets)."""
    with _MCP_DISCOVERY_GUARD:
        servers = {name: dict(info) for name, info in _MCP_DISCOVERY_STATUS["servers"].items()}
        last_at = float(_MCP_DISCOVERY_STATUS.get("last_discovered_at") or 0.0)
    ok_count = sum(1 for info in servers.values() if info.get("ok"))
    return {
        "servers": servers,
        "server_count": len(servers),
        "ok_count": ok_count,
        "failed": [name for name, info in servers.items() if not info.get("ok")],
        "tool_count": sum(int(info.get("tool_count") or 0) for info in servers.values()),
        "last_discovered_at": last_at,
    }


def attach_mcp_tools(registry: ToolRegistry, *, config: Any = None,
                     allowed_tools: Optional[List[str]] = None,
                     clients: Optional[Dict[str, Any]] = None,
                     timeout: float = DEFAULT_TIMEOUT) -> ToolRegistry:
    """Discover tools from configured external MCP servers and register them locally."""
    configs = load_server_configs(config)
    if not configs:
        return registry
    allowed = set(allowed_tools) if allowed_tools is not None else None
    results = discover_mcp_servers(configs, clients=clients, timeout=timeout)

    for cfg, discovered in zip(configs, results):
        if not discovered or not discovered.get("ok"):
            continue
        client = discovered.get("_client")
        remote_tools = discovered.get("_tools") or []
        host = urlparse(cfg["url"]).netloc
        excluded = {str(name).strip().lower() for name in (cfg.get("exclude_tools") or [])}
        for spec in remote_tools or []:
            if not isinstance(spec, dict):
                continue
            remote_name = str(spec.get("name") or "").strip()
            if not remote_name or remote_name.lower() in excluded:
                continue
            tool_name = _client_tool_name(cfg["name"], remote_name)
            if registry.get(tool_name) is not None:
                continue
            if allowed is not None and tool_name not in allowed:
                continue
            schema = spec.get("inputSchema")
            if not isinstance(schema, dict) or schema.get("type") != "object":
                props = schema.get("properties") if isinstance(schema, dict) and isinstance(schema.get("properties"), dict) else {}
                schema = {"type": "object", "properties": props}
            description = str(spec.get("description") or "").strip()[:500]
            title = str(spec.get("title") or remote_name).strip()[:120]
            if not spec.get("title") and description:
                snippet = " ".join(description.split())[:80]
                title = ("%s — %s" % (title, snippet))[:120]

            def _make_handler(mcp_client: Any, target: str):
                def _handler(args: Dict[str, Any], ctx: Any) -> Dict[str, Any]:
                    return mcp_client.call_tool(target, args if isinstance(args, dict) else {})
                return _handler

            registry.register(Tool(
                name=tool_name,
                title=title,
                description=("[MCP:%s] " % cfg["name"]) + description,
                input_schema=schema,
                handler=_make_handler(client, remote_name),
                read_only=bool(cfg.get("read_only", True)),
                idempotent=bool(cfg.get("read_only", True)),
                destructive=False,
                cost_class="network",
                egress=host,
            ))
    return registry


# Re-running discovery against an existing registry registers newly appeared
# tools (duplicates are skipped by name); a thin alias for hot refresh loops.
refresh_mcp_tools = attach_mcp_tools


__all__ = [
    "DEFAULT_TIMEOUT", "McpHttpClient", "attach_mcp_tools", "clear_cache",
    "discover_mcp_servers", "load_server_configs", "mcp_discovery_status",
    "refresh_mcp_tools",
]
