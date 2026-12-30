# PVDB agent runtime (`src/agent/agent_runtime`)

Hosted, token-authenticated agent surface for the Plant Virus Database Platform:
a **101-tool** registry shared by a Streamable-HTTP **MCP server** (`/mcp`) and an
in-product **LLM tool-calling loop** (`agent_loop.py`). It does not replace the
existing systems; it wraps them:

| Existing piece | Role in the agent stack |
|---|---|
| `src/web/api_gateway` `/api/v1` | read-only data tools (`api_catalog`, `dataset_query`, `get_record`, `virus_profile`, `get_sequence`, …) |
| `tools/analyze_jobs` (`/analyze/api/jobs`) | `submit_analysis` → `get_analysis_status` → `get_analysis_result` |
| `data/site/analysis_tools.json` | single source of truth for `list_analysis_tools` / `plan_local_analysis` |
| `src/tools/virus_primer/agent_api.py` | deterministic no-LLM planner (plan → confirm → run) kept as fallback/audit contract |
| `src/knowledge/rag` | DeepSeek endpoint; `DeepSeekClient` here reuses the same key/model env vars |

## Why this shape

Patterns borrowed from PhageAgent-MCP (reviewed 2026-12-18):

- **Personal tokens** `pvdb_ak_...`: secret shown once, SHA-256 stored,
  90-day expiry, revocable, listable without secrets, per-token daily byte
  quota (default 2 GiB) → HTTP 429 with `Retry-After`. Each token carries a
  **scope**: `read` (default; `tools/list` exposes only read-only tools and a
  side-effecting `tools/call` returns HTTP 403 `insufficient_scope`) or
  `write` (also allows `submit_analysis`, `submit_task`, `design_primers`,
  `classify_contigs`, …). Pre-scope tokens migrate to `read`.
- **Uniform envelope** on every tool: `{tool, data, provenance{source,
  snapshot{checked_on}, retrieved_at}, limits{returned_rows, truncated},
  notes}`; failures `{error:{code, message, help_url?}}`; MCP `isError=true`;
  `null` means unknown, never zero.
- **Tool egress/cost labels** (`tool_policy.py`): every tool carries
  `cost_class` (`free` / `network` / `compute` / `model`), `open_world` and a
  human-readable `egress` destination. MCP annotations expose `openWorldHint`;
  confirmation cards show the destination, class and a bounded parameter
  summary. External scholarly APIs (PubMed/OpenAlex/Crossref/…) are
  `network` + `open_world`; job tools are `compute`; `knowledge_query`
  (local RAG → DeepSeek) is `model`.
- **Reviewable answers**: `review.py` builds a deterministic `review` block
  (tools, dataset, filters/query parameters, snapshot, row counts, claim
  support) plus a `review` presentation card; numeric answers must quote
  backend-computed tool values.
- **Recoverable failures**: error envelopes carry `next_steps` (`recovery.py`);
  task `status` returns `next_actions`/`recoverable`, and `retry_analysis`
  resumes a live provider job or reruns stored input without losing the task.
- **Compaction with recovery paths** (`artifacts.py` + `compaction.py`):
  large tool results are persisted (owner-scoped `art_...` refs, default under
  `/var/lib/pvdb-agent/agent_artifacts` or `PVDB_AGENT_ARTIFACT_DIR`) and older
  consumed tool results are stubbed via micro-compact while the newest 3 stay
  verbatim; `payload=user` checkpoints reference a full transcript artifact;
  `read_persisted_result` pages artifacts back; the in-product loop also offers
  a harness `compact` pseudo-tool (opt-in `enable_compact_tool=True`).
- **Goal evaluator** (`goal.py`): an optional `goal` field on `/api/agent/chat`
  (`{"condition": "...", "max_blocks": 2}` or a string) adds a session-scoped
  completion condition; an independent tool-less evaluator judges the stop
  boundary (`allow` / `block` with reason fed back into the loop / `impossible`
  / `defer` when tasks are pending / `error`), bounded by `max_blocks`; outcomes are surfaced as
  `payload["goal"]` and session events. Production `AgentLoop` runs default to
  `MAX_STEPS_DEFAULT = 16` steps; deep analysis explicitly passes a relaxed
  24-step evidence-loop cap, and `max_steps=None` remains an explicit escape
  hatch for unbounded benchmark/development runs.
- **Feedback metrics**: `POST /api/agent/feedback` records explicit
  (`up`/`down` or 1–5) and implicit feedback counters (no free text/user ids);
  `/api/agent/metrics` exposes `feedback.total/positive_rate/by_reason`.
- **Data-egress consent** (`egress.py`, in-product chat): uploading files,
  attaching files to a chat turn or running deep analysis triggers a notice
  (`egress` block with model provider + local alternatives such as
  `/local-workbench.html`, `/tools/sdt/`, `/tools/phylo/`,
  `/tools/wasm-consensus/`, `/tools/walrus/`, `/docking/wasm/`). Policy via
  `PVDB_AGENT_EGRESS_CONSENT`: `enforce` (default; requires `egress_ack=true`,
  else HTTP 428 `egress_consent_required`), `warn` (notice only) or `off`.
- **LLM runtime adapters + middleware** (`llm_runtime.py`):
  `LlmRuntime.register_adapter(...)` maps `server` / `ofm` / `custom`
  providers to concrete clients; `RuntimeLlmClient` wraps callable +
  `stream_chat` with an onion middleware chain (`fn(request, call_next)`), so
  budget/redaction/retry/tracing extensions do not touch `AgentLoop`.
  Default trace middleware records `llm.call` / `llm.stream` spans; provider
  validation, IP pinning and retries stay inside the existing clients.
- **Prefix-frozen prompt assembly** (`prompt_sections.py` + `agent_loop.py`):
  stable sections (`base_rules`, `runtime_policy`, `approval_policy`,
  `public_identity`, `project_instructions`, `skill_catalog`) are rendered
  first in a byte-stable prefix; volatile sections (`memory`,
  `solution_memory`, lazy skill suggestions, state/evidence, style/language)
  follow in dynamic order. `assemble_system_prompt_parts()` / `payload
  ["prompt_freeze"]` expose `stable_prefix_sha256`, `dynamic_sha256`,
  `tool_schema_sha256` and section names for cache verification.
- **Event-log single projection** (`session_events.py`):
  all model-visible messages (system/goal/history/hook/task notifications/
  user/assistant/tool/internals) are logged as semantic events;
  `project_messages(events)` anchors on the last `request/header` snapshot and
  folds subsequent events to reconstruct the complete transcript including the
  final answer (`WorkspaceStore.project_conversation_messages`,
  `SessionEventLog.project`, `replay_agent_session.py --full-transcript`);
  legacy `derive_messages` keeps request-snapshot semantics for fixtures.
- **Lightweight durable turn inbox + conversation lock** (`agent_workspace.py`
  + `/api/agent/chat(/stream)`): `agent_turn_inbox` keyed by owner + optional
  `request_id` (body or `X-Request-Id`, 1-80 chars) with lease/stale takeover;
  duplicate requests replay the stored response (`X-Idempotent-Replay: 1`,
  stream replay emits a done event) without a second LLM call; same
  conversation requests serialize via `agent_conversation_locks`, cross
  conversation requests stay parallel; errors release the lock in
  `after_request`/worker finalization. Env: `PVDB_AGENT_TURN_INBOX` (default 1),
  `PVDB_AGENT_TURN_LOCK_WAIT_S` (30), `PVDB_AGENT_TURN_LEASE_S` (600).
- **Durable turn checkpoints** (`agent_turn_checkpoints` in the workspace DB):
  after each completed tool round `AgentLoop` writes a bounded mid-turn
  snapshot (messages, steps, observed payloads, tool budgets, todos and active
  lazy-tool exposure) keyed by owner + `request_id`.  If a worker/request dies
  and the same `request_id` is retried (`failed` inbox row or expired lease),
  `claim_turn` returns the checkpoint and the runtime resumes after the last
  finished tool round instead of re-calling completed tools; deep analysis's
  research phase shares the same checkpoint.  Responses and ledger meta expose
  `resumed_from_checkpoint`, and the session log records `turn/resume`.
  `complete_turn` deletes the checkpoint, `fail_turn` keeps it for resume,
  checkpoints over 1.5M chars are rejected (safe fresh retry), and
  `WorkspaceStore.cleanup()` sweeps stale checkpoints with history retention.
  Env: `PVDB_AGENT_CHECKPOINT` (default 1).
- **Deliverable acceptance gate** (`acceptance.py`):
  deterministic `evaluate_acceptance()` checks non-empty answer, verification
  gaps/high-risk warnings/unsupported claims/unresolved conflicts, truncation
  advisory, and optional request contract `acceptance`
  (`require_tools`, `require_citations`, `min_citations`, `required_terms`,
  `forbid_phrases`, `min_answer_chars`, `forbid_truncated`); contract failures
  trigger the one bounded revision pass, and an unrepaired failure downgrades
  the answer (`answer_status=unverified`, `verification.checks.acceptance`)
  instead of surfacing it as accepted.
- **Async tasks**: `submit_analysis` returns `task_id` at once; optional
  `idempotency_key`; status/progress/stage; result with deliverable links;
  cancel; `bg_id` background placeholder; task DAG via `depends_on`/`blocked`
  with automatic release on dependency completion, worker `claim`
  (`claimed_by`/`claimed_at`), and `task_notification` delivery on the next
  chat turn (unseen completions/failures/cancellations/releases are injected
  as trusted server facts, marked delivered once shown).
- **Hooks / planning / snip** (`hooks.py`, `agent_loop.py`): generic
  `HookBus` lifecycle hooks (`user_prompt_submit`, `pre_tool_use`,
  `post_tool_use`, `stop`) with deployment deny rules
  (`PVDB_AGENT_DENY_TOOLS`) and optional static context
  (`PVDB_AGENT_HOOK_CONTEXT`); `todo_write` checklist pseudo-tool with
  validation + periodic reminders; message-count snip archive
  (`transcript_snip` artifact) alongside micro-compact/compact.
- **Lazy skills**: with `PVDB_AGENT_SKILL_TOOL=1` (default) and
  `PVDB_AGENT_SKILL_LAZY=1` (default), router-selected skills are suggested by
  name only and loaded on demand via the read-only `load_skill` tool; set
  `PVDB_AGENT_SKILL_LAZY=0` for eager pre-injection.
- **Typed owner memory + notes** (`memory_store.py`): four core kinds
  (`user`/`feedback`/`project`/`reference`) plus `persona`/`entity`, explicit
  extraction → admission → consolidation cycle, secret rejection, untrusted
  DATA prompt section, `/api/agent/memory` (GET/POST/DELETE, `action:extract`),
  and structured notes via `note_save` (internal write, write scope, no
  external mutation) / `note_search`.
- **Scheduled work** (`cron.py`): owner-scoped jobs with `every:<seconds>` or
  5-field UTC cron, `task` or `notification` actions, `due`/`run_due`,
  optional `CronScheduler` (`PVDB_AGENT_CRON_AUTOSTART=1`), `/api/agent/cron`
  (GET/POST/PATCH/DELETE, `{"action":"run_due"}`).
- **Workflow journal cache**: read-only workflow/agent steps are cached by a
  content hash of workflow+inputs+step+args in `agent_workflow_journal`
  (`cache_hits`, `cached_from_run_id`), and `/api/agent/workflows/run` accepts
  `resume_from_run_id` to continue a failed run from its completed prefix
  (mutating steps are never served from cache).
- **Context assembly** (`context_builder.py`): deterministic relevance +
  recency scoring with `reserve_ratio` and explicit `[State]` / `[Evidence]`
  prompt blocks (`PVDB_AGENT_CONTEXT_STATE_CHARS`,
  `PVDB_AGENT_CONTEXT_RESERVE_RATIO`); summary carries `context_builder`.
- **MCP Resources/Prompts**: read-only `pvdb://agent/guide`,
  `pvdb://agent/tools`, `pvdb://agent/snapshot` resources and four read-only
  prompts (`plant_virus_profile`, `dataset_compare`, `sequence_prescreen`,
  `literature_review`) alongside tools.
- **Signed audit receipts** (`receipts.py`): Ed25519 + canonical JSON
  (JCS-compatible) + per-owner sha256 hash chain in `agent_receipts`, storing
  digests/metadata only; approval receipts bind a tool+args digest to the
  recorded request/decision; `/api/agent/receipts?verify=1`. A receipt proves
  attribution/integrity/order and recorded approval state, not answer
  correctness or policy compliance. Disable with `PVDB_AGENT_RECEIPTS=0`.
- **Tracing** (`tracing.py`): local span recorder (`agent.turn`,
  `agent.tool`) with optional JSONL (`PVDB_AGENT_OTEL_JSONL`) and optional
  OpenTelemetry export when the SDK is installed (`PVDB_AGENT_OTEL=1`,
  `PVDB_AGENT_OTEL_ENDPOINT`; `Tracer.flush()/shutdown()`; verified with a local
  OTLP HTTP collector). Optional packages: `jcs` (RFC 8785 canonicalization),
  `opentelemetry-api`, `opentelemetry-sdk`, `opentelemetry-exporter-otlp-proto-http`.
- **Research binding + eval loop**: DeepResearch facts are bound to
  subtasks/report sections (`research_binder.py`, `binding_verification`,
  `note_refs` via NoteTool); offline regression summaries + online feedback
  metrics feed `scripts/agent_eval_loop.py`; RAG end-to-end
  faithfulness/citation-support/context-precision + light contextual
  compression live in `rag_metrics.py` + `scripts/eval_rag_end_to_end.py`.
- **Docs ↔ tools CI guard**: `check_docs.py` fails when the README tool table
  (between `<!-- tools:begin -->` / `<!-- tools:end -->`) or any "N tools"
  phrase disagrees with the registry.

## Tools

<!-- tools:begin -->
| Tool | Read-only | What it does |
|---|---|---|
| `seqkit_stats` | yes | Aggregate record counts and lengths; all_stats=true adds quartiles, N50/L50, gaps, GC and applicable FASTQ quality metrics |
| `seqkit_validate` | yes | Check FASTA/FASTQ structure and quality lengths |
| `seqkit_file_info` | yes | Size and SHA-256 of analyzed UTF-8 text |
| `seqkit_report` | yes | Aggregate CSV and HTML reports; all_stats=true includes extended metrics |
| `openalex_search_works` | yes | Search scholarly works by topic |
| `openalex_get_work` | yes | Look up a work by DOI or OpenAlex W ID |
| `openalex_citations` | yes | Find papers citing a DOI or W ID |
| `openalex_references` | yes | Find references cited by a DOI or W ID |
| `openalex_search_authors` | yes | Search OpenAlex author identities |
| `openalex_get_author` | yes | Look up an OpenAlex A ID |
| `openalex_venue_info` | yes | Find journals by name, ISSN or S ID |
| `arxiv_search` | yes | Search arXiv preprint metadata |
| `arxiv_get_papers` | yes | Look up preprints by bare arXiv IDs |
| `crossref_get_work` | yes | Verify DOI metadata against Crossref |
| `europepmc_search` | yes | Search Europe PMC for DOI and PMID metadata |
| `pubmed_search` | yes | Search PubMed citations and return verified PMIDs |
| `pubmed_fetch` | yes | Get PubMed bibliographic metadata by a single PMID |
| `ols_terms` | yes | Find candidate ontology terms and IDs in EBI OLS |
| `ols_ontologies` | yes | Look up EBI OLS ontology metadata by short code such as PO |
| `ictv_ontology_resolve` | yes | Resolve a virus name/abbreviation/ICTV ID/VMR ID/ICTV IRI to the current ICTV taxon in the EVORA/ICTV Ontology (EBI OLS4), with rank, lineage, synonyms/previous names and obsolete replacement chains |
| `ictv_ontology_history` | yes | List MSL release versions (names, ICTV IDs, obsolete flags, replacements, IRIs) recorded for a virus taxon in the EVORA/ICTV Ontology |
| `pvdp_visual_evidence` | yes | Attributed symptom photos and descriptions by exact name |
| `pvdp_dictionary` | yes | Dataset fields, keys and counting units |
| `pvdp_output_guide` | yes | Expected workbench output files and columns, not job status |
| `pvdp_dashboard` | yes | Precomputed platform record counts by scope and series |
| `website_capabilities` | yes | Search/get/list public website routes, features, datasets, parameters, controls, visual components and Agent tools |
| `data_catalog` | yes | Versioned Data Catalog: dataset field types/units/definitions, filter/search flags, field glossary and cross-route filter rules |
| `metric_semantics` | yes | Metric registry and platform metric semantics: units, scope/denominator, formula, caveat and versioned values |
| `site_visual_dashboard` | yes | Build a native multi-panel in-chat dashboard (map, hosts, photos, structures, tree, genome, network, literature) with per-panel SSE events |
| `show_site_view` | yes | Offer a typed single-view navigation card (map, distribution, photos, profile, tree, molecular, structure) |
| `website_current_page` | yes | Get current website page and active component |
| `website_read_state` | yes | Read the bounded live Website State Tree |
| `website_list_components` | yes | List live page components and actions |
| `website_get_selection` | yes | Get current selected entity/row/component |
| `website_get_filters` | yes | Get active filters and controls |
| `website_get_visible_data` | yes | Get visible component preview data |
| `website_get_chart_state` | yes | Get chart/view states and controls |
| `website_state_diff` | yes | Diff before/after Website State Tree snapshots |
| `website_restore_state` | yes | Prepare restore plan from a previous snapshot |
| `compute_workspace_info` | yes | Get the user's isolated Research Computing workspace layout, quotas, read-only `/data/full` & `/data/ref` and data version |
| `compute_data_assets` | yes | List public FULL/REF data assets available read-only to compute jobs |
| `compute_run_python` | yes | Run Python in the user's isolated workspace with raw data read-only, no network, saved script/logs/outputs/provenance (sync or background) |
| `compute_job_status` | yes | Get computing job status, stage/progress, outputs, verification and provenance |
| `compute_list_jobs` | yes | List saved computing jobs for the current workspace project |
| `compute_read_artifact` | yes | Preview a text artifact (script, CSV/TSV/JSON, log) from a computing job; binary files return metadata |
| `api_catalog` | yes | List datasets/doc endpoints; call first |
| `read_persisted_result` | yes | Page back a large tool result saved during compaction (`art_...` ref, owner-scoped) |
| `note_save` | no | Create/update an owner-scoped structured note (project brief, deep-research source notes; internal write — requires write scope, no external mutation) |
| `note_search` | yes | Search this owner's saved structured notes by title/body/tags |
| `dataset_query` | yes | Filter/search/sort/page any dataset |
| `get_record` | yes | Fetch one record by primary key |
| `fetch_document` | yes | Fetch a non-paginated `/api/v1` JSON document |
| `global_search` | yes | Cross-module keyword search |
| `resolve_virus_name` | yes | Common name → ICTV canonical species name |
| `virus_profile` | yes | One-call cross-module virus profile |
| `onekp_association` | yes | OneKP virus-host association category for a virus (and optional host) |
| `agentic_retrieval` | yes | Iterative graded RAG retrieval (grade -> rewrite -> re-search -> merge) |
| `find_viruses_with_structures` | yes | Deterministic family/vector/host filter + structures_index.tsv counts in one call |
| `get_sequence` | yes | FASTA/JSON residues for ≤20 accessions |
| `aggregate_dataset` | yes | Grouped counts by 1–3 columns with filters/q/limit |
| `cohort_report` | yes | Cohort size + sample rows + optional breakdowns |
| `get_structures` | yes | Structures section + dataset pointers for a virus |
| `suggest_names` | yes | Fuzzy name/term suggestions across the global index |
| `search_primers` | yes | Search the in-silico primer catalog (PCR/qPCR/LAMP/TILED) |
| `search_diseases` | yes | Search PVDB-D disease entities with evidence tiers |
| `get_control_measures` | yes | Search PVDB-M control & detection records |
| `get_molecular_phylogeny` | yes | ICTV molecular phylogeny metadata for one virus family |
| `sequence_stats` | yes | Local GC/AT/N%, ambiguous bases and six-frame ORF stats |
| `knowledge_query` | yes | Ask the curated plant-virus knowledge base (RAG answer + citations) |
| `knowledge_search` | yes | Passage-level RAG search over ICTV, DPV, CountryRegs, Papers abstracts, ViroidDB and Antivirals with source/section/DOI/PMID provenance |
| `literature_fulltext` | yes | Search 6,525 PVDP AI-deep-read curated papers with full-text extracts (overview/methods/results/discussion, abstract, DOI/PMID, virus/host/vector) |
| `docking_catalog` | yes | Browse docking receptor/ligand catalog (read-only) |
| `sra_query` | yes | Query local SRA virus-host/plant/insect surveillance summaries |
| `sra_summary` | yes | Overview statistics for the local SRA plant-virus surveillance module |
| `sra_candidates` | yes | Query SRA candidate plant/insect host detections by side/tier/family/q |
| `sra_triples` | yes | Query SRA virus-plant-insect co-occurrence triples and summaries |
| `sra_taxon_search` | yes | Search SRA host/virus taxa across plant/insect sides |
| `serratus_query` | yes | Query Serratus plant-virus discovery views: overview, candidates, hosts, family/OTU/novelty/contig tables |
| `serratus_sequence` | yes | Fetch a Serratus OTU/contig FASTA sequence |
| `design_primers` | no | Submit FASTA to the primer-design service (returns job_id/links) |
| `classify_contigs` | no | Submit FASTA contigs to Identify classification service |
| `build_ncbi_submission` | no | Build GenBank submission package via ncbisub (upload/batch/job; chat attachments or built-in examples) |
| `similarity_search` | yes | Async BLAST vs VMR MSL41 reference (TaxaBLAST); search_id |
| `get_similarity_result` | yes | Paged hits/status of a similarity_search (7-day retention) |
| `list_analysis_tools` | yes | Analyze schema: tools, params, defaults, ranges |
| `plan_local_analysis` | yes | Curl/API plan for running a tool locally (nothing executed) |
| `submit_analysis` | no | Submit FASTA to `/analyze/api/jobs` (tool id + params) |
| `get_analysis_status` | yes | Task status/progress/stage + retry hint |
| `wait_for_analysis` | yes | Poll a task until terminal or timeout (≤60 s) |
| `get_analysis_events` | yes | Task lifecycle event log for this token |
| `get_analysis_result` | yes | Summary, manifest, deliverable links when complete |
| `export_task_result` | yes | Export a completed task: markdown / self-contained html report (inline SVG tree) / csv / tsv / json / svg |
| `cancel_analysis` | no | Mark a queued/working task cancelled |
| `list_analyses` | yes | This token's recent tasks (analyze/taxablast/evolution/fold) |
| `local_browser_tool` | no | Prepare a browser-local WASM tool job (SDT/Phylo/Consensus/WALRUS/Docking); confirm then run in browser workspace |
| `submit_task` | no | Submit taxablast / evolution / fold job (same task lifecycle) |
| `reply_analysis` | no | Follow-up run on the same stored input (stateless jobs) |
| `retry_analysis` | no | Resume/retry a failed or cancelled task from stored input (re-attaches a live provider job; completed tasks are reused, not re-run) |
| `dispatch_task` | no | Dispatch a bounded background task session (one dispatch level; explicit tool allow-list; acceptance gate) |
| `get_task_status` | yes | Owner-scoped status, verifier state, acceptance and result of a dispatched task session |
| `conversation_search` | yes | Owner-scoped SQLite FTS5 search over retained project/conversation messages (substring fallback, bounded snippets) |
<!-- tools:end -->

## Run locally

```bash
cd src/web/api_gateway
python -m agent_runtime.tokens --db agent_tokens.db create --name claude-code
# prints the plaintext token once: pvdb_ak_...

# optional: point at a local API gateway / analyze service
export PVDB_API_URL=http://127.0.0.1:5010/api/v1
export PVDB_ANALYZE_URL=http://127.0.0.1:8073
python -m agent_runtime.server --port 5020 --admin-key dev-admin
```

Create tokens over HTTP (admin key) instead of the CLI:

```bash
curl -s -X POST http://127.0.0.1:5020/api/agent/v2/tokens \
  -H 'X-Admin-Key: dev-admin' -H 'Content-Type: application/json' \
  -d '{"name":"claude-code","ttl_days":90,"daily_gb":2}'
```

Client config (any Streamable-HTTP MCP client):

```json
{
  "mcpServers": {
    "pvdb": {
      "url": "https://HOST/mcp",
      "headers": { "Authorization": "Bearer ${PVDB_MCP_TOKEN}" }
    }
  }
}
```

```bash
curl -s http://127.0.0.1:5020/mcp \
  -H "Authorization: Bearer $PVDB_MCP_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## Python API

```python
from agent_runtime.pvdb_tools import ApiClient, build_registry
from agent_runtime.tasks import TaskStore
from agent_runtime.agent_loop import AgentLoop, DeepSeekClient
from agent_runtime.registry import CallContext

store = TaskStore("agent_tasks.db")
registry = build_registry(api=ApiClient(), task_store=store)
text, is_error = registry.call("api_catalog", {}, CallContext(token_id="tok_demo"))

# In-product agent: real LLM plans, registered tools execute
loop = AgentLoop(registry, DeepSeekClient())
out = loop.run("Tell me about Tomato yellow leaf curl virus")   # read-only tools auto-run
out = loop.run("Run end_to_end on this FASTA: >seq ...")          # stops for confirmation
```

## Files

| File | Role |
|---|---|
| `envelope.py` | Envelope/error builders, snapshot date, size cap + row trimming |
| `tokens.py` | SQLite tokens: create/list/revoke/verify (owner-scoped), read/write scope, daily byte quota, CLI |
| `tasks.py` | SQLite task store + single-thread worker (`TaskWorker`) with cancel checkpoints |
| `registry.py` | Tool definitions, JSON-schema validation subset, MCP/OpenAI views, dispatch, scope-filtered MCP views |
| `tool_policy.py` | Per-tool egress/cost classification (`cost_class`, `open_world`, `egress`) |
| `egress.py` | Model-egress notices for uploads/attachments/deep analysis + local alternatives |
| `pvdb_tools.py` | PVDB read tools (incl. aggregate/cohort/structures/similarity), analyze schema/plan/local-plan, `build_registry` (101 tools) |
| `task_service.py` | Multi-provider task lifecycle: analyze / taxablast / evolution / fold, idempotency, cancel, reply |
| `similarity.py` | Async TaxaBLAST similarity search (`sim_<32hex>`, paged hits, 7-day retention) |
| `mcp_http.py` | Streamable-HTTP MCP server + Bearer auth middleware (401/403/429, quota metering, scope filtering) |
| `server.py` | Combined Starlette app: `/mcp`, `/api/agent/v2/tokens` (SSO cookie or admin key), `/whoami`, `/health` |
| `agent_loop.py` | LLM tool-calling loop (read-only auto-run, mutating needs confirmation) |
| `audit.py` | JSONL audit row builder/writer for in-product agent turns (no message text/secrets) |
| `check_docs.py` | CI guard: README + `src/web/site/help/mcp.html` tool table/count ↔ registry |
| `pvdb-agent.service`, `nginx-agent.conf`, `DEPLOY.md` | systemd unit, nginx snippet, deployment steps |
| `distribution/` | MCP Registry `server.json`, Claude Code / Codex plugins, Hermes manifest |

## Tests

```bash
python -m pytest ../tests/test_agent_runtime.py ../tests/test_agent_runtime_phase23.py -q
python -m agent_runtime.check_docs          # README + src/web/site/help/mcp.html
```

## Production integration checklist

Phases 1–4 are implemented in this tree; deployment steps are in `DEPLOY.md`.

1. Copy/symlink this package under `src/web/api_gateway/` on the server; install
   `pvdb-agent.service` and run `python -m agent_runtime.server` on
   `127.0.0.1:5020` (provider URLs are CLI flags/env:
   `PVDB_API_URL`, `PVDB_ANALYZE_URL`, `PVDB_TAXABLAST_URL`,
   `PVDB_EVOLUTION_URL`, `PVDB_FOLD_URL`).
2. nginx: merge `nginx-agent.conf` (`/mcp`, `/mcp/`, `/api/agent/v2/`) into
   `plant-virus.conf`; keep `/health` internal; `proxy_buffering off`.
3. Token admin: signed-in platform accounts use the `pvdb_sso` cookie
   (`pvdb_sso.verify_session`, owner-scoped tokens). `X-Admin-Key` stays as an
   optional script/CI path (`PVDB_AGENT_ADMIN_KEY` in `/etc/pvdb-agent.env`).
4. `/help/mcp.html` is in `src/web/site/help/` (linked from `/help/` and `/help/api.html`)
   and is checked by `check_docs.py`. Add that check to CI.
5. In-product agent: `src/tools/virus_primer/agent_chat.py` registers
   `POST /api/agent/chat` in `step5_web_server.py`; `src/web/site/lib/ai-assistant.js`
   adds the **Agent** toggle + confirmation card; audit rows go to
   `PVDB_AGENT_CHAT_LOG` (default `agent_runtime/agent_chat_audit.jsonl`).
6. Provider adapters cover Analyze, TaxaBLAST, Evolution and folding; extend
   `task_service.py` / `TaskWorker` for future job families. `_submit_reply`
   semantics are documented on `reply_analysis` (stateless replay).

## SeqKit detailed statistics

The optional boolean all_stats follows [bio-mcp-seqkit](https://github.com/bio-mcp/bio-mcp-seqkit) and defaults to false. Both seqkit_stats and seqkit_report support it. Hosted MCP accepts complete text; Agent uses a 1-based current attachment number. Server paths are not accepted. GC is reported for DNA/RNA and quality fields only for FASTQ.

## Agentic upgrades (parallel subagents, iterative RAG, MCP client)

- **`parallel_research`** (per-request read-only tool, alongside `literature_subagent`,
  `data_subagent`, `analysis_subagent`): runs the selected role subagents
  (`literature_review`, `data_analysis`, `sequence_analysis`) concurrently on one
  question, then merges/deduplicates citations and aggregates verification. Use it
  once for broad multi-hop questions instead of sequencing individual subagent calls.
- **`agentic_retrieval`** (read-only base tool): iterative graded RAG retrieval over
  the curated knowledge base. Each round searches, grades query-term coverage, and if
  evidence is insufficient rewrites the query and re-searches (up to `max_rounds`,
  default 2), merging/deduplicating passages. The AgentLoop also nudges once for
  `agentic_retrieval` when verification flags weak/unsupported knowledge claims after
  a `knowledge_search`/`knowledge_query` turn.
- **`PVDB_AGENT_MCP_SERVERS`** (optional; bundled defaults on): JSON list (or path to a
  JSON file) of external MCP Streamable-HTTP servers:
  `[{"name": "pubmed", "url": "https://host/mcp", "read_only": true, "token_env": "PUBMED_MCP_TOKEN", "timeout": 15}]`.
  When unset, `mcp_servers.default.json` next to `mcp_client.py` loads three public
  protein MCP servers: UniProt (`https://rest.uniprot.org/mcp`), MobiDB
  (`https://mcp.mobidb.org/mcp`; `downloadDataset` excluded), and InterPro
  (`https://www.ebi.ac.uk/interpro/mcp`). Set `PVDB_AGENT_MCP_SERVERS=[]`
  to disable them. Configured servers are discovered via JSON-RPC 2.0
  (`initialize` -> `tools/list`) and their tools are attached per request as
  `mcp_<server>_<tool>` (read-only by default, fail-open when unreachable). Tool sets
  are cached per process for `PVDB_AGENT_MCP_CACHE_TTL_S` seconds (default 600, stale
  catalog served while refreshing in background) and optional `exclude_tools` filters
  remote tools by name. This complements the hosted MCP server at `/mcp`.
- **`tool_router.py`** (deterministic source routing): classifies the question into
  local PVDP API / ICTV Ontology / external protein MCP (UniProt-MobiDB-InterPro) /
  external literature / browser-local WASM / local compute workspace / website state
  intents, and returns an auditable decision:
  `source_scores`, `primary_source`, `secondary_sources`, `mcp_required`,
  `mcp_available`, `fallback`, `execution_plan`, `policy`, `notes`.
  Key decisions:
  - platform records/counts → local PVDP API tools are authoritative (`aggregate_dataset`,
    `dataset_query`, `virus_profile`, `get_sequence`, module tools);
  - official ICTV naming/lineage/MSL history → `ictv_ontology_*`, with
    `resolve_virus_name` for PVDP canonical identity;
  - protein domain/disorder/orthology/interaction annotation → external protein MCP
    (UniProt/MobiDB/InterPro); if only a name is given, first resolve the accession
    (`mcp_uniprot_search_uniprot`); if MCP tools are absent/unreachable the decision
    records `mcp_available=false`, a local `fallback` (`get_sequence`/`get_structures`)
    and an explicit note instead of pretending MCP ran;
  - mechanism/curated evidence → local knowledge first; latest papers/DOI/PMID →
    external bibliographic APIs;
  - primer design/disease/control/structure/phylogeny/similarity/sequence statistics →
    specialized local API tools (`search_primers`/`design_primers`, `search_diseases`,
    `get_control_measures`, `get_structures`, `get_molecular_phylogeny`,
    `similarity_search`, `sequence_stats`/`seqkit_*`);
  - browser/WASM/SDT/consensus/WALRUS/docking/virus-assembly → `local_browser_tool`
    only (never `submit_analysis`);
  - custom Python/plotting → isolated `compute_*` workspace;
  - current page/selection/dashboard → website state/capability tools.
  Short follow-up turns (“那它呢/its domains?”) reuse the previous user turn for
  intent detection (`context_used=true`). Before the first model step the router
  pre-activates matching long-tail/MCP tools via `ToolSearchState.preactivate()`
  and injects an `AUTO TOOL ROUTE` system message containing the source decision,
  ordered `execution_plan`, fallback notes and policy, so the model calls the right
  source automatically instead of asking the user whether to use MCP or the API.
  Mixed questions keep both sources and request parallel calls; failed/empty tools
  fall back explicitly without fabricating records. The decision is also recorded in
  the `tool/route` session event for auditability.
  High-confidence read-only auto execution (`auto_execute_readonly_plan()`): when the
  primary source is `local_pvdp` or `mcp_protein` and its score meets
  `PVDB_AGENT_AUTO_EXECUTE_MIN_SCORE` (default `0.8`), read-only `execution_plan`
  steps with derivable query/name/accession/family arguments are executed in
  parallel through `parallel_query_sources(..., include_outcomes=True)` before the
  model step. Compact results are injected as `[Evidence]` packets (`auto:<tool>`)
  and observed entries, so the model can reuse live API/MCP data without guessing.
  Opaque arguments (dataset ids, record keys, FASTA/sequence payloads) are never
  invented; those steps are skipped with an explicit reason. Side-effecting tools
  (`design_primers`, `submit_analysis`, `local_browser_tool`, `submit_task`,
  `compute_run_python`, `similarity_search`, and any non-read-only/destructive tool)
  are never auto-executed and remain in the normal confirmation path. Results are
  returned under `auto_execution` and logged as `tool/auto_execution`; disable with
  `PVDB_AGENT_AUTO_EXECUTE_READONLY=0` or
  `AgentLoop(..., auto_execute_read_only=False)`, tune timeout with
  `PVDB_AGENT_AUTO_EXECUTE_TIMEOUT_S` (default `20` s).
- **`tool_intelligence.py`** (embedding retrieval + Top-5 LLM choice + live health +
  parallel source fusion):
  - `retrieve_tools()` embeds tool name/title/description/schema with a deterministic
    stdlib hashing embedding (`embed_text`, 1024-dim, cosine), expands Chinese domain
    terms to the English tool vocabulary (`expand_query`), gates on real lexical
    overlap and ranks by `0.8 x similarity + 0.2 x health`.
  - `enrich_tool_route()` attaches `retrieved_tools` (up to 12) and `top_tools`
    (Top-5) to the deterministic route; `routing_prompt()` lists the Top-5 with
    scores so the main LLM picks the tools it needs. The shortlist never exposes
    hidden long-tail schemas — those still activate through `tool_search`.
    `tool_search` itself is now hybrid: lexical name/title/description matching
    plus `embedding score x health` hits (so a Chinese query can activate an
    English-described long-tail tool) and returns a `retrieval` diagnostics
    block. `PVDB_AGENT_LLM_TOOL_SELECT=1` (chat service config) or
    `AgentLoop(..., llm_tool_select=True)` additionally runs a dedicated
    selector call (`select_top_tools_with_llm`) whose JSON answer is validated
    against the candidates and falls back to the embedding Top-5 on any error.
  - `ToolHealthStore` (`TOOL_HEALTH`) records every executed, uncached tool call
    from `ToolPipeline` and `parallel_query_sources`: calls/successes/failures,
    success rate, average latency, EWMA latency/success, consecutive failures,
    last error and a 0..1 health score that decays on failures/timeouts and feeds
    back into retrieval ranking. State is process-wide and persisted (atomic JSON)
    to `PVDB_AGENT_TOOL_HEALTH_FILE` (default `<tmp>/pvdb_agent_tool_health.json`).
    `AgentLoop` returns the turn's shortlist/health in `out["tool_route"]` and logs
    a `tool/route` session event.
  - `ToolPipeline` retries only idempotent, read-only tools on transient failures
    (`upstream_unavailable`, timeout, 429/5xx and network errors). Defaults are one
    retry with 150ms exponential backoff; tune with
    `PVDB_AGENT_TOOL_RETRIES` (0..3) and `PVDB_AGENT_TOOL_RETRY_BACKOFF_S`.
    Every result carries `retry_count`; mutating/non-idempotent calls are never
    retried. Production deployments may enable the network circuit breaker with
    `PVDB_AGENT_TOOL_CIRCUIT_BREAKER=1` (`PVDB_AGENT_TOOL_CIRCUIT_THRESHOLD=3`,
    `PVDB_AGENT_TOOL_CIRCUIT_COOLDOWN_S=30`) so a repeatedly failing upstream is
    paused instead of consuming the whole request budget.
  - `mcp_client.discover_mcp_servers()` discovers all configured MCP servers in
    parallel and records per-server diagnostics (`mcp_discovery_status()`);
    `attach_mcp_tools()` / `refresh_mcp_tools()` register discovered tools and skip
    duplicates, failures stay fail-open.
  - `parallel_query_sources(registry, calls, timeout_s=...)` runs several
    read-only, non-destructive tools concurrently, records their health, and
    `merge_source_payloads()` / `merge_results()` de-duplicate rows across sources
    by any shared identifier (accession, id, key, doi, pmid, name, title, content
    hash), merging missing fields and tracking `_sources`. `AgentLoop` runs such
    batches in parallel through `ToolPipeline.execute_batch()` and reports the
    per-step merge summary in `out["source_merge"]` + a `source/merge` event.
  - `GET /api/agent/metrics` now includes bounded `tool_health` (the 200 least
    healthy tools first) and `mcp_discovery` diagnostics alongside existing SLO
    counters/queue snapshots, so readiness and alerting do not require reading
    conversation data.

### Structured AI analysis summaries

Set `PVDB_AGENT_AI_SUMMARY=1` (or send `include_ai_summary: true` on one chat
request) to generate a post-analysis `ai_summary` object for both fast and deep
turns.  The summarizer receives only the final answer plus observed tool/sandbox
evidence and has no tools available.  It must return these five validated fields:

```json
{
  "background": "…",
  "input": "…",
  "method": "…",
  "output": "…",
  "discussion": "…",
  "limitations": "…",
  "confidence": "medium",
  "generated_by": "llm"
}
```

Malformed provider output, provider errors or missing fields use an evidence-only
deterministic fallback (`generated_by: deterministic_fallback`, written in the
question's language).  The API returns the object as `ai_summary`; the web Agent
renders it as an “AI Summary / AI 总结” card, and the summary event is persisted in
the turn session log.

Coverage of every analysis-result path (`include_ai_summary: true`, or the server
default `PVDB_AGENT_AI_SUMMARY=1`; the web Agent always sends the flag):

- `POST /api/agent/chat` and `/api/agent/chat/stream`: `AgentLoop` fast turns and
  `run_deep_analysis` deep turns (summary built inside the runtime).
- `POST /api/agent/fast`: quick-lookup results (virus profile, sequence, primers,
  structures, literature, control measures).  The lookup stays deterministic; the
  model is only used for the post-hoc summary.  Body flag `include_ai_summary`.
- Curated platform-knowledge answers and domain-gate refusals (deterministic
  fallback for refusals; curated answers use the LLM when available).
- `agent_runtime.result_summary.attach_ai_summary(payload, llm, question=...)` is
  the shared, idempotent helper used by the HTTP layer as a safety net for any
  result path that did not already carry a summary.
- Persisted conversation metadata stores `ai_summary`, so restored history keeps
  the card.  Streaming `done` payloads carry the same `ai_summary` object.
- Pending confirmations (`confirmation_required` / `pending_calls`) intentionally
  do not generate a summary.

### Background task sessions

`dispatch_task(goal, constraints, allowed_tools, acceptance, max_steps,
parent_conversation_id, allow_mutating, idempotency_key)` creates a persistent
`agent_session` row in `agent_chat_tasks.db` plus an `agent_task_sessions` row
(owner, goal, constraints, allow-list, acceptance contract, state, verifier
state, result ref). It returns immediately with `task_id` / `bg_id`.

- **One dispatch level**: the child registry is built by
  `build_session_registry()` and always removes `dispatch_task` and destructive
  tools. With `allow_mutating=false` (default) only read-only tools remain.
- **Durable worker**: `agent_project_worker.py` starts a `TaskWorker` with the
  `agent_session` handler and polls queued rows from SQLite, so queued sessions
  survive process restarts. `TaskWorker.poll_once()` is also available for
  tests and one-shot runners.
- **Task-level retry/backoff**: `agent_tasks` persists `attempts` and
  `next_run_at`. A failed attempt is requeued with exponential backoff
  (`PVDB_AGENT_TASK_MAX_ATTEMPTS`, default 3; `PVDB_AGENT_TASK_RETRY_BASE_S`,
  default 5 s; factor 3, capped by `PVDB_AGENT_TASK_RETRY_MAX_S`, default 300 s)
  for retryable kinds (`PVDB_AGENT_TASK_RETRY_KINDS`, default
  `analyze,taxablast,evolution,fold,similarity`) or handlers raising
  `TaskRetryableError`. `TaskSessionHandler` maps transient provider errors
  (HTTP 429/5xx, stream interruption, timeout/connection) to a retryable error
  and resets the session to `queued`; deterministic acceptance failures are
  never retried. Manual `reply` resets the attempt budget.
- **Bounded child loop**: the worker runs a restricted `AgentLoop` with the
  code-assembled goal/constraints, a deadline and cancel flag, then applies the
  deterministic acceptance gate. An unaccepted result is stored as `failed`
  with `verifier_state.accepted=false`; it is never reported as completed.
- **Worker lease recovery**: `TaskWorker.poll_once()` first calls
  `reclaim_stale()`. A `working` task whose `updated_at` (refreshed by every
  `ctx.progress()` heartbeat) is older than the lease (`PVDB_AGENT_TASK_LEASE_S`,
  default 1800 s) is treated as abandoned by a crashed worker. When attempts
  remain and the kind is retryable (`PVDB_AGENT_TASK_RETRY_KINDS` or
  `PVDB_AGENT_TASK_LEASE_RETRY_KINDS`, default `agent_session`) it is requeued
  atomically (`stage='lease_expired'`, `lease_expired` event) and runs again on
  the next poll; otherwise it is marked `failed` with `stage='lease_expired'`
  so `reply` can restart it explicitly. The transition is guarded by
  `status='working' AND attempts=<seen>` so two workers can never reclaim the
  same attempt twice; the queue claim itself is already a single atomic
  `UPDATE ... WHERE status='queued'`, so several workers can poll the same DB.
- **Parent visibility**: lifecycle events (`task_session/dispatched`,
  `task_session/completed|failed|cancelled`) are appended to the parent
  conversation's session events when a parent conversation is available.
- **Status polling**: `get_task_status(task_id)` is read-only and owner-scoped.
  It returns state, progress, verifier state, acceptance details, bounded
  result/answer and `next_actions`. Other owners receive `not_found`.

The worker LLM is configured with the same `AI_API_KEY` / model settings as
chat; optional `PVDB_AGENT_TASK_SESSION_TIMEOUT` bounds one child run (default
300 seconds). Task-session answers include `ai_summary` when
`PVDB_AGENT_AI_SUMMARY=1`.

### Project brief, working-state ledger and conversation search

Each project has a persistent seven-section brief (`agent_project_briefs`:
`goal`, `scope`, `definitions`, `decisions`, `open_questions`,
`deliverables`, `sources`) and a working-state ledger (`agent_working_state`:
`constraints`, `corrections`, `pending_questions`, `gaps`).

- **Turn-end update**: `_persist_turn()` calls
  `agent_runtime.project_memory.update_project_memory()` after saving the
  user+assistant messages. Deterministic extraction records goal/constraints,
  corrections, decisions, pending questions, gaps, deliverables and source
  identifiers with the current snapshot date. Volatile result counts are not
  cached; numeric statements carry `[snapshot YYYY-MM-DD]`.
- **Optional LLM refinement**: set `PVDB_AGENT_PROJECT_MEMORY_LLM=1` to ask the
  turn's LLM for a strict JSON update. Malformed JSON, prose or tool calls are
  ignored and deterministic updates remain authoritative. Default is off so
  existing scripted-LLM tests and offline deployments do not pay an extra call.
- **Survives compaction**: `_prepare_conversation()` reloads the brief/ledger
  from SQLite each turn and `_system_sections()` injects them as the named
  `project_brief_and_state` section, independent of rolling history compression.
- **Message search**: `agent_messages_fts` is a SQLite FTS5 external-content
  index maintained by insert/update/delete triggers (with LIKE fallback for
  CJK/substring queries). Projects and working state cascade on project
  deletion; messages and FTS rows follow the normal retention cleanup.

`conversation_search(query, project_id?, conversation_id?, role?, limit?)` is a
read-only, owner-scoped tool over retained messages. When `project_id` and
`conversation_id` are omitted it defaults to the current chat project if
available, otherwise it searches all of the caller's conversations; another
owner's projects always return `not_found`/zero rows. The existing HTTP endpoint
`GET /api/agent/conversations/search?project_id=...&q=...` uses the same index.
`server.py` accepts `--workspace-db` / `PVDB_AGENT_WORKSPACE_DB` so the hosted
MCP server shares the workspace index.

### User feedback loop (`feedback.py`, `/api/agent/feedback`)

User ratings feed back into tool selection so the agent learns which tools
actually satisfy users instead of relying on static heuristics.

- **Storage**: `FeedbackStore` (SQLite `agent_feedback.db`, path override
  `PVDB_AGENT_FEEDBACK_DB`) keeps one row per `(owner, assistant message)`:
  `rating` (`up`/`down`, integers 1-5 accepted), `reason`
  (`wrong_answer`, `missing_evidence`, `citation_issue`, `tool_error`,
  `outdated`, `confusing`, `other`, `helpful`, plus implicit reasons),
  optional `comment` (<= 1000 chars, no question/answer text is stored),
  `source`, `primary_source` and the attributed `tools`.
- **Tool attribution**: on `POST /api/agent/feedback` the server loads the
  saved assistant message meta (`WorkspaceStore.get_message_meta`) and takes
  the unique tools from `meta.steps` (internal `todo_write` / `tool_search`
  are ignored, max 12). If the message has no steps, a client-supplied `tools`
  list is accepted only for names that exist in the registry.
- **Health bias**: each attributed tool receives +1 (up) or -1 (down) via
  `ToolHealthStore.record_feedback()`. The bias is
  `0.30 * net_ratio * votes / (votes + 2)`, capped at `FEEDBACK_MAX_BIAS`
  (0.30), added to the tool's health score. Because `retrieve_tools()` ranks
  candidates by `0.8 * similarity + 0.2 * health`, thumbs-down on a tool
  lowers its retrieval rank and thumbs-up raises it. Re-voting on the same
  message reverses the previous vote before applying the new one; re-posting
  the same rating is a no-op for tool health.
- **Prompt signal**: tools with `>= 2` thumbs-down and more down than up votes
  are surfaced as `feedback_notes` by `enrich_tool_route()` and rendered in the
  `AUTO TOOL ROUTE` system message (`User feedback signals ...`) so the model
  double-checks or prefers an alternative source.
- **Comment themes (`feedback_clusters`)**: `FeedbackStore.comment_clusters()`
  deterministically groups free-text comments into recurring themes (lower-case
  Latin words minus stop-words + CJK character bigrams, single-linkage Dice
  similarity `CLUSTER_SIMILARITY=0.42`; no LLM/embedding needed). Each theme
  carries `id/count/up/down/rating/reasons/tools/sources/keywords/samples`
  (samples capped at 120 chars, max 2). Every `POST /api/agent/feedback`
  atomically rewrites the snapshot `agent_feedback_clusters.json` next to
  `agent_feedback.db` (override: `PVDB_AGENT_FEEDBACK_CLUSTERS`; the path is
  exported to the AgentLoop process at route registration). `enrich_tool_route()`
  loads the snapshot and attaches `feedback_clusters` only for themes whose
  attributed tools/sources intersect the current candidates plus unattributed
  (answer-level) themes; repeated themes need `count >= 2`
  (`PVDB_AGENT_FEEDBACK_CLUSTER_MIN`, 1-50) and at most 3 are attached
  (`PVDB_AGENT_FEEDBACK_CLUSTER_MAX`, 1-6). `routing_prompt()` renders them
  under `User feedback themes (...)`, quoting samples as untrusted user data.
  `GET /api/agent/feedback` returns top `comment_clusters`; `/api/agent/metrics`
  exposes `feedback_clusters.min_count/themes`.
- **API**: `POST /api/agent/feedback` returns `tools`, `applied`,
  `changed`, `previous_rating` and aggregate `summary`;
  `GET /api/agent/feedback?conversation_id=...` returns the caller's ratings
  for restoring the UI; `GET /api/agent/feedback` and `/api/agent/metrics`
  expose aggregate counts (`feedback.total/positive/negative/satisfaction_rate/
  by_reason/by_primary_source/tools`) without user identifiers or comments.
- **UI**: every answer action row renders 👍 Helpful / 👎 Not helpful; a
  thumbs-down opens reason chips, and the chosen state is restored when a
  conversation is reopened. `agent.js` / `agent.css` cache-busting hashes in
  `index.html` must match the real file SHA-256 prefix.

### Background context compression (`context.py`, `bg_compression.py`, `agent_chat.py`)

Conversation compaction runs asynchronously after a turn is persisted so the
next request does not pay the summarizer latency and already-folded turns are
never re-summarized.

- **Incremental watermark (`prior_upto`)**: `compress_history(..., prior_summary,
  prior_upto)` only sends messages with `id > prior_upto` to the summarizer;
  messages at or below the watermark are already folded into `prior_summary`.
  If nothing new aged out, no LLM call is made and the existing summary is
  reused (`method="prior"`).
- **Background trigger**: set `PVDB_AGENT_BG_COMPRESS=1` (default `0`). After
  `_persist_turn` the server checks the un-summarized conversation size and
  starts a daemon thread once it exceeds
  `context_budget * PVDB_AGENT_BG_COMPRESS_TRIGGER` (default `0.70`, clamp
  0.30-0.95); at most `PVDB_AGENT_BG_COMPRESS_WORKERS` concurrent jobs per
  process (clamp 1-4). One `owner:conversation` is submitted at most once at a
  time thanks to a cross-process lease.
- **Only trustworthy summaries are persisted**: the background job writes
  `save_context_summary` only when `compress_history` returns
  `method in ("llm", "prior")` and advances the watermark; deterministic
  fallback summaries are discarded so the watermark can never skip turns whose
  detail was not actually folded by the model.
- **Request path**: `_compress_request_context` passes the persisted
  watermark as `prior_upto`, so a request only compresses fresh aged-out turns
  (or reuses the precomputed summary without calling the LLM at all).
- **Cross-worker state (`CompressionStatsStore`, `bg_compression.py`)**: a small
  SQLite database (`PVDB_AGENT_COMPRESSION_STATS_DB`, default
  `agent_context_compression.db` beside `agent_workspace.db`) stores one
  cumulative counter row per worker (`scheduled/saved/skipped/noop/failed`) and
  short-lived leases (`compression_locks`, TTL
  `PVDB_AGENT_BG_COMPRESS_LEASE_S`, default 180 s, clamp 30-1800) keyed by
  `owner:conversation`. `_schedule_background_compression` calls
  `claim()` before spawning and `release()` in `finally`; a second worker (or
  another host sharing the volume) gets `False`, counts `skipped` and does not
  duplicate the summarizer call. Every counter increment writes the local
  cumulative total (self-healing after transient SQLite errors); worker rows
  older than 7 days are pruned. If the DB cannot be opened the store falls back
  to in-process counters/leases transparently.
- **Metrics**: `/api/agent/metrics` exposes `context_compression`
  (`scheduled/saved/skipped/noop/failed` plus `workers` = number of worker rows
  seen within the 7-day TTL), aggregated across all workers of the shared
  stats database regardless of which worker answers the request.

### Per-tool AI interpretations (`steps[].tool_summary`)

When summaries are enabled, every executed tool call also gets its own short
interpretation on the step record (`steps[i].tool_summary`):

```json
{
  "step": 1,
  "tool": "virus_profile",
  "is_error": false,
  "purpose": "为什么调用这个工具",
  "input": "实际传入的关键参数",
  "output": "工具实际返回了什么（关键计数/标识/错误）",
  "interpretation": "这段输出对用户问题意味着什么、可信到什么程度",
  "generated_by": "llm | deterministic_fallback"
}
```

- One extra LLM call covers all steps of a turn (`summarize_tool_steps`,
  `tools=[]`); entries are validated per field and per step number. Steps the
  model did not answer validly keep a deterministic evidence-only fallback, so
  coverage is always 1:1 with `steps`.
- Produced in `AgentLoop.run` (`analysis/tool_summary` session event),
  `run_deep_analysis` (including the sandbox step) and `run_fast_path`;
  `attach_tool_summaries` / `attach_ai_summary` fill it in as a safety net.
- The web Agent shows the note inside each tool card (`ag-tool-card`) and
  inside the data card generated by that step, and persists it with the
  conversation metadata.

### Run ledger (`agent_runs` / `agent_run_events`)

`run_ledger.py` (`RunLedger`, SQLite at `PVDB_AGENT_RUN_LEDGER_DB`, default
`agent_run_ledger.db` beside the workspace DB; disable with
`PVDB_AGENT_RUN_LEDGER=0`) is the single queryable record of every execution:

- `agent_runs`: one row per completed/refused/failed run — `run_id`,
  `request_id`, `trace_id`, `conversation_id`, `project_id`, `owner`, `kind`
  (`chat|deep|curated|refusal|fast_path`), `mode`, `status`
  (`ok|refused|confirmation_required|error`), question/answer, timing,
  tool calls/errors, token usage + `cost_usd`, `answer_status`,
  `verification_status`, `summary_by`, `error_code/message`, model/provider,
  `data_version`, `corpus_version`, bounded `meta_json`.
- `agent_run_events`: ordered per-run events — `tool` (name, ok/error,
  duration, preview, the step's `tool_summary`), `verification`, `summary`,
  `merge`, `error`.
- Written by `/api/agent/chat`, `/api/agent/chat/stream` (including curated,
  refusal and failure paths) and `/api/agent/fast`. The returned payload
  carries `run_id`; a failed turn is still recorded with `status: error`.
- Query API (owner-scoped via the same guest/SSO identity as other endpoints):
  `GET /api/agent/runs?limit=&offset=&kind=&status=&conversation_id=` returns
  `runs[]` (without answer text) + aggregate `stats`
  (`total/ok/failed/success_rate/avg_duration_ms/tool_calls/tool_errors/total_tokens/cost_usd/by_kind/by_status`);
  `GET /api/agent/runs/<run_id>` returns the full run with its `events[]`.
  `GET /api/agent/metrics` also exposes process-wide `run_ledger` stats.

### Persistent outbox, cursor replay and output levels

`outbox.py` + `agent_outbox` (in the workspace SQLite DB) make the NDJSON chat
stream resumable and classify every frame by how loudly the UI should present it:

- **Table**: `agent_outbox(id, owner_key, conversation_id, request_id, seq,
  event, kind, level, payload_json, created_at)` with `UNIQUE(owner_key,
  conversation_id, seq)`; every conversation has one monotonically increasing
  `seq` that acts as the client cursor. Rows are pruned per conversation
  (`PVDB_AGENT_OUTBOX_MAX_EVENTS`, default 4000, 50..20000, plus an ~8 MB cap);
  the head cursor stays monotonic and a cursor older than the retained window
  yields an explicit `gap`.
- **Levels** (`classify_outbox_event`):
  `L0` silent internal (`ping`, `heartbeat`, `metric`, `telemetry` — never
  persisted or replayed); `L1` main conversation (`status`, `thinking`,
  `tool-*`, `text-delta`, `citations`, `deep-stage`, normal `done` — folded in
  the progress timeline, never interrupts); `L2` interrupts (`error`, `fatal`,
  `approval`/`confirm`, `question`, and `done` with `stopped=confirmation_required`
  or `pending_calls` — rendered as the confirmation card / error notice).
- **Frames**: every persisted frame carries `id`, `cursor`, `seq`, `kind`,
  `level` alongside `event`/`data`; events are written by the producer (inside
  the worker, not the HTTP generator), so a client disconnect cannot lose
  them.
- **Cursor replay**: `POST /api/agent/chat/stream` accepts `after` (or `cursor`
  / `last_event_id` in the body, `Last-Event-ID` header, or `?after=` query).
  When `after` is present the server does **not** claim a turn, consume quota
  or start an LLM call: it returns `X-Outbox-Replay: 1` and an NDJSON stream of
  outbox frames with `seq > after`, waiting for a matching running `request_id`
  to finish when one exists. If the cursor fell out of the retained window the
  stream ends with `error` / `code=outbox_cursor_expired` and the client
  reloads the conversation to resync. A timeout yields
  `outbox_replay_timeout`.
- **Snapshot API**: `GET /api/agent/outbox?conversation_id=&after=&request_id=&limit=`
  returns `{ok, events[], cursor, head_seq, min_seq, gap}` owner-scoped
  (unknown/foreign conversations return 404 `not_found`; a non-integer cursor
  returns 400 `invalid_cursor`).
- **Envelope**: completed payloads carry `closing_summary` (<= 450 chars,
  conclusion first; for confirmation stops it is generated from the pending
  tool names). The web UI folds it into a "Closing summary / 结论摘要" disclosure
  and shows `ai_summary` separately.
- **Config**: `PVDB_AGENT_OUTBOX=0` disables persistence/replay,
  `PVDB_AGENT_OUTBOX_MAX_EVENTS` bounds retention,
  `PVDB_AGENT_OUTBOX_REPLAY_WAIT_S` (default 300, 0.2..600) bounds the replay
  wait, and `PVDB_AGENT_DETACHED_CONTINUE=1` keeps the producer running after a
  client disconnect so the completed answer and final outbox frame remain
  replayable (default 0 preserves the legacy disconnect-cancels semantics).
  `agent_outbox` rows are deleted with their conversation, project or workspace
  cleanup.

## Research Computing Workspace (isolated per-user compute)

`research_workspace.py` + `research_api.py` add a reproducible Research Computing
Agent layer on top of the tool registry (six dedicated tools: `compute_workspace_info`,
`compute_data_assets`, `compute_run_python`, `compute_job_status`,
`compute_list_jobs`, `compute_read_artifact`).

- **Layout**: `/var/lib/pvdb-agent/workspaces/owners/<sha256(owner)[:24]>/projects/<project_id>/`
  contains `inputs/ scripts/ results/ figures/ reports/ logs/ temp/ jobs/ workflow/`. Each job is
  a versioned directory `jobs/job_YYYYMMDD_<hex>_<version>/` with `scripts/analysis.py`,
  `parameters.json`, `environment.json`, `provenance.json`, `job.json`,
  `logs/execution.log`, snapshotted `inputs/`, and content-hashed outputs.
- **Research workflow objects** (`research_workspace.py`):
  `workflow_manifest()` returns a unified `pvdp-research-workflow/1` graph containing
  `Project` (`pvdp-research-project/1`), `DatasetSnapshot` (`pvdp-dataset-snapshot/1`,
  deterministic asset/data-version digest), `QueryRecipe` (`pvdp-query-recipe/1`),
  `AnalysisScript` (`pvdp-analysis-script/1`), `InputSelection`
  (`pvdp-input-selection/1`), `ResultArtifact` (`pvdp-result-artifact/1`), `Provenance`
  (`pvdp-provenance/1`), `ValidationReport` (`pvdp-validation-report/1`) and
  `ExportBundle` (`pvdp-export-bundle/1`). `export_bundle()` produces a bounded zip
  (`WORKFLOW.json`, `MANIFEST.json`, project inputs, workflow records and job
  scripts/results/provenance) and `save_query_recipe()` persists validated recipes under
  `workflow/query_recipes/`.
- **Isolation**: raw data is mounted read-only into `/data/full` and `/data/ref`
  (separate scoped views when both point at the flat `data/site` directory); job
  metadata is read-only except `results/ figures/ reports/ temp/`; bwrap runs with
  network/PID/IPC/UTS namespaces, `--unshare-user`, `--cap-drop ALL`, and (on the root
  web service) a `setpriv` transition to the unprivileged `nobody` account; `prlimit`
  enforces memory/CPU-seconds/file-size limits; static checks reject
  network/subprocess/eval/exec constructs. Data integrity compares the `DATA_VERSION`
  hash before/after and hashes every output with SHA-256.
- **Quotas**: `PVDB_COMPUTE_PROFILE=normal` (default: 2048 MB workspace, 1024 MB
  memory/job, 1 CPU thread, 1 concurrent, 900 s) or `advanced` (20480 MB, 4096 MB,
  2 CPU threads, 3 concurrent, 7200 s); explicit env overrides:
  `PVDB_COMPUTE_WORKSPACE_MB`, `PVDB_COMPUTE_MEM_MB`, `PVDB_COMPUTE_CPU`,
  `PVDB_COMPUTE_MAX_CONCURRENT`, `PVDB_COMPUTE_MAX_TIMEOUT_S`,
  `PVDB_COMPUTE_OUTPUT_FILE_MB`.
- **HTTP API** (same owner cookie/guest identity as `/api/agent/*`):
  `GET/POST /api/agent/computing/jobs`, `GET /api/agent/computing/jobs/<id>`,
  `GET /api/agent/computing/jobs/<id>/file?path=...`,
  `GET /api/agent/computing/jobs/<id>/package` (reproducible zip with manifest),
  `GET /api/agent/computing/workspace`, `GET /api/agent/computing/data-assets`,
  `GET/POST /api/agent/computing/inputs` (multipart upload; snapshotted read-only into
  `/work/inputs`), `GET/POST /api/agent/computing/settings`,
  `GET /api/agent/computing/workflow` (unified workflow manifest),
  `GET/POST /api/agent/computing/workflow/query-recipes` (saved reproducible recipes) and
  `GET /api/agent/computing/export-bundle` (project ExportBundle zip).
- **UI**: the `/agent/` header **Compute** button (and More menu) opens the Research
  Computing Center: workspace/quota/data version, job list with stage/progress
  polling, script editor + data scope/inputs, result table preview, files/figures
  preview & download, saved script/log/provenance, verification receipt, and
  reproducible package download.

## Unified database query contract (pvdp-query-contract/1)

`store.py` + `app.py` publish a single contract across API, Agent tools, MCP and the
page assistant. Dataset metadata in `GET /api/v1` declares explicit FULL/REF scope
fields: `supports_scope` (list, e.g. `["full"]`/`["ref"]`), `default_scope`,
`scope_description`, `scope_version` (`pvdp-scope/1`), plus `data_scope`
(`full` for `reference.sequences`; `ref` for `reference.refseqs`,
`reference.complete`, `reference.clusters`; otherwise `not_applicable`),
`available_scopes`, `dataset_version` and `query_contract`.

- `GET /api/v1/<module>/<name>` and `.../aggregate` return `meta` with
  `dataset_id`, `data_scope`, `filters`, `applied_filters`, `ignored_filters`,
  `match_rule`, `selection`, `sort`, `order`, `unit`, `total_matched`, `returned_rows`,
  `dataset_version`, `data_version`, `collection_fingerprint`,
  `result_fingerprint`, `truncated`, `result_id` and the canonical
  `query_recipe` (`pvdp-query-recipe/1`: schema_version, query_recipe_id,
  dataset_id, data_scope, filters, match_rule, selection, selected_keys, fields,
  sort, dataset_version, collection_fingerprint; optional q/group_by/limit) and
  `result` (`pvdp-result-object/1`: result_id, query_recipe, dataset_version,
  collection_fingerprint, result_fingerprint, total_matched, returned_rows,
  truncated, provenance).
- `query_recipe` is directly replayable; the API preserves legacy meta fields so
  older clients continue to work. Project artifacts and recheck accept
  `pvdp-query-record/1`, `pvdp-query-recipe/1` and `pvdp-result-object/1`.
- Default API matching remains case-insensitive (`match_rule=nocase`) for
  compatibility. `?strict=1&match_rule=exact` trims and matches case-sensitively,
  rejects unknown filters / unsupported `data_scope` / unsupported `q` / unknown
  sort/fields with HTTP 400 instead of silently relaxing the query. Agent/MCP
  `dataset_query`, `aggregate_dataset` and `cohort_report` use strict + exact by
  default, matching `pvdp_dictionary` structured counts (`trim-v1`).
- `selection=page|all|selected` records the intended scope; `selection=selected`
  requires `keys=` (1–500 primary keys) and restricts results by the declared pk.
- `collection_fingerprint` identifies the matched condition set independent of
  page size; `result_fingerprint` also includes page/projection/rows.
- MCP tools publish an envelope `outputSchema` (`tool`, `data`, `provenance`,
  `limits`, `notes`, `snapshot`) and return both `TextContent` and
  `structuredContent`.
- The floating assistant shares the same data path: it sends `workspace_state`,
  `visual_context`, persistent `project_id`/`conversation_id` when available,
  renders table contract metadata and `dashboard`/`site_view` cards, and uses
  short-lived single-use owner-bound `POST /api/agent/handoff` + `/claim` (SQLite-backed
  `agent_handoffs.db`, 300s TTL) to carry selection/filters/query state into the workspace. Public pages register a
  `page_context` component with URL/form filters and visible table/selection
  counts.
- Official site skills: `pvdp-site-navigator`, `pvdp-data-explorer`,
  `pvdp-scope-audit`, `pvdp-data-quality`, `pvdp-visualization`,
  `pvdp-page-context`, `pvdp-project-manager`, `pvdp-reproducibility`,
  `pvdp-result-validator`. Project artifacts accept validated JSON query records
  (`pvdp-query-record/1`), Query Recipes (`pvdp-query-recipe/1`) and Result
  Objects (`pvdp-result-object/1`) alongside MD/TSV/PNG; the workbench table
  toolbar can save the current result object as JSON, and the floating assistant
  page-state card shows route, dataset, scope, filters, selected records,
  matched total, data version, dataset version, result id and fingerprint with
  JSON export + project save.
- Cross-page filter memory: `agent-inline-entry.js` stores non-sensitive filters
  per public route in `localStorage` (`pvdp_filter_memory_v1`, 7-day TTL, explicit
  URL parameters win) and restores URL + matching controls on return with a
  dismissible/clearable notice.
- Saved query regression: `POST /api/agent/projects/<pid>/artifacts/<fid>/recheck`
  replays a query record against the strict API, compares scope/total/version/rule/
  fingerprint and writes `artifact_reviews` (`current|changed|unavailable`);
  workspace JSON artifacts expose "Recheck source version" and show review counts.
  `scripts/recheck_saved_queries.py --apply --report ...` is wired to the daily
  `pvdb-query-recheck.timer` (03:30 local, last summary in
  `/var/lib/pvdb-agent/query_recheck_last.json`).
- Answer review gate (`answer_review.py`, `AgentLoop.run(..., include_answer_review,
  answer_review_regenerate)`): applies the offline `evidence_review` contract to the
  final answer against this turn's observed tool evidence. Deterministic checks:
  citation integrity (`[n]` in range), evidence traceability, numeric answer support
  (audited numbers must occur in the evidence), evidence-strength wording (reuses
  `evidence_review._OVERCLAIM_RE`, negation-aware) and host context consistency.
  Receipt: `{schema: "pvdp-answer-review/1", gate: "answer-gate-v1", status:
  "pass"|"annotate", decision: "CANDIDATE"|"EXCLUDE", score, checks, issues}`.
  The receipt is attached as `result["answer_review"]`, mirrored into
  `verification["checks"]["evidence_review"]` (annotate downgrades a passing
  verification to `warning` and appends warnings, which the existing front-end
  verification card renders), and logged as `analysis/answer_review`. Optional
  model layer reuses `evidence_review.QA_REVIEW_PROMPT` + `_parse_model_json`
  (fail-closed). Env: `PVDB_AGENT_ANSWER_REVIEW` (default 1),
  `PVDB_AGENT_ANSWER_REVIEW_REGENERATE` (default 0; one corrective re-answer when
  annotate), `PVDB_AGENT_ANSWER_REVIEW_MODEL` (default 0).
  `scripts/agent_eval_loop.py --evidence-review-eval --min-evidence-review-accuracy 1.0`
  runs the 14-case `data/eval/pvdp_evidence_review_eval_v1.jsonl` as a release gate.
- Claim-level evidence tiers (`claims.py`): numbers/identifiers found only in
  the cached page AI Summary (`page_guide`, tier `cached`) or pre-aggregated
  profile fields (`top_hosts`, tier `derived`) can never make a claim
  `supported`; `_weak_evidence_guard` downgrades it to `partial` and records a
  `cached/derived evidence` limitation. A claim that explicitly attributes such
  values to the cached/derived source (`CACHED_ATTRIBUTION_RE`: e.g.
  `cached AI Summary`, `page_guide`, `派生汇总`, `档案摘要`, `未经独立核验`,
  `derived aggregate`, `not independently verified`) is exempt from
  `weak_evidence_risk` / `high_risk` (still `partial`, never `supported`);
  an unattributed derived/cached number stays high-risk and keeps
  `answer_status=unverified` (fail-closed).
