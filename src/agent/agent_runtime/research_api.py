# -*- coding: utf-8 -*-
"""Agent tools + HTTP API for the Research Computing Workspace."""
from __future__ import annotations

import io
import json
import mimetypes
from typing import Any, Dict, Optional

from .envelope import ToolError
from .registry import Tool
from .research_workspace import (
    WorkspaceError, WorkspaceManager, data_asset_catalog, data_version_info,
    validate_research_code,
)


def _project_id(args: Dict[str, Any], ctx: Any) -> str:
    # The server-provided workspace context is authoritative; a model-supplied
    # project_id must not redirect writes to another project (e.g. "default").
    value = ""
    extra = getattr(ctx, "extra", None)
    if isinstance(extra, dict):
        value = str(extra.get("project_id") or "").strip()
    if not value:
        value = str((args or {}).get("project_id") or "").strip()
    return WorkspaceManager.clean_project_id(value or "default")


def _owner(ctx: Any) -> str:
    return str(getattr(ctx, "token_id", None) or "anonymous")


def register_compute_tools(registry: Any) -> None:
    if registry.get("compute_run_python") is not None:
        return

    def workspace_info(args, ctx):
        mgr = WorkspaceManager()
        project_id = _project_id(args, ctx)
        mgr.ensure_project(_owner(ctx), project_id)
        q = mgr.quota()
        dv = data_version_info()
        return {
            "project_id": project_id,
            "layout": {
                "workspace": "/work",
                "data_full": "/data/full",
                "data_ref": "/data/ref",
                "directories": ["inputs", "scripts", "results", "figures", "reports", "logs", "temp", "jobs"],
            },
            "quota": q,
            "data_version": dv,
            "data_roots": {k: "/data/" + k for k in ("full", "ref")},
            "original_data_access": "read_only",
            "note": ("Raw FULL/REF data is mounted read-only. Write outputs under results/, figures/, "
                     "reports/ relative to the job working directory."),
        }

    def data_assets(args, ctx):
        scope = str((args or {}).get("scope") or "full+ref").strip().lower()
        limit = max(1, min(200, int((args or {}).get("limit") or 80)))
        out = data_asset_catalog(scope, limit=limit)
        out["note"] = ("Read-only public data asset catalog. Scripts can read files from "
                       "/data/full and /data/ref inside compute jobs.")
        return out

    def run_python(args, ctx):
        code = str((args or {}).get("code") or "")
        task = str((args or {}).get("task") or "data_analysis")[:160]
        data_scope = str((args or {}).get("data_scope") or "full+ref").strip().lower()
        params = (args or {}).get("params") if isinstance((args or {}).get("params"), dict) else {}
        timeout = (args or {}).get("timeout_seconds")
        if timeout is None:
            timeout = 30
        background = bool((args or {}).get("background", False))
        mgr = WorkspaceManager()
        owner = _owner(ctx)
        project_id = _project_id(args, ctx)
        try:
            job = mgr.create_job(owner, project_id, code=code, task=task,
                                 data_scope=data_scope, params=params,
                                 timeout_seconds=int(timeout), background=background)
            if background:
                started = mgr.start_job(owner, project_id, job["job_id"])
                return {"ok": True, "background": True, "job": started,
                        "note": "Job queued; poll compute_job_status with project_id and job_id."}
            detail = mgr.run_job(owner, project_id, job["job_id"])
            return _job_result(detail, project_id, include_stdout=True)
        except WorkspaceError as exc:
            raise ToolError(exc.code, str(exc))

    def job_status(args, ctx):
        mgr = WorkspaceManager()
        job_id = str((args or {}).get("job_id") or "").strip()
        if not job_id:
            raise ToolError("invalid_arguments", "job_id is required")
        try:
            detail = mgr.get_job(_owner(ctx), _project_id(args, ctx), job_id)
            return _job_result(detail, _project_id(args, ctx), include_stdout=True)
        except WorkspaceError as exc:
            raise ToolError(exc.code, str(exc))

    def list_jobs(args, ctx):
        mgr = WorkspaceManager()
        project_id = _project_id(args, ctx)
        jobs = mgr.list_jobs(_owner(ctx), project_id, limit=int((args or {}).get("limit") or 20))
        return {"project_id": project_id, "count": len(jobs), "jobs": jobs,
                "quota": mgr.quota(),
                "workspace_bytes": mgr.owner_usage_bytes(_owner(ctx))}

    def read_artifact(args, ctx):
        mgr = WorkspaceManager()
        job_id = str((args or {}).get("job_id") or "").strip()
        rel = str((args or {}).get("path") or "").strip()
        if not job_id or not rel:
            raise ToolError("invalid_arguments", "job_id and path are required")
        try:
            data, name = mgr.read_file(_owner(ctx), _project_id(args, ctx), job_id, rel)
        except WorkspaceError as exc:
            raise ToolError(exc.code, str(exc))
        text_ext = (".csv", ".tsv", ".json", ".txt", ".md", ".py", ".log", ".yaml", ".yml", ".svg")
        looks_text = name.lower().endswith(text_ext) or (len(data) <= 20000 and b"\x00" not in data[:1024])
        if looks_text:
            text = data.decode("utf-8", "replace")
            return {"job_id": job_id, "path": rel, "name": name, "chars": len(text),
                    "truncated": len(text) > 20000,
                    "content": text[:20000],
                    "note": "Preview bounded to 20000 characters; full file via API download."}
        return {"job_id": job_id, "path": rel, "name": name, "bytes": len(data),
                "binary": True, "note": "Binary artifact; download via /api/agent/computing/jobs/<job_id>/file?path=..."}

    defs = [
        ("compute_workspace_info", "Get computing workspace info",
         "Return the current user's isolated Research Computing workspace layout, quotas, data roots and data version. "
         "Shows /work, /data/full and /data/ref (read-only) paths for scripts.",
         {"type": "object", "properties": {"project_id": {"type": "string", "maxLength": 80}},
          "additionalProperties": False}, workspace_info),
        ("compute_data_assets", "List read-only FULL/REF data assets",
         "List public FULL/REF data files available read-only to compute jobs, with data version and sizes.",
         {"type": "object", "properties": {"scope": {"type": "string", "enum": ["full", "ref", "full+ref"]},
                                           "limit": {"type": "integer", "minimum": 1, "maximum": 200}},
          "additionalProperties": False}, data_assets),
        ("compute_run_python", "Run Python in isolated computing workspace",
         "Generate/run a Python analysis script in the current user's isolated workspace. Raw FULL/REF data is "
         "read-only at /data/full and /data/ref (PVDB_DATA_FULL / PVDB_DATA_REF); /work is writable and should "
         "receive outputs under results/, figures/, reports/. No network or subprocesses. Sync by default; pass "
         "background=true for long jobs and poll compute_job_status. Script, parameters, logs, outputs and provenance "
         "are saved as a versioned job; raw data cannot be modified.",
         {"type": "object", "properties": {
             "code": {"type": "string", "minLength": 1, "maxLength": 60000},
             "task": {"type": "string", "maxLength": 160},
             "project_id": {"type": "string", "maxLength": 80},
             "data_scope": {"type": "string", "enum": ["full", "ref", "full+ref"]},
             "params": {"type": "object"},
             "timeout_seconds": {"type": "integer", "minimum": 1, "maximum": 900},
             "background": {"type": "boolean", "default": False},
         }, "required": ["code"], "additionalProperties": False}, run_python),
        ("compute_job_status", "Get computing job status",
         "Get status, progress, outputs, verification receipt and provenance of a Research Computing job.",
         {"type": "object", "properties": {"job_id": {"type": "string", "maxLength": 100},
                                           "project_id": {"type": "string", "maxLength": 80}},
          "required": ["job_id"], "additionalProperties": False}, job_status),
        ("compute_list_jobs", "List computing jobs",
         "List saved computing jobs for the current workspace project with status and output counts.",
         {"type": "object", "properties": {"project_id": {"type": "string", "maxLength": 80},
                                           "limit": {"type": "integer", "minimum": 1, "maximum": 100}},
          "additionalProperties": False}, list_jobs),
        ("compute_read_artifact", "Read a computing artifact",
         "Preview a text artifact (script, CSV/TSV/JSON, log) from a computing job; binary files return metadata.",
         {"type": "object", "properties": {"job_id": {"type": "string", "maxLength": 100},
                                           "path": {"type": "string", "maxLength": 300},
                                           "project_id": {"type": "string", "maxLength": 80}},
          "required": ["job_id", "path"], "additionalProperties": False}, read_artifact),
    ]
    for name, title, desc, schema, handler in defs:
        registry.register(Tool(
            name=name, title=title, description=desc, input_schema=schema,
            handler=handler, read_only=True, idempotent=True, cost_class="compute",
            help_url="/help/mcp.html#tools",
        ))


def _job_result(job: Dict[str, Any], project_id: str, include_stdout: bool = True) -> Dict[str, Any]:
    out = {
        "ok": job.get("status") == "completed",
        "project_id": project_id,
        "job_id": job.get("job_id"),
        "status": job.get("status"),
        "stage": job.get("stage"),
        "progress": job.get("progress"),
        "task": job.get("task"),
        "data_scope": job.get("data_scope"),
        "sandbox_mode": job.get("sandbox_mode") or "",
        "exit_code": job.get("exit_code"),
        "elapsed_ms": job.get("elapsed_ms"),
        "error": job.get("error") or "",
        "outputs": job.get("outputs") or [],
        "files": job.get("files") or [],
        "result_preview": job.get("result_preview"),
        "verification": job.get("verification") or {},
        "download_url_template": "/api/agent/computing/jobs/%s/file?project_id=%s&path={path}" % (
            job.get("job_id") or "", project_id),
        "note": (job.get("status") == "completed"
                 and "Script, parameters, logs and outputs are stored in the isolated user workspace.") or (
                 "Raw data remains read-only; only the user's workspace was writable."),
    }
    if include_stdout:
        out["stdout"] = (job.get("stdout") or "")[-4000:]
        out["stderr"] = (job.get("stderr") or "")[-2000:]
    return out


# ---------------------------------------------------------------- HTTP routes
def register_compute_routes(app, *, owner_fn, attach_guest, workspace_store=None) -> None:
    from flask import jsonify, request, send_file

    def _owner():
        owner, new_guest = owner_fn()
        return owner, new_guest

    def _err(message: str, status: int, code: str, new_guest=None):
        resp = jsonify({"ok": False, "error": message, "code": code})
        resp.status_code = status
        return attach_guest(resp, new_guest)

    def _check_project(owner: str, project_id: str) -> (int, Optional[str], Optional[str]):
        try:
            pid = WorkspaceManager.clean_project_id(project_id)
        except WorkspaceError as exc:
            return exc.status, None, str(exc)
        if pid == "default" or workspace_store is None:
            return 200, pid, None
        try:
            proj = workspace_store.get_project(owner, pid)
        except Exception:
            proj = None
        if not proj:
            return 404, pid, "project not found or not owned by current workspace"
        return 200, pid, None

    def _payload():
        data = request.get_json(silent=True)
        return data if isinstance(data, dict) else {}

    @app.route("/api/agent/computing/workspace", methods=["GET"])
    def pvdb_computing_workspace():
        owner, new_guest = _owner()
        project_id = str(request.args.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        mgr = WorkspaceManager()
        try:
            mgr.ensure_project(owner, pid)
            jobs = mgr.list_jobs(owner, pid, limit=1)
            return attach_guest(jsonify({
                "ok": True, "project_id": pid,
                "layout": {"workspace": "/work", "data_full": "/data/full", "data_ref": "/data/ref"},
                "quota": mgr.quota(),
                "workspace_bytes": mgr.owner_usage_bytes(owner),
                "data_version": data_version_info(),
                "data_scopes": ["full", "ref", "full+ref"],
                "job_count": len(mgr.list_jobs(owner, pid, limit=100)),
                "latest_job": jobs[0] if jobs else None,
            }), new_guest)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)

    @app.route("/api/agent/computing/data-assets", methods=["GET"])
    def pvdb_computing_data_assets():
        _owner_owner, new_guest = _owner()
        scope = str(request.args.get("scope") or "full+ref")
        limit = max(1, min(200, int(request.args.get("limit") or 80)))
        return attach_guest(jsonify({"ok": True, **data_asset_catalog(scope, limit=limit)}), new_guest)

    @app.route("/api/agent/computing/jobs", methods=["GET", "POST"])
    def pvdb_computing_jobs():
        owner, new_guest = _owner()
        if request.method == "GET":
            project_id = str(request.args.get("project_id") or "default")
            status, pid, err = _check_project(owner, project_id)
            if err:
                return _err(err, status, "not_found", new_guest)
            mgr = WorkspaceManager()
            try:
                jobs = mgr.list_jobs(owner, pid, limit=int(request.args.get("limit") or 30))
                return attach_guest(jsonify({
                    "ok": True, "project_id": pid, "jobs": jobs,
                    "quota": mgr.quota(), "workspace_bytes": mgr.owner_usage_bytes(owner),
                }), new_guest)
            except WorkspaceError as exc:
                return _err(str(exc), exc.status, exc.code, new_guest)
        body = _payload()
        project_id = str(body.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        code = str(body.get("code") or "")
        if not code.strip():
            return _err("code is required", 400, "invalid_arguments", new_guest)
        mgr = WorkspaceManager()
        try:
            background = body.get("background", True)
            job = mgr.create_job(
                owner, pid, code=code,
                task=str(body.get("task") or "data_analysis"),
                data_scope=str(body.get("data_scope") or "full+ref"),
                params=body.get("params") if isinstance(body.get("params"), dict) else {},
                timeout_seconds=body.get("timeout_seconds"),
                background=bool(background),
            )
            if background:
                mgr.start_job(owner, pid, job["job_id"])
            else:
                mgr.run_job(owner, pid, job["job_id"])
            return attach_guest(jsonify({"ok": True, "job": mgr.get_job(owner, pid, job["job_id"])}), new_guest)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)

    @app.route("/api/agent/computing/jobs/<job_id>", methods=["GET"])
    def pvdb_computing_job(job_id):
        owner, new_guest = _owner()
        project_id = str(request.args.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        mgr = WorkspaceManager()
        try:
            return attach_guest(jsonify({"ok": True, "job": mgr.get_job(owner, pid, job_id)}), new_guest)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)

    @app.route("/api/agent/computing/inputs", methods=["GET", "POST"])
    def pvdb_computing_inputs():
        owner, new_guest = _owner()
        project_id = str(request.args.get("project_id") or request.form.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        mgr = WorkspaceManager()
        try:
            if request.method == "POST":
                uploads = request.files.getlist("files") or request.files.getlist("file")
                if not uploads:
                    return _err("file is required", 400, "invalid_arguments", new_guest)
                for f in uploads[:10]:
                    data = f.read(20 * 1024 * 1024 + 1)
                    mgr.save_input(owner, pid, f.filename or "input.txt", data)
            return attach_guest(jsonify({"ok": True, "project_id": pid,
                                         "inputs": mgr.list_inputs(owner, pid)}), new_guest)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)

    @app.route("/api/agent/computing/settings", methods=["GET", "POST"])
    def pvdb_computing_settings():
        owner, new_guest = _owner()
        body = _payload() if request.method == "POST" else {}
        project_id = str((body.get("project_id") if isinstance(body, dict) else None)
                         or request.args.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        mgr = WorkspaceManager()
        try:
            if request.method == "POST":
                settings = mgr.write_settings(owner, pid, body)
            else:
                settings = mgr.read_settings(owner, pid)
            return attach_guest(jsonify({"ok": True, "project_id": pid, "settings": settings,
                                         "quota": mgr.quota()}), new_guest)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)

    @app.route("/api/agent/computing/workflow", methods=["GET"])
    def pvdb_computing_workflow():
        owner, new_guest = _owner()
        project_id = str(request.args.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        mgr = WorkspaceManager()
        try:
            manifest = mgr.workflow_manifest(
                owner, pid, data_scope=request.args.get("data_scope"))
            return attach_guest(jsonify({"ok": True, "workflow": manifest}), new_guest)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)

    @app.route("/api/agent/computing/workflow/query-recipes", methods=["GET", "POST"])
    def pvdb_computing_query_recipes():
        owner, new_guest = _owner()
        body = _payload() if request.method == "POST" else {}
        project_id = str((body.get("project_id") if isinstance(body, dict) else "")
                         or request.args.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        mgr = WorkspaceManager()
        try:
            if request.method == "POST":
                recipe = body.get("recipe") if isinstance(body.get("recipe"), dict) else body
                saved = mgr.save_query_recipe(owner, pid, recipe)
                return attach_guest(jsonify({"ok": True, "query_recipe": saved}), new_guest)
            return attach_guest(jsonify({
                "ok": True, "project_id": pid,
                "query_recipes": mgr.list_query_recipes(owner, pid),
            }), new_guest)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)

    @app.route("/api/agent/computing/export-bundle", methods=["GET"])
    def pvdb_computing_export_bundle():
        owner, new_guest = _owner()
        project_id = str(request.args.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        mgr = WorkspaceManager()
        try:
            data = mgr.export_bundle(owner, pid)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)
        resp = send_file(io.BytesIO(data), mimetype="application/zip",
                         as_attachment=True, download_name="pvdp_export_%s.zip" % pid)
        return attach_guest(resp, new_guest)

    @app.route("/api/agent/computing/jobs/<job_id>/package", methods=["GET"])
    def pvdb_computing_job_package(job_id):
        owner, new_guest = _owner()
        project_id = str(request.args.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        mgr = WorkspaceManager()
        try:
            data = mgr.package_job(owner, pid, job_id)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)
        resp = send_file(io.BytesIO(data), mimetype="application/zip",
                         as_attachment=True, download_name="%s_reproducible.zip" % job_id)
        return attach_guest(resp, new_guest)

    @app.route("/api/agent/computing/jobs/<job_id>/file", methods=["GET"])
    def pvdb_computing_job_file(job_id):
        owner, new_guest = _owner()
        project_id = str(request.args.get("project_id") or "default")
        status, pid, err = _check_project(owner, project_id)
        if err:
            return _err(err, status, "not_found", new_guest)
        rel = str(request.args.get("path") or "")
        mgr = WorkspaceManager()
        try:
            data, name = mgr.read_file(owner, pid, job_id, rel)
        except WorkspaceError as exc:
            return _err(str(exc), exc.status, exc.code, new_guest)
        mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
        resp = send_file(io.BytesIO(data), mimetype=mime, as_attachment=True, download_name=name)
        return attach_guest(resp, new_guest)
