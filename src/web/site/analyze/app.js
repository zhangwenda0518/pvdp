/* PVDP — /analyze/ four-step workbench.
 * Vanilla JS, no build step, no external dependencies.
 * Loads tool metadata from /data/analysis_tools.json at runtime.
 */
(function () {
  "use strict";

  var SCHEMA_URL = "/data/analysis_tools.json";
  var EXAMPLE_URL = "/examples/input/tmv_NC_001367.1.fasta";
  var PUBLIC_EXAMPLES = {
    end_to_end: {
      id: "end_to_end",
      base: "/examples/output/end_to_end/",
      recordUrl: "/examples/",
      inputUrl: EXAMPLE_URL,
      titleEn: "Saved public example — TMV end_to_end",
      titleZh: "公开存档示例 — 烟草花叶病毒 end_to_end"
    }
  };
  var POLL_MS = 2500;
  var MAX_BYTES = 2 * 1024 * 1024;
  var RESULT_TIMEOUT_MS = 30 * 60 * 1000;
  var ACTIVE_JOB_KEY = "pvdb_analyze_active_job_v1";
  var ACTIVE_JOB_TTL_MS = 24 * 60 * 60 * 1000;
  var DRAFT_KEY = "pvdb_analyze_draft_v1";
  var DRAFT_SAVE_MS = 350;
  var TABLE_FILTER_MIN_ROWS = 8;
  var tableSeq = 0;
  var FALLBACK_FASTA_SEQ = "ATGGCTTACGGCATCGATCGTAGCTAGCTAGCATCGATCGATCGTAGCTAGCTAGC";
  var FALLBACK_FASTA = ">example\n" + FALLBACK_FASTA_SEQ.repeat(5).match(/.{1,70}/g).join("\n");

  var KNOWN_BLOCKS = [
    "classification", "annotation", "host_vector", "symptoms", "quarantine",
    "primers", "identity", "phylogeny", "evidence"
  ];
  var BLOCK_TITLES = {
    classification: ["Classification", "分类"],
    annotation: ["Annotation", "注释"],
    host_vector: ["Host & vector", "宿主与媒介"],
    symptoms: ["Symptoms", "症状"],
    quarantine: ["Quarantine", "检疫"],
    primers: ["Primers", "引物"],
    identity: ["Identity", "同一性"],
    phylogeny: ["Phylogeny", "系统发育"],
    evidence: ["Evidence", "证据"]
  };
  var KIND_ORDER = ["workflow", "server", "browser"];
  var KIND_LABELS = {
    workflow: ["Workflow", "工作流"],
    server: ["Server job", "服务器任务"],
    browser: ["Browser-local", "浏览器本地"]
  };

  var state = {
    schema: null,
    tools: [],
    selectedId: null,
    valuesByTool: {},
    validation: { ok: false, empty: true, error: "", records: [], totalNt: 0, warnings: [] },
    loading: false,
    touched: false,
    proteinInput: false,
    jobId: null,
    resultTimer: null,
    resultStartedAt: 0,
    resultErrors: 0,
    resultStatus: "",
    resultGeneration: 0,
    exampleId: null,
    moreToolsOpen: false,
    toolQuery: "",
    resultPayload: null,
    undoClear: null,
    draftTimer: null,
    draftDisabled: false
  };
  var pendingHandoff = null;

  function $(sel) { return document.querySelector(sel); }
  function $$(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  function isZh() {
    try {
      if (window.PVDB_i18n && typeof window.PVDB_i18n.lang === "function") {
        return String(window.PVDB_i18n.lang()).toLowerCase().indexOf("zh") === 0;
      }
    } catch (_) {}
    try {
      return String(localStorage.getItem("pvdb_lang") || "en").toLowerCase() === "zh";
    } catch (_) {}
    return false;
  }

  function t(en, zh) {
    try {
      if (window.PVDB_i18n && typeof window.PVDB_i18n.t === "function") {
        var val = window.PVDB_i18n.t(en, zh);
        if (val !== undefined && val !== null && val !== "") return val;
      }
    } catch (_) {}
    return isZh() ? (zh || en) : en;
  }

  function pickText(en, zh) {
    return isZh() && zh ? zh : en;
  }

  function toolDisplayName(tool) {
    if (!tool) return "";
    return (isZh() && tool.name_zh) ? tool.name_zh : (tool.name || tool.id);
  }

  function h(tag, props) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (key) {
        var value = props[key];
        if (value === null || value === undefined || value === false) return;
        if (key === "class") node.className = value;
        else if (key === "text") node.textContent = value;
        else if (key === "dataset") {
          Object.keys(value).forEach(function (k) { node.dataset[k] = value[k]; });
        } else if (key === "style" && typeof value === "object") {
          Object.keys(value).forEach(function (k) { node.style[k] = value[k]; });
        } else if (key.slice(0, 2) === "on" && typeof value === "function") {
          node.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (typeof value === "boolean" && (key === "disabled" || key === "checked" || key === "selected" || key === "hidden" || key === "readOnly")) {
          node[key] = value;
        } else {
          node.setAttribute(key, value);
        }
      });
    }
    for (var i = 2; i < arguments.length; i++) appendChildren(node, arguments[i]);
    return node;
  }

  function appendChildren(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) {
      child.forEach(function (c) { appendChildren(node, c); });
      return;
    }
    if (child.nodeType) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function showErrorBox(box, message, linkHref, linkLabel) {
    if (!box) return;
    clear(box);
    box.hidden = false;
    if (message) box.appendChild(document.createTextNode(String(message) + " "));
    if (linkHref) {
      var a = h("a", { href: linkHref, text: linkLabel || linkHref });
      box.appendChild(a);
    }
  }

  function hideBox(box) {
    if (!box) return;
    box.hidden = true;
    clear(box);
  }

  function getPath(obj, path) {
    if (!path) return obj;
    return String(path).split(".").reduce(function (acc, part) {
      if (acc === null || acc === undefined) return undefined;
      return acc[part];
    }, obj);
  }

  function validJobId(id) {
    return /^[A-Za-z0-9._-]{4,128}$/.test(String(id || ""));
  }

  function epochSeconds(value) {
    if (typeof value === "number" && isFinite(value)) {
      return value > 1e12 ? value / 1000 : value;
    }
    if (typeof value === "string" && value) {
      var parsed = Date.parse(value);
      if (isFinite(parsed)) return parsed / 1000;
    }
    return Date.now() / 1000;
  }

  function loadActiveJob() {
    try {
      var raw = localStorage.getItem(ACTIVE_JOB_KEY);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (!obj || !validJobId(obj.job_id)) return null;
      return obj;
    } catch (_) {
      return null;
    }
  }

  function saveActiveJob(patch) {
    if (!patch || !validJobId(patch.job_id)) return null;
    var cur = loadActiveJob();
    if (!cur || cur.job_id !== String(patch.job_id)) {
      cur = { job_id: String(patch.job_id), title: "", service: "analyze", status: "queued" };
    }
    Object.keys(patch).forEach(function (key) {
      if (patch[key] !== undefined && patch[key] !== null) cur[key] = patch[key];
    });
    if (!validJobId(cur.job_id)) return null;
    if (!cur.added) cur.added = Date.now();
    cur.saved_at = Date.now();
    try { localStorage.setItem(ACTIVE_JOB_KEY, JSON.stringify(cur)); } catch (_) {}
    return cur;
  }

  function clearActiveJob() {
    try { localStorage.removeItem(ACTIVE_JOB_KEY); } catch (_) {}
  }

  /* ------------------------------------------------------------ draft autosave */

  function draftQueryAllowsRestore() {
    try {
      var q = new URLSearchParams(window.location.search);
      if (q.get("jobID") || q.get("jobid") || q.get("example") ||
          q.get("tool") || q.get("accession") || q.get("acc")) return false;
    } catch (_) {}
    return true;
  }

  function draftEligible() {
    return !!(state.schema && !isResultMode() && !state.loading &&
      !state.draftDisabled && draftQueryAllowsRestore());
  }

  function loadDraft() {
    try {
      var raw = sessionStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (!obj || obj.v !== 1 || typeof obj.fasta !== "string") return null;
      if (obj.fasta.length > MAX_BYTES * 2) return null;
      if (!obj.valuesByTool || typeof obj.valuesByTool !== "object") obj.valuesByTool = {};
      return obj;
    } catch (_) {
      return null;
    }
  }

  function clearDraft() {
    if (state.draftTimer) {
      clearTimeout(state.draftTimer);
      state.draftTimer = null;
    }
    try { sessionStorage.removeItem(DRAFT_KEY); } catch (_) {}
  }

  function saveDraftNow() {
    state.draftTimer = null;
    if (!draftEligible()) return false;
    var ta = $("#fasta-input");
    var fasta = ta ? ta.value : "";
    var hasValues = Object.keys(state.valuesByTool || {}).some(function (id) {
      var vals = state.valuesByTool[id];
      return vals && typeof vals === "object" && Object.keys(vals).length > 0;
    });
    if (!fasta.trim() && !state.selectedId && !state.proteinInput && !hasValues) {
      try { sessionStorage.removeItem(DRAFT_KEY); } catch (_) {}
      return false;
    }
    var payload = {
      v: 1,
      savedAt: Date.now(),
      fasta: fasta,
      selectedId: state.selectedId || "",
      valuesByTool: state.valuesByTool || {},
      proteinInput: !!state.proteinInput,
      toolQuery: state.toolQuery || "",
      moreToolsOpen: !!state.moreToolsOpen
    };
    try {
      var raw = JSON.stringify(payload);
      if (raw.length > MAX_BYTES * 2 + 8192) return false;
      sessionStorage.setItem(DRAFT_KEY, raw);
      return true;
    } catch (_) {
      return false;
    }
  }

  function scheduleDraftSave() {
    if (!draftEligible()) return;
    if (state.draftTimer) clearTimeout(state.draftTimer);
    state.draftTimer = setTimeout(function () {
      state.draftTimer = null;
      saveDraftNow();
    }, DRAFT_SAVE_MS);
  }

  function flushDraftSave() {
    if (state.draftTimer) {
      clearTimeout(state.draftTimer);
      state.draftTimer = null;
    }
    saveDraftNow();
  }

  function showDraftNotice() {
    var box = $("#draft-notice");
    if (!box) return;
    box.hidden = false;
    try {
      if (window.PVDB_i18n && typeof window.PVDB_i18n.localize === "function") {
        window.PVDB_i18n.localize(box);
      }
    } catch (_) {}
  }

  function dismissDraftNotice() {
    var box = $("#draft-notice");
    if (box) box.hidden = true;
  }

  function restoreDraftIfAvailable() {
    if (state.pendingDemo || !draftQueryAllowsRestore()) return false;
    var ta = $("#fasta-input");
    if (state.touched || (ta && ta.value)) return false;
    var draft = loadDraft();
    if (!draft) return false;
    var restored = false;
    if (typeof draft.fasta === "string" && draft.fasta) {
      if (ta) ta.value = draft.fasta;
      state.touched = true;
      restored = true;
    }
    var knownIds = {};
    state.tools.forEach(function (tool) { knownIds[tool.id] = true; });
    if (typeof draft.selectedId === "string" && knownIds[draft.selectedId]) {
      state.selectedId = draft.selectedId;
      restored = true;
    }
    if (draft.valuesByTool && typeof draft.valuesByTool === "object") {
      state.tools.forEach(function (tool) {
        var source = draft.valuesByTool[tool.id];
        if (!source || typeof source !== "object" || Array.isArray(source)) return;
        var clean = null;
        (tool.params || []).forEach(function (p) {
          if (!Object.prototype.hasOwnProperty.call(source, p.key)) return;
          var v = source[p.key];
          if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") return;
          if (!clean) clean = {};
          clean[p.key] = v;
        });
        if (clean) {
          state.valuesByTool[tool.id] = clean;
          restored = true;
        }
      });
    }
    if (typeof draft.proteinInput === "boolean") {
      state.proteinInput = draft.proteinInput;
      if (draft.proteinInput) restored = true;
    }
    if (typeof draft.toolQuery === "string" && draft.toolQuery.trim()) {
      state.toolQuery = draft.toolQuery.slice(0, 120);
      restored = true;
    }
    if (draft.moreToolsOpen === true) state.moreToolsOpen = true;
    if (restored) showDraftNotice();
    return restored;
  }

  function discardDraft() {
    clearDraft();
    hideUndoClear();
    state.touched = false;
    state.selectedId = null;
    state.valuesByTool = {};
    state.proteinInput = false;
    state.moreToolsOpen = false;
    state.toolQuery = "";
    state.draftDisabled = false;
    var ta = $("#fasta-input");
    var file = $("#fasta-file");
    var info = $("#file-info");
    var acc = $("#platform-accession");
    var protein = $("#protein-toggle");
    if (ta) ta.value = "";
    if (file) file.value = "";
    if (info) info.textContent = "";
    if (acc) acc.value = "";
    if (protein) protein.checked = false;
    clearSubmitMessages();
    dismissDraftNotice();
    if (state.schema) {
      renderToolList();
      renderToolDescription(null);
      renderParams(null);
      updateProteinToggle(null);
      validateAndUpdate();
    } else {
      updateClearControl();
      updateGuideNext();
    }
    if (ta) {
      try { ta.focus({ preventScroll: true }); } catch (_) { ta.focus(); }
    }
    scrollToEl($("#step-1"));
  }

  function jobIsFresh(job) {
    if (!job) return false;
    var when = Number(job.saved_at || 0) || (Number(job.updated || 0) * 1000);
    return !when || (Date.now() - when) <= ACTIVE_JOB_TTL_MS;
  }

  function hideResumeTask() {
    var bar = $("#resume-task");
    if (bar) bar.hidden = true;
  }

  function showResumeTask(job) {
    var bar = $("#resume-task");
    var text = $("#resume-task-text");
    var link = $("#resume-task-link");
    if (!bar || !text || !link || !job) return;
    var title = job.title ? String(job.title) : t("PVDP Analyze task", "PVDP 分析任务");
    var status = String(job.status || "").toLowerCase();
    var statusLabel = status === "complete" || status === "done" ? t("completed", "已完成")
      : status === "error" || status === "failed" ? t("failed", "失败")
      : status === "running" ? t("running", "运行中") : t("saved", "已保存");
    clear(text);
    text.appendChild(document.createTextNode(title + " · " + statusLabel + " · "));
    text.appendChild(h("code", { text: job.job_id }));
    var href = "/analyze/?jobID=" + encodeURIComponent(job.job_id);
    link.href = href;
    link.textContent = t("Open last task", "打开最近任务");
    bar.hidden = false;
  }

  function updateJobIdDisplay(jobId) {
    var code = $("#result-jobid");
    if (code) code.textContent = jobId ? String(jobId) : "—";
    var btn = $("#copy-jobid");
    if (btn) btn.disabled = !jobId;
  }

  function fmtValue(value) {
    if (value === null || value === undefined) return "—";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
    if (typeof value === "string") return value;
    if (Array.isArray(value)) {
      if (value.every(function (x) { return x === null || x === undefined || typeof x !== "object"; })) {
        return value.join(", ");
      }
      try { return JSON.stringify(value); } catch (_) { return String(value); }
    }
    try { return JSON.stringify(value); } catch (_) { return String(value); }
  }

  function formatBytes(n) {
    var bytes = Number(n) || 0;
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  }

  function formatTime(value) {
    if (value === null || value === undefined || value === "") return "";
    var d;
    if (typeof value === "number") {
      d = new Date(value < 1e12 ? value * 1000 : value);
    } else if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value)) {
      var n = Number(value);
      d = new Date(n < 1e12 ? n * 1000 : n);
    } else {
      d = new Date(String(value));
    }
    if (isNaN(d.getTime())) return String(value);
    try { return d.toLocaleString(); } catch (_) { return d.toISOString(); }
  }

  function maskId(id) {
    var s = String(id || "");
    if (!s) return "—";
    if (s.length <= 8) return s.slice(0, 2) + "…";
    return s.slice(0, 4) + "…" + s.slice(-4);
  }

  /* ------------------------------------------------------------ FASTA parsing */

  function parseFasta(rawText, opts) {
    opts = opts || {};
    var text = String(rawText || "");
    var protein = !!opts.protein;
    var maxRecords = opts.maxRecords && Number(opts.maxRecords) > 0 ? Number(opts.maxRecords) : 0;
    var minLen = opts.minLen && Number(opts.minLen) > 0 ? Number(opts.minLen) : 0;
    var result = { ok: false, empty: false, error: "", records: [], totalNt: 0, warnings: [] };

    if (!text.trim()) {
      result.empty = true;
      result.error = t(
        "Paste or upload a FASTA sequence first.",
        "请先粘贴或上传 FASTA 序列。"
      );
      return result;
    }

    var byteLength = text.length;
    try { byteLength = new Blob([text]).size; } catch (_) {}
    if (byteLength > MAX_BYTES) {
      result.error = t(
        "Input is too large (" + formatBytes(byteLength) + "; 2 MB maximum).",
        "输入过大（" + formatBytes(byteLength) + "；上限 2 MB）。"
      );
      return result;
    }

    var allowed = protein
      ? /^[ACDEFGHIKLMNPQRSTVWYXBZJUO*.-]+$/i
      : /^[ACGTUNRYSWKMBDHV.-]+$/i;
    var lines = text.replace(/\r\n?/g, "\n").split("\n");
    var records = [];
    var current = null;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.charAt(0) === ">") {
        if (current) {
          if (!current.seq) {
            result.error = t(
              "Header '" + current.name + "' has no sequence residues.",
              "标题“" + current.name + "”没有序列残基。"
            );
            result.records = records;
            return result;
          }
          records.push(current);
        }
        var name = line.slice(1).trim();
        if (!name) {
          result.error = t(
            "Empty FASTA header on line " + (i + 1) + "; add a record name after '>'.",
            "第 " + (i + 1) + " 行 FASTA 标题为空；请在 '>' 后填写记录名称。"
          );
          result.records = records;
          return result;
        }
        current = { name: name, seq: "" };
      } else {
        if (!current) {
          result.error = t(
            "Line " + (i + 1) + ": sequence data appears before the first '>' header.",
            "第 " + (i + 1) + " 行：序列数据出现在第一个 '>' 标题之前。"
          );
          result.records = records;
          return result;
        }
        var residues = line.replace(/\s+/g, "").toUpperCase();
        if (!residues) continue;
        if (!allowed.test(residues)) {
          var bad = "";
          for (var j = 0; j < residues.length; j++) {
            if (!allowed.test(residues.charAt(j))) { bad = residues.charAt(j); break; }
          }
          result.error = t(
            "Line " + (i + 1) + ": invalid " + (protein ? "protein" : "nucleotide") +
              " residue '" + bad + "'. Use " +
              (protein ? "amino-acid letters" : "the IUPAC nucleotide alphabet ACGTUN") +
              " (case-insensitive).",
            "第 " + (i + 1) + " 行：无效的" + (protein ? "蛋白" : "核苷酸") +
              "残基 '" + bad + "'。请使用" +
              (protein ? "氨基酸字母" : "IUPAC 核苷酸字母 ACGTUN") + "（不区分大小写）。"
          );
          result.records = records;
          return result;
        }
        current.seq += residues;
      }
    }
    if (current) {
      if (!current.seq) {
        result.error = t(
          "Header '" + current.name + "' has no sequence residues.",
          "标题“" + current.name + "”没有序列残基。"
        );
        result.records = records;
        return result;
      }
      records.push(current);
    }
    if (!records.length) {
      result.error = t(
        "No FASTA records were found. Start with a '>' header line followed by sequence.",
        "未找到 FASTA 记录。请以 '>' 标题行开始，后接序列。"
      );
      return result;
    }
    if (maxRecords && records.length > maxRecords) {
      result.error = t(
        "Too many records (" + records.length + "; limit " + maxRecords + " for this program).",
        "记录过多（" + records.length + " 条；本程序上限 " + maxRecords + " 条）。"
      );
      result.records = records;
      result.totalNt = records.reduce(function (a, r) { return a + r.seq.length; }, 0);
      return result;
    }
    result.records = records;
    result.totalNt = records.reduce(function (a, r) { return a + r.seq.length; }, 0);
    result.ok = true;
    if (minLen) {
      var shortCount = records.filter(function (r) { return r.seq.length < minLen; }).length;
      if (shortCount > 0) {
        result.warnings.push(t(
          shortCount + " record(s) are shorter than the current min_len (" + minLen +
            " nt) and may be rejected by the backend.",
          shortCount + " 条记录短于当前 min_len（" + minLen + " nt），可能被后端拒绝。"
        ));
      }
    }
    return result;
  }

  /* ------------------------------------------------------------ schema loading */

  function currentTool() {
    if (!state.schema || !state.selectedId) return null;
    for (var i = 0; i < state.tools.length; i++) {
      if (state.tools[i].id === state.selectedId) return state.tools[i];
    }
    return null;
  }

  function initValues(tool) {
    if (!tool) return;
    if (!state.valuesByTool[tool.id]) {
      var obj = {};
      (tool.params || []).forEach(function (p) { obj[p.key] = p.default; });
      state.valuesByTool[tool.id] = obj;
    }
  }

  function getParamValue(tool, key) {
    if (!tool) return undefined;
    initValues(tool);
    if (Object.prototype.hasOwnProperty.call(state.valuesByTool[tool.id], key)) {
      return state.valuesByTool[tool.id][key];
    }
    var found = (tool.params || []).filter(function (p) { return p.key === key; })[0];
    return found ? found.default : undefined;
  }

  function setParamValue(tool, key, value) {
    if (!tool) return;
    initValues(tool);
    state.valuesByTool[tool.id][key] = value;
  }

  function collectParams(tool) {
    var out = {};
    (tool.params || []).forEach(function (p) {
      var v = getParamValue(tool, p.key);
      if (p.type === "number" || p.type === "range") {
        if (v !== "" && v !== null && v !== undefined && Number.isFinite(Number(v))) v = Number(v);
      } else if (p.type === "checkbox") {
        v = !!v;
      } else if (p.type === "text" || p.type === "select") {
        v = v === null || v === undefined ? "" : String(v);
      }
      out[p.key] = v;
    });
    return out;
  }

  function validateParamValue(p, v) {
    if (!p) return "";
    var paramName = pickText(p.label || p.key, p.label_zh || "");
    if (p.type === "number" || p.type === "range") {
      var n = Number(v);
      if (v === "" || v === null || v === undefined || !Number.isFinite(n)) {
        return t(
          "Parameter \"" + paramName + "\" must be a number.",
          "参数“" + paramName + "”必须是数字。"
        );
      }
      if (p.min !== null && p.min !== undefined && n < Number(p.min)) {
        return t(
          "Parameter \"" + paramName + "\" must be at least " + p.min + ".",
          "参数“" + paramName + "”不能小于 " + p.min + "。"
        );
      }
      if (p.max !== null && p.max !== undefined && n > Number(p.max)) {
        return t(
          "Parameter \"" + paramName + "\" must be at most " + p.max + ".",
          "参数“" + paramName + "”不能大于 " + p.max + "。"
        );
      }
    }
    if (p.type === "select" && Array.isArray(p.options) && p.options.length) {
      var ok = p.options.some(function (o) { return String(o.value) === String(v); });
      if (!ok) {
        return t(
          "Parameter \"" + paramName + "\" has an unknown option: " + String(v) + ".",
          "参数“" + paramName + "”包含未知选项：" + String(v) + "。"
        );
      }
    }
    return "";
  }

  function validateParamValues(tool) {
    var params = tool.params || [];
    for (var i = 0; i < params.length; i++) {
      var p = params[i];
      var message = validateParamValue(p, getParamValue(tool, p.key));
      if (message) return message;
    }
    return "";
  }

  function focusFirstInvalidParam() {
    var field = document.querySelector(".wb-param.wb-param-is-invalid");
    if (!field) return false;
    var details = field.closest ? field.closest("details") : null;
    if (details) details.open = true;
    scrollToEl(field);
    var control = field.querySelector("input:not([type=hidden]), select, textarea");
    if (control) {
      try { control.focus({ preventScroll: true }); } catch (_) { control.focus(); }
    }
    return true;
  }

  function maxRecordsFor(tool) {
    if (tool && (tool.params || []).some(function (p) { return p.key === "max_sequences"; })) {
      var n = Number(getParamValue(tool, "max_sequences"));
      if (Number.isFinite(n) && n > 0) return n;
    }
    return 100;
  }

  function runValidation() {
    var tool = currentTool();
    var textarea = $("#fasta-input");
    var raw = textarea ? textarea.value : "";
    var protein = !!(tool && state.proteinInput && Array.isArray(tool.inputs) &&
      tool.inputs.indexOf("protein") !== -1);
    var result = parseFasta(raw, {
      protein: protein,
      maxRecords: maxRecordsFor(tool),
      minLen: tool ? (Number(getParamValue(tool, "min_len")) || 0) : 0
    });
    state.validation = result;
    return result;
  }

  /* ------------------------------------------------------------ wizard rendering */

  function toolSearchText(tool) {
    if (!tool) return "";
    return [
      tool.id, tool.name, tool.name_zh, tool.tagline, tool.tagline_zh,
      tool.category, tool.category_zh
    ].filter(Boolean).join(" ").toLowerCase();
  }

  function applyToolSearch() {
    var root = $("#wb-more-tools");
    if (!root) return;
    var raw = String(state.toolQuery || "").trim().toLowerCase();
    var tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];
    var cards = Array.prototype.slice.call(root.querySelectorAll(".wb-tool-card"));
    var visible = 0;
    cards.forEach(function (card) {
      var hay = card.dataset.search || "";
      var match = tokens.every(function (token) { return hay.indexOf(token) !== -1; });
      card.hidden = !match;
      if (match) visible += 1;
    });
    Array.prototype.forEach.call(root.querySelectorAll(".wb-tool-group"), function (group) {
      var any = Array.prototype.slice.call(group.querySelectorAll(".wb-tool-card")).some(function (card) {
        return !card.hidden;
      });
      group.hidden = !any;
    });
    var count = $("#tool-search-count");
    if (count) {
      count.textContent = raw
        ? t(visible + " / " + cards.length + " tools", visible + " / " + cards.length + " 个工具")
        : "";
    }
    var clearBtn = $("#tool-search-clear");
    if (clearBtn) clearBtn.hidden = !raw;
    var empty = $("#tool-search-empty");
    if (empty) empty.hidden = visible !== 0;
    var body = root.querySelector(".wb-more-tools-body");
    if (body) body.classList.toggle("wb-tool-search-active", !!raw);
  }

  function buildToolCard(tool) {
    var kind = tool.kind || "server";
    var radioId = "tool-radio-" + tool.id;
    var selected = tool.id === state.selectedId;
    var card = h("div", {
      class: "wb-tool-card" + (selected ? " wb-is-selected" : ""),
      dataset: { toolId: tool.id, search: toolSearchText(tool) }
    });
    var label = h("label", { class: "wb-tool-card-label", for: radioId });
    var radio = h("input", {
      type: "radio", name: "tool", id: radioId, value: tool.id,
      checked: selected
    });
    radio.addEventListener("change", function () { selectTool(tool.id); });
    label.appendChild(radio);
    var main = h("span", { class: "wb-tool-card-main" });
    var nameEl = h("span", { class: "wb-tool-card-name", text: toolDisplayName(tool) });
    if (tool.id === "end_to_end") {
      nameEl.appendChild(h("span", { class: "wb-rec-badge", text: t("Recommended first run", "新手推荐") }));
    }
    main.appendChild(nameEl);
    main.appendChild(h("span", { class: "wb-tool-card-tag", text: pickText(tool.tagline || "", tool.tagline_zh || "") }));
    label.appendChild(main);
    card.appendChild(label);
    var foot = h("div", { class: "wb-tool-card-foot" });
    var kMeta = KIND_LABELS[kind] || [kind, kind];
    foot.appendChild(h("span", { class: "wb-kind-badge wb-kind-" + kind, text: pickText(kMeta[0], kMeta[1]) }));
    var links = h("span", { class: "wb-tool-card-links" });
    if (tool.help_url) {
      links.appendChild(h("a", {
        href: tool.help_url, target: "_blank", rel: "noopener",
        text: t("Help", "说明")
      }));
    }
    if (tool.launch_url) {
      links.appendChild(h("a", {
        href: tool.launch_url, target: "_blank", rel: "noopener",
        text: t("Open page", "打开页面")
      }));
    }
    foot.appendChild(links);
    card.appendChild(foot);
    card.addEventListener("click", function (e) {
      var target = e.target;
      if (target && target.closest) {
        if (target.closest("a") || target.closest("label")) return;
      }
      if (tool.id !== state.selectedId) selectTool(tool.id);
    });
    return card;
  }

  function appendToolGroup(wrap, kind, list) {
    var labels = KIND_LABELS[kind] || [kind, kind];
    var group = h("div", { class: "wb-tool-group" });
    group.appendChild(h("p", { class: "wb-tool-group-title", text: pickText(labels[0], labels[1]) + " (" + list.length + ")" }));
    var grid = h("div", { class: "wb-tool-grid" });
    list.slice().sort(function (a, b) {
      return (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.id).localeCompare(String(b.id));
    }).forEach(function (tool) {
      grid.appendChild(buildToolCard(tool));
    });
    group.appendChild(grid);
    wrap.appendChild(group);
  }

  function renderToolList() {
    var wrap = $("#tool-list");
    if (!wrap) return;
    clear(wrap);
    var tools = (state.tools || []).slice();
    var recommended = tools.filter(function (tool) { return tool.id === "end_to_end"; });
    if (!recommended.length && tools.length) recommended = [tools[0]];
    var recIds = {};
    recommended.forEach(function (tool) { recIds[tool.id] = true; });
    var others = tools.filter(function (tool) { return !recIds[tool.id]; });

    if (recommended.length) {
      var rec = h("div", { class: "wb-tool-recommend" });
      rec.appendChild(h("p", {
        class: "wb-tool-group-title",
        text: t("Recommended first run", "推荐先试")
      }));
      var recGrid = h("div", { class: "wb-tool-grid wb-tool-grid-recommended" });
      recommended.slice().sort(function (a, b) {
        return (Number(a.order) || 0) - (Number(b.order) || 0);
      }).forEach(function (tool) { recGrid.appendChild(buildToolCard(tool)); });
      rec.appendChild(recGrid);
      wrap.appendChild(rec);
    }

    if (others.length) {
      var selectedInOthers = !!(state.selectedId && others.some(function (tool) { return tool.id === state.selectedId; }));
      var isOpen = !!state.moreToolsOpen || selectedInOthers;
      state.moreToolsOpen = isOpen;
      var details = h("details", { class: "wb-more-tools", id: "wb-more-tools" });
      details.open = isOpen;
      var summary = h("summary", { class: "wb-more-tools-summary" });
      summary.appendChild(h("span", { text: t("More tools", "更多工具") }));
      summary.appendChild(h("span", {
        class: "wb-more-tools-hint",
        text: t("Server jobs and browser-local tools", "服务器任务与浏览器本地工具") + " (" + others.length + ")"
      }));
      details.appendChild(summary);
      details.addEventListener("toggle", function () {
        state.moreToolsOpen = !!details.open;
        scheduleDraftSave();
      });
      var body = h("div", { class: "wb-more-tools-body wb-tool-groups" });
      var search = h("div", { class: "wb-tool-search" });
      var searchInput = h("input", {
        type: "search",
        id: "tool-search",
        class: "wb-tool-search-input",
        placeholder: t("Search tools by name or task…", "搜索工具名称或任务…"),
        "aria-label": t("Search more tools", "搜索更多工具"),
        autocomplete: "off",
        spellcheck: "false"
      });
      searchInput.value = state.toolQuery || "";
      var searchClear = h("button", {
        type: "button",
        id: "tool-search-clear",
        class: "wb-tool-search-clear",
        "aria-label": t("Clear search", "清除搜索"),
        title: t("Clear search", "清除搜索"),
        text: "×"
      });
      var searchCount = h("span", {
        class: "wb-tool-search-count",
        id: "tool-search-count",
        role: "status",
        "aria-live": "polite"
      });
      searchInput.addEventListener("input", function () {
        state.toolQuery = searchInput.value || "";
        details.open = true;
        state.moreToolsOpen = true;
        applyToolSearch();
        scheduleDraftSave();
      });
      searchClear.addEventListener("click", function () {
        state.toolQuery = "";
        searchInput.value = "";
        details.open = true;
        state.moreToolsOpen = true;
        applyToolSearch();
        scheduleDraftSave();
        try { searchInput.focus(); } catch (_) {}
      });
      search.appendChild(searchInput);
      search.appendChild(searchClear);
      search.appendChild(searchCount);
      body.appendChild(search);
      body.appendChild(h("p", {
        class: "wb-tool-search-empty",
        id: "tool-search-empty",
        role: "status",
        hidden: true,
        text: t(
          "No matching tools. Try a name such as TaxaBLAST, or clear the search.",
          "没有匹配的工具。可尝试 TaxaBLAST 等名称，或清除搜索。"
        )
      }));
      var groups = {};
      others.forEach(function (tool) {
        var kind = tool.kind || "server";
        if (!groups[kind]) groups[kind] = [];
        groups[kind].push(tool);
      });
      var order = KIND_ORDER.concat(Object.keys(groups).filter(function (k) { return KIND_ORDER.indexOf(k) === -1; }));
      order.forEach(function (kind) {
        var list = groups[kind];
        if (!list || !list.length) return;
        appendToolGroup(body, kind, list);
      });
      details.appendChild(body);
      wrap.appendChild(details);
    }
    applyToolSearch();
  }

  function renderToolDescription(tool) {
    var desc = $("#tool-description");
    clear(desc);
    if (!tool) {
      desc.appendChild(h("p", {
        class: "wb-muted",
        text: t(
          "Pick the recommended workflow above, or open More tools to choose a server job or a browser-local tool. Only the selected program runs when you press Submit.",
          "请在上方选择推荐工作流，或展开“更多工具”选择服务器任务或浏览器本地工具。点击提交时只会运行所选程序。"
        )
      }));
      var chooser = h("div", { class: "wb-chooser" });
      chooser.appendChild(h("p", {
        class: "wb-chooser-title",
        text: t("Not sure which to pick? Match the program to what you have:", "不知道选哪个？按手里的材料来选：")
      }));
      var picks = [
        {
          id: "end_to_end",
          labelEn: "End-to-End Workflow (recommended first run)",
          labelZh: "全流程工作流（新手推荐）",
          en: "one complete or nearly complete virus sequence → a one-pass summary",
          zh: "一条完整或近完整的病毒序列 → 一次性汇总"
        },
        {
          id: "identify",
          labelEn: "Virus-Identify",
          labelZh: "病毒鉴定（Virus-Identify）",
          en: "assembled contigs → which virus is it?",
          zh: "组装好的 contigs → 是什么病毒？"
        },
        {
          id: "consensus",
          labelEn: "Consensus Genome",
          labelZh: "共识基因组（Consensus Genome）",
          en: "reads or contigs plus a reference → build a consensus genome",
          zh: "reads 或 contigs 加参考序列 → 拼出共识基因组"
        },
        {
          id: "evolution",
          labelEn: "Virus-Evolution",
          labelZh: "病毒进化（Virus-Evolution）",
          en: "a set of strains or a CDS alignment → alignment, tree and dating",
          zh: "一批毒株序列或 CDS 比对 → 比对、建树与定年"
        }
      ];
      var pickList = h("ul", { class: "wb-chooser-list" });
      picks.forEach(function (pick) {
        var exists = (state.tools || []).some(function (x) { return x.id === pick.id; });
        if (!exists) return;
        var li = h("li");
        var pickBtn = h("button", {
          type: "button",
          class: "wb-chooser-pick",
          text: pickText(pick.labelEn, pick.labelZh)
        });
        pickBtn.addEventListener("click", function () {
          selectTool(pick.id);
          var detail = $("#tool-description");
          if (detail && typeof detail.scrollIntoView === "function") {
            try { detail.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (_) {}
          }
        });
        li.appendChild(pickBtn);
        li.appendChild(document.createTextNode(" — " + pickText(pick.en, pick.zh)));
        pickList.appendChild(li);
      });
      chooser.appendChild(pickList);
      chooser.appendChild(h("p", {
        class: "wb-hint",
        text: t(
          "Only one program runs per submission, and you can change it at any time.",
          "每次提交只运行一个程序，随时可以更换。"
        )
      }));
      desc.appendChild(chooser);
      return;
    }
    var kind = tool.kind || "server";
    var kMeta = KIND_LABELS[kind] || [kind, kind];
    desc.appendChild(h("h3", { text: toolDisplayName(tool) }));
    desc.appendChild(h("p", { text: pickText(tool.tagline || "", tool.tagline_zh || "") }));
    desc.appendChild(h("p", {}, h("span", { class: "wb-kind-badge wb-kind-" + kind, text: pickText(kMeta[0], kMeta[1]) }), " ", h("span", { class: "wb-muted", text: tool.category || "" })));
    if (tool.runtime_note) {
      desc.appendChild(h("div", { class: "wb-note" }, h("b", { text: t("Runtime: ", "运行：") }), pickText(tool.runtime_note, tool.runtime_note_zh)));
    }
    if (tool.evidence_note) {
      desc.appendChild(h("div", { class: "wb-note wb-warn" }, h("b", { text: t("Interpretation boundary: ", "解读边界：") }), pickText(tool.evidence_note, tool.evidence_note_zh)));
    }
  }

  function optionValueLabel(p, value) {
    var opts = Array.isArray(p.options) ? p.options : [];
    for (var i = 0; i < opts.length; i++) {
      if (String(opts[i].value) === String(value)) return opts[i].label || String(opts[i].value);
    }
    return String(value);
  }

  function defaultText(p) {
    var v = p.default;
    if (typeof v === "boolean") return v ? "true" : "false";
    if (v === null || v === undefined) return "—";
    if (v === "") return t("(empty)", "（空）");
    if (p.type === "select") {
      var lbl = optionValueLabel(p, v);
      return String(v) + (lbl && lbl !== String(v) ? " (" + lbl + ")" : "");
    }
    return String(v);
  }

  function metaText(p) {
    var parts = [t("Default: ", "默认：") + defaultText(p)];
    if (p.type === "number" || p.type === "range") {
      var lo = p.min !== null && p.min !== undefined ? p.min : "?";
      var hi = p.max !== null && p.max !== undefined ? p.max : "?";
      var range = t("Range: ", "范围：") + lo + "–" + hi;
      if (p.step !== null && p.step !== undefined) range += " (" + t("step ", "步长 ") + p.step + (p.unit ? ", " + p.unit : "") + ")";
      else if (p.unit) range += " " + p.unit;
      parts.push(range);
    } else if (p.type === "select") {
      var vals = (p.options || []).map(function (o) { return String(o.value); });
      parts.push(t("Options: ", "选项：") + vals.join(", "));
    } else if (p.type === "checkbox") {
      parts.push("true / false");
    }
    return parts.join(" · ");
  }

  function normalizedParamValue(p, value) {
    if (p.type === "number" || p.type === "range") {
      if (value === "" || value === null || value === undefined) return "";
      var num = Number(value);
      return Number.isFinite(num) ? num : String(value);
    }
    if (p.type === "checkbox") return !!value;
    return value === null || value === undefined ? "" : String(value);
  }

  function paramIsDefault(p, value) {
    return normalizedParamValue(p, value) === normalizedParamValue(p, p.default);
  }

  function countCustomParams(tool) {
    if (!tool) return 0;
    return (tool.params || []).filter(function (p) {
      return !paramIsDefault(p, getParamValue(tool, p.key));
    }).length;
  }

  function updateResetControl(tool) {
    var btn = $("#reset-defaults");
    if (!btn) return;
    var changed = countCustomParams(tool);
    var params = (tool && tool.params) || [];
    var basic = params.filter(function (p) { return !p.advanced; }).length;
    var advanced = params.length - basic;
    btn.disabled = !tool || changed === 0;
    btn.dataset.changedParams = String(changed);
    btn.title = !tool
      ? t("Select a program first", "请先选择程序")
      : (changed
        ? t(
          changed + " parameter(s) changed — reset to defaults",
          "已修改 " + changed + " 个参数——点击恢复默认"
        )
        : t("Using recommended defaults", "当前使用推荐默认值"));
    var status = $("#params-status");
    if (status) {
      status.textContent = params.length
        ? t(
          basic + " basic · " + advanced + " advanced" + (changed ? " · " + changed + " modified" : ""),
          basic + " 项基础 · " + advanced + " 项高级" + (changed ? " · " + changed + " 项已修改" : "")
        )
        : "";
      status.dataset.changedParams = String(changed);
    }
  }

  function buildParamField(tool, p, disabled) {
    var inputId = "param-" + p.key;
    var helpId = "help-" + p.key;
    var metaId = "meta-" + p.key;
    var errorId = "param-error-" + p.key;
    var describedBy = metaId + " " + helpId + " " + errorId;
    var field = h("div", { class: "wb-param" + (disabled ? " wb-param-is-disabled" : ""), dataset: { paramKey: p.key } });
    var head = h("div", { class: "wb-param-head" });
    var labelWrap = h("div", { class: "wb-param-label-wrap" });
    var paramLabel = pickText(p.label || p.key, p.label_zh || "");
    labelWrap.appendChild(h("label", { class: "wb-param-label", for: inputId, text: paramLabel }));
    head.appendChild(labelWrap);
    var helpBtn = h("button", {
      type: "button", class: "wb-param-help-toggle",
      "aria-expanded": "false", "aria-controls": helpId,
      "aria-label": t("Show help for ", "显示帮助：") + paramLabel,
      title: t("Show help", "显示帮助"),
      text: "ⓘ"
    });
    head.appendChild(helpBtn);
    field.appendChild(head);

    var control = h("div", { class: "wb-param-control" });
    var value = p.default;
    var inputEl = null;
    var rangeOut = null;
    var current = getParamValue(tool, p.key);
    if (current !== undefined) value = current;

    function onChange() {
      if (p.type === "checkbox") setParamValue(tool, p.key, !!inputEl.checked);
      else if (p.type === "number" || p.type === "range") {
        setParamValue(tool, p.key, inputEl.value === "" ? "" : Number(inputEl.value));
      } else {
        setParamValue(tool, p.key, inputEl.value);
      }
      if (rangeOut) rangeOut.textContent = String(inputEl.value) + (p.unit === "%" ? "%" : "");
      syncRecommended();
      syncParamValidity();
      if (state.selectedId === tool.id) {
        var submitErr = $("#submit-error");
        if (submitErr && !submitErr.hidden) clearSubmitMessages();
        if (p.key === "max_sequences" || p.key === "min_len") {
          runValidation();
          renderStats(state.validation);
          renderInputStatus(state.validation);
          updateClearControl();
        }
        updateResetControl(tool);
        updateSubmitSummary(tool);
        updateSubmitButton();
        updateGuideNext();
        scheduleDraftSave();
      }
    }

    if (p.type === "number") {
      inputEl = h("input", {
        type: "number", id: inputId, name: p.key, value: value,
        min: p.min !== null && p.min !== undefined ? p.min : null,
        max: p.max !== null && p.max !== undefined ? p.max : null,
        step: p.step !== null && p.step !== undefined ? p.step : "any",
        "aria-describedby": describedBy,
        disabled: !!disabled
      });
      inputEl.addEventListener("input", onChange);
      inputEl.addEventListener("change", onChange);
      control.appendChild(inputEl);
      if (p.unit) control.appendChild(h("span", { class: "wb-param-unit", text: p.unit }));
    } else if (p.type === "range") {
      inputEl = h("input", {
        type: "range", id: inputId, name: p.key, value: value,
        min: p.min, max: p.max, step: p.step !== null && p.step !== undefined ? p.step : 1,
        "aria-describedby": describedBy,
        disabled: !!disabled
      });
      rangeOut = h("output", {
        class: "wb-param-range-out", for: inputId,
        text: String(value) + (p.unit === "%" ? "%" : "")
      });
      inputEl.addEventListener("input", onChange);
      inputEl.addEventListener("change", onChange);
      control.appendChild(inputEl);
      control.appendChild(rangeOut);
      if (p.unit) control.appendChild(h("span", { class: "wb-param-unit", text: p.unit }));
    } else if (p.type === "select") {
      inputEl = h("select", {
        id: inputId, name: p.key, "aria-describedby": describedBy,
        disabled: !!disabled
      });
      (p.options || []).forEach(function (o) {
        var opt = h("option", { value: o.value, text: o.label || String(o.value) });
        if (String(o.value) === String(value)) opt.selected = true;
        inputEl.appendChild(opt);
      });
      inputEl.addEventListener("change", onChange);
      control.appendChild(inputEl);
    } else if (p.type === "checkbox") {
      inputEl = h("input", {
        type: "checkbox", id: inputId, name: p.key,
        checked: !!value, "aria-describedby": describedBy,
        disabled: !!disabled
      });
      inputEl.addEventListener("change", onChange);
      control.appendChild(inputEl);
      control.appendChild(h("span", { class: "wb-param-unit", text: t("Enable", "启用") }));
    } else {
      inputEl = h("input", {
        type: "text", id: inputId, name: p.key, value: value === null || value === undefined ? "" : value,
        "aria-describedby": describedBy,
        disabled: !!disabled,
        placeholder: p.key === "title" ? t("Optional title", "可选标题") : ""
      });
      inputEl.addEventListener("input", onChange);
      inputEl.addEventListener("change", onChange);
      control.appendChild(inputEl);
    }
    field.appendChild(control);
    var meta = h("div", { class: "wb-param-meta", id: metaId });
    meta.appendChild(h("span", { class: "wb-param-meta-text", text: metaText(p) }));
    var recommendedBadge = h("span", { class: "wb-param-badge" });
    var resetOneBtn = h("button", {
      type: "button",
      class: "wb-param-reset",
      text: t("Restore recommended", "恢复推荐"),
      "aria-label": t("Restore recommended value for ", "恢复推荐值：") + paramLabel,
      title: t("Restore recommended value", "恢复推荐值")
    });
    resetOneBtn.addEventListener("click", function () {
      if (disabled) return;
      if (p.type === "checkbox") inputEl.checked = !!p.default;
      else inputEl.value = p.default === null || p.default === undefined ? "" : p.default;
      onChange();
      try { inputEl.focus(); } catch (_) {}
    });
    meta.appendChild(recommendedBadge);
    meta.appendChild(resetOneBtn);
    field.appendChild(meta);
    var errorEl = h("p", {
      class: "wb-param-error",
      id: errorId,
      role: "alert",
      hidden: true
    });
    field.appendChild(errorEl);

    function syncRecommended() {
      var isDefault = paramIsDefault(p, getParamValue(tool, p.key));
      recommendedBadge.textContent = isDefault ? t("Recommended", "推荐") : t("Custom", "已修改");
      recommendedBadge.classList.toggle("wb-param-badge-custom", !isDefault);
      resetOneBtn.hidden = isDefault || !!disabled;
      field.classList.toggle("wb-param-is-custom", !isDefault);
      field.dataset.paramState = isDefault ? "recommended" : "custom";
    }
    function syncParamValidity() {
      var message = disabled ? "" : validateParamValue(p, getParamValue(tool, p.key));
      errorEl.textContent = message;
      errorEl.hidden = !message;
      field.classList.toggle("wb-param-is-invalid", !!message);
      if (inputEl) {
        if (message) {
          inputEl.setAttribute("aria-invalid", "true");
          inputEl.setAttribute("aria-errormessage", errorId);
        } else {
          inputEl.removeAttribute("aria-invalid");
          inputEl.removeAttribute("aria-errormessage");
        }
      }
    }
    syncRecommended();
    syncParamValidity();

    var helpBox = h("div", { class: "wb-param-help", id: helpId, hidden: true });
    helpBox.appendChild(h("span", { text: pickText(p.help || "", p.help_zh || "") }));
    field.appendChild(helpBox);
    helpBtn.addEventListener("click", function () {
      var expanded = helpBtn.getAttribute("aria-expanded") === "true";
      helpBtn.setAttribute("aria-expanded", expanded ? "false" : "true");
      helpBox.hidden = expanded;
    });
    return field;
  }

  function renderParams(tool) {
    var container = $("#params-container");
    clear(container);
    var note = $("#launch-note");
    clear(note);
    updateResetControl(tool);
    if (!tool) {
      container.appendChild(h("div", {
        class: "wb-param",
        text: t(
          "Select a program in Step 2 to see its parameters.",
          "请在步骤 2 选择程序后查看参数。"
        )
      }));
      return;
    }
    var submit = tool.submit || {};
    var isLaunch = submit.mode === "launch";
    if (isLaunch) {
      note.hidden = false;
      note.appendChild(h("strong", { text: t("This tool opens its own page; parameters are set there.", "此工具会打开自身页面；参数在该页面设置。") }));
      note.appendChild(document.createTextNode(" " + (submit.note || t(
        "No unified programmatic job endpoint is confirmed; FASTA is handed off locally (with best-effort clipboard copy) and the tool page opens in a new tab.",
        "未确认统一的程序化任务端点；将通过本地交接（并尽力复制到剪贴板）传递 FASTA，并在新标签页打开工具页。"
      ))));
      if ((tool.params || []).length) {
        note.appendChild(document.createTextNode(" " + t(
          "The controls below are documented for reference only and are not transmitted; change them on the tool page after it opens.",
          "下列控件仅作文档参考，不会被传递；请在工具打开后于该页面修改。"
        )));
      }
    } else {
      note.hidden = true;
    }
    var params = tool.params || [];
    if (!params.length) {
      container.appendChild(h("div", { class: "wb-param", text: t(
        "This tool has no tunable job parameters in its current interface.",
        "该工具当前界面没有可调任务参数。"
      ) }));
      return;
    }
    var disabled = isLaunch;
    var normal = params.filter(function (p) { return !p.advanced; });
    var advanced = params.filter(function (p) { return !!p.advanced; });
    if (normal.length) {
      var basicGroup = h("section", { class: "wb-param-group wb-param-group-basic", dataset: { paramGroup: "basic" } });
      var basicHead = h("div", { class: "wb-param-group-head" });
      var basicTitle = h("div", { class: "wb-param-group-title-wrap" });
      basicTitle.appendChild(h("h3", {
        class: "wb-param-group-title",
        text: t("Basic parameters", "基础参数") + " (" + normal.length + ")"
      }));
      basicTitle.appendChild(h("p", {
        class: "wb-param-group-hint",
        text: t(
          "Start here — the recommended defaults suit most queries.",
          "从这里开始——推荐默认值适用于大多数查询。"
        )
      }));
      basicHead.appendChild(basicTitle);
      basicHead.appendChild(h("span", {
        class: "wb-param-group-badge",
        text: t("Recommended defaults", "推荐默认值")
      }));
      basicGroup.appendChild(basicHead);
      var grid = h("div", { class: "wb-params" });
      normal.forEach(function (p) { grid.appendChild(buildParamField(tool, p, disabled)); });
      basicGroup.appendChild(grid);
      container.appendChild(basicGroup);
    }
    if (advanced.length) {
      var details = h("details", { class: "wb-advanced" });
      var advancedSummary = h("summary", { class: "wb-param-advanced-summary" });
      advancedSummary.appendChild(h("span", {
        text: t("Advanced parameters", "高级参数") + " (" + advanced.length + ")"
      }));
      advancedSummary.appendChild(h("span", {
        class: "wb-param-advanced-hint",
        text: t("Optional — keep defaults unless needed", "可选——无特殊需要请保留默认值")
      }));
      details.appendChild(advancedSummary);
      details.appendChild(h("p", {
        class: "wb-advanced-caution",
        text: t(
          "Caution: change these only when you understand how they affect classification, runtime or interpretation. Defaults are suitable for most plant-virus queries.",
          "注意：仅在理解这些参数如何影响分类、运行时间或解读时修改。默认值适用于大多数植物病毒查询。"
        )
      }));
      var agrid = h("div", { class: "wb-params" });
      advanced.forEach(function (p) { agrid.appendChild(buildParamField(tool, p, disabled)); });
      details.appendChild(agrid);
      container.appendChild(details);
    }
  }

  function updateProteinToggle(tool) {
    var wrap = $("#protein-toggle-wrap");
    if (!wrap) return;
    var accepts = !!(tool && Array.isArray(tool.inputs) && tool.inputs.indexOf("protein") !== -1);
    wrap.hidden = !accepts;
    var cb = $("#protein-toggle");
    if (!accepts) {
      state.proteinInput = false;
      if (cb) cb.checked = false;
    } else if (cb) {
      cb.checked = !!state.proteinInput;
    }
  }

  function renderStats(result) {
    var box = $("#sequence-stats");
    if (!box) return;
    clear(box);
    result = result || state.validation;
    var records = (result && result.records) || [];
    var total = 0;
    var maxLen = 0;
    var minLen = records.length ? Infinity : 0;
    records.forEach(function (r) {
      var len = r && r.seq ? r.seq.length : 0;
      total += len;
      if (len > maxLen) maxLen = len;
      if (len < minLen) minLen = len;
    });
    box.appendChild(h("span", { class: "wb-stat-chip" }, h("b", { text: t("Records: ", "记录数：") }), String(records.length)));
    box.appendChild(h("span", { class: "wb-stat-chip" }, h("b", { text: t("Total nt: ", "总 nt：") }), total.toLocaleString()));
    if (records.length) {
      box.appendChild(h("span", { class: "wb-stat-chip" }, h("b", { text: t("Length: ", "长度：") }), (minLen === maxLen ? String(minLen) : (minLen + "–" + maxLen)) + " nt"));
    }
  }

  function renderInputStatus(result) {
    var box = $("#input-status");
    if (!box) return;
    result = result || state.validation;
    box.classList.remove("wb-is-error", "wb-is-warn", "wb-is-ok");
    var ta = $("#fasta-input");
    if (!result) {
      box.textContent = "";
      if (ta) ta.removeAttribute("aria-invalid");
      return;
    }
    var invalid = (result.empty && !!state.touched) || (!result.empty && !result.ok);
    if (ta) {
      if (invalid) ta.setAttribute("aria-invalid", "true");
      else ta.removeAttribute("aria-invalid");
    }
    if (result.empty) {
      if (state.touched) {
        box.textContent = result.error || t("Paste or upload a FASTA sequence first.", "请先粘贴或上传 FASTA 序列。");
        box.classList.add("wb-is-error");
      } else {
        box.textContent = t("No FASTA input yet.", "尚未输入 FASTA。");
      }
      return;
    }
    if (!result.ok) {
      box.textContent = result.error || t("FASTA validation failed.", "FASTA 校验失败。");
      box.classList.add("wb-is-error");
      return;
    }
    if (result.warnings && result.warnings.length) {
      box.textContent = result.warnings.join(" ");
      box.classList.add("wb-is-warn");
      return;
    }
    box.textContent = t(
      "FASTA OK · " + result.records.length + " record(s), " + result.totalNt + " nt.",
      "FASTA 校验通过 · " + result.records.length + " 条记录，" + result.totalNt + " nt。"
    );
    box.classList.add("wb-is-ok");
  }

  function updateSubmitSummary(tool) {
    var box = $("#submit-summary");
    if (!box) return;
    clear(box);
    box.classList.remove("wb-confirm-is-ready", "wb-confirm-is-warn", "wb-confirm-is-error");
    if (!tool) {
      box.classList.add("wb-confirm-is-warn");
      var emptyHead = h("div", { class: "wb-confirm-head" });
      var emptyTitle = h("div");
      emptyTitle.appendChild(h("div", { class: "wb-confirm-eyebrow", text: t("FINAL CHECK", "提交前确认") }));
      emptyTitle.appendChild(h("strong", {
        class: "wb-confirm-title",
        text: t("Complete steps 1–2 first", "请先完成前两步")
      }));
      emptyHead.appendChild(emptyTitle);
      emptyHead.appendChild(h("span", {
        class: "wb-confirm-status",
        text: t("Waiting", "等待选择")
      }));
      box.appendChild(emptyHead);
      box.appendChild(h("div", {
        class: "wb-summary-note",
        text: t(
          "Add FASTA input in Step 1 and select a program in Step 2 to preview the run.",
          "请在步骤 1 输入 FASTA，并在步骤 2 选择程序后查看运行确认信息。"
        )
      }));
      return;
    }
    var result = state.validation || { records: [] };
    var records = (result.records || []).length;
    var total = (result.records || []).reduce(function (a, r) { return a + (r && r.seq ? r.seq.length : 0); }, 0);
    var submit = tool.submit || {};
    var isLaunch = submit.mode === "launch";
    var modeLabel = submit.mode === "launch"
      ? t("Browser-local / launch page", "浏览器本地 / 启动页面")
      : (tool.kind === "workflow" ? t("Server workflow job", "服务器工作流任务") : t("Server job", "服务器任务"));
    var name = isZh() && tool.name_zh ? tool.name_zh : (tool.name || tool.id);
    var isEmpty = !!(state.validation && state.validation.empty);
    var isValid = !!(state.validation && state.validation.ok);
    var paramError = isLaunch ? "" : validateParamValues(tool);
    var tone = isLaunch
      ? (isEmpty ? "wb-confirm-is-warn" : "wb-confirm-is-ready")
      : (isEmpty ? "wb-confirm-is-warn" : (isValid && !paramError ? "wb-confirm-is-ready" : "wb-confirm-is-error"));
    box.classList.add(tone);
    var statusText;
    if (isLaunch) {
      statusText = isEmpty ? t("Opens without FASTA", "将直接打开工具页") : t("Ready to open", "可打开工具");
    } else if (isEmpty) {
      statusText = t("Waiting for input", "等待输入");
    } else if (paramError) {
      statusText = t("Check parameters", "请检查参数");
    } else if (isValid) {
      statusText = t("Ready to submit", "可以提交");
    } else {
      statusText = t("Check input", "请检查输入");
    }
    var head = h("div", { class: "wb-confirm-head" });
    var titleWrap = h("div");
    titleWrap.appendChild(h("div", { class: "wb-confirm-eyebrow", text: t("FINAL CHECK", "提交前确认") }));
    titleWrap.appendChild(h("strong", {
      class: "wb-confirm-title",
      text: isLaunch ? t("Ready to open the tool", "即将打开工具") : t("Ready to run", "即将运行")
    }));
    head.appendChild(titleWrap);
    head.appendChild(h("span", { class: "wb-confirm-status", text: statusText }));
    box.appendChild(head);
    var line = h("div", { class: "wb-summary-line" });
    function addSummaryItem(label, value) {
      var item = h("div", { class: "wb-summary-item" });
      item.appendChild(h("span", { class: "wb-summary-label", text: label }));
      item.appendChild(h("strong", { class: "wb-summary-value", text: value }));
      line.appendChild(item);
    }
    addSummaryItem(t("Program", "程序"), name);
    addSummaryItem(t("Sequences", "序列数"), String(records));
    addSummaryItem(t("Total length", "总长度"), total.toLocaleString() + " nt");
    addSummaryItem(t("Run mode", "运行方式"), modeLabel);
    box.appendChild(line);
    var noteText;
    if (submit.mode === "launch") {
      noteText = t(
        "Opening hands off your FASTA to the tool page (local handoff plus best-effort clipboard) and opens it in a new tab; no server job is created.",
        "打开时会通过本地交接（并尽力复制到剪贴板）把 FASTA 传给工具页并在新标签页打开；不会创建服务器任务。"
      );
    } else if (!state.validation.empty && paramError) {
      noteText = t("Fix the invalid parameter values in Step 3 before submitting.", "提交前请先修正第 3 步的参数错误。");
    } else if (!state.validation.empty && !state.validation.ok) {
      noteText = t("Fix the FASTA validation error above before submitting.", "提交前请先修正上面的 FASTA 校验错误。");
    } else if (!state.validation.empty && state.validation.ok) {
      noteText = t("Input is valid and will be sent when you submit.", "输入有效，提交时会发送。");
    } else {
      noteText = t("Paste or upload FASTA input in Step 1 to submit a job.", "请在步骤 1 粘贴或上传 FASTA 输入后再提交任务。");
    }
    box.appendChild(h("div", { class: "wb-summary-note", text: noteText }));
  }

  function submitButtonLabels(tool) {
    if (!tool) {
      return {
        label: t("Select a program", "选择分析程序"),
        hint: t("Choose one program in Step 2 first.", "请先在步骤 2 选择一个程序。")
      };
    }
    var submit = tool.submit || {};
    if (submit.mode === "launch") {
      return {
        label: t("Open tool (input copied)", "打开工具（已复制输入）"),
        hint: t("Opens the tool page in a new tab.", "将在新标签页打开工具页面。")
      };
    }
    return {
      label: t("Submit job", "提交任务"),
      hint: t("A server job will be created; you will be taken to its result page.", "将创建服务器任务，并跳转到结果页面。")
    };
  }

  function updateSubmitButton() {
    var btn = $("#submit-btn");
    var spinner = $("#submit-spinner");
    var label = $("#submit-label");
    var hint = $("#submit-hint");
    if (!btn || !label) return;
    var tool = currentTool();
    var labels = submitButtonLabels(tool);
    label.textContent = state.loading ? t("Submitting…", "提交中…") : labels.label;
    var isLaunch = !!(tool && tool.submit && tool.submit.mode === "launch");
    var paramError = tool && !isLaunch ? validateParamValues(tool) : "";
    if (hint) {
      hint.textContent = paramError
        ? t(
          "Fix the invalid parameter in Step 3 before submitting.",
          "提交前请先修正第 3 步的参数错误。"
        )
        : labels.hint;
    }
    if (spinner) spinner.hidden = !state.loading;
    btn.disabled = !!state.loading || !state.schema || !tool;
  }

  function clearSubmitMessages() {
    var status = $("#submit-status");
    var err = $("#submit-error");
    if (status) { status.textContent = ""; status.classList.remove("wb-is-error", "wb-is-ok"); }
    hideBox(err);
  }

  function showSubmitStatus(message, ok) {
    var status = $("#submit-status");
    if (!status) return;
    status.textContent = message || "";
    status.classList.remove("wb-is-error", "wb-is-ok");
    if (message && ok) status.classList.add("wb-is-ok");
  }

  function showSubmitError(message) {
    var err = $("#submit-error");
    showErrorBox(err, message, "", "");
  }

  function updateClearControl() {
    var btn = $("#clear-input");
    var ta = $("#fasta-input");
    if (btn) btn.disabled = !(ta && ta.value.length > 0);
  }

  function validateAndUpdate() {
    var tool = currentTool();
    var result = runValidation();
    updateClearControl();
    renderStats(result);
    renderInputStatus(result);
    updateSubmitSummary(tool);
    updateSubmitButton();
    updateGuideNext();
    return result;
  }

  function selectTool(id, initial) {
    var tool = null;
    for (var i = 0; i < state.tools.length; i++) {
      if (state.tools[i].id === id) { tool = state.tools[i]; break; }
    }
    if (!tool) tool = state.tools[0];
    if (!tool) return;
    state.selectedId = tool.id;
    initValues(tool);
    if (tool.id !== "end_to_end") {
      state.moreToolsOpen = true;
      var more = $("#wb-more-tools");
      if (more) more.open = true;
      if (state.toolQuery) {
        var selectedCard = document.querySelector('.wb-tool-card[data-tool-id="' + tool.id + '"]');
        if (!selectedCard || selectedCard.hidden) {
          state.toolQuery = "";
          var searchInput = $("#tool-search");
          if (searchInput) searchInput.value = "";
          applyToolSearch();
        }
      }
    }
    $$(".wb-tool-card").forEach(function (card) {
      var on = card.dataset.toolId === tool.id;
      card.classList.toggle("wb-is-selected", on);
      var radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = on;
    });
    renderToolDescription(tool);
    renderParams(tool);
    updateProteinToggle(tool);
    if (!initial) clearSubmitMessages();
    validateAndUpdate();
    scheduleDraftSave();
  }

  function resetDefaults() {
    var tool = currentTool();
    if (!tool) return;
    var obj = {};
    (tool.params || []).forEach(function (p) { obj[p.key] = p.default; });
    state.valuesByTool[tool.id] = obj;
    renderParams(tool);
    clearSubmitMessages();
    validateAndUpdate();
    scheduleDraftSave();
  }

  function setFasta(text, sourceLabel) {
    var ta = $("#fasta-input");
    if (!ta) return;
    hideUndoClear();
    ta.value = String(text || "");
    state.touched = true;
    if (sourceLabel) {
      var info = $("#file-info");
      if (info) info.textContent = sourceLabel;
    }
    clearSubmitMessages();
    validateAndUpdate();
    scheduleDraftSave();
  }

  /* ------------------------------------------------------------ input actions */

  async function loadExample() {
    var btn = $("#load-example");
    var info = $("#file-info");
    if (btn) btn.disabled = true;
    if (info) info.textContent = t("Loading example…", "正在载入示例…");
    try {
      var res = await fetch(EXAMPLE_URL, { cache: "no-cache" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      var text = await res.text();
      if (!text.trim() || text.indexOf(">") === -1) throw new Error("invalid example FASTA");
      setFasta(text, t("Loaded example: ", "已载入示例：") + EXAMPLE_URL + " (" + formatBytes(new Blob([text]).size) + ")");
    } catch (err) {
      setFasta(FALLBACK_FASTA, t(
        "Example file unavailable; loaded an inline minimal FASTA fallback.",
        "示例文件不可用；已载入内联最小 FASTA 备用序列。"
      ));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function loadPlatformAccession(acc) {
    var input = $("#platform-accession");
    var btn = $("#load-accession");
    var info = $("#file-info");
    var value = String(acc || (input && input.value) || "").trim();
    if (!value) {
      showSubmitError(t("Enter a platform sequence accession first.", "请先输入平台序列登录号。"));
      return;
    }
    if (btn) btn.disabled = true;
    if (info) info.textContent = t("Loading platform record…", "正在载入平台记录…");
    try {
      var url = "/api/v1/reference/sequence/" + encodeURIComponent(value) +
        "?format=fasta&source=auto";
      var res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        var detail = "HTTP " + res.status;
        try {
          var j = await res.json();
          if (j && j.error && j.error.message) detail = j.error.message;
        } catch (_) {}
        throw new Error(detail);
      }
      var text = await res.text();
      if (!text.trim() || text.trim().charAt(0) !== ">") {
        throw new Error(t("response is not FASTA", "响应不是 FASTA"));
      }
      if (input) input.value = value;
      setFasta(text, t("Loaded platform record: ", "已载入平台记录：") + value +
        " (" + formatBytes(new Blob([text]).size) + ")");
    } catch (err) {
      if (info) info.textContent = "";
      showSubmitError(t("Could not load platform record ", "无法载入平台记录 ") + value + ": " +
        ((err && err.message) || String(err)));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function hideUndoClear() {
    var box = $("#input-undo");
    if (box) box.hidden = true;
    state.undoClear = null;
  }

  function showUndoClear() {
    var box = $("#input-undo");
    var text = $("#input-undo-text");
    if (!box) return;
    if (text) text.textContent = t("Input cleared.", "已清空输入。");
    box.hidden = false;
  }

  function undoClearInput() {
    var snapshot = state.undoClear;
    if (!snapshot) return;
    hideUndoClear();
    var ta = $("#fasta-input");
    var info = $("#file-info");
    if (ta) ta.value = snapshot.value || "";
    if (info) info.textContent = snapshot.fileInfo || "";
    state.touched = true;
    clearSubmitMessages();
    validateAndUpdate();
    scheduleDraftSave();
    if (ta) ta.focus();
  }

  function clearInput() {
    var ta = $("#fasta-input");
    var file = $("#fasta-file");
    var info = $("#file-info");
    var previous = ta ? ta.value : "";
    if (previous && previous.trim()) {
      state.undoClear = {
        value: previous,
        fileInfo: info ? info.textContent : ""
      };
      showUndoClear();
    } else {
      hideUndoClear();
    }
    if (ta) ta.value = "";
    if (file) file.value = "";
    if (info) info.textContent = "";
    state.touched = false;
    clearSubmitMessages();
    validateAndUpdate();
    scheduleDraftSave();
    if (ta) ta.focus();
  }

  function loadFastaFile(file) {
    var input = $("#fasta-file");
    var info = $("#file-info");
    if (!file) return;
    hideUndoClear();
    if (info) info.textContent = t("Selected file: ", "已选文件：") + file.name + " (" + formatBytes(file.size) + ")";
    if (file.size > MAX_BYTES) {
      var msg = t(
        "File is too large (" + formatBytes(file.size) + "; 2 MB maximum). Choose a smaller FASTA file.",
        "文件过大（" + formatBytes(file.size) + "；上限 2 MB）。请选择更小的 FASTA 文件。"
      );
      state.touched = true;
      state.validation = { ok: false, empty: false, error: msg, records: [], totalNt: 0, warnings: [] };
      renderStats(state.validation);
      renderInputStatus(state.validation);
      updateSubmitSummary(currentTool());
      updateClearControl();
      if (info) info.textContent = t("Rejected file: ", "已拒绝文件：") + file.name + " (" + formatBytes(file.size) + ")";
      if (input) input.value = "";
      return;
    }
    if (typeof FileReader === "undefined") {
      showSubmitError(t("This browser cannot read local files as text.", "此浏览器无法以文本方式读取本地文件。"));
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      setFasta(String(reader.result || ""), t("Loaded file: ", "已载入文件：") + file.name + " (" + formatBytes(file.size) + ")");
    };
    reader.onerror = function () {
      showSubmitError(t("Could not read the selected file.", "无法读取所选文件。"));
    };
    reader.readAsText(file);
  }

  function handleFileChange() {
    var input = $("#fasta-file");
    var file = input && input.files && input.files[0];
    if (file) loadFastaFile(file);
  }

  /* ------------------------------------------------------------ submit */

  function resolveToken(token, tool, fastaText) {
    if (typeof token !== "string") return token;
    if (token === "$fasta") return fastaText;
    if (token === "$params") return collectParams(tool);
    if (token === "$title") {
      var title = getParamValue(tool, "title");
      return title === undefined || title === null ? "" : String(title);
    }
    if (token.indexOf("$param.") === 0) {
      return getParamValue(tool, token.slice("$param.".length));
    }
    return token;
  }

  async function submitServerJob(tool, fastaText) {
    var submit = tool.submit || {};
    var endpoint = submit.endpoint;
    if (!endpoint) throw new Error(t("No submit endpoint is configured for this tool.", "该工具未配置提交端点。"));
    var method = submit.method || "POST";
    var headers = {};
    var body;
    if (submit.mode === "multipart") {
      var form = new FormData();
      var fileField = submit.file_field || "files";
      var fileName = submit.file_name || "query.fasta";
      form.append(fileField, new Blob([fastaText], { type: "text/plain" }), fileName);
      var fields = submit.fields || {};
      Object.keys(fields).forEach(function (field) {
        var val = resolveToken(fields[field], tool, fastaText);
        if (val !== undefined && val !== null) form.append(field, String(val));
      });
      body = form;
    } else {
      headers["Content-Type"] = submit.content_type || "application/json";
      var template = submit.body || { fasta: "$fasta", params: "$params", title: "$title" };
      var payload = {};
      Object.keys(template).forEach(function (key) {
        payload[key] = resolveToken(template[key], tool, fastaText);
      });
      body = JSON.stringify(payload);
    }
    var res = await fetch(endpoint, { method: method, headers: headers, body: body });
    var raw = await res.text();
    var data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch (_) {}
    if (!res.ok) {
      var message = data && (data.error || data.message) ? (data.error || data.message) : (raw ? raw.slice(0, 300) : ("HTTP " + res.status));
      throw new Error(message || ("HTTP " + res.status));
    }
    if (!data) throw new Error(t("Empty response from the submit endpoint.", "提交端点返回空响应。"));
    return data;
  }

  function storeFastaHandoff(tool, url, text) {
    try {
      if (!text || !text.trim()) return false;
      var toolId = String((tool && tool.id) || "").toLowerCase();
      var supported = { sdt: true, phylo: true, consensus: true, walrus: true };
      if (!supported[toolId]) return false;
      var target = "";
      try {
        target = new URL(url, window.location.href).pathname.replace(/\/index\.html$/i, "").replace(/\/+$/, "");
      } catch (_) { target = ""; }
      if (!target) return false;
      if (window.PVDB_handoff && typeof window.PVDB_handoff.stageTool === "function") {
        return !!window.PVDB_handoff.stageTool({
          source: "analysis_workbench",
          tool: toolId,
          target: target,
          fasta: String(text)
        });
      }
      localStorage.setItem("pvdb_tool_handoff_v1", JSON.stringify({
        v: 1,
        source: "analysis_workbench",
        tool: toolId,
        target: target,
        fasta: String(text),
        ts: Date.now()
      }));
      return true;
    } catch (_) { return false; }
  }

  function handoffSourceLabel(rec) {
    var source = String((rec && (rec.source || rec.tool)) || "").toLowerCase();
    if (source.indexOf("virus_assembly") === 0) return t("Virus Assembly", "病毒组装");
    if (source.indexOf("virus_extract") === 0) return t("Virus-Extract", "病毒序列提取");
    if (source.indexOf("phylo_marker") === 0) return t("Marker-Gene Phylogeny", "Marker 基因系统发育");
    if (source.indexOf("consensus") === 0) return t("Consensus Genome", "共识基因组");
    if (source.indexOf("phylo") === 0) return t("Phylogeny & Synteny", "系统发育与同线性");
    if (source.indexOf("sdt") === 0) return t("Sequence Demarcation (SDT)", "序列分界（SDT）");
    if (source.indexOf("walrus") === 0) return t("Virus-Genetics (WALRUS)", "病毒遗传学（WALRUS）");
    if (source.indexOf("evolution") === 0) return t("Virus-Evolution", "病毒进化");
    if (source.indexOf("analysis_workbench") === 0) return t("Analysis Workbench", "分析工作台");
    return String((rec && (rec.source || rec.tool)) || t("another tool", "其他工具"));
  }

  function consumeFastaHandoff() {
    var key = "pvdb_analyze_handoff_v1";
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var rec = JSON.parse(raw);
      var age = Date.now() - Number(rec && rec.ts || 0);
      var target = String(rec && rec.target || "").replace(/index\.html$/, "");
      if (!rec || rec.v !== 1 || !rec.fasta || age < 0 || age > 15 * 60 * 1000 ||
          (target && target !== "/analyze/" && target !== "/analyze")) return null;
      localStorage.removeItem(key);
      return rec;
    } catch (_) {
      return null;
    }
  }

  function applyFastaHandoff(rec) {
    if (!rec || !rec.fasta) return false;
    setFasta(String(rec.fasta), t("Loaded handoff from ", "已接收来自 ") + handoffSourceLabel(rec));
    return true;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      ta.style.left = "-1000px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      if (ta.setSelectionRange) ta.setSelectionRange(0, text.length);
      var ok = false;
      try { ok = !!(document.execCommand && document.execCommand("copy")); } catch (_) { ok = false; }
      document.body.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  function submitWorkbenchForm() {
    if (state.loading || state.draftDisabled || isResultMode()) return;
    var form = $("#wizard");
    var btn = $("#submit-btn");
    if (!form || !btn || btn.disabled) return;
    if (typeof form.requestSubmit === "function") {
      try { form.requestSubmit(btn); return; } catch (_) {}
    }
    if (typeof form.dispatchEvent === "function") {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
  }

  async function onSubmit(event) {
    if (event) event.preventDefault();
    if (state.loading || state.draftDisabled) return;
    var tool = currentTool();
    if (!state.schema) return;
    clearSubmitMessages();
    if (!tool) {
      showSubmitError(t(
        "Select a program in Step 2 before submitting.",
        "提交前请先在步骤 2 选择一个程序。"
      ));
      return;
    }
    var ta = $("#fasta-input");
    var fastaText = ta ? ta.value : "";
    var submit = tool.submit || {};

    if (submit.mode === "launch") {
      var launchUrl = submit.launch_url || tool.launch_url;
      var absLaunchUrl = launchUrl;
      try { absLaunchUrl = new URL(launchUrl, window.location.href).href; } catch (_) {}
      // Open the tab synchronously in the click stack, before any await, so
      // popup blockers allow it; sever opener to avoid reverse tabnabbing.
      var win = null;
      try { win = window.open("about:blank", "_blank"); } catch (_) { win = null; }
      if (win) {
        try { win.opener = null; } catch (_) {}
      }
      var copied = false;
      var handedOff = false;
      if (fastaText && fastaText.trim()) {
        handedOff = storeFastaHandoff(tool, absLaunchUrl, fastaText);
        copied = await copyText(fastaText);
      }
      if (win && !win.closed) {
        try { win.location.href = absLaunchUrl; } catch (_) {}
        try { win.opener = null; } catch (_) {}
        if (typeof win.focus === "function") {
          try { win.focus(); } catch (_) {}
        }
      } else {
        win = null;
      }
      if (!win) {
        showSubmitStatus("", false);
        showSubmitError(t(
          "The popup was blocked. Allow popups for this page or open the tool page directly: ",
          "弹窗被拦截。请允许本页弹窗，或直接打开工具页面："
        ) + " " + launchUrl);
      } else if (handedOff) {
        showSubmitStatus(
          copied
            ? t("FASTA handed off for automatic prefill; a clipboard copy is also available.", "FASTA 已交接并将在目标页自动预填；同时已复制到剪贴板。")
            : t("FASTA handed off for automatic prefill in the target tool page.", "FASTA 已交接，将在目标工具页自动预填。"),
          true
        );
      } else if (copied) {
        showSubmitStatus(
          t("FASTA copied to clipboard; tool page opened in a new tab (this page does not support automatic prefill).", "FASTA 已复制到剪贴板；工具页已在新标签页打开（此页面不支持自动预填）。"),
          true
        );
      } else {
        showSubmitStatus(
          t("Tool page opened in a new tab. No FASTA was handed off (input empty or local storage unavailable).", "工具页已在新标签页打开。未交接 FASTA（输入为空或本地存储不可用）。"),
          false
        );
      }
      return;
    }

    state.touched = true;
    var result = runValidation();
    renderStats(result);
    renderInputStatus(result);
    updateSubmitSummary(tool);
    if (!result.ok) {
      showSubmitError(result.error || t("FASTA validation failed.", "FASTA 校验失败。"));
      if (ta) ta.focus();
      return;
    }
    var paramError = validateParamValues(tool);
    if (paramError) {
      showSubmitError(paramError);
      focusFirstInvalidParam();
      return;
    }

    state.loading = true;
    updateSubmitButton();
    showSubmitStatus(t("Submitting job…", "正在提交任务…"), false);
    try {
      var data = await submitServerJob(tool, fastaText);
      var idPath = submit.response_id_path || "job_id";
      var jobId = getPath(data, idPath);
      if (!jobId && data && data.job && data.job.id) jobId = data.job.id;
      if (!jobId) throw new Error(t("Response did not include a job id.", "响应中缺少任务 ID。"));
      var page = submit.result_page || "/task-center/?jobID={job_id}";
      var pageUrl = page.replace("{job_id}", encodeURIComponent(String(jobId)));
      var service = tool.id === "taxablast" ? "taxablast" : (tool.id === "evolution" ? "evolution" : "analyze");
      var taskTitle = (tool.name || tool.id || service) + " · " + String(jobId).slice(-8);
      var nowSec = Date.now() / 1000;
      state.loading = false;
      updateSubmitButton();
      if (pageUrl.indexOf("/analyze/") === 0) {
        saveActiveJob({
          job_id: String(jobId), title: taskTitle, service: "analyze", status: "queued",
          url: pageUrl, created: nowSec, updated: nowSec
        });
      }
      if (window.PVDB_tasks && typeof window.PVDB_tasks.track === "function") {
        window.PVDB_tasks.track(String(jobId), {
          service: service, title: taskTitle, status: "queued", url: pageUrl,
          created: nowSec, updated: nowSec, external: pageUrl.indexOf("/task-center/") === 0
        });
      }
      showSubmitStatus(
        t("Job accepted (ID: ", "任务已接受（ID：") + jobId + t("). Opening result page…", "），正在打开结果页…"),
        true
      );
      state.draftDisabled = true;
      clearDraft();
      window.location.href = pageUrl;
    } catch (err) {
      state.loading = false;
      state.draftDisabled = false;
      updateSubmitButton();
      showSubmitStatus("", false);
      showSubmitError((err && err.message) ? err.message : String(err));
    }
  }

  /* ------------------------------------------------------------ result mode */

  function setStatusBadge(status) {
    var badge = $("#result-status-badge");
    if (!badge) return;
    var s = String(status || "").toLowerCase();
    badge.textContent = s || "…";
    badge.className = "wb-status-badge";
    if (s === "queued") badge.classList.add("wb-status-queued");
    else if (s === "running") badge.classList.add("wb-status-running");
    else if (s === "done" || s === "complete" || s === "saved") badge.classList.add("wb-status-done");
    else if (s === "error" || s === "failed") badge.classList.add("wb-status-error");
  }

  function setProgress(value) {
    var wrap = $("#result-progress");
    var bar = $("#result-progress-bar");
    if (!wrap || !bar) return;
    var pct = Number(value);
    if (!Number.isFinite(pct)) pct = 0;
    if (pct > 0 && pct <= 1) pct = pct * 100;
    pct = Math.max(0, Math.min(100, Math.round(pct)));
    bar.style.width = pct + "%";
    wrap.setAttribute("aria-valuenow", String(pct));
  }

  function setResultMeta(jobId, data) {
    var meta = $("#result-meta");
    if (!meta) return;
    var bits = [t("Job ID: ", "任务 ID：") + jobId];
    if (data && data.created !== undefined && data.created !== null && data.created !== "") {
      bits.push(t("Created: ", "创建时间：") + formatTime(data.created));
    }
    if (data && data.finished !== undefined && data.finished !== null && data.finished !== "") {
      bits.push(t("Finished: ", "完成时间：") + formatTime(data.finished));
    }
    meta.textContent = bits.join(" · ");
  }

  function renderResultError(message, linkJobId) {
    state.resultPayload = null;
    updateCopySummaryButton();
    var box = $("#result-error");
    if (!box) return;
    clear(box);
    box.hidden = false;
    box.appendChild(document.createTextNode(String(message || t("The job could not be loaded.", "无法加载任务。")) + " "));
    var id = linkJobId || state.jobId || "";
    if (id) {
      box.appendChild(h("a", {
        href: "/task-center/?jobID=" + encodeURIComponent(id),
        text: t("Open the Task Center lookup", "在任务中心查看")
      }));
    }
  }

  function restoreWorkbenchChrome() {
    var chip = document.querySelector(".wb-jobid-chip");
    if (chip) chip.hidden = false;
    var eyebrow = $("#result-panel .wb-eyebrow");
    if (eyebrow) {
      eyebrow.setAttribute("data-i18n", "JOB RESULT|任务结果");
      eyebrow.textContent = t("JOB RESULT", "任务结果");
    }
    var title = $("#result-title");
    if (title) {
      title.setAttribute("data-i18n", "Analysis result|分析结果");
      title.textContent = t("Analysis result", "分析结果");
    }
    var pageLink = $("#result-page-link");
    if (pageLink) {
      pageLink.hidden = false;
      pageLink.href = "/task-center/";
      pageLink.setAttribute("data-i18n", "Open in Task Center|在任务中心打开");
      pageLink.textContent = t("Open in Task Center", "在任务中心打开");
    }
    var another = $("#run-another");
    if (another) {
      another.setAttribute("data-i18n", "Run another job|再运行一个任务");
      another.textContent = t("Run another job", "再运行一个任务");
    }
  }

  function showResultPanel(jobId) {
    var panel = $("#result-panel");
    if (!panel) return;
    state.exampleId = null;
    state.resultPayload = null;
    updateCopySummaryButton();
    hideResumeTask();
    restoreWorkbenchChrome();
    updateJobIdDisplay(jobId);
    if (window.PVDB_tasks && typeof window.PVDB_tasks.track === "function") {
      window.PVDB_tasks.track(jobId, {
        service: "analyze", url: "/analyze/?jobID=" + encodeURIComponent(jobId)
      });
    }
    panel.hidden = false;
    var title = $("#result-title");
    if (title) title.textContent = t("Analysis result", "分析结果");
    var meta = $("#result-meta");
    if (meta) meta.textContent = t("Job ID: ", "任务 ID：") + jobId;
    var badge = $("#result-status-badge");
    if (badge) badge.textContent = "queued";
    setProgress(0);
    var stage = $("#result-stage");
    if (stage) stage.textContent = t("Checking job status…", "正在检查任务状态…");
    var err = $("#result-error");
    if (err) { err.hidden = true; clear(err); }
    var summary = $("#result-summary");
    if (summary) clear(summary);
    var blocks = $("#result-blocks");
    if (blocks) clear(blocks);
    var dl = $("#result-downloads");
    if (dl) { dl.hidden = true; clear(dl); }
    var pageLink = $("#result-page-link");
    if (pageLink) pageLink.href = "/task-center/?jobID=" + encodeURIComponent(jobId);
    var progressWrap = $("#result-progress-wrap");
    if (progressWrap) progressWrap.hidden = false;
    updateGuideNext();
  }

  function stopResultPolling() {
    if (state.resultTimer) {
      clearTimeout(state.resultTimer);
      state.resultTimer = null;
    }
  }

  function logResultError(message) {
    state.resultErrors += 1;
    if (state.resultErrors >= 5) {
      renderResultError(
        t(
          "Could not reach the job status endpoint after several attempts: ",
          "多次尝试后仍无法连接任务状态端点："
        ) + message,
        state.jobId
      );
    }
  }

  function resultTokenCurrent(jobId, gen) {
    return state.jobId === jobId && state.resultGeneration === gen;
  }

  async function startResultMode(jobId) {
    state.jobId = jobId;
    state.resultGeneration += 1;
    var gen = state.resultGeneration;
    state.resultStartedAt = Date.now();
    state.resultErrors = 0;
    state.resultStatus = "";
    stopResultPolling();
    showResultPanel(jobId);
    await pollJob(jobId, gen);
  }

  async function pollJob(jobId, gen) {
    if (gen == null) gen = state.resultGeneration;
    if (!resultTokenCurrent(jobId, gen)) return;
    if (Date.now() - state.resultStartedAt > RESULT_TIMEOUT_MS) {
      renderResultError(
        t(
          "The job is still not finished after 30 minutes. Open the Task Center lookup to check again: ",
          "任务在 30 分钟后仍未完成。请在任务中心重新检查："
        ),
        jobId
      );
      return;
    }
    var statusUrl = "/analyze/api/jobs/" + encodeURIComponent(jobId);
    var res;
    try {
      res = await fetch(statusUrl, { cache: "no-store" });
    } catch (err) {
      if (!resultTokenCurrent(jobId, gen)) return;
      logResultError((err && err.message) || String(err));
      if (state.resultErrors < 5) {
        state.resultTimer = setTimeout(function () { pollJob(jobId, gen); }, POLL_MS);
      }
      return;
    }
    if (!resultTokenCurrent(jobId, gen)) return;
    if (!res.ok) {
      var raw = "";
      try { raw = await res.text(); } catch (_) {}
      if (!resultTokenCurrent(jobId, gen)) return;
      var msg = "HTTP " + res.status;
      try {
        var parsedErr = raw ? JSON.parse(raw) : null;
        if (parsedErr && (parsedErr.error || parsedErr.message)) msg = parsedErr.error || parsedErr.message;
      } catch (_) {}
      if (res.status === 404) {
        renderResultError(
          t(
            "This job was not found on /analyze/api/jobs. It may belong to another tool (TaxaBLAST or Evolution) or have expired. ",
            "在 /analyze/api/jobs 上未找到该任务。它可能属于其他工具（TaxaBLAST 或 Evolution），或已过期。"
          ) + " (" + msg + ")",
          jobId
        );
      } else {
        renderResultError(t("The status request failed: ", "状态请求失败：") + msg, jobId);
      }
      return;
    }
    var data;
    try { data = await res.json(); } catch (err) {
      if (!resultTokenCurrent(jobId, gen)) return;
      renderResultError(t("Could not parse the status response.", "无法解析状态响应。"), jobId);
      return;
    }
    if (!resultTokenCurrent(jobId, gen)) return;
    state.resultErrors = 0;
    renderJobStatus(jobId, data);
    var status = String(data.status || data.state || "").toLowerCase();
    if (status === "done" || status === "complete") {
      await fetchAndRenderResult(jobId, gen);
      return;
    }
    if (status === "error" || status === "failed") {
      saveActiveJob({
        job_id: jobId, status: "error", message: data.message || data.error || "",
        updated: Date.now() / 1000, url: "/analyze/?jobID=" + encodeURIComponent(jobId)
      });
      renderResultError(
        t("The job failed: ", "任务失败：") + (data.message || data.error || t("unknown error", "未知错误")),
        jobId
      );
      var pw = $("#result-progress-wrap");
      if (pw) pw.hidden = true;
      if (window.PVDB_tasks && typeof window.PVDB_tasks.refresh === "function") {
        try { window.PVDB_tasks.refresh(); } catch (_) {}
      }
      return;
    }
    state.resultTimer = setTimeout(function () { pollJob(jobId, gen); }, POLL_MS);
  }

  function renderJobStatus(jobId, data) {
    state.resultStatus = String(data.status || data.state || "").toLowerCase();
    setStatusBadge(data.status || data.state);
    setResultMeta(jobId, data);
    setProgress(data.progress);
    var stage = $("#result-stage");
    if (stage) {
      var bits = [];
      if (data.stage) bits.push(String(data.stage));
      if (data.message) bits.push(String(data.message));
      if (data.progress !== undefined && data.progress !== null) {
        var p = Number(data.progress);
        if (Number.isFinite(p)) {
          if (p > 0 && p <= 1) p = p * 100;
          bits.push(Math.round(p) + "%");
        }
      }
      stage.textContent = bits.length ? bits.join(" · ") : t("Status: ", "状态：") + (data.status || "");
    }
    if (state.resultStatus === "done" || state.resultStatus === "complete") {
      setProgress(100);
    }
    saveActiveJob({
      job_id: jobId,
      title: data.title || undefined,
      status: state.resultStatus,
      progress: data.progress,
      stage: data.stage,
      message: data.message || data.error || undefined,
      created: data.created ? epochSeconds(data.created) : undefined,
      updated: Date.now() / 1000,
      url: "/analyze/?jobID=" + encodeURIComponent(jobId)
    });
  }

  async function fetchAndRenderResult(jobId, gen) {
    if (gen == null) gen = state.resultGeneration;
    if (!resultTokenCurrent(jobId, gen)) return;
    var url = "/analyze/api/jobs/" + encodeURIComponent(jobId) + "/result";
    var res;
    try { res = await fetch(url, { cache: "no-store" }); } catch (err) {
      if (!resultTokenCurrent(jobId, gen)) return;
      renderResultError(t("Could not fetch the result: ", "无法获取结果：") + ((err && err.message) || err), jobId);
      return;
    }
    if (!resultTokenCurrent(jobId, gen)) return;
    if (!res.ok) {
      var text = "";
      try { text = await res.text(); } catch (_) {}
      if (!resultTokenCurrent(jobId, gen)) return;
      renderResultError(t("The result is not ready (HTTP ", "结果尚未就绪（HTTP ") + res.status + "). " + text.slice(0, 200), jobId);
      return;
    }
    var payload;
    try { payload = await res.json(); } catch (err) {
      if (!resultTokenCurrent(jobId, gen)) return;
      renderResultError(t("Could not parse the result JSON.", "无法解析结果 JSON。"), jobId);
      return;
    }
    if (!resultTokenCurrent(jobId, gen)) return;
    var stage = $("#result-stage");
    if (stage) stage.textContent = t("Done.", "已完成。");
    setStatusBadge("done");
    setProgress(100);
    var pw = $("#result-progress-wrap");
    if (pw) pw.hidden = true;
    var err = $("#result-error");
    if (err) { err.hidden = true; clear(err); }
    saveActiveJob({
      job_id: jobId, status: "complete", progress: 100, stage: "done",
      updated: Date.now() / 1000, url: "/analyze/?jobID=" + encodeURIComponent(jobId)
    });
    renderResult(payload, jobId);
    if (window.PVDB_tasks && typeof window.PVDB_tasks.refresh === "function") {
      try { window.PVDB_tasks.refresh(); } catch (_) {}
    }
  }

  function resultHeading(titleEn, titleZh) {
    var h3 = h("h3", { text: titleEn });
    if (titleZh) h3.appendChild(h("span", { class: "wb-block-zh", lang: "zh-CN", text: titleZh }));
    return h3;
  }

  function addKV(container, pairs) {
    var filtered = pairs.filter(function (pair) {
      return pair[1] !== undefined && pair[1] !== null && pair[1] !== "";
    });
    if (!filtered.length) return false;
    var dl = h("dl", { class: "wb-kv" });
    filtered.forEach(function (pair) {
      dl.appendChild(h("dt", { text: pair[0] }));
      dl.appendChild(h("dd", { text: fmtValue(pair[1]) }));
    });
    container.appendChild(dl);
    return true;
  }

  function addTable(container, rows, preferredCols) {
    if (!Array.isArray(rows) || !rows.length) return false;
    var objects = rows.filter(function (r) { return r && typeof r === "object" && !Array.isArray(r); });
    if (!objects.length) {
      var ul = h("ul");
      rows.forEach(function (r) { ul.appendChild(h("li", { text: fmtValue(r) })); });
      container.appendChild(ul);
      return true;
    }
    var keys = [];
    (preferredCols || []).forEach(function (k) {
      if (rows.some(function (r) { return r && typeof r === "object" && Object.prototype.hasOwnProperty.call(r, k); })) keys.push(k);
    });
    rows.forEach(function (r) {
      if (r && typeof r === "object" && !Array.isArray(r)) {
        Object.keys(r).forEach(function (k) { if (keys.indexOf(k) === -1) keys.push(k); });
      }
    });
    if (!keys.length) {
      container.appendChild(h("pre", { text: JSON.stringify(rows, null, 2) }));
      return true;
    }
    var caption = container.lastElementChild;
    var captionText = "";
    if (caption && caption.classList && (caption.classList.contains("wb-subhead") || caption.tagName === "H3")) {
      captionText = String(caption.textContent || "").trim();
    }
    var table = h("table", { class: "wb-block-table" });
    table.style.setProperty("--wb-table-cols", String(keys.length));
    var thead = h("thead");
    var headRow = h("tr");
    keys.forEach(function (k) { headRow.appendChild(h("th", { text: String(k).replace(/_/g, " ") })); });
    thead.appendChild(headRow);
    table.appendChild(thead);
    var tbody = h("tbody");
    rows.forEach(function (r) {
      var tr = h("tr");
      keys.forEach(function (k) {
        var val = (r && typeof r === "object") ? getPath(r, k) : undefined;
        tr.appendChild(h("td", { text: fmtValue(val) }));
      });
      tr.dataset.search = keys.map(function (k) {
        var val = (r && typeof r === "object") ? getPath(r, k) : r;
        return val === null || val === undefined ? "" : String(fmtValue(val));
      }).join(" ").toLowerCase();
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    var wrap = h("div", { class: "wb-block-table-wrap" });
    wrap.appendChild(table);
    var filterable = rows.length >= TABLE_FILTER_MIN_ROWS;
    var filterInput = null;
    var filterClear = null;
    var filterCount = null;
    var filterEmpty = null;
    var rowNodes = Array.prototype.slice.call(tbody.children);
    var totalRows = rows.length;
    function tsvCell(value) {
      return String(fmtValue(value)).replace(/\t/g, " ").replace(/\r?\n/g, " ");
    }
    function visibleRowTexts() {
      return rowNodes.filter(function (tr) { return !tr.hidden; }).map(function (tr) {
        return Array.prototype.map.call(tr.children, function (td) {
          return tsvCell(td.textContent);
        }).join("\t");
      });
    }
    function updateTableFilter() {
      if (!filterInput) return;
      var raw = String(filterInput.value || "").trim().toLowerCase();
      var tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];
      var visible = 0;
      rowNodes.forEach(function (tr) {
        var hay = tr.dataset.search || "";
        var match = tokens.every(function (token) { return hay.indexOf(token) !== -1; });
        tr.hidden = !match;
        if (match) visible += 1;
      });
      wrap.hidden = visible === 0;
      filterClear.hidden = !raw;
      filterEmpty.hidden = visible !== 0;
      filterCount.textContent = raw
        ? t("Showing " + visible + " / " + totalRows + " rows", "显示 " + visible + " / " + totalRows + " 行")
        : t(totalRows + " rows", totalRows + " 行");
      filterInput.setAttribute("aria-label", raw
        ? (captionText ? t("Filter rows: ", "筛选行：") + captionText : t("Filter rows in this table", "筛选当前表格")) + " (" + visible + " / " + totalRows + ")"
        : (captionText ? t("Filter rows: ", "筛选行：") + captionText : t("Filter rows in this table", "筛选当前表格")));
    }
    if (filterable) {
      var tableId = "result-table-" + (++tableSeq);
      table.id = tableId;
      filterInput = h("input", {
        type: "search",
        class: "wb-table-filter-input",
        placeholder: t("Filter rows in this table…", "筛选本表行…"),
        "aria-controls": tableId,
        autocomplete: "off",
        spellcheck: "false"
      });
      filterClear = h("button", {
        type: "button",
        class: "wb-table-filter-clear",
        "aria-label": t("Clear table filter", "清除表格筛选"),
        title: t("Clear table filter", "清除表格筛选"),
        text: "×",
        hidden: true
      });
      var copyBtn = h("button", {
        type: "button",
        class: "wb-table-copy",
        text: t("Copy rows", "复制可见行"),
        title: t("Copy visible rows as TSV", "将当前可见行复制为 TSV"),
        "aria-label": t("Copy visible rows as TSV", "将当前可见行复制为 TSV")
      });
      filterCount = h("span", {
        class: "wb-table-filter-count",
        role: "status",
        "aria-live": "polite"
      });
      filterEmpty = h("p", {
        class: "wb-table-filter-empty",
        role: "status",
        text: t("No matching rows. Clear the filter to show all rows.", "没有匹配的行。清除筛选即可显示全部行。"),
        hidden: true
      });
      filterInput.addEventListener("input", updateTableFilter);
      filterInput.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && filterInput.value) {
          e.preventDefault();
          filterInput.value = "";
          updateTableFilter();
        }
      });
      filterClear.addEventListener("click", function () {
        filterInput.value = "";
        updateTableFilter();
        try { filterInput.focus(); } catch (_) {}
      });
      copyBtn.addEventListener("click", function () {
        var bodyRows = visibleRowTexts();
        if (!bodyRows.length) return;
        var text = [keys.join("\t")].concat(bodyRows).join("\n");
        copyText(text).then(function (ok) {
          copyBtn.textContent = ok
            ? t("Copied " + bodyRows.length + " rows", "已复制 " + bodyRows.length + " 行")
            : t("Copy failed", "复制失败");
          if (copyBtn._copyTimer) clearTimeout(copyBtn._copyTimer);
          copyBtn._copyTimer = setTimeout(function () {
            copyBtn.textContent = t("Copy rows", "复制可见行");
          }, 1600);
        });
      });
      var filterBar = h("div", { class: "wb-table-filter" });
      filterBar.appendChild(filterInput);
      filterBar.appendChild(filterClear);
      filterBar.appendChild(copyBtn);
      filterBar.appendChild(filterCount);
      container.appendChild(filterBar);
      container.appendChild(filterEmpty);
      updateTableFilter();
    }
    container.appendChild(wrap);
    return true;
  }

  function emptyNote(container, block) {
    if (block && block.withheld) {
      container.appendChild(h("div", {
        class: "wb-empty",
        text: t(
          "Lookups withheld for an uncertain sequence (not a classification).",
          "序列未确定，相关查询已暂不提供（并非分类结论）。"
        )
      }));
      return;
    }
    container.appendChild(h("div", {
      class: "wb-empty",
      text: t(
        "No record in local datasets; this is not evidence of absence.",
        "本地数据集中无记录；这不代表不存在。"
      )
    }));
  }

  function addBlockNote(container, block) {
    if (block && block.note) {
      container.appendChild(h("p", { class: "wb-note" }, h("b", { text: t("Note: ", "说明：") }), String(block.note)));
    }
  }

  function renderSummary(summary, container) {
    clear(container);
    container.appendChild(resultHeading(t("Summary", "摘要"), ""));
    if (summary === null || summary === undefined) {
      container.appendChild(h("p", { class: "wb-empty", text: t("No summary array was returned.", "未返回摘要数组。") }));
      return;
    }
    var rendered = false;
    if (Array.isArray(summary)) {
      if (!summary.length) {
        container.appendChild(h("p", { class: "wb-empty", text: t("No summary rows were returned.", "未返回摘要行。") }));
        return;
      }
      var allKeyValue = summary.every(function (row) {
        return row && typeof row === "object" && !Array.isArray(row) &&
          Object.prototype.hasOwnProperty.call(row, "key") && Object.prototype.hasOwnProperty.call(row, "value");
      });
      if (allKeyValue) {
        rendered = addTable(container, summary, ["key", "value"]);
      } else {
        rendered = addTable(container, summary, []);
      }
    } else if (typeof summary === "object") {
      var seqRows = Array.isArray(summary.rows) ? summary.rows : null;
      var scalarRows = Object.keys(summary).filter(function (k) {
        return k !== "rows" && !(summary[k] && typeof summary[k] === "object" && Array.isArray(summary[k]));
      }).map(function (k) { return { key: k, value: summary[k] }; });
      if (scalarRows.length) rendered = addTable(container, scalarRows, ["key", "value"]) || rendered;
      if (seqRows && seqRows.length) {
        container.appendChild(h("p", { class: "wb-subhead", text: t("Per-sequence summary", "逐序列摘要") }));
        rendered = addTable(container, seqRows, [
          "query_id", "status", "reason", "confidence", "length",
          "best_accession", "species_ictv", "species_ncbi", "virus_id",
          "canonical_name", "kmer_containment", "aligned_identity_pct", "n_orfs"
        ]) || rendered;
      } else if (Array.isArray(summary.rows)) {
        rendered = true;
      }
    } else {
      container.appendChild(h("p", { text: fmtValue(summary) }));
      rendered = true;
    }
    if (!rendered) container.appendChild(h("p", { class: "wb-empty", text: t("No summary rows were returned.", "未返回摘要行。") }));
  }

  function entityLink(be) {
    if (!be || typeof be !== "object") return null;
    var url = be.entity_url || "";
    var canonical = be.canonical_name || be.species_ictv || be.species_ncbi || "";
    if (!url && canonical) url = "/viruspage/?name=" + encodeURIComponent(canonical);
    if (!url) return null;
    var label = be.virus_id || canonical || url;
    return h("a", { href: url, target: "_blank", rel: "noopener", text: label + " ↗" });
  }

  function renderBlockClassification(container, b) {
    b = b || {};
    var has = false;
    has = addKV(container, [
      [t("Query ID", "查询 ID"), b.query_id],
      [t("Status", "状态"), b.status],
      [t("Confidence", "置信度"), b.confidence]
    ]) || has;
    if (b.best_hit && typeof b.best_hit === "object") {
      has = addKV(container, [
        [t("Best accession", "最佳 accession"), b.best_hit.accession],
        [t("Species (ICTV)", "物种（ICTV）"), b.best_hit.species_ictv],
        [t("Species (NCBI)", "物种（NCBI）"), b.best_hit.species_ncbi],
        [t("Standard virus ID", "标准化病毒 ID"), b.best_hit.virus_id],
        [t("Family", "科"), b.best_hit.family],
        [t("Genus", "属"), b.best_hit.genus],
        [t("Order", "目"), b.best_hit.order],
        [t("Reference length", "参考长度"), b.best_hit.length],
        [t("k-mer containment", "k-mer containment"), b.best_hit.kmer_containment]
      ]) || has;
      var ent = entityLink(b.best_hit);
      if (ent) {
        var dl = h("dl", { class: "wb-kv" });
        dl.appendChild(h("dt", { text: t("Knowledge base", "病毒知识库") }));
        var dd = h("dd");
        dd.appendChild(ent);
        if (b.best_hit.canonical_name && b.best_hit.virus_id) {
          dd.appendChild(document.createTextNode(" · " + b.best_hit.canonical_name));
        }
        dl.appendChild(dd);
        container.appendChild(dl);
        has = true;
      }
    }
    if (Array.isArray(b.hits) && b.hits.length) {
      container.appendChild(h("p", { class: "wb-subhead", text: t("Ranked hits", "排序命中") }));
      has = addTable(container, b.hits, ["accession", "species_ictv", "species_ncbi", "family", "genus", "containment", "identity", "evalue"]) || has;
    }
    if (!has) emptyNote(container, b);
    else if (!b.best_hit && (!Array.isArray(b.hits) || !b.hits.length)) emptyNote(container, b);
    addBlockNote(container, b);
  }

  function renderBlockAnnotation(container, b) {
    b = b || {};
    var has = addKV(container, [[t("Predicted ORFs", "预测 ORF 数"), b.n_orfs]]);
    var orfRows = Array.isArray(b.top_orfs) ? b.top_orfs : (Array.isArray(b.orfs) ? b.orfs : []);
    if (orfRows.length) {
      container.appendChild(h("p", { class: "wb-subhead", text: t("Top ORFs", "主要 ORF") }));
      has = addTable(container, orfRows, ["orf_id", "start", "end", "strand", "length_nt", "length_aa"]) || has;
    }
    if (!has) emptyNote(container, b);
    else if (!orfRows.length) emptyNote(container, b);
    addBlockNote(container, b);
  }

  function renderBlockHostVector(container, b) {
    b = b || {};
    var has = false;
    if (Array.isArray(b.hosts) && b.hosts.length) {
      container.appendChild(h("p", { class: "wb-subhead", text: t("Hosts", "宿主") }));
      has = addTable(container, b.hosts, ["name", "count", "source"]) || has;
    }
    if (Array.isArray(b.vectors) && b.vectors.length) {
      container.appendChild(h("p", { class: "wb-subhead", text: t("Vectors", "媒介") }));
      has = addTable(container, b.vectors, ["name", "count", "source"]) || has;
    }
    if (Array.isArray(b.transmission) && b.transmission.length) {
      container.appendChild(h("p", { class: "wb-subhead", text: t("Transmission", "传播") }));
      has = addTable(container, b.transmission, ["vector", "mode", "evidence_doi"]) || has;
    }
    if (!has) emptyNote(container, b);
    addBlockNote(container, b);
  }

  function renderBlockSymptoms(container, b) {
    b = b || {};
    var has = addKV(container, [
      [t("Symptom photos", "症状照片"), b.photo_count],
      [t("Control records", "防控记录"), b.control_count]
    ]);
    if (Array.isArray(b.diseases) && b.diseases.length) {
      container.appendChild(h("p", { class: "wb-subhead", text: t("Disease entities", "疾病实体") }));
      has = addTable(container, b.diseases, ["id", "name", "symptoms"]) || has;
    }
    if (!has) emptyNote(container, b);
    else if (!Array.isArray(b.diseases) || !b.diseases.length) emptyNote(container, b);
    addBlockNote(container, b);
  }

  function renderBlockQuarantine(container, b) {
    b = b || {};
    var has = addKV(container, [[t("Quarantine rows", "检疫记录数"), b.n_rows]]);
    if (Array.isArray(b.jurisdictions) && b.jurisdictions.length) {
      has = addTable(container, b.jurisdictions, ["iso3", "name", "status_group", "status_raw", "source_url"]) || has;
    }
    if (!has) emptyNote(container, b);
    else if (!Array.isArray(b.jurisdictions) || !b.jurisdictions.length) emptyNote(container, b);
    addBlockNote(container, b);
  }

  function renderBlockPrimers(container, b) {
    b = b || {};
    var has = addKV(container, [
      [t("Primer pairs", "引物对数"), b.n_pairs],
      [t("Species key", "物种键"), b.species_key]
    ]);
    if (Array.isArray(b.rows) && b.rows.length) {
      has = addTable(container, b.rows, ["type", "fwd", "rev", "pair_id"]) || has;
    }
    if (!has) emptyNote(container, b);
    else if (!Array.isArray(b.rows) || !b.rows.length) emptyNote(container, b);
    addBlockNote(container, b);
  }

  function renderBlockIdentity(container, b) {
    b = b || {};
    var has = addKV(container, [[t("Method", "方法"), b.method]]);
    if (Array.isArray(b.top_hits) && b.top_hits.length) {
      has = addTable(container, b.top_hits, ["accession", "species", "containment", "jaccard", "aligned_identity_pct"]) || has;
    }
    if (!has) emptyNote(container, b);
    else if (!Array.isArray(b.top_hits) || !b.top_hits.length) emptyNote(container, b);
    addBlockNote(container, b);
  }

  function renderBlockPhylogeny(container, b) {
    b = b || {};
    var has = addKV(container, [
      [t("Method", "方法"), b.method],
      [t("Tips", "叶节点数"), Array.isArray(b.tips) ? b.tips.length : b.tips]
    ]);
    if (b.newick) {
      container.appendChild(h("pre", { text: String(b.newick) }));
      has = true;
    }
    if (Array.isArray(b.tips) && b.tips.length) {
      var pills = h("div", { class: "wb-pills" });
      b.tips.slice(0, 40).forEach(function (tip) { pills.appendChild(h("span", { class: "wb-pill", text: fmtValue(tip) })); });
      container.appendChild(pills);
      has = true;
    }
    if (!has || (!b.newick && !(Array.isArray(b.tips) && b.tips.length))) emptyNote(container, b);
    addBlockNote(container, b);
  }

  function renderBlockEvidence(container, b) {
    b = b || {};
    var evCount = b.n_records !== undefined && b.n_records !== null ? b.n_records : b.count;
    var has = addKV(container, [[t("Evidence records", "证据记录数"), evCount]]);
    if (Array.isArray(b.records) && b.records.length) {
      has = addTable(container, b.records, ["id", "species", "dimension", "value", "quote", "source_url", "review_status"]) || has;
    }
    if (Array.isArray(b.sources) && b.sources.length) {
      container.appendChild(h("p", { class: "wb-subhead", text: t("Sources", "来源") }));
      has = addTable(container, b.sources, ["layer", "dataset", "version", "url", "n"]) || has;
    }
    if (!has) emptyNote(container, b);
    else if ((!Array.isArray(b.records) || !b.records.length) && (!Array.isArray(b.sources) || !b.sources.length)) emptyNote(container, b);
    addBlockNote(container, b);
  }

  function renderGenericBlock(container, b) {
    if (b === null || b === undefined) { emptyNote(container); return; }
    if (typeof b !== "object") { container.appendChild(h("p", { text: fmtValue(b) })); return; }
    var keys = Object.keys(b);
    if (!keys.length) { emptyNote(container); return; }
    var shown = false;
    keys.forEach(function (key) {
      var val = b[key];
      if (Array.isArray(val) && val.length && val.some(function (x) { return x && typeof x === "object" && !Array.isArray(x); })) {
        container.appendChild(h("p", { class: "wb-subhead", text: key.replace(/_/g, " ") }));
        shown = addTable(container, val, []) || shown;
      }
    });
    if (!shown) container.appendChild(h("pre", { text: JSON.stringify(b, null, 2) }));
  }

  var BLOCK_RENDERERS = {
    classification: renderBlockClassification,
    annotation: renderBlockAnnotation,
    host_vector: renderBlockHostVector,
    symptoms: renderBlockSymptoms,
    quarantine: renderBlockQuarantine,
    primers: renderBlockPrimers,
    identity: renderBlockIdentity,
    phylogeny: renderBlockPhylogeny,
    evidence: renderBlockEvidence
  };

  function blockSummaryText(key, block) {
    var b = block || {};
    if (key === "classification") {
      if (b.status === "classified") {
        var species = (b.best_hit && (b.best_hit.species_ictv || b.best_hit.species_ncbi)) ||
          b.species_ictv || b.species_ncbi || "";
        return t("Classified", "已分类") + (species ? " · " + species : "");
      }
      if (b.status === "uncertain") return t("Uncertain — review the note", "未确定——请查看说明");
      if (Array.isArray(b.hits)) return b.hits.length + t(" ranked hit(s)", " 条排序命中");
    }
    if (key === "annotation" && b.n_orfs !== undefined && b.n_orfs !== null) {
      return t(b.n_orfs + " ORFs predicted", "预测 " + b.n_orfs + " 个 ORF");
    }
    if (key === "host_vector") {
      var hosts = Array.isArray(b.hosts) ? b.hosts.length : 0;
      var vectors = Array.isArray(b.vectors) ? b.vectors.length : 0;
      if (hosts || vectors) return t(hosts + " hosts · " + vectors + " vectors", hosts + " 个宿主 · " + vectors + " 个媒介");
    }
    if (key === "symptoms") {
      if (Array.isArray(b.diseases) && b.diseases.length) {
        return t(b.diseases.length + " disease entities", b.diseases.length + " 个疾病实体");
      }
      if (b.photo_count !== undefined || b.control_count !== undefined) {
        return t(
          (b.photo_count || 0) + " photos · " + (b.control_count || 0) + " control records",
          (b.photo_count || 0) + " 张照片 · " + (b.control_count || 0) + " 条防控记录"
        );
      }
    }
    if (key === "quarantine" && b.n_rows !== undefined && b.n_rows !== null) {
      return t(b.n_rows + " quarantine rows", b.n_rows + " 条检疫记录");
    }
    if (key === "primers" && b.n_pairs !== undefined && b.n_pairs !== null) {
      return t(b.n_pairs + " primer pairs", b.n_pairs + " 对引物");
    }
    if (key === "identity") {
      var method = b.method ? String(b.method) + " · " : "";
      if (Array.isArray(b.top_hits) && b.top_hits.length) {
        return method + t(b.top_hits.length + " top hits", b.top_hits.length + " 条最佳命中");
      }
      return method ? method.replace(/ · $/, "") : "";
    }
    if (key === "phylogeny") {
      var tips = Array.isArray(b.tips) ? b.tips.length : (Number(b.tips) || 0);
      if (tips || b.method) {
        var parts = [];
        if (b.method) parts.push(String(b.method));
        if (tips) parts.push(t(tips + " tips", tips + " 个叶节点"));
        return parts.join(" · ");
      }
    }
    if (key === "evidence") {
      var evCount = b.n_records !== undefined && b.n_records !== null ? b.n_records : b.count;
      if (evCount !== undefined && evCount !== null) {
        return t(evCount + " evidence records", evCount + " 条证据记录");
      }
      if (Array.isArray(b.sources) && b.sources.length) {
        return t(b.sources.length + " sources", b.sources.length + " 个来源");
      }
    }
    return "";
  }

  function renderBlocks(blocks, container) {
    clear(container);
    if (!blocks || typeof blocks !== "object") {
      emptyNote(container);
      return;
    }
    var keys = KNOWN_BLOCKS.filter(function (k) { return Object.prototype.hasOwnProperty.call(blocks, k); });
    Object.keys(blocks).forEach(function (k) { if (keys.indexOf(k) === -1) keys.push(k); });
    if (!keys.length) {
      emptyNote(container);
      return;
    }
    var openKey = keys.indexOf("classification") !== -1 ? "classification" : keys[0];
    var sections = [];
    var toolbar = null;
    var countEl = null;
    var expandBtn = null;
    var collapseBtn = null;
    var jumpSelect = null;
    function updateResultToolbar() {
      if (!toolbar) return;
      var openCount = 0;
      sections.forEach(function (s) { if (s.open) openCount += 1; });
      if (countEl) {
        countEl.textContent = t(
          openCount + " / " + sections.length + " open",
          "已展开 " + openCount + " / " + sections.length
        );
      }
      if (expandBtn) expandBtn.disabled = openCount === sections.length;
      if (collapseBtn) collapseBtn.disabled = openCount === 0;
    }
    if (keys.length > 1) {
      toolbar = h("div", { class: "wb-result-toolbar", role: "group" });
      toolbar.setAttribute("aria-label", t("Result sections", "结果区块"));
      toolbar.appendChild(h("span", {
        class: "wb-result-toolbar-label",
        text: t("Result sections", "结果区块")
      }));
      countEl = h("span", { class: "wb-result-toolbar-count" });
      toolbar.appendChild(countEl);
      jumpSelect = h("select", {
        class: "wb-result-jump",
        id: "result-jump",
        "aria-label": t("Jump to result section", "跳转到结果区块"),
        title: t("Jump to result section", "跳转到结果区块")
      });
      jumpSelect.appendChild(h("option", {
        value: "",
        text: t("Jump to section…", "跳转到区块…"),
        selected: true,
        disabled: true
      }));
      keys.forEach(function (key) {
        var jumpTitle = BLOCK_TITLES[key] || [String(key).replace(/_/g, " "), ""];
        jumpSelect.appendChild(h("option", {
          value: key,
          text: pickText(jumpTitle[0], jumpTitle[1])
        }));
      });
      jumpSelect.addEventListener("change", function () {
        var targetKey = jumpSelect.value;
        if (!targetKey) return;
        var target = null;
        sections.forEach(function (s) {
          if (s.dataset && s.dataset.resultBlock === targetKey) target = s;
        });
        if (target) {
          target.open = true;
          updateResultToolbar();
          scrollToEl(target);
        }
        jumpSelect.value = "";
      });
      toolbar.appendChild(jumpSelect);
      expandBtn = h("button", {
        type: "button",
        class: "wb-btn wb-btn-ghost wb-result-tool-btn",
        text: t("Expand all", "全部展开")
      });
      collapseBtn = h("button", {
        type: "button",
        class: "wb-btn wb-btn-ghost wb-result-tool-btn",
        text: t("Collapse all", "全部收起")
      });
      expandBtn.addEventListener("click", function () {
        sections.forEach(function (s) { s.open = true; });
        updateResultToolbar();
      });
      collapseBtn.addEventListener("click", function () {
        sections.forEach(function (s) { s.open = false; });
        updateResultToolbar();
      });
      toolbar.appendChild(expandBtn);
      toolbar.appendChild(collapseBtn);
      container.appendChild(toolbar);
    }
    keys.forEach(function (key) {
      var block = blocks[key];
      var title = BLOCK_TITLES[key] || [String(key).replace(/_/g, " "), ""];
      var section = h("details", {
        class: "wb-result-section",
        dataset: { resultBlock: key, primary: key === openKey ? "true" : "false" }
      });
      section.open = key === openKey;
      var summary = h("summary", { class: "wb-result-section-summary" });
      var titleWrap = h("span", { class: "wb-result-section-title-wrap" });
      titleWrap.appendChild(h("span", { class: "wb-result-section-title", text: title[0] }));
      if (title[1]) {
        titleWrap.appendChild(h("span", { class: "wb-result-section-zh", lang: "zh-CN", text: title[1] }));
      }
      summary.appendChild(titleWrap);
      var summaryText = blockSummaryText(key, block);
      if (summaryText) {
        summary.appendChild(h("span", { class: "wb-result-section-meta", text: summaryText }));
      }
      var hint = h("span", { class: "wb-result-section-hint" });
      hint.appendChild(h("span", { class: "wb-details-closed-label", text: t("Show details", "展开详情") }));
      hint.appendChild(h("span", { class: "wb-details-open-label", text: t("Hide details", "收起详情") }));
      summary.appendChild(hint);
      section.appendChild(summary);
      var card = h("section", { class: "wb-block", dataset: { block: key } });
      var renderer = BLOCK_RENDERERS[key];
      if (renderer) renderer(card, block);
      else renderGenericBlock(card, block);
      section.appendChild(card);
      sections.push(section);
      section.addEventListener("toggle", updateResultToolbar);
      container.appendChild(section);
    });
    updateResultToolbar();
  }

  function renderManifest(manifest) {
    if (!manifest || typeof manifest !== "object" || !Object.keys(manifest).length) return null;
    var det = h("details", { class: "wb-advanced" });
    det.appendChild(h("summary", { text: t("Manifest (run metadata)", "Manifest（运行元数据）") }));
    det.appendChild(h("pre", { text: JSON.stringify(manifest, null, 2) }));
    return det;
  }

  function renderDownloads(jobId, example) {
    var wrap = $("#result-downloads");
    if (!wrap) return;
    clear(wrap);
    wrap.hidden = false;
    if (example) {
      wrap.appendChild(h("a", { href: example.base + "summary.tsv", download: "", text: t("Download summary.tsv", "下载 summary.tsv") }));
      wrap.appendChild(h("a", { href: example.base + "manifest.json", download: "", text: "manifest.json" }));
      wrap.appendChild(h("a", { href: example.base + "blocks.json", download: "", text: "blocks.json" }));
      wrap.appendChild(h("a", { href: example.inputUrl, download: "", text: t("Download input FASTA", "下载输入 FASTA") }));
      wrap.appendChild(h("a", { href: example.recordUrl + "#files", text: t("All example files and notes", "全部示例文件与说明") }));
      return;
    }
    var base = "/analyze/api/jobs/" + encodeURIComponent(jobId);
    wrap.appendChild(h("a", { href: base + "/download.zip", text: t("Download ZIP", "下载 ZIP") }));
    wrap.appendChild(h("a", { href: base + "/files/manifest.json", text: "manifest.json" }));
    wrap.appendChild(h("a", { href: base + "/files/summary.tsv", text: "summary.tsv" }));
    var pageLink = $("#result-page-link");
    if (pageLink) pageLink.href = "/task-center/?jobID=" + encodeURIComponent(jobId);
  }

  function resetCopySummaryLabel() {
    var btn = $("#copy-summary");
    if (btn) btn.textContent = t("Copy summary", "复制摘要");
  }

  function updateCopySummaryButton() {
    var btn = $("#copy-summary");
    if (!btn) return;
    btn.disabled = !state.resultPayload;
    resetCopySummaryLabel();
  }

  function buildCopySummaryText() {
    var payload = state.resultPayload;
    if (!payload) return "";
    var lines = [t("PVDP Analysis Workbench", "PVDP 分析工作台")];
    if (state.jobId) lines.push(t("Job ID: ", "任务 ID：") + state.jobId);
    else if (state.exampleId) lines.push(t("Public example: ", "公开示例：") + state.exampleId);
    if (state.resultStatus) lines.push(t("Status: ", "状态：") + state.resultStatus);
    var summary = payload.summary;
    if (summary && typeof summary === "object" && !Array.isArray(summary)) {
      Object.keys(summary).forEach(function (key) {
        var value = summary[key];
        if (value === null || value === undefined || typeof value === "object") return;
        lines.push(key + ": " + fmtValue(value));
      });
      var rows = Array.isArray(summary.rows)
        ? summary.rows
        : (Array.isArray(summary.per_sequence) ? summary.per_sequence : []);
      if (rows.length) {
        lines.push(t("Per-sequence summary:", "逐序列摘要："));
        rows.forEach(function (row) {
          if (!row || typeof row !== "object") {
            lines.push("- " + fmtValue(row));
            return;
          }
          var bits = [];
          ["query_id", "status", "confidence", "best_accession", "species_ictv", "species_ncbi", "length"].forEach(function (key) {
            if (row[key] !== undefined && row[key] !== null && row[key] !== "") {
              bits.push(key + "=" + fmtValue(row[key]));
            }
          });
          if (!bits.length) {
            Object.keys(row).slice(0, 8).forEach(function (key) {
              var value = row[key];
              if (value === null || value === undefined || typeof value === "object") return;
              bits.push(key + "=" + fmtValue(value));
            });
          }
          lines.push("- " + bits.join(" | "));
        });
      }
    } else if (Array.isArray(summary)) {
      summary.forEach(function (row) { lines.push("- " + fmtValue(row)); });
    } else if (summary !== undefined && summary !== null) {
      lines.push(fmtValue(summary));
    }
    return lines.join("\n");
  }

  function renderResult(payload, jobId, example) {
    payload = payload || {};
    state.resultPayload = payload;
    state.resultStatus = (payload && payload.status) || (example ? "saved" : state.resultStatus);
    updateCopySummaryButton();
    var summaryHost = $("#result-summary");
    if (summaryHost) {
      clear(summaryHost);
      var clsBlock = payload.blocks && payload.blocks.classification;
      if (clsBlock && clsBlock.status === "uncertain") {
        var banner = h("div", { class: "wb-alert wb-alert-info", role: "status" });
        banner.appendChild(h("strong", { text: t("Uncertain result. ", "未确定结果。") }));
        var reasonText = clsBlock.reason === "too_short"
          ? t("The sequence is shorter than the minimum length", "序列短于最小长度")
          : t("Best k-mer containment is below the threshold", "最佳 k-mer containment 低于阈值");
        banner.appendChild(document.createTextNode(t(
          reasonText + ". Species-specific host/vector, symptoms, quarantine, primers and evidence lookups were withheld; a best hit, if shown, is only a similarity suggestion and not a classification.",
          reasonText + "。物种相关的宿主/媒介、症状、检疫、引物与证据查询已暂不提供；即使显示了最佳命中，也仅为相似性建议，并非分类结论。"
        )));
      }
      renderSummary(payload.summary, summaryHost);
      if (banner) summaryHost.insertBefore(banner, summaryHost.firstChild);
      var manifestEl = renderManifest(payload.manifest);
      if (manifestEl) summaryHost.appendChild(manifestEl);
    }
    var blocksHost = $("#result-blocks");
    if (blocksHost) renderBlocks(payload.blocks, blocksHost);
    renderDownloads(jobId, example || null);
    var panel = $("#result-panel");
    if (panel && typeof panel.scrollIntoView === "function") {
      try { panel.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (_) {}
    }
  }

  function showPublicExamplePanel(example) {
    var panel = $("#result-panel");
    if (!panel) return;
    hideResumeTask();
    state.resultGeneration += 1;
    state.exampleId = example.id;
    state.jobId = null;
    state.resultPayload = null;
    updateCopySummaryButton();
    state.resultStatus = "saved";
    state.resultErrors = 0;
    stopResultPolling();
    panel.hidden = false;
    var chip = document.querySelector(".wb-jobid-chip");
    if (chip) chip.hidden = true;
    updateJobIdDisplay("");
    var eyebrow = $("#result-panel .wb-eyebrow");
    if (eyebrow) {
      eyebrow.setAttribute("data-i18n", "COMPLETED PUBLIC EXAMPLE|已完成的公开示例");
      eyebrow.textContent = t("COMPLETED PUBLIC EXAMPLE", "已完成的公开示例");
    }
    var title = $("#result-title");
    if (title) {
      title.setAttribute("data-i18n", example.titleEn + "|" + example.titleZh);
      title.textContent = t(example.titleEn, example.titleZh);
    }
    var meta = $("#result-meta");
    if (meta) meta.textContent = t("Fixed snapshot · loading metadata…", "固定快照 · 正在读取元数据…");
    setStatusBadge("saved");
    var pwrap = $("#result-progress-wrap");
    if (pwrap) pwrap.hidden = true;
    var err = $("#result-error");
    if (err) { err.hidden = true; clear(err); }
    var summary = $("#result-summary");
    if (summary) clear(summary);
    var blocks = $("#result-blocks");
    if (blocks) clear(blocks);
    var dl = $("#result-downloads");
    if (dl) { dl.hidden = true; clear(dl); }
    var pageLink = $("#result-page-link");
    if (pageLink) {
      pageLink.hidden = false;
      pageLink.href = example.recordUrl;
      pageLink.setAttribute("data-i18n", "Open the public example record|打开公开示例说明");
      pageLink.textContent = t("Open the public example record", "打开公开示例说明");
    }
    var another = $("#run-another");
    if (another) {
      another.setAttribute("data-i18n", "Start a new analysis|开始新的分析");
      another.textContent = t("Start a new analysis", "开始新的分析");
    }
    updateGuideNext();
  }

  function renderPublicExampleMeta(payload, manifest) {
    var meta = $("#result-meta");
    if (!meta) return;
    var bits = [];
    if (payload.generated) bits.push(t("Snapshot: ", "快照：") + formatTime(payload.generated));
    if (payload.data_version) bits.push(t("Data version: ", "数据版本：") + payload.data_version);
    if (payload.engine_version) bits.push(t("Engine: ", "引擎：") + payload.engine_version);
    if (manifest && manifest.files) bits.push(t("Files: ", "文件数：") + Object.keys(manifest.files).length);
    bits.push(t("Read-only public example; no job was submitted.", "只读公开示例；未提交任何任务。"));
    meta.textContent = bits.join(" · ");
  }

  async function loadPublicExample(example) {
    showPublicExamplePanel(example);
    var gen = state.resultGeneration;
    function exampleCurrent() {
      return state.resultGeneration === gen && state.exampleId === example.id;
    }
    try {
      var responses = await Promise.all([
        fetch(example.base + "blocks.json", { cache: "no-store" }),
        fetch(example.base + "manifest.json", { cache: "no-store" })
      ]);
      if (!exampleCurrent()) return;
      if (!responses[0].ok) throw new Error("blocks.json: HTTP " + responses[0].status);
      if (!responses[1].ok) throw new Error("manifest.json: HTTP " + responses[1].status);
      var payload = await responses[0].json();
      var manifest = await responses[1].json();
      if (!exampleCurrent()) return;
      if (!payload || typeof payload !== "object" || !payload.blocks || typeof payload.blocks !== "object") {
        throw new Error(t("Invalid public example payload.", "公开示例数据格式无效。"));
      }
      payload.manifest = manifest;
      renderPublicExampleMeta(payload, manifest);
      renderResult(payload, null, example);
    } catch (err) {
      if (!exampleCurrent()) return;
      renderResultError(t("Could not load the public example: ", "无法加载公开示例：") + ((err && err.message) || err), null);
    }
  }

  function resetFromResult() {
    stopResultPolling();
    state.resultGeneration += 1;
    state.jobId = null;
    state.exampleId = null;
    state.resultPayload = null;
    state.resultStatus = "";
    updateCopySummaryButton();
    clearActiveJob();
    hideResumeTask();
    restoreWorkbenchChrome();
    updateJobIdDisplay("");
    var panel = $("#result-panel");
    if (panel) panel.hidden = true;
    try {
      if (window.history && window.history.replaceState) {
        window.history.replaceState({}, "", window.location.pathname);
      }
    } catch (_) {}
    clearSubmitMessages();
    clear($("#result-error"));
    clear($("#result-summary"));
    clear($("#result-blocks"));
    clear($("#result-downloads"));
    state.draftDisabled = false;
    scheduleDraftSave();
    var ta = $("#fasta-input");
    if (ta) {
      try { ta.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_) {}
      ta.focus();
    }
    updateGuideNext();
  }

  /* ------------------------------------------------------------ onboarding guide */
  var GUIDE_DONE_KEY = "pvdb_analyze_guide_v1";
  var TOUR_STEPS = [
    {
      target: "#wb-stepper",
      title: ["Four steps at a glance", "四步流程一览"],
      body: [
        "This sticky progress bar shows where you are: input a sequence, choose a tool, check parameters and submit. Step 1 is to add a sequence; the fastest way is the TMV example button at the top of the page.",
        "这条吸顶进度条显示你当前所在的位置：输入序列、选择工具、检查参数、提交任务。第 1 步是放入序列，最快的方式是页面顶部的 TMV 示例按钮。"
      ]
    },
    {
      target: "#step-1",
      title: ["Step 1 · Add your sequence", "第 1 步 · 放入序列"],
      body: [
        "Paste FASTA into the box, upload a .fa/.fasta file, load a platform record by accession, or press “Load example”. The counters under the box confirm records and length as you type.",
        "把 FASTA 粘贴到输入框、上传 .fa/.fasta 文件、按登录号载入平台记录，或点“载入示例”。输入框下方的计数会实时确认记录数和长度。"
      ]
    },
    {
      target: "#tool-list",
      title: ["Step 2 · Pick exactly one program", "第 2 步 · 只选一个程序"],
      body: [
        "Only the selected card runs. First time with one sequence? Pick End-to-End Workflow for a one-pass summary. With assembled contigs pick Virus-Identify; with a CDS alignment pick SDT or Virus-Evolution.",
        "只会运行选中的卡片。第一次用且只有一条序列？选“全流程工作流”一次看汇总；有组装 contigs 选“病毒鉴定”；有 CDS 比对选 SDT 或“病毒进化”。"
      ]
    },
    {
      target: "#step-3",
      title: ["Step 3 · Parameters (defaults are fine)", "第 3 步 · 参数（默认即可）"],
      body: [
        "Defaults suit most queries. Each field shows its default and range; open the info button for plain-language help, or press Reset defaults at any time.",
        "默认值适用于大多数查询。每个字段都标明默认值和范围；点信息按钮看通俗说明，随时可以点“恢复默认”。"
      ]
    },
    {
      target: "#step-4",
      title: ["Step 4 · Submit and read the result", "第 4 步 · 提交并查看结果"],
      body: [
        "Check the summary, then press Submit. Server jobs return a Job ID and render results above; browser-local tools open in a new tab with your FASTA handed off. Keep the Job ID to reopen the run.",
        "检查摘要后点击提交。服务器任务会生成 Job ID 并在上方显示结果；浏览器本地工具会在新标签页打开并带上 FASTA。请保留 Job ID 以便再次打开。"
      ]
    }
  ];
  var tour = { active: false, index: 0, target: null };

  function tourDone() {
    try { return !!localStorage.getItem(GUIDE_DONE_KEY); } catch (_) { return false; }
  }
  function markTourDone() {
    try { localStorage.setItem(GUIDE_DONE_KEY, String(Date.now())); } catch (_) {}
  }
  function isResultMode() {
    if (state.jobId || state.exampleId) return true;
    var panel = $("#result-panel");
    return !!(panel && !panel.hidden);
  }
  function prefersReducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (_) { return false; }
  }
  function scrollToEl(el) {
    if (!el || typeof el.scrollIntoView !== "function") return;
    try { el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" }); } catch (_) { el.scrollIntoView(); }
  }
  function setGuideNext(tone, text, actionLabel, actionKey) {
    var bar = $("#guide-next");
    if (!bar) return;
    bar.classList.remove("wb-is-ready", "wb-is-warn");
    if (tone === "ready") bar.classList.add("wb-is-ready");
    else if (tone === "warn") bar.classList.add("wb-is-warn");
    var textEl = $("#guide-next-text");
    if (textEl) textEl.textContent = text || "";
    var btn = $("#guide-next-action");
    if (btn) {
      if (actionLabel && actionKey) {
        btn.hidden = false;
        btn.textContent = actionLabel;
        btn.dataset.guideAction = actionKey;
      } else {
        btn.hidden = true;
        btn.textContent = "";
        delete btn.dataset.guideAction;
      }
    }
  }
  function updateStepper() {
    var nav = $("#wb-stepper");
    if (!nav) return;
    nav.hidden = isResultMode();
    if (nav.hidden) return;
    var v = state.validation || { empty: true, ok: false };
    var tool = currentTool();
    var paramError = tool ? validateParamValues(tool) : "";
    var current = 1;
    if (v.empty || !v.ok) current = 1;
    else if (!tool) current = 2;
    else if (paramError) current = 3;
    else current = 4;
    var currentItem = null;
    $$(".wb-stepper-item").forEach(function (item) {
      var n = Number(item.getAttribute("data-step")) || 0;
      var stateName = n < current ? "done" : (n === current ? "current" : "upcoming");
      if (n === 1 && current === 1 && !v.empty && !v.ok) stateName = "error";
      if (n === 3 && current === 3 && paramError) stateName = "error";
      item.classList.remove("wb-is-done", "wb-is-current", "wb-is-upcoming", "wb-is-error");
      item.classList.add("wb-is-" + stateName);
      if (n === current) currentItem = item;
      var link = item.querySelector(".wb-stepper-link");
      if (link) {
        if (stateName === "current") link.setAttribute("aria-current", "step");
        else link.removeAttribute("aria-current");
      }
    });
    var list = nav.querySelector(".wb-stepper-list");
    if (list && currentItem && list.scrollWidth > list.clientWidth + 1) {
      var listRect = list.getBoundingClientRect();
      var itemRect = currentItem.getBoundingClientRect();
      var target = list.scrollLeft + (itemRect.left - listRect.left) - (list.clientWidth - itemRect.width) / 2;
      target = Math.max(0, Math.min(target, list.scrollWidth - list.clientWidth));
      if (Math.abs(list.scrollLeft - target) > 2) {
        try {
          list.scrollTo({ left: target, behavior: prefersReducedMotion() ? "auto" : "smooth" });
        } catch (_) {
          list.scrollLeft = target;
        }
      }
    }
  }
  function updateGuideNext() {
    updateStepper();
    var bar = $("#guide-next");
    if (!bar) return;
    if (isResultMode()) { bar.hidden = true; return; }
    bar.hidden = false;
    if (!state.schema) {
      setGuideNext("info", t("Loading tools…", "正在加载工具…"), "", "");
      return;
    }
    var tool = currentTool();
    var v = state.validation || { empty: true, ok: false, records: [] };
    var name = tool ? toolDisplayName(tool) : "";
    if (v.empty) {
      if (tool) {
        setGuideNext("info", t(
          "Selected: " + name + ". Add FASTA in Step 1.",
          "已选：" + name + "。下一步：在第 1 步放入 FASTA。"
        ), t("Load example", "载入示例"), "load");
      } else {
        setGuideNext("info", t(
          "Add FASTA in Step 1, or try the TMV example.",
          "第 1 步：放入 FASTA，或用 TMV 示例试一次。"
        ), t("Try the TMV example", "用 TMV 示例试一次"), "demo");
      }
      return;
    }
    if (!v.ok) {
      setGuideNext("warn", t(
        "Fix the validation message in Step 1.",
        "请按第 1 步的提示修正输入。"
      ), "", "");
      return;
    }
    var records = (v.records || []).length;
    var nt = (v.totalNt || 0).toLocaleString();
    if (!tool) {
      setGuideNext("info", t(
        "Input OK: " + records + " record(s), " + nt + " nt. Pick a program in Step 2.",
        "输入有效：" + records + " 条记录，" + nt + " nt。在第 2 步选择程序。"
      ), t("Pick the recommended program", "选择推荐程序"), "pick");
      return;
    }
    var isLaunch = !!(tool.submit && tool.submit.mode === "launch");
    var paramError = isLaunch ? "" : validateParamValues(tool);
    if (paramError) {
      setGuideNext("warn", t(
        "Fix the invalid parameter marked in Step 3.",
        "请修正第 3 步标记的参数错误。"
      ), t("Review Step 3", "检查第 3 步"), "params");
      return;
    }
    if (isLaunch) {
      setGuideNext("ready", t(
        "Ready: " + name + " (browser-local). Open it in Step 4.",
        "已就绪：" + name + "（浏览器本地）。在第 4 步打开工具。"
      ), t("Go to Step 4", "前往第 4 步"), "submit");
    } else {
      setGuideNext("ready", t(
        "Ready: " + name + " · " + records + " record(s), " + nt + " nt. Review Step 4 and submit.",
        "已就绪：" + name + " · " + records + " 条记录，" + nt + " nt。检查第 4 步并提交。"
      ), t("Go to Step 4", "前往第 4 步"), "submit");
    }
  }
  function runGuideAction(key) {
    if (key === "demo") { runQuickDemo(); return; }
    if (key === "load") { loadExample(); return; }
    if (key === "params") {
      scrollToEl($("#step-3"));
      focusFirstInvalidParam();
      return;
    }
    if (key === "pick") {
      if (!state.schema) return;
      selectTool("end_to_end");
      scrollToEl($("#tool-list"));
      return;
    }
    if (key === "submit") {
      scrollToEl($("#step-4"));
      var btn = $("#submit-btn");
      if (btn && !btn.disabled) {
        try { btn.focus({ preventScroll: true }); } catch (_) { btn.focus(); }
      }
    }
  }
  async function runQuickDemo() {
    if (!state.schema) { state.pendingDemo = true; return; }
    var btn = $("#quick-demo");
    if (btn && btn.disabled) return;
    if (btn) btn.disabled = true;
    try {
      selectTool("end_to_end", true);
      await loadExample();
      scrollToEl($("#step-4"));
      var submit = $("#submit-btn");
      if (submit && !submit.disabled) {
        try { submit.focus({ preventScroll: true }); } catch (_) { submit.focus(); }
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  function clearTourTarget() {
    if (tour.target && tour.target.classList) tour.target.classList.remove("wb-tour-target");
    tour.target = null;
  }
  function hasDriverTour() {
    return !!(window.PVDPTour && typeof window.PVDPTour.start === "function"
      && window.driver && window.driver.js && typeof window.driver.js.driver === "function");
  }
  function driverTourActive() {
    return !!(hasDriverTour() && typeof window.PVDPTour.isActive === "function" && window.PVDPTour.isActive());
  }
  function endTour() {
    if (driverTourActive()) {
      try { window.PVDPTour.stop(); } catch (_) {}
    }
    tour.active = false;
    clearTourTarget();
    var card = $("#wb-tour");
    if (card) card.hidden = true;
    markTourDone();
  }
  function positionTourCard() {
    var card = $("#wb-tour");
    var target = tour.target;
    if (!card || card.hidden || !target) return;
    var vw = window.innerWidth || document.documentElement.clientWidth || 1024;
    var vh = window.innerHeight || document.documentElement.clientHeight || 768;
    var r = target.getBoundingClientRect();
    var cw = card.offsetWidth || 340;
    var ch = card.offsetHeight || 190;
    /* Keep the card clear of the fixed cookie notice (if still open) and the viewport edges. */
    var reserve = 0;
    var cookie = $("#pvdb-cookie-notice");
    if (cookie && cookie.getBoundingClientRect && cookie.getBoundingClientRect().height) {
      var cr = cookie.getBoundingClientRect();
      if (cr.top < vh && cr.bottom > 0) reserve = Math.max(0, vh - cr.top) + 8;
    }
    var limit = vh - 12 - reserve;
    var left = Math.max(12, Math.min(r.left, vw - cw - 12));
    var top = r.bottom + 12;
    if (top + ch > limit) {
      var above = r.top - ch - 12;
      top = above >= 12 ? above : Math.max(12, limit - ch);
    }
    card.style.left = left + "px";
    card.style.top = Math.max(12, top) + "px";
  }
  function renderTourStep() {
    if (!tour.active) return;
    var step = TOUR_STEPS[tour.index];
    if (!step) { endTour(); return; }
    var card = $("#wb-tour");
    if (!card) return;
    clearTourTarget();
    var target = $(step.target);
    if (!target) {
      tour.index += 1;
      if (tour.index >= TOUR_STEPS.length) { endTour(); return; }
      renderTourStep();
      return;
    }
    tour.target = target;
    target.classList.add("wb-tour-target");
    var count = $("#wb-tour-count");
    if (count) count.textContent = t(
      "GUIDED TOUR · STEP " + (tour.index + 1) + " OF " + TOUR_STEPS.length,
      "使用引导 · 第 " + (tour.index + 1) + " / " + TOUR_STEPS.length + " 步"
    );
    var title = $("#wb-tour-title");
    if (title) title.textContent = pickText(step.title[0], step.title[1]);
    var body = $("#wb-tour-body");
    if (body) body.textContent = pickText(step.body[0], step.body[1]);
    var prev = $("#wb-tour-prev");
    if (prev) {
      prev.hidden = tour.index === 0;
      prev.textContent = t("Back", "上一步");
    }
    var next = $("#wb-tour-next");
    if (next) next.textContent = tour.index === TOUR_STEPS.length - 1 ? t("Finish", "完成") : t("Next", "下一步");
    var skip = $("#wb-tour-skip");
    if (skip) skip.textContent = t("Skip tour", "跳过引导");
    card.hidden = false;
    if (prefersReducedMotion()) {
      var y = target.getBoundingClientRect().top + (window.pageYOffset || 0) - 120;
      try { window.scrollTo(0, Math.max(0, y)); } catch (_) {}
    } else {
      scrollToEl(target);
    }
    positionTourCard();
    setTimeout(positionTourCard, 60);
    setTimeout(positionTourCard, 380);
    setTimeout(positionTourCard, 700);
    if (next) {
      try { next.focus({ preventScroll: true }); } catch (_) { next.focus(); }
    }
  }
  function startTour() {
    if (hasDriverTour()) {
      if (driverTourActive()) return;
      try { window.PVDPTour.start("analyze", { auto: false }); } catch (_) {}
      return;
    }
    var card = $("#wb-tour");
    if (!card) return;
    tour.active = true;
    tour.index = 0;
    renderTourStep();
  }
  function tourNext() {
    if (!tour.active) return;
    if (tour.index >= TOUR_STEPS.length - 1) { endTour(); return; }
    tour.index += 1;
    renderTourStep();
  }
  function tourPrev() {
    if (!tour.active || tour.index <= 0) return;
    tour.index -= 1;
    renderTourStep();
  }
  function maybeAutoStartTour() {
    if (hasDriverTour()) return;
    if (tourDone() || isResultMode()) return;
    startTour();
  }

  /* ------------------------------------------------------------ boot */

  function showSchemaError(err) {
    var box = $("#schema-error");
    var guideBar = $("#guide-next");
    if (guideBar) guideBar.hidden = true;
    if (box) {
      box.hidden = false;
      var detail = h("div", { class: "wb-muted", text: String((err && err.message) || err || "") });
      box.appendChild(detail);
    }
    var list = $("#tool-list");
    if (list) clear(list);
    var label = $("#submit-label");
    if (label) label.textContent = t("Workbench unavailable", "工作台不可用");
    var btn = $("#submit-btn");
    if (btn) btn.disabled = true;
  }

  async function loadSchema() {
    try {
      var res = await fetch(SCHEMA_URL, { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      var data = await res.json();
      if (!data || !Array.isArray(data.tools) || !data.tools.length) {
        throw new Error("invalid analysis_tools.json");
      }
      state.schema = data;
      state.tools = data.tools.slice().sort(function (a, b) {
        return (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.id).localeCompare(String(b.id));
      });
      renderToolList();
      var handoffTool = "";
      if (pendingHandoff) {
        var handoffRec = pendingHandoff;
        pendingHandoff = null;
        handoffTool = handoffRec.tool ? String(handoffRec.tool) : "";
        applyFastaHandoff(handoffRec);
      }
      var draftRestored = restoreDraftIfAvailable();
      var requested = "";
      try { requested = new URLSearchParams(window.location.search).get("tool") || ""; } catch (_) {}
      var requestedIds = [requested, handoffTool];
      var preset = null;
      for (var ri = 0; ri < requestedIds.length && !preset; ri++) {
        if (!requestedIds[ri]) continue;
        preset = state.tools.filter(function (x) { return x.id === requestedIds[ri]; })[0] || null;
      }
      if (preset) {
        selectTool(preset.id, true);
      } else if (draftRestored && currentTool()) {
        selectTool(currentTool().id, true);
      } else {
        state.selectedId = null;
        renderToolDescription(null);
        renderParams(null);
        updateProteinToggle(null);
        validateAndUpdate();
      }
      updateGuideNext();
      if (state.pendingDemo) {
        state.pendingDemo = false;
        runQuickDemo();
      }
      maybeAutoStartTour();
    } catch (err) {
      showSchemaError(err);
    }
  }

  function bindEvents() {
    var map = $("#wb-flowmap");
    if (map) {
      // Keep direct links to existing jobs and preselected tools focused on their content.
      var query = new URLSearchParams(window.location.search);
      if (location.hash !== "#wb-flowmap" &&
          (query.has("tool") || query.has("jobID") || query.has("jobid") || query.has("acc") || query.has("accession") || query.has("example") || /^#step-/.test(location.hash))) {
        map.open = false;
      }
      map.addEventListener("click", function (event) {
        var link = event.target.closest("a[data-pick-tool]");
        if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        var id = link.dataset.pickTool;
        if (!state.tools.some(function (tool) { return tool.id === id; })) return;
        event.preventDefault();
        selectTool(id);
        var input = $("#fasta-input");
        var target = input.value.trim() ? $("#tool-description") : input;
        if (target !== input) target.tabIndex = -1;
        target.focus({ preventScroll: true });
        scrollToEl(target);
      });
    }
    var ta = $("#fasta-input");
    if (ta) {
      ta.addEventListener("input", function () {
        if (state.undoClear) hideUndoClear();
        state.touched = true;
        clearSubmitMessages();
        validateAndUpdate();
        scheduleDraftSave();
      });
    }
    var file = $("#fasta-file");
    if (file) file.addEventListener("change", handleFileChange);
    var loadBtn = $("#load-example");
    if (loadBtn) loadBtn.addEventListener("click", loadExample);
    var accBtn = $("#load-accession");
    if (accBtn) accBtn.addEventListener("click", function () { loadPlatformAccession(); });
    var accInput = $("#platform-accession");
    if (accInput) {
      accInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          loadPlatformAccession();
        }
      });
    }
    var clearBtn = $("#clear-input");
    if (clearBtn) clearBtn.addEventListener("click", clearInput);
    var undoBtn = $("#undo-clear-btn");
    if (undoBtn) undoBtn.addEventListener("click", undoClearInput);
    var undoDismiss = $("#input-undo-dismiss");
    if (undoDismiss) undoDismiss.addEventListener("click", hideUndoClear);
    var stepOne = $("#step-1");
    if (stepOne) {
      var dragDepth = 0;
      function hasFileDrag(e) {
        var dt = e && e.dataTransfer;
        if (!dt || !dt.types) return false;
        return Array.prototype.indexOf.call(dt.types, "Files") !== -1;
      }
      stepOne.addEventListener("dragenter", function (e) {
        if (!hasFileDrag(e)) return;
        e.preventDefault();
        dragDepth += 1;
        stepOne.classList.add("wb-is-dragging");
      });
      stepOne.addEventListener("dragover", function (e) {
        if (!hasFileDrag(e)) return;
        e.preventDefault();
        try { e.dataTransfer.dropEffect = "copy"; } catch (_) {}
        stepOne.classList.add("wb-is-dragging");
      });
      stepOne.addEventListener("dragleave", function (e) {
        if (!hasFileDrag(e)) return;
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) stepOne.classList.remove("wb-is-dragging");
      });
      stepOne.addEventListener("drop", function (e) {
        if (!hasFileDrag(e)) return;
        e.preventDefault();
        dragDepth = 0;
        stepOne.classList.remove("wb-is-dragging");
        var files = e.dataTransfer && e.dataTransfer.files;
        if (files && files.length) loadFastaFile(files[0]);
      });
    }
    var resetBtn = $("#reset-defaults");
    if (resetBtn) resetBtn.addEventListener("click", resetDefaults);
    var protein = $("#protein-toggle");
    if (protein) {
      protein.addEventListener("change", function () {
        state.proteinInput = !!protein.checked;
        state.touched = true;
        validateAndUpdate();
        scheduleDraftSave();
      });
    }
    var form = $("#wizard");
    if (form) {
      form.addEventListener("submit", onSubmit);
      form.addEventListener("keydown", function (e) {
        if (e.key !== "Enter") return;
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          submitWorkbenchForm();
          return;
        }
        if (e.defaultPrevented) return;
        var target = e.target;
        if (!target || target.tagName !== "INPUT") return;
        if (target.type === "checkbox" || target.type === "radio" ||
            target.type === "file" || target.type === "submit") return;
        e.preventDefault();
      });
    }
    var discardDraftBtn = $("#draft-discard-btn");
    if (discardDraftBtn) discardDraftBtn.addEventListener("click", discardDraft);
    var dismissDraftBtn = $("#draft-dismiss-btn");
    if (dismissDraftBtn) dismissDraftBtn.addEventListener("click", dismissDraftNotice);
    var another = $("#run-another");
    if (another) another.addEventListener("click", resetFromResult);
    var copyJob = $("#copy-jobid");
    if (copyJob) {
      copyJob.addEventListener("click", function () {
        var id = state.jobId || "";
        if (!id) return;
        copyText(id).then(function (ok) {
          copyJob.textContent = ok ? t("Copied", "已复制") : t("Copy failed", "复制失败");
          setTimeout(function () {
            copyJob.textContent = t("Copy ID", "复制 ID");
          }, 1400);
        });
      });
    }
    var copySummary = $("#copy-summary");
    if (copySummary) {
      copySummary.addEventListener("click", function () {
        var text = buildCopySummaryText();
        if (!text) return;
        copyText(text).then(function (ok) {
          copySummary.textContent = ok ? t("Summary copied", "已复制摘要") : t("Copy failed", "复制失败");
          setTimeout(function () {
            if (copySummary) copySummary.textContent = t("Copy summary", "复制摘要");
          }, 1600);
        });
      });
    }
    var resumeClose = $("#resume-task-close");
    if (resumeClose) {
      resumeClose.addEventListener("click", function () {
        clearActiveJob();
        hideResumeTask();
      });
    }
    var guideStart = $("#guide-start");
    if (guideStart) guideStart.addEventListener("click", function () {
      if (tour.active || driverTourActive()) endTour(); else startTour();
    });
    var heroGuide = $("#hero-guide-start");
    if (heroGuide) heroGuide.addEventListener("click", function () { startTour(); });
    var quickDemo = $("#quick-demo");
    if (quickDemo) quickDemo.addEventListener("click", function () { runQuickDemo(); });
    var guideAction = $("#guide-next-action");
    if (guideAction) guideAction.addEventListener("click", function () {
      runGuideAction(guideAction.dataset.guideAction || "");
    });
    var tourCard = $("#wb-tour");
    if (tourCard) {
      tourCard.addEventListener("click", function (e) {
        var el = e.target;
        if (!el || !el.id) return;
        if (el.id === "wb-tour-next") tourNext();
        else if (el.id === "wb-tour-prev") tourPrev();
        else if (el.id === "wb-tour-skip") endTour();
      });
    }
    document.addEventListener("keydown", function (e) {
      if (!tour.active) return;
      if (e.key === "Escape") { e.preventDefault(); endTour(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); tourNext(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); tourPrev(); }
    });
    window.addEventListener("resize", function () { if (tour.active) positionTourCard(); });
    window.addEventListener("scroll", function () { if (tour.active) positionTourCard(); }, { passive: true });
    window.addEventListener("pagehide", flushDraftSave);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") flushDraftSave();
    });
  }

  function boot() {
    bindEvents();
    pendingHandoff = consumeFastaHandoff();
    document.addEventListener("pvdb:langchange", function () {
      if (!state.schema) return;
      renderToolList();
      if (state.selectedId) {
        selectTool(state.selectedId, true);
      } else {
        renderToolDescription(null);
        renderParams(null);
        updateProteinToggle(null);
        validateAndUpdate();
      }
      if (state.exampleId && PUBLIC_EXAMPLES[state.exampleId]) {
        loadPublicExample(PUBLIC_EXAMPLES[state.exampleId]);
      }
      updateSubmitButton();
      updateGuideNext();
      resetCopySummaryLabel();
      if (tour.active) renderTourStep();
    });
    loadSchema();
    var params = new URLSearchParams(window.location.search);
    var jobId = params.get("jobID") || params.get("jobid");
    var exampleKey = params.get("example") || "";
    var publicExample = exampleKey && PUBLIC_EXAMPLES[exampleKey] ? PUBLIC_EXAMPLES[exampleKey] : null;
    var accessionParam = (params.get("accession") || params.get("acc") || "").trim();
    if (jobId && validJobId(jobId)) {
      startResultMode(jobId);
    } else if (publicExample) {
      loadPublicExample(publicExample);
    } else {
      var panel = $("#result-panel");
      if (panel) panel.hidden = true;
      var saved = loadActiveJob();
      if (saved && jobIsFresh(saved)) {
        var st = String(saved.status || "").toLowerCase();
        if (st === "queued" || st === "running" || st === "loading") {
          try {
            window.history.replaceState({}, "", "/analyze/?jobID=" + encodeURIComponent(saved.job_id));
          } catch (_) {}
          startResultMode(saved.job_id);
        } else {
          showResumeTask(saved);
        }
      }
    }
    renderStats(state.validation);
    updateSubmitButton();
    if (accessionParam) {
      var accField = $("#platform-accession");
      if (accField) accField.value = accessionParam;
      loadPlatformAccession(accessionParam);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.PVDBAnalyze = {
    state: state,
    parseFasta: parseFasta,
    copyText: copyText,
    getPath: getPath,
    startResultMode: startResultMode,
    loadPublicExample: loadPublicExample,
    resetFromResult: resetFromResult,
    loadPlatformAccession: loadPlatformAccession,
    collectParams: collectParams,
    updateGuideNext: updateGuideNext,
    saveDraftNow: saveDraftNow,
    discardDraft: discardDraft,
    startTour: startTour,
    endTour: endTour
  };
})();
