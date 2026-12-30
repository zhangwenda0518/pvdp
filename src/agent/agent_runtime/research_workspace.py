# -*- coding: utf-8 -*-
"""Isolated per-user Research Computing Workspace for PVDP Agent.

Design rules:
* Raw FULL/REF data directories are never writable by a compute job.
* Each owner gets an isolated directory tree keyed by a hash of the owner id;
  each project/job has its own directory and immutable job snapshot.
* Jobs run in bubblewrap (Linux) with no network, read-only mounts for raw
  data, a writable bind for the job directory, minimal environment and
  resource limits.  Non-Linux or explicit opt-in uses an audit-hook restricted
  subprocess runner.  Linux fails closed when bwrap is unavailable unless the
  restricted fallback is explicitly allowed.
* Every job writes script, parameters, environment, log, provenance and
  content-hashed outputs so runs are reproducible and auditable.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    REPO_ROOT = Path(__file__).resolve().parents[3]
except IndexError:
    REPO_ROOT = Path(__file__).resolve().parent
DATA_VERSION_FILE = "DATA_VERSION"
ALLOWED_DATA_SCOPES = ("full", "ref", "full+ref")
_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$")
_FORBIDDEN_PATTERNS = [
    (re.compile(r"\bsubprocess\b"), "subprocess"),
    (re.compile(r"\bsocket\b"), "socket"),
    (re.compile(r"\bctypes\b"), "ctypes"),
    (re.compile(r"\bmultiprocessing\b"), "multiprocessing"),
    (re.compile(r"\bos\.system\s*\("), "os.system"),
    (re.compile(r"\bos\.popen\s*\("), "os.popen"),
    (re.compile(r"\bshutil\.rmtree\s*\("), "shutil.rmtree"),
    (re.compile(r"\b(?:urllib|requests|httpx|http\.client|ftplib|paramiko)\b"), "network library"),
    (re.compile(r"\beval\s*\("), "eval"),
    (re.compile(r"\bexec\s*\("), "exec"),
    (re.compile(r"\b__import__\s*\("), "__import__"),
]
_FULL_PATTERNS = ("Plant_Virus_Full", "Plant_Virus_Info.full", "full_sequence_facets",
                  "Plant_Virus_Full.Info", "Plant_Virus_Full.NonSegmented",
                  "Plant_Virus_Full.Segmented", "Plant_Virus_Full.fasta")
_REF_PATTERNS = ("Plant_Virus_Ref", "Plant_Virus.complete_ref", "complete_ref_info",
                 "ref_complete", "ref_dedup", "ref_host_source", "ref_missing",
                 "ref_no_cds", "ref_segfix")
_META_PATTERNS = ("DATA_VERSION", "download_manifest.json", "viruses.registry",
                  "global_search_index.json", "plant_virus_taxonomy_crosswalk",
                  "isolate_index.tsv", "host_analysis", "protocol", "taxonomy")


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _today() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d")


def _sha256_file(path: Path, limit: int = 64 * 1024 * 1024) -> str:
    h = hashlib.sha256()
    size = 0
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(1 << 20)
            if not chunk:
                break
            size += len(chunk)
            if size > limit:
                break
            h.update(chunk)
    return h.hexdigest()


def _sha256_text(text: str) -> str:
    return hashlib.sha256(str(text or "").encode("utf-8", "replace")).hexdigest()


def _sha256_text_bytes(data: bytes) -> str:
    return hashlib.sha256(bytes(data or b"")).hexdigest()


def _canonical_sha256(value: Any, length: int = 64) -> str:
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True,
                     separators=(",", ":"), default=str).encode("utf-8", "replace")
    return hashlib.sha256(raw).hexdigest()[:length]


def _clip(text: Any, limit: int = 600) -> str:
    value = str(text if text is not None else "")
    return value if len(value) <= limit else value[:max(1, limit - 1)] + "…"


def _atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp%d" % os.getpid())
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def default_workspace_root() -> Path:
    env = os.environ.get("PVDB_AGENT_WORKSPACE_ROOT", "").strip()
    if env:
        return Path(env)
    state = Path("/var/lib/pvdb-agent")
    if state.is_dir():
        return state / "workspaces"
    return Path(tempfile.gettempdir()) / "pvdb_agent_workspaces"


def data_roots() -> Dict[str, Path]:
    base = os.environ.get("PVDB_COMPUTE_DATA_ROOT", "").strip()
    if base:
        root = Path(base)
    else:
        root = REPO_ROOT / "data" / "site"
        if not root.is_dir():
            root = REPO_ROOT / "data"
    full = Path(os.environ.get("PVDB_COMPUTE_FULL_ROOT", str(root)))
    ref = Path(os.environ.get("PVDB_COMPUTE_REF_ROOT", str(root)))
    return {"full": full, "ref": ref, "meta": root}


def data_version_info() -> Dict[str, Any]:
    meta = data_roots()["meta"]
    vp = meta / DATA_VERSION_FILE
    text = ""
    if vp.is_file():
        try:
            text = vp.read_text(encoding="utf-8", errors="replace")
        except OSError:
            text = ""
    summary = " ".join(text.split())[:240]
    return {"file": str(vp), "summary": summary,
            "sha256": _sha256_text(text) if text else ""}


def _asset_group(name: str) -> str:
    if name == DATA_VERSION_FILE or any(pat in name for pat in _META_PATTERNS):
        return "shared"
    if any(pat in name for pat in _FULL_PATTERNS):
        return "full"
    if any(pat in name for pat in _REF_PATTERNS):
        return "ref"
    return "shared"


def data_asset_catalog(scope: str = "full+ref", limit: int = 200) -> Dict[str, Any]:
    """Read-only listing of public FULL/REF data assets (no contents)."""
    scope = str(scope or "full+ref").strip().lower()
    roots = data_roots()
    meta = roots["meta"]
    groups: Dict[str, List[str]] = {"full": [], "ref": [], "shared": []}
    if meta.is_dir():
        for p in sorted(meta.iterdir(), key=lambda x: x.name.lower()):
            if not p.is_file() or p.name.endswith((".gz", ".br", ".pyc")):
                continue
            name = p.name
            groups[_asset_group(name)].append(name)
    wanted = ["full", "ref", "shared"] if scope in ("full+ref", "all") else ([scope] if scope in groups else ["full", "ref", "shared"])
    assets = []
    for group in wanted:
        for name in groups.get(group, [])[:limit]:
            p = meta / name
            try:
                st = p.stat()
            except OSError:
                continue
            assets.append({"name": name, "scope": group, "size": st.st_size,
                           "modified": datetime.fromtimestamp(st.st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
    return {
        "scopes": {
            "full": {"root": str(roots["full"]), "read_only": True},
            "ref": {"root": str(roots["ref"]), "read_only": True},
        },
        "data_version": data_version_info(),
        "assets": assets[:limit],
        "total_listed": len(assets),
    }


def validate_research_code(code: str) -> List[str]:
    text = str(code or "")
    problems: List[str] = []
    if len(text) > 60000:
        problems.append("script exceeds 60000 characters")
    for rx, label in _FORBIDDEN_PATTERNS:
        if rx.search(text):
            problems.append("forbidden construct: " + label)
    return problems


class WorkspaceError(ValueError):
    def __init__(self, message: str, code: str = "invalid_arguments", status: int = 400):
        super().__init__(message)
        self.code = code
        self.status = int(status)


class WorkspaceManager:
    def __init__(self, root: Optional[Path] = None):
        self.root = Path(root) if root else default_workspace_root()
        self.root.mkdir(parents=True, exist_ok=True)
        # When the web service runs as root and the MCP service runs as a
        # dedicated shared group (pvdb-evo), inherit that group on directories
        # so both trusted services can serve the same owner workspace.
        self._shared_gid: Optional[int] = None
        try:
            if hasattr(os, "geteuid") and os.geteuid() == 0:
                gid = self.root.stat().st_gid
                if gid:
                    self._shared_gid = gid
        except OSError:
            self._shared_gid = None

    def _share_dir(self, path: Path, mode: int = 0o2770) -> None:
        if self._shared_gid is None:
            return
        try:
            os.chown(path, -1, self._shared_gid)
            os.chmod(path, mode)
        except OSError:
            pass

    # ------------------------------------------------------------- paths
    @staticmethod
    def owner_key(owner: Optional[str]) -> str:
        raw = str(owner or "anonymous")
        return hashlib.sha256(raw.encode("utf-8", "replace")).hexdigest()[:24]

    @staticmethod
    def clean_project_id(project_id: Optional[str]) -> str:
        pid = str(project_id or "").strip()
        if not pid:
            return "default"
        if not _ID_RE.match(pid) or ".." in pid:
            raise WorkspaceError("invalid project_id")
        return pid

    @staticmethod
    def clean_job_id(job_id: Optional[str]) -> str:
        jid = str(job_id or "").strip()
        if not jid or not _ID_RE.match(jid) or ".." in jid:
            raise WorkspaceError("invalid job_id", code="invalid_job_id", status=400)
        return jid

    @staticmethod
    def clean_filename(name: Optional[str]) -> str:
        raw = str(name or "").replace("\\", "/")
        base = raw.rsplit("/", 1)[-1].strip()
        if (not base or base in (".", "..") or len(base) > 120
                or any(ord(ch) < 32 for ch in base)):
            raise WorkspaceError("invalid filename", code="invalid_path", status=400)
        return re.sub(r"[^A-Za-z0-9._-]", "_", base)

    def owner_dir(self, owner: Optional[str]) -> Path:
        return self.root / "owners" / self.owner_key(owner)

    def project_dir(self, owner: Optional[str], project_id: Optional[str]) -> Path:
        base = self.owner_dir(owner)
        pid = self.clean_project_id(project_id)
        target = (base / "projects" / pid).resolve()
        if not str(target).startswith(str(base.resolve()) + os.sep):
            raise WorkspaceError("project path escape rejected", code="path_escape", status=400)
        return target

    def _ensure_tree(self, project_dir: Path, is_new: bool = False) -> None:
        for name in ("inputs", "scripts", "results", "figures", "reports", "logs", "temp", "jobs", "workflow"):
            sub = project_dir / name
            created = not sub.exists()
            sub.mkdir(parents=True, exist_ok=True)
            if created and self._shared_gid is not None:
                self._share_dir(sub)
        if is_new:
            try:
                if self._shared_gid is None:
                    os.chmod(project_dir, 0o700)
                else:
                    self._share_dir(project_dir)
            except OSError:
                pass

    def ensure_project(self, owner: Optional[str], project_id: Optional[str]) -> Path:
        pdir = self.project_dir(owner, project_id)
        odir = self.owner_dir(owner)
        odir.mkdir(parents=True, exist_ok=True)
        (odir / "projects").mkdir(parents=True, exist_ok=True)
        if self._shared_gid is not None:
            self._share_dir(odir, 0o2771)
            self._share_dir(odir / "projects", 0o2771)
        is_new = not pdir.exists()
        pdir.mkdir(parents=True, exist_ok=True)
        self._ensure_tree(pdir, is_new=is_new)
        return pdir

    def job_dir(self, owner: Optional[str], project_id: Optional[str], job_id: str) -> Path:
        jdir = (self.ensure_project(owner, project_id) / "jobs" / self.clean_job_id(job_id)).resolve()
        base = self.project_dir(owner, project_id).resolve()
        if not str(jdir).startswith(str(base) + os.sep):
            raise WorkspaceError("job path escape rejected", code="path_escape", status=400)
        return jdir

    def _safe_join(self, base: Path, rel: str) -> Path:
        rel = str(rel or "").replace("\\", "/").lstrip("/")
        if not rel or ".." in Path(rel).parts or "\x00" in rel:
            raise WorkspaceError("invalid relative path", code="invalid_path", status=400)
        target = (base / rel).resolve()
        if not str(target).startswith(str(base.resolve()) + os.sep) and target != base.resolve():
            raise WorkspaceError("path escape rejected", code="path_escape", status=400)
        return target

    # ------------------------------------------------------------- quotas
    def _env_int(self, name: str, default: int, lo: int, hi: int) -> int:
        try:
            value = int(str(os.environ.get(name, default)).strip())
        except (TypeError, ValueError):
            value = default
        return max(lo, min(hi, value))

    def quota(self) -> Dict[str, Any]:
        profile = str(os.environ.get("PVDB_COMPUTE_PROFILE", "normal")).strip().lower()
        if profile == "advanced":
            base = {"workspace_mb": 20480, "max_timeout_s": 7200, "max_concurrent": 3,
                    "memory_mb": 4096, "file_mb": 128, "cpu": 2}
        else:
            profile = "normal"
            base = {"workspace_mb": 2048, "max_timeout_s": 900, "max_concurrent": 1,
                    "memory_mb": 1024, "file_mb": 32, "cpu": 1}
        return {
            "profile": profile,
            "workspace_mb": self._env_int("PVDB_COMPUTE_WORKSPACE_MB", base["workspace_mb"], 64, 102400),
            "max_timeout_s": self._env_int("PVDB_COMPUTE_MAX_TIMEOUT_S", base["max_timeout_s"], 1, 7200),
            "max_concurrent": self._env_int("PVDB_COMPUTE_MAX_CONCURRENT", base["max_concurrent"], 1, 8),
            "memory_mb": self._env_int("PVDB_COMPUTE_MEM_MB", base["memory_mb"], 128, 16384),
            "file_mb": self._env_int("PVDB_COMPUTE_OUTPUT_FILE_MB", base["file_mb"], 1, 1024),
            "cpu": self._env_int("PVDB_COMPUTE_CPU", base["cpu"], 1, 8),
        }

    def owner_usage_bytes(self, owner: Optional[str]) -> int:
        base = self.owner_dir(owner)
        total = 0
        if not base.is_dir():
            return 0
        for root, _dirs, files in os.walk(base):
            for name in files:
                try:
                    total += (Path(root) / name).stat().st_size
                except OSError:
                    pass
        return total

    def _check_quota(self, owner: Optional[str], project_id: str) -> None:
        q = self.quota()
        if self.owner_usage_bytes(owner) > q["workspace_mb"] * 1024 * 1024:
            raise WorkspaceError("workspace quota exceeded", code="quota_exceeded", status=429)
        running = 0
        pdir = self.project_dir(owner, project_id)
        if (pdir / "jobs").is_dir():
            for jd in (pdir / "jobs").iterdir():
                jf = jd / "job.json"
                if jf.is_file():
                    try:
                        st = json.loads(jf.read_text(encoding="utf-8")).get("status")
                    except (OSError, ValueError):
                        st = ""
                    if st in ("queued", "running"):
                        running += 1
        if running >= q["max_concurrent"]:
            raise WorkspaceError("too many running jobs for this workspace", code="quota_exceeded", status=429)

    # ------------------------------------------------------------- jobs
    def create_job(self, owner: Optional[str], project_id: Optional[str], *,
                   code: str, task: str = "data_analysis",
                   data_scope: str = "full+ref", params: Optional[Dict[str, Any]] = None,
                   timeout_seconds: Optional[int] = None, background: bool = True) -> Dict[str, Any]:
        code = str(code or "")
        if not code.strip():
            raise WorkspaceError("code is required")
        problems = validate_research_code(code)
        if problems:
            raise WorkspaceError("script rejected: " + "; ".join(problems[:5]), code="unsafe_script", status=400)
        scope = str(data_scope or "full+ref").strip().lower()
        if scope not in ALLOWED_DATA_SCOPES:
            raise WorkspaceError("data_scope must be one of: " + ", ".join(ALLOWED_DATA_SCOPES))
        q = self.quota()
        try:
            timeout = int(timeout_seconds) if timeout_seconds is not None else 120
        except (TypeError, ValueError):
            raise WorkspaceError("timeout_seconds must be an integer")
        timeout = max(1, min(q["max_timeout_s"], timeout))
        pdir = self.ensure_project(owner, project_id)
        self._check_quota(owner, project_id)
        existing = list((pdir / "jobs").glob("job_*")) if (pdir / "jobs").is_dir() else []
        version = len(existing) + 1
        job_id = "job_%s_%s_%s" % (_today(), uuid.uuid4().hex[:6], version)
        jdir = pdir / "jobs" / job_id
        for sub in ("inputs", "scripts", "results", "figures", "reports", "logs", "temp"):
            (jdir / sub).mkdir(parents=True, exist_ok=True)
        (jdir / "temp" / "mpl").mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(jdir, 0o700)
        except OSError:
            pass
        script_path = jdir / "scripts" / "analysis.py"
        script_path.write_text(code, encoding="utf-8")
        # Snapshot user-uploaded project inputs into the job (read-only in sandbox).
        src_inputs = pdir / "inputs"
        if src_inputs.is_dir():
            for inp in sorted(src_inputs.iterdir()):
                if inp.is_file() and inp.stat().st_size <= 50 * 1024 * 1024:
                    try:
                        shutil.copyfile(inp, jdir / "inputs" / inp.name)
                    except OSError:
                        pass
        params_obj = params if isinstance(params, dict) else {}
        _atomic_write_json(jdir / "parameters.json", params_obj)
        dv = data_version_info()
        prov = {
            "schema": "pvdp-research-provenance/1",
            "project_id": self.clean_project_id(project_id),
            "job_id": job_id,
            "task": _clip(task, 200),
            "data_scope": scope,
            "original_data_access": "read_only",
            "execution_scope": "user_workspace",
            "workspace_root": str(self.owner_dir(owner)),
            "script_version": version,
            "script_sha256": _sha256_text(code),
            "parameters_sha256": _sha256_text(json.dumps(params_obj, ensure_ascii=False, sort_keys=True)),
            "data_version": dv.get("summary", ""),
            "data_version_sha256": dv.get("sha256", ""),
            "sandbox": {
                "network": False,
                "raw_data_mounts": "read_only",
                "profile": q.get("profile", "normal"),
                "memory_mb": q["memory_mb"],
                "cpu_quota": q.get("cpu", 1),
                "cpu_seconds": timeout,
                "max_output_file_mb": q["file_mb"],
            },
            "outputs": [],
            "verification": {"output_checked": False, "source_modified": False, "verified": False},
            "created_at": _now(),
        }
        _atomic_write_json(jdir / "provenance.json", prov)
        env = {
            "python": sys.version.split()[0],
            "platform": sys.platform,
            "workspace": str(jdir),
            "data_roots": {k: str(v) for k, v in data_roots().items()},
            "env_scrubbed": True,
            "created_at": _now(),
        }
        _atomic_write_json(jdir / "environment.json", env)
        job = {
            "schema": "pvdp-research-job/1",
            "owner_key": self.owner_key(owner),
            "project_id": self.clean_project_id(project_id),
            "job_id": job_id,
            "task": _clip(task, 200),
            "status": "queued",
            "stage": "queued",
            "progress": 0,
            "data_scope": scope,
            "timeout_seconds": timeout,
            "background": bool(background),
            "script_sha256": prov["script_sha256"],
            "created_at": _now(),
            "started_at": "",
            "finished_at": "",
            "elapsed_ms": None,
            "exit_code": None,
            "error": "",
            "outputs": [],
            "result_preview": None,
            "provenance": str((jdir / "provenance.json").relative_to(self.project_dir(owner, project_id))),
            "verification": prov["verification"],
        }
        _atomic_write_json(jdir / "job.json", job)
        return job

    def _update_job(self, jdir: Path, **changes: Any) -> Dict[str, Any]:
        job_path = jdir / "job.json"
        try:
            job = json.loads(job_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            job = {}
        job.update(changes)
        _atomic_write_json(job_path, job)
        return job

    def _load_job(self, jdir: Path) -> Dict[str, Any]:
        try:
            return json.loads((jdir / "job.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise WorkspaceError("job not found", code="not_found", status=404)

    def _outputs(self, jdir: Path) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        skip_dirs = {"scripts", "temp", "inputs", "logs"}
        for root, dirs, files in os.walk(jdir):
            dirs[:] = [d for d in dirs if os.path.relpath(Path(root) / d, jdir).split(os.sep)[0] not in skip_dirs]
            for name in files:
                p = Path(root) / name
                rel = p.relative_to(jdir).as_posix()
                if rel in ("job.json", "provenance.json", "environment.json", "parameters.json"):
                    continue
                try:
                    st = p.stat()
                    digest = _sha256_file(p) if st.st_size <= 32 * 1024 * 1024 else ""
                except OSError:
                    continue
                kind = "other"
                if rel.startswith("results/"):
                    kind = "result"
                elif rel.startswith("figures/"):
                    kind = "figure"
                elif rel.startswith("reports/"):
                    kind = "report"
                out.append({"path": rel, "name": name, "size": st.st_size, "sha256": digest, "kind": kind})
                if len(out) >= 100:
                    return out
        return out

    def _run_bwrap(self, jdir: Path, timeout: int, q: Dict[str, Any],
                   scope: str = "full+ref") -> Optional[subprocess.CompletedProcess]:
        bwrap = shutil.which("bwrap")
        py = None
        for cand in ("/opt/miniconda3/bin/python3", "/usr/bin/python3.8", "/usr/local/bin/python3.8",
                     "/usr/local/bin/python3", "/usr/bin/python3"):
            if os.path.isfile(cand):
                py = cand
                break
        if not bwrap or not py or not shutil.which("env"):
            return None
        roots = data_roots()
        # Independent compute account: service usually runs as root, while the
        # sandbox payload runs as nobody in a dedicated user namespace.  Only
        # the declared writable job subdirectories are handed to that account.
        run_as_nobody = False
        setpriv = shutil.which("setpriv")
        if hasattr(os, "geteuid") and os.geteuid() == 0 and setpriv:
            try:
                # Let the unprivileged sandbox account traverse (not list)
                # the private owner/project chain to reach /work.
                chain = [jdir]
                parent = jdir.parent
                while True:
                    chain.append(parent)
                    if parent == self.root or parent.parent == parent:
                        break
                    parent = parent.parent
                chain_mode = 0o2771 if self._shared_gid is not None else 0o711
                for node in chain:
                    if node.is_dir():
                        if self._shared_gid is not None:
                            self._share_dir(node, chain_mode)
                        else:
                            os.chmod(node, chain_mode)
                if self._shared_gid is not None:
                    self._share_dir(jdir, chain_mode)
                else:
                    os.chmod(jdir, chain_mode)
                for sub in ("scripts", "logs", "inputs"):
                    sp = jdir / sub
                    if sp.is_dir():
                        if self._shared_gid is not None:
                            self._share_dir(sp, 0o2755)
                        else:
                            os.chmod(sp, 0o755)
                for meta in ("scripts/analysis.py", "parameters.json", "environment.json",
                             "provenance.json", "job.json"):
                    mp = jdir / meta
                    if mp.is_file():
                        os.chmod(mp, 0o644)
                (jdir / "temp" / "mpl").mkdir(parents=True, exist_ok=True)
                out_gid = self._shared_gid if self._shared_gid is not None else 65534
                for sub in ("results", "figures", "reports", "temp"):
                    sp = jdir / sub
                    sp.mkdir(parents=True, exist_ok=True)
                    for root_sub, _dirs, files in os.walk(sp):
                        os.chown(root_sub, 65534, out_gid)
                        for fname in files:
                            os.chown(Path(root_sub) / fname, 65534, out_gid)
                    if self._shared_gid is not None:
                        os.chmod(sp, 0o2770)
                    else:
                        os.chmod(sp, 0o700)
                run_as_nobody = True
            except OSError:
                run_as_nobody = False
        nonroot = hasattr(os, "geteuid") and os.geteuid() != 0
        cmd = ([setpriv, "--reuid=65534", "--regid=65534", "--clear-groups"] if run_as_nobody else []) + [
            bwrap, "--unshare-net", "--unshare-pid", "--unshare-ipc", "--unshare-uts",
            "--die-with-parent", "--hostname", "pvdb-sandbox", "--cap-drop", "ALL"]
        if run_as_nobody or nonroot:
            cmd += ["--unshare-user"]
        for p in ("/usr", "/lib", "/lib64", "/bin", "/etc", "/opt"):
            if os.path.exists(p):
                cmd += ["--ro-bind", p, p]
        cmd += ["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--dir", "/data"]
        for name in ("full", "ref"):
            cmd += ["--dir", "/data/" + name]
        full_root, ref_root = roots["full"], roots["ref"]
        same_root = False
        try:
            same_root = full_root.is_dir() and ref_root.is_dir() and full_root.resolve() == ref_root.resolve()
        except OSError:
            same_root = False
        if same_root:
            # Single flat data directory: project separate FULL / REF views
            # read-only into /data/full and /data/ref according to data_scope.
            full_items: List[Path] = []
            ref_items: List[Path] = []
            for p in sorted(full_root.iterdir(), key=lambda x: x.name.lower()):
                group = _asset_group(p.name)
                if group in ("full", "shared"):
                    full_items.append(p)
                if group in ("ref", "shared"):
                    ref_items.append(p)
            if scope in ("full", "full+ref"):
                for p in full_items:
                    cmd += ["--ro-bind", str(p), "/data/full/" + p.name]
            if scope in ("ref", "full+ref"):
                for p in ref_items:
                    cmd += ["--ro-bind", str(p), "/data/ref/" + p.name]
        else:
            if scope in ("full", "full+ref") and full_root.is_dir():
                cmd += ["--ro-bind", str(full_root), "/data/full"]
            if scope in ("ref", "full+ref") and ref_root.is_dir():
                cmd += ["--ro-bind", str(ref_root), "/data/ref"]
        # Job snapshot (script, parameters, provenance) is read-only during the
        # run; only declared working subdirectories are writable.  Inputs stay
        # under the read-only snapshot mount.
        cmd += ["--ro-bind", str(jdir), "/work"]
        for sub in ("results", "figures", "reports", "temp"):
            (jdir / sub).mkdir(parents=True, exist_ok=True)
            cmd += ["--bind", str(jdir / sub), "/work/" + sub]
        cmd += ["--chdir", "/work", "--"]
        entry = ["/usr/bin/env", "-i",
                 "PATH=/usr/local/bin:/usr/bin:/bin",
                 "HOME=/work", "TMPDIR=/work/temp", "MPLCONFIGDIR=/work/temp/mpl",
                 "PVDB_DATA_FULL=/data/full", "PVDB_DATA_REF=/data/ref", "PVDB_WORKSPACE=/work",
                 "LANG=C.UTF-8", "PYTHONIOENCODING=utf-8",
                 "OPENBLAS_NUM_THREADS=%d" % int(q.get("cpu", 1)),
                 "OMP_NUM_THREADS=%d" % int(q.get("cpu", 1)),
                 "NUMEXPR_NUM_THREADS=%d" % int(q.get("cpu", 1)),
                 "MKL_NUM_THREADS=%d" % int(q.get("cpu", 1)),
                 py, "-I", "/work/scripts/analysis.py"]
        prlimit = shutil.which("prlimit")
        if prlimit:
            mem_bytes = int(q["memory_mb"]) * 1024 * 1024
            fsize_bytes = int(q["file_mb"]) * 1024 * 1024
            entry = [prlimit, "--as=%d" % mem_bytes, "--cpu=%d" % max(1, int(timeout)),
                     "--fsize=%d" % fsize_bytes, "--"] + entry
        cmd += entry
        return subprocess.run(cmd, cwd=str(jdir), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              text=True, errors="replace", timeout=timeout)

    def _run_subprocess_fallback(self, jdir: Path, timeout: int, q: Dict[str, int]) -> subprocess.CompletedProcess:
        # Restricted runner used on non-Linux platforms or explicit opt-in.
        roots = data_roots()
        ro = [str(roots[k].resolve()) for k in ("full", "ref") if roots[k].is_dir()]
        runner = jdir / "temp" / "_runner.py"
        runner.write_text(_FALLBACK_RUNNER, encoding="utf-8")
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "LANG": "C.UTF-8", "PYTHONIOENCODING": "utf-8",
            "HOME": str(jdir), "TMPDIR": str(jdir / "temp"),
            "MPLCONFIGDIR": str(jdir / "temp" / "mpl"),
            "PVDB_DATA_FULL": str(roots["full"]),
            "PVDB_DATA_REF": str(roots["ref"]),
            "PVDB_WORKSPACE": str(jdir),
            "PVDB_SANDBOX_RO_ROOTS": json.dumps(ro),
            "PVDB_SANDBOX_MEM_MB": str(q["memory_mb"]),
            "PVDB_SANDBOX_FILE_MB": str(q["file_mb"]),
            "PVDB_SANDBOX_CPU_S": str(max(2, timeout)),
        }
        return subprocess.run([sys.executable, "-I", str(runner), str(jdir / "scripts" / "analysis.py")],
                              cwd=str(jdir), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              text=True, errors="replace", timeout=timeout)

    def run_job(self, owner: Optional[str], project_id: Optional[str], job_id: str) -> Dict[str, Any]:
        jdir = self.job_dir(owner, project_id, job_id)
        job = self._load_job(jdir)
        if job.get("status") in ("running", "queued"):
            self._update_job(jdir, status="running", stage="starting", progress=10, started_at=_now())
        else:
            self._update_job(jdir, status="running", stage="starting", progress=10,
                             started_at=_now(), error="", outputs=[], finished_at="", elapsed_ms=None)
        started = time.perf_counter()
        q = self.quota()
        timeout = int(job.get("timeout_seconds") or 120)
        dv_before = data_version_info().get("sha256", "")
        try:
            self._update_job(jdir, stage="executing", progress=35)
            on_linux = sys.platform.startswith("linux")
            allow_fallback = (not on_linux) or (
                str(os.environ.get("PVDB_AGENT_ALLOW_SUBPROCESS_SANDBOX", "")).strip().lower()
                in ("1", "true", "yes", "on")
            ) or str(os.environ.get("PVDB_AGENT_SANDBOX_MODE", "")).strip().lower() == "subprocess"
            proc = None
            used_mode = ""
            bwrap_err = ""
            if on_linux:
                try:
                    proc = self._run_bwrap(jdir, timeout, q, scope=str(job.get("data_scope") or "full+ref"))
                except subprocess.TimeoutExpired:
                    raise
                except Exception as exc:  # noqa: BLE001
                    bwrap_err = "%s: %s" % (type(exc).__name__, str(exc)[:200])
                    proc = None
                if proc is not None and proc.returncode != 0 and (
                        "bwrap:" in (proc.stderr or "") or "bubblewrap" in (proc.stderr or "").lower()):
                    bwrap_err = (proc.stderr or "")[:400]
                    proc = None
                if proc is not None:
                    used_mode = "bwrap"
            if proc is None:
                if not allow_fallback:
                    msg = "bwrap sandbox unavailable on Linux"
                    if bwrap_err:
                        msg += " (" + bwrap_err + ")"
                    self._update_job(jdir, status="failed", stage="sandbox_unavailable", progress=100,
                                     finished_at=_now(), error=msg, elapsed_ms=round((time.perf_counter() - started) * 1000, 1))
                    return self.get_job(owner, project_id, job_id)
                proc = self._run_subprocess_fallback(jdir, timeout, q)
                used_mode = "restricted_subprocess"
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)
            stdout = (proc.stdout or "")[:40000]
            stderr = (proc.stderr or "")[:20000]
            timed_out = False
            status = "completed" if proc.returncode == 0 else "failed"
            error = "" if proc.returncode == 0 else ("exit_code_%s" % proc.returncode)
            self._update_job(jdir, stage="verifying", progress=80)
        except subprocess.TimeoutExpired as exc:
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)
            raw_out = exc.stdout or ""
            raw_err = exc.stderr or ""
            if isinstance(raw_out, bytes):
                raw_out = raw_out.decode("utf-8", "replace")
            if isinstance(raw_err, bytes):
                raw_err = raw_err.decode("utf-8", "replace")
            stdout, stderr = str(raw_out)[:40000], (str(raw_err) + "\nExecution timed out after %ss" % timeout)[:20000]
            timed_out = True
            status = "timeout"
            error = "timeout"
            used_mode = "timeout"
        except Exception as exc:  # noqa: BLE001
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)
            stdout, stderr, timed_out = "", "%s: %s" % (type(exc).__name__, str(exc)[:400]), False
            status, error, used_mode = "failed", "runner_error", "error"

        (jdir / "logs").mkdir(exist_ok=True)
        (jdir / "logs" / "execution.log").write_text(
            "=== stdout ===\n" + stdout + "\n=== stderr ===\n" + stderr + "\n", encoding="utf-8")
        outputs = self._outputs(jdir)
        result_preview = None
        rp = jdir / "results" / "result.json"
        if rp.is_file():
            try:
                if rp.stat().st_size <= 256 * 1024:
                    result_preview = json.loads(rp.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                result_preview = None
        dv_after = data_version_info().get("sha256", "")
        source_modified = bool(dv_before and dv_after and dv_before != dv_after)
        script_intact = False
        try:
            script_path = jdir / "scripts" / "analysis.py"
            script_intact = _sha256_text(script_path.read_text(encoding="utf-8")) == job.get("script_sha256")
        except OSError:
            script_intact = False
        verified = bool(status == "completed" and not source_modified and script_intact)
        prov_path = jdir / "provenance.json"
        try:
            prov = json.loads(prov_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            prov = {}
        prov.update({
            "sandbox_mode": used_mode,
            "outputs": outputs,
            "finished_at": _now(),
            "elapsed_ms": elapsed_ms,
            "exit_code": None if timed_out else getattr(proc, "returncode", None) if "proc" in locals() else None,
            "verification": {
                "output_checked": True,
                "verified": verified,
                "source_modified": source_modified,
                "data_version_stable": not source_modified,
                "script_intact": script_intact,
            },
        })
        _atomic_write_json(prov_path, prov)
        return self._update_job(
            jdir,
            status=status, stage="done" if status == "completed" else status,
            progress=100, finished_at=_now(), elapsed_ms=elapsed_ms,
            exit_code=prov.get("exit_code"), error=error,
            stdout=stdout[:8000], stderr=stderr[:8000],
            outputs=outputs, result_preview=result_preview,
            verification=prov["verification"], sandbox_mode=used_mode,
        )

    def start_job(self, owner: Optional[str], project_id: Optional[str], job_id: str) -> Dict[str, Any]:
        jdir = self.job_dir(owner, project_id, job_id)
        job = self._load_job(jdir)
        thread = threading.Thread(
            target=self._run_job_safe, args=(owner, project_id, job_id),
            name="pvdb-compute-" + job_id[-8:], daemon=True)
        thread.start()
        return job

    def _run_job_safe(self, owner: Optional[str], project_id: Optional[str], job_id: str) -> None:
        try:
            self.run_job(owner, project_id, job_id)
        except Exception as exc:  # noqa: BLE001
            try:
                jdir = self.job_dir(owner, project_id, job_id)
                self._update_job(jdir, status="failed", stage="error", progress=100,
                                 finished_at=_now(), error="%s: %s" % (type(exc).__name__, str(exc)[:200]))
            except Exception:
                pass

    def get_job(self, owner: Optional[str], project_id: Optional[str], job_id: str) -> Dict[str, Any]:
        jdir = self.job_dir(owner, project_id, job_id)
        job = self._load_job(jdir)
        job["files"] = self.list_files(owner, project_id, job_id)
        return job

    def list_jobs(self, owner: Optional[str], project_id: Optional[str], limit: int = 30) -> List[Dict[str, Any]]:
        pdir = self.ensure_project(owner, project_id)
        jobs = []
        jroot = pdir / "jobs"
        if not jroot.is_dir():
            return []
        for jd in sorted(jroot.iterdir(), key=lambda x: x.name, reverse=True):
            if not jd.is_dir() or not (jd / "job.json").is_file():
                continue
            try:
                job = json.loads((jd / "job.json").read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            job.pop("stdout", None); job.pop("stderr", None)
            jobs.append(job)
            if len(jobs) >= max(1, min(100, int(limit or 30))):
                break
        return jobs

    def list_files(self, owner: Optional[str], project_id: Optional[str], job_id: str) -> List[Dict[str, Any]]:
        jdir = self.job_dir(owner, project_id, job_id)
        files = []
        for rel in ("scripts/analysis.py", "parameters.json", "environment.json", "provenance.json",
                    "logs/execution.log", "job.json"):
            p = jdir / rel
            if p.is_file():
                try:
                    st = p.stat()
                except OSError:
                    continue
                files.append({"path": rel, "name": p.name, "size": st.st_size, "kind": "meta" if rel.endswith(".json") else "script"})
        idir = jdir / "inputs"
        if idir.is_dir():
            for inp in sorted(idir.iterdir()):
                if inp.is_file():
                    try:
                        st = inp.stat()
                    except OSError:
                        continue
                    files.append({"path": "inputs/" + inp.name, "name": inp.name,
                                  "size": st.st_size, "kind": "input"})
        files.extend(self._outputs(jdir))
        return files

    def read_file(self, owner: Optional[str], project_id: Optional[str], job_id: str, rel: str) -> Tuple[bytes, str]:
        jdir = self.job_dir(owner, project_id, job_id)
        target = self._safe_join(jdir, rel)
        if not target.is_file():
            raise WorkspaceError("file not found", code="not_found", status=404)
        st = target.stat()
        if st.st_size > 32 * 1024 * 1024:
            raise WorkspaceError("file exceeds download limit", code="too_large", status=413)
        normalized = target.relative_to(jdir.resolve()).as_posix()
        if normalized.startswith("temp/"):
            raise WorkspaceError("temporary files are not downloadable", code="invalid_path", status=400)
        return target.read_bytes(), target.name

    # ------------------------------------------------------------- inputs/settings/package
    def list_inputs(self, owner: Optional[str], project_id: Optional[str]) -> List[Dict[str, Any]]:
        pdir = self.ensure_project(owner, project_id)
        out: List[Dict[str, Any]] = []
        idir = pdir / "inputs"
        if idir.is_dir():
            for p in sorted(idir.iterdir(), key=lambda x: x.name.lower()):
                if not p.is_file():
                    continue
                st = p.stat()
                out.append({"name": p.name, "size": st.st_size,
                            "sha256": _sha256_file(p) if st.st_size <= 32 * 1024 * 1024 else "",
                            "modified": datetime.fromtimestamp(st.st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
        return out

    def save_input(self, owner: Optional[str], project_id: Optional[str], filename: str,
                   data: bytes, max_bytes: int = 20 * 1024 * 1024) -> Dict[str, Any]:
        name = self.clean_filename(filename)
        if len(data) > max_bytes:
            raise WorkspaceError("input file exceeds %d MB limit" % (max_bytes // (1024 * 1024)),
                                 code="too_large", status=413)
        pdir = self.ensure_project(owner, project_id)
        q = self.quota()
        if self.owner_usage_bytes(owner) + len(data) > q["workspace_mb"] * 1024 * 1024:
            raise WorkspaceError("workspace quota exceeded", code="quota_exceeded", status=429)
        target = pdir / "inputs" / name
        tmp = target.with_name(target.name + ".tmp")
        tmp.write_bytes(data)
        os.replace(tmp, target)
        return {"name": name, "size": len(data), "sha256": _sha256_text_bytes(data)}

    def read_settings(self, owner: Optional[str], project_id: Optional[str]) -> Dict[str, Any]:
        pdir = self.ensure_project(owner, project_id)
        p = pdir / "settings.json"
        if not p.is_file():
            return {}
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def write_settings(self, owner: Optional[str], project_id: Optional[str], updates: Dict[str, Any]) -> Dict[str, Any]:
        current = self.read_settings(owner, project_id)
        clean: Dict[str, Any] = {}
        if "default_data_scope" in updates:
            scope = str(updates.get("default_data_scope") or "full+ref").strip().lower()
            if scope not in ALLOWED_DATA_SCOPES:
                raise WorkspaceError("invalid default_data_scope")
            clean["default_data_scope"] = scope
        if "default_timeout_seconds" in updates:
            try:
                t = int(updates.get("default_timeout_seconds"))
            except (TypeError, ValueError):
                raise WorkspaceError("default_timeout_seconds must be an integer")
            clean["default_timeout_seconds"] = max(1, min(self.quota()["max_timeout_s"], t))
        current.update(clean)
        current["updated_at"] = _now()
        pdir = self.ensure_project(owner, project_id)
        _atomic_write_json(pdir / "settings.json", current)
        return current

    # ------------------------------------------------------- research workflow objects
    def dataset_snapshot(self, owner: Optional[str], project_id: Optional[str],
                         scope: str = "full+ref") -> Dict[str, Any]:
        """Create a reproducible DatasetSnapshot record for the declared data domain."""
        scope = str(scope or "full+ref").strip().lower()
        if scope not in ALLOWED_DATA_SCOPES:
            raise WorkspaceError("data_scope must be one of: " + ", ".join(ALLOWED_DATA_SCOPES))
        pid = self.clean_project_id(project_id)
        catalog = data_asset_catalog(scope, limit=500)
        assets = sorted(catalog.get("assets") or [], key=lambda a: str(a.get("name") or ""))
        basis = {
            "schema": "pvdp-dataset-snapshot/1",
            "project_id": pid,
            "data_scope": scope,
            "data_version": catalog.get("data_version") or {},
            "assets": assets,
        }
        snapshot = {
            **basis,
            "snapshot_id": "dsnap_" + _canonical_sha256(basis, 24),
            "asset_count": len(assets),
            "read_only": True,
            "created_at": _now(),
        }
        pdir = self.ensure_project(owner, pid)
        _atomic_write_json(pdir / "workflow" / "snapshots" / (snapshot["snapshot_id"] + ".json"), snapshot)
        return snapshot

    def save_query_recipe(self, owner: Optional[str], project_id: Optional[str],
                          recipe: Dict[str, Any]) -> Dict[str, Any]:
        """Validate and persist a canonical pvdp-query-recipe/1 project object."""
        if not isinstance(recipe, dict):
            raise WorkspaceError("query recipe must be an object")
        payload = dict(recipe)
        schema = str(payload.get("schema_version") or payload.get("schema") or "")
        payload["schema_version"] = schema or "pvdp-query-recipe/1"
        if payload["schema_version"] != "pvdp-query-recipe/1":
            raise WorkspaceError("query recipe schema_version must be pvdp-query-recipe/1")
        dataset_id = str(payload.get("dataset_id") or payload.get("dataset") or "").strip()
        if not re.fullmatch(r"[a-z0-9_]+\.[a-z0-9_.-]+", dataset_id):
            raise WorkspaceError("query recipe has no valid dataset_id")
        payload["dataset_id"] = dataset_id
        filters = payload.get("filters")
        if filters is not None and not isinstance(filters, dict):
            raise WorkspaceError("query recipe filters must be an object")
        scope = str(payload.get("data_scope") or "not_applicable").strip().lower()
        if scope not in ("full", "ref", "full+ref", "not_applicable"):
            raise WorkspaceError("query recipe data_scope must be full, ref, full+ref or not_applicable")
        payload["data_scope"] = scope
        if not payload.get("query_recipe_id"):
            basis = {k: v for k, v in payload.items() if k != "query_recipe_id"}
            payload["query_recipe_id"] = "qr_" + _canonical_sha256(basis, 24)
        rid = str(payload["query_recipe_id"])
        if not re.fullmatch(r"qr_[0-9a-f]{8,64}", rid):
            raise WorkspaceError("invalid query_recipe_id")
        payload["saved_at"] = _now()
        pid = self.clean_project_id(project_id)
        pdir = self.ensure_project(owner, pid)
        _atomic_write_json(pdir / "workflow" / "query_recipes" / (rid + ".json"), payload)
        return payload

    def list_query_recipes(self, owner: Optional[str], project_id: Optional[str]) -> List[Dict[str, Any]]:
        pdir = self.ensure_project(owner, project_id)
        root = pdir / "workflow" / "query_recipes"
        out: List[Dict[str, Any]] = []
        if root.is_dir():
            for path in sorted(root.glob("*.json")):
                try:
                    doc = json.loads(path.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                if isinstance(doc, dict):
                    out.append(doc)
        return out

    def workflow_manifest(self, owner: Optional[str], project_id: Optional[str],
                          data_scope: Optional[str] = None) -> Dict[str, Any]:
        """Return the unified research workflow object graph for a project."""
        pid = self.clean_project_id(project_id)
        pdir = self.ensure_project(owner, pid)
        settings = self.read_settings(owner, pid)
        scope = str(data_scope or settings.get("default_data_scope") or "full+ref").strip().lower()
        snapshot = self.dataset_snapshot(owner, pid, scope=scope)
        query_recipes = self.list_query_recipes(owner, pid)
        inputs = self.list_inputs(owner, pid)
        jobs = self.list_jobs(owner, pid, limit=100)
        scripts: List[Dict[str, Any]] = []
        artifacts: List[Dict[str, Any]] = []
        validation_rows: List[Dict[str, Any]] = []
        for job in reversed(jobs):
            jid = str(job.get("job_id") or "")
            if not jid:
                continue
            scripts.append({
                "schema": "pvdp-analysis-script/1",
                "job_id": jid,
                "path": "jobs/%s/scripts/analysis.py" % jid,
                "sha256": job.get("script_sha256") or "",
                "task": job.get("task") or "",
                "data_scope": job.get("data_scope") or "",
            })
            jdir = self.job_dir(owner, pid, jid)
            for idx, out in enumerate(self._outputs(jdir)):
                if not isinstance(out, dict):
                    continue
                if out.get("kind") not in ("result", "figure", "report"):
                    continue
                artifacts.append({
                    "schema": "pvdp-result-artifact/1",
                    "artifact_id": "art_%s_%s" % (jid, idx),
                    "job_id": jid,
                    "path": "jobs/%s/%s" % (jid, out.get("path")),
                    "kind": out.get("kind"),
                    "name": out.get("name"),
                    "size": out.get("size"),
                    "sha256": out.get("sha256") or "",
                })
            verification = job.get("verification") if isinstance(job.get("verification"), dict) else {}
            validation_rows.append({
                "job_id": jid,
                "status": job.get("status") or "",
                "verified": bool(verification.get("verified")),
                "verification": verification,
            })
        verified_count = sum(1 for row in validation_rows if row["verified"])
        if not validation_rows:
            validation_status = "empty"
        elif verified_count == len(validation_rows):
            validation_status = "passed"
        else:
            validation_status = "warning"
        counts = {
            "query_recipes": len(query_recipes),
            "analysis_scripts": len(scripts),
            "inputs": len(inputs),
            "result_artifacts": len(artifacts),
            "jobs": len(jobs),
        }
        bundle_basis = {
            "project_id": pid,
            "snapshot_id": snapshot["snapshot_id"],
            "query_recipe_ids": [r.get("query_recipe_id") for r in query_recipes],
            "artifact_ids": [a.get("artifact_id") for a in artifacts],
            "job_ids": [j.get("job_id") for j in jobs],
        }
        manifest: Dict[str, Any] = {
            "schema": "pvdp-research-workflow/1",
            "project": {
                "schema": "pvdp-research-project/1",
                "project_id": pid,
                "workspace_scope": "owner-isolated",
                "workspace_path": "/work",
                "settings": settings,
            },
            "dataset_snapshot": snapshot,
            "query_recipes": query_recipes,
            "analysis_scripts": scripts,
            "input_selection": {
                "schema": "pvdp-input-selection/1",
                "inputs": inputs,
                "count": len(inputs),
                "total_bytes": sum(int(i.get("size") or 0) for i in inputs),
            },
            "result_artifacts": artifacts,
            "provenance": {
                "schema": "pvdp-provenance/1",
                "project_id": pid,
                "data_scope": scope,
                "data_version": snapshot.get("data_version") or {},
                "dataset_snapshot_id": snapshot["snapshot_id"],
                "raw_data_access": "read_only",
                "generated_at": _now(),
            },
            "validation_report": {
                "schema": "pvdp-validation-report/1",
                "status": validation_status,
                "verified_jobs": verified_count,
                "total_jobs": len(validation_rows),
                "jobs": validation_rows,
            },
            "export_bundle": {
                "schema": "pvdp-export-bundle/1",
                "bundle_id": "exp_" + _canonical_sha256(bundle_basis, 24),
                "format": "zip",
                "download_route": "/api/agent/computing/export-bundle?project_id=%s" % pid,
                "object_counts": counts,
                "generated_at": _now(),
            },
        }
        _atomic_write_json(pdir / "workflow" / "workflow.json", manifest)
        return manifest

    def export_bundle(self, owner: Optional[str], project_id: Optional[str]) -> bytes:
        """Build a bounded reproducible project ExportBundle ZIP."""
        pid = self.clean_project_id(project_id)
        pdir = self.ensure_project(owner, pid)
        manifest = self.workflow_manifest(owner, pid)
        buf = io.BytesIO()
        file_rows: List[Dict[str, Any]] = []
        total = 0
        max_bytes = 128 * 1024 * 1024

        def add_bytes(rel: str, data: bytes) -> None:
            nonlocal total
            if total + len(data) > max_bytes:
                return
            total += len(data)
            zf.writestr(rel, data)
            file_rows.append({"path": rel, "size": len(data),
                              "sha256": hashlib.sha256(data).hexdigest()})

        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            add_bytes("WORKFLOW.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
            for root_name, limit_bytes in (("inputs", 64 * 1024 * 1024), ("workflow", 16 * 1024 * 1024)):
                base = pdir / root_name
                if not base.is_dir():
                    continue
                subtotal = 0
                for path in sorted(base.rglob("*")):
                    if not path.is_file() or path.name.endswith(".tmp"):
                        continue
                    try:
                        size = path.stat().st_size
                    except OSError:
                        continue
                    if size > 32 * 1024 * 1024 or subtotal + size > limit_bytes:
                        continue
                    rel = path.relative_to(pdir).as_posix()
                    if rel == "workflow/workflow.json":
                        continue
                    subtotal += size
                    add_bytes(rel, path.read_bytes())
            for script in manifest.get("analysis_scripts") or []:
                jid = str(script.get("job_id") or "")
                if not jid:
                    continue
                jdir = self.job_dir(owner, pid, jid)
                for rel in ("scripts/analysis.py", "parameters.json", "environment.json",
                            "provenance.json", "job.json", "logs/execution.log"):
                    path = jdir / rel
                    if not path.is_file():
                        continue
                    if path.stat().st_size > 16 * 1024 * 1024:
                        continue
                    add_bytes("jobs/%s/%s" % (jid, rel), path.read_bytes())
                for out in self._outputs(jdir):
                    if out.get("kind") not in ("result", "figure", "report", "other"):
                        continue
                    rel = str(out.get("path") or "")
                    if not rel or rel in ("scripts/analysis.py", "parameters.json"):
                        continue
                    path = jdir / rel
                    if not path.is_file() or path.stat().st_size > 32 * 1024 * 1024:
                        continue
                    if total + path.stat().st_size > max_bytes:
                        continue
                    add_bytes("jobs/%s/%s" % (jid, rel), path.read_bytes())
            manifest_doc = {
                "schema": "pvdp-export-bundle-manifest/1",
                "bundle_id": manifest["export_bundle"]["bundle_id"],
                "project_id": pid,
                "workflow_schema": manifest["schema"],
                "files": file_rows,
                "total_bytes": total,
                "created_at": _now(),
            }
            zf.writestr("MANIFEST.json", json.dumps(manifest_doc, ensure_ascii=False, indent=2))
        return buf.getvalue()

    def package_job(self, owner: Optional[str], project_id: Optional[str], job_id: str) -> bytes:
        jdir = self.job_dir(owner, project_id, job_id)
        job = self._load_job(jdir)
        buf = io.BytesIO()
        manifest: List[Dict[str, Any]] = []
        total = 0
        fixed = ("README.txt", "scripts/analysis.py", "parameters.json", "environment.json",
                 "provenance.json", "job.json", "logs/execution.log")
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            readme = (
                "PVDP Research Computing reproducible package\n"
                "job_id: %s\nproject_id: %s\ndata_scope: %s\n"
                "Raw FULL/REF data is read-only and not included.\n"
                "Inputs are snapshotted under inputs/; outputs under results/, figures/, reports/.\n"
                "Run scripts/analysis.py with PVDB_DATA_FULL and PVDB_DATA_REF pointing to read-only data.\n"
                % (job_id, self.clean_project_id(project_id), job.get("data_scope") or "full+ref")
            )
            zf.writestr("README.txt", readme)
            manifest.append({"path": "README.txt", "size": len(readme.encode("utf-8"))})
            for rel in fixed[1:]:
                p = jdir / rel
                if p.is_file():
                    data = p.read_bytes()
                    if total + len(data) > 128 * 1024 * 1024:
                        continue
                    total += len(data)
                    zf.writestr(rel, data)
                    manifest.append({"path": rel, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
            for root, dirs, names in os.walk(jdir):
                rel_root = Path(root).relative_to(jdir).as_posix()
                if rel_root == ".":
                    dirs[:] = [d for d in dirs if d in ("results", "figures", "reports", "inputs")]
                    continue
                top = rel_root.split("/")[0]
                if top not in ("results", "figures", "reports", "inputs"):
                    dirs[:] = []
                    continue
                dirs.sort(); names.sort()
                for fname in names:
                    rel = (rel_root + "/" + fname) if rel_root != "." else fname
                    if rel in fixed or rel.startswith("temp/"):
                        continue
                    p = Path(root) / fname
                    try:
                        size = p.stat().st_size
                    except OSError:
                        continue
                    if size > 32 * 1024 * 1024 or total + size > 128 * 1024 * 1024:
                        continue
                    data = p.read_bytes()
                    total += len(data)
                    zf.writestr(rel, data)
                    manifest.append({"path": rel, "size": size, "sha256": hashlib.sha256(data).hexdigest()})
            zf.writestr("MANIFEST.json", json.dumps({"job_id": job_id, "files": manifest},
                                                    ensure_ascii=False, indent=2))
        return buf.getvalue()


_FALLBACK_RUNNER = r'''# -*- coding: utf-8 -*-
import os, sys, json, runpy
try:
    import resource
except Exception:
    resource = None
WORKDIR = os.path.realpath(os.getcwd())
ROOTS = []
try:
    ROOTS = [os.path.realpath(x) for x in json.loads(os.environ.get("PVDB_SANDBOX_RO_ROOTS") or "[]") if x]
except Exception:
    ROOTS = []
SYSTEM = ["/usr", "/lib", "/lib64", "/bin", "/etc"]
for _p in [getattr(sys, "prefix", ""), getattr(sys, "base_prefix", ""), getattr(sys, "exec_prefix", "")] + list(sys.path):
    try:
        if _p and os.path.isdir(_p):
            SYSTEM.append(os.path.realpath(_p))
    except Exception:
        pass
def _inside(path, base):
    return path == base or path.startswith(base + os.sep)
def _audit(event, args):
    if event in ("subprocess.Popen", "os.system", "os.posix_spawn", "os.exec",
                 "socket.connect", "socket.getaddrinfo", "socket.bind", "urllib.Request"):
        raise RuntimeError("sandbox blocked operation: " + event)
    if event == "open" and args:
        path = args[0]
        if isinstance(path, int):
            return
        try:
            p = os.fspath(path)
            if isinstance(p, bytes):
                p = p.decode("utf-8", "replace")
            target = os.path.realpath(p)
        except Exception:
            return
        mode = str(args[1] if len(args) > 1 and args[1] else "r")
        writing = any(ch in mode for ch in "wax+")
        if writing:
            if not _inside(target, WORKDIR):
                raise RuntimeError("sandbox blocked write outside workdir")
        else:
            allowed = _inside(target, WORKDIR) or any(_inside(target, r) for r in ROOTS) or any(_inside(target, s) for s in SYSTEM)
            if not allowed:
                raise RuntimeError("sandbox blocked read outside allowed roots")
    if event in ("os.remove", "os.rename", "os.rmdir", "os.link", "os.symlink", "os.chmod", "os.truncate") and args:
        for item in args[:2]:
            if isinstance(item, (str, bytes, os.PathLike)):
                try:
                    if not _inside(os.path.realpath(os.fspath(item)), WORKDIR):
                        raise RuntimeError("sandbox blocked mutation outside workdir")
                except Exception:
                    raise
if hasattr(sys, "addaudithook"):
    sys.addaudithook(_audit)
if resource is not None:
    try:
        cpu = max(2, int(os.environ.get("PVDB_SANDBOX_CPU_S", "60")))
        mem = max(128, int(os.environ.get("PVDB_SANDBOX_MEM_MB", "1024"))) * 1024 * 1024
        fsize = max(1, int(os.environ.get("PVDB_SANDBOX_FILE_MB", "32"))) * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu))
        resource.setrlimit(resource.RLIMIT_AS, (mem, mem))
        resource.setrlimit(resource.RLIMIT_FSIZE, (fsize, fsize))
    except Exception:
        pass
runpy.run_path(sys.argv[1], run_name="__main__")
'''
