# WorkCompiler — Master Product Requirements Document (PRD)

| Metadata | Specification |
| :--- | :--- |
| **Product Name** | **WorkCompiler** — Cross-Application Deterministic Workflow Compiler |
| **Tagline** | *Demonstrate once. Compile into an inspectable workflow contract. Verify every output.* |
| **Document Version** | 3.1.0 (Final Principal Engineering & Implementation Specification) |
| **Date** | 22 December 2026 |
| **Target Platform** | Windows 10/11 (Interactive Desktop & Local Worker), Chromium (MV3), Optional Headless Cloud Test Runner |
| **Infrastructure Budget** | ₹0 Additional Infrastructure Cost (Local-first execution, SQLite WAL, OS DPAPI, optional free-tier CI/cloud) |

> **Release Decision Gate:** Ship R1 when an analyst can demonstrate a cross-application report once, review and approve extracted inputs and independent reconciliation rules, produce an accurate report for a new period and region on demand, and prove via automated tests that the workflow **refuses to publish** a stale, region-mismatched, or row-corrupted export—while never silently mutating approved workflow revisions or overwriting destination files.

---

## 01 / Executive Summary & Product Positioning

### 1.1 Product Vision & Positioning
**WorkCompiler** is a local-first, cross-application workflow compiler for recurring browser-to-desktop-to-Excel reporting. Instead of executing unreviewed scripts or opaque autonomous agents on live business data, WorkCompiler records bounded human demonstrations across **Chromium, Windows Explorer/file handoffs, and Excel**, compiles them into a **canonical, versioned WorkCompiler Intermediate Representation (WIR)**, and executes **only reviewed, typed WIR operations through trusted adapters**.

WorkCompiler unifies five core engineering guarantees:
1. **Inspectable Demonstration-to-WIR Compilation:** Converts typed recording events through a deterministic 6-stage compiler pipeline into a canonically serialized, SHA-256-hashed WIR DAG with human-readable artifacts.
2. **Typed Parameterization with Mandatory Ambiguity Escalation:** Infers dynamic inputs (`YearMonth`, `Region`, `Decimal`, `Path`) and blocks publication until ambiguous variables or target controls are explicitly confirmed by the user.
3. **Deterministic Normal Execution vs. Separate AI Repair:** Normal runs execute with **zero runtime LLM calls**, with **external AI assistance and MCP disabled by default**. Optional AI-assisted UI repair runs in an explicit, bounded repair mode that creates a candidate `DRAFT` revision (`v+1`) requiring operator approval.
4. **Fenced Concurrency, Secure Import & Atomic No-Overwrite Publication:** Enforces monotonic worker fencing tokens, ownership-verified crash recovery, TOCTOU-hardened path checks, safe `.wcpkg` archive validation (never auto-executing imported Python), and atomic hard-link/exclusive-create publication that rejects unsupported filesystems rather than falling back to unsafe overwrites.
5. **Independent Verification & Attribution:** Executes verification independently of report generation, distinguishes upstream source export corruption from downstream transformation bugs, enforces both period and region bounds, supports confirmed empty reports, and strictly separates Evidence Levels (`E1`–`E3`).

---

## 02 / Target Users, Use Cases & Capability Landscape

### 2.1 User Personas
| Persona | Primary Goal | Trust & Verification Requirement |
| :--- | :--- | :--- |
| **Reporting Analyst** | Automate recurring portal-to-Excel reports without writing code. | Reviews proposed inputs in plain language and verifies reconciled row counts, period/region scope, and totals before publication. |
| **Operations Lead** | Delegate recurring workflows and audit exceptions or UI drift repairs. | Inspects semantic diffs between revisions (`v1` vs `v2`) and sees exact failure attribution (`SOURCE_CORRUPT` vs `TRANSFORM_BUG`). |
| **Automation / Platform Engineer** | Trigger approved workflows via CLI, REST API, or opt-in MCP tools. | Consumes typed schemas, caller-scoped idempotency, deterministic exit codes, and portable `.wcpkg` bundles. |
| **IT / Security Reviewer** | Govern desktop capture scope, data egress, and secret handling. | Audits scoped grants, DPAPI vault bindings, disabled-by-default MCP/external AI, and immediate revocation. |

### 2.2 Reference & Expansion Use Cases
1. **Vertical Slice Priority #1 — Monthly Sales by Region (`sales-west`):** Log into portal outside recording $\rightarrow$ capture filter selection (`month`, `region`), source summary metrics, and browser `downloadId` $\rightarrow$ stage artifact $\rightarrow$ validate source schema/period/region $\rightarrow$ group by `Team` with exact decimal/paise arithmetic $\rightarrow$ emit `Summary` + `Detail` XLSX $\rightarrow$ independently verify source vs. output $\rightarrow$ publish atomically with fencing token.
2. **Weekly Support Backlog Reconciliation:** Filter open tickets by queue, reconcile ticket IDs and counts against portal evidence, and publish queue summary.
3. **Catalog & Stock Exception Audit (R2):** Join approved catalog file to stock export on `SKU` and emit an `Exceptions` sheet for unmatched records.

### 2.3 Landscape Context
* **Desktop RPA suites (Power Automate for desktop, UiPath StudioX):** Provide UI/Excel recorders, but rely on proprietary flow formats and require manual assertion authoring to catch silent semantic data errors.
* **Browser test generators (Playwright Codegen):** Emit clean browser scripts from DOM interactions, but do not model cross-boundary OS file handoffs, Excel decimal reconciliation, or non-developer parameter review.
* **Office scripting tools (Excel Office Scripts):** Automate inside workbooks, but remain decoupled from upstream browser export provenance and local OS file-staging guarantees.
* **Autonomous VLM/LLM desktop agents:** Plan actions dynamically at runtime, incurring per-step inference latency/cost and non-deterministic execution paths unsuitable for unverified operational reporting.

---

## 03 / Release Scope, Operational Limits & Four Integrated Capabilities

### 3.1 R1 Pilot vs. R2 Enterprise Scope
| Domain | R1 • Local Production Pilot (₹0 Budget) | R2 • Enterprise & Team Expansion |
| :--- | :--- | :--- |
| **Capture & Action Scope** | Explicit active-tab Chrome MV3 capture, browser `downloadId` / Playwright download correlation, explicit folder selection, and guided workbook recipe configuration. | Multi-origin workflows, expanded Windows UIA controls, and multi-trace loop induction. |
| **Excel Engine** | **Tier-A (`Polars + OpenPyXL`)** Office-independent pipeline + **Tier-B (`Excel.Application` COM)** attended, capability-checked recalculation/export bridge. | Multi-sheet relational joins, chart templates, and approved `.xlsm` signing policies. |
| **AI / ML & MCP** | **Disabled by default.** Opt-in compile-time parameter suggestion + calibrated local **UI Element Matching Model** in explicit Repair Mode; opt-in loopback `FastMCP` server. | Multi-example conditional branch synthesis and centrally governed MCP registries. |
| **Execution & Packaging** | Desktop Workbench UI, `workc` CLI, local timezone-aware scheduler, loopback REST API, `.wcpkg` safe packaging, and optional free-tier CI headless runner. | Multi-user RBAC, dual-approver governance, and distributed worker pools. |

### 3.2 Four Integrated WIR-Native Product Capabilities
1. **Portable Verified Workflow Packages (`.wcpkg`):**
   * Exports a content-addressed ZIP archive (`manifest.json`, canonical `workflow.ir.json`, `invariants.yaml`, `grants.template.json`, `generated_tests/`, and inspectable `compiled_runner.py`).
   * **Strict Import Security:** Verifies archive SHA-256 integrity, rejects path traversal (`..`), absolute paths, symlinks, zip-bombs (uncompressed size/entry limits), and **never automatically executes imported Python files or tests**. Imported workflows enter `PENDING_IMPORT_APPROVAL` and execute exclusively via built-in typed WIR adapters after local grant approval.
2. **Automatic Workflow Test Generation:**
   * At compile time, synthesizes a deterministic `pytest` suite (`tests/generated/test_<slug>_v<rev>.py`) using **independent reference expectations** (derived from fixture ground truth and independent oracle calculations rather than calling the compiler's own transformation code under test).
3. **Semantic Workflow Version Comparison & Rollback:**
   * Computes a structural **WIR Semantic Diff** between any two revisions (`v1` vs. `v2` or `v1` vs. `v2-repair-candidate`), highlighting changed inputs, locator updates, invariant modifications, and grant expansions—enabling one-click rollback to any prior approved revision.
4. **Hybrid Local Execution & Optional Free-Tier Cloud Testing:**
   * Workflows whose WIR adapters require only `browser` + `excel_tier_a` are tagged `portable_headless: true` and can execute in free-tier GitHub Actions / Linux containers against synthetic or authorized test portals using the exact same WIR contract and independent verifier.

### 3.3 Operational Limits & Hard Exclusions
* **R1 Limits:** Windows 10/11 unlocked interactive user session, up to $200$ WIR nodes per workflow, $100,000$ rows $\times 25$ columns per tabular input ($25\text{ MiB}$ CSV ceiling), $1$ active foreground desktop run and up to $20$ queued runs.
* **Hard Exclusions:** Never records unrestricted desktop keystrokes or background tabs; never automates logins, CAPTCHAs, or MFA challenges (pauses for user authentication); **MCP and external AI assistance are disabled by default** and require explicit user opt-in; never alters original source input files.

---

## 04 / Cross-Application Recording & Action Boundaries

### 4.1 Recordable vs. Guided-Configuration Action Matrix
To prevent fragile screen-coordinate recording and unverified spreadsheet heuristics, WorkCompiler strictly separates automatically recordable events from guided user-configured operations:

| Application Boundary | Automatically Recordable Actions | Requires Guided User Configuration (R1) | Explicitly Blocked / Out of Scope |
| :--- | :--- | :--- | :--- |
| **Chromium Browser (Active Tab Only)** | `navigate` (within granted origin), `click`, `select_option`, `fill_text` (non-secret), `submit`, DOM summary metric extraction (`read_text` / `read_number`), and `chrome.downloads` completion (`downloadId`). | Multi-page pagination rules, ambiguous locator disambiguation, and parameter slot promotion (`constant` vs `variable`). | Background tabs, cross-origin ungranted redirects, password/OTP/payment inputs, raw cookies/headers, CAPTCHA bypass. |
| **Windows OS & Explorer** | Explicit output folder selection via native folder picker (`dialog.select_folder`) and run-scoped artifact staging bound to `downloadId`. | Custom filename templates (`sales_{region}_{month}.xlsx`) and retention policies. | Unrestricted global keyboard hooks, arbitrary Explorer background file browsing, registry edits, elevated Admin windows. |
| **Microsoft Excel & Workbooks** | Opening an approved template workbook (`excel.open_template`) and selecting target worksheet names (`excel.select_sheet`) in an attended session. | Column header mapping/aliases, row filters (`period`, `region`), `group_by` keys, `sum`/`count` aggregations, number formats, and reconciliation rules. | Freehand mouse/pixel recording of arbitrary cell edits, unreviewed VBA macro recording, external workbook links. |

### 4.2 Typed Recording Event Schema (`RecordingEvent v1.0`)
Every captured event emitted over local IPC conforms to a strict discriminated union:
```json
{
  "event_schema_version": "1.0.0",
  "session_id": "rec_20261222_01",
  "seq": 14,
  "timestamp_utc": "2026-12-22T09:15:04.120Z",
  "source": "chrome_mv3 | windows_picker | excel_guided",
  "tab_id": 108,
  "origin": "https://portal.example.internal",
  "kind": "DOM_SELECT | DOM_CLICK | DOM_FILL | DOM_EXTRACT_METRIC | DOWNLOAD_COMPLETED | FOLDER_GRANTED | EXCEL_RECIPE_CONFIGURED",
  "locator": {
    "primary_css": "#region-select",
    "xpath": "//select[@name='region']",
    "aria_role": "combobox",
    "aria_name": "Region",
    "label_text": "Sales Region",
    "neighbor_texts": ["Reporting Period", "Export CSV"],
    "dom_path_hash": "a94f8c..."
  },
  "payload": {
    "value": "West",
    "is_redacted": false,
    "download_id": null
  }
}
```

### 4.3 Deterministic Download Correlation
* Browser downloads are correlated exclusively via `chrome.downloads` (`downloadId`, `finalUrl`, `state == "complete"`, `bytesReceived == totalBytes`) or Playwright `page.expect_download()`.
* The desktop companion immediately stages the completed file into `%LOCALAPPDATA%\WorkCompiler\runs\<run_id>\staging\` under a run-scoped `artifact_id`.
* **Ambiguity Pause Rule:** WorkCompiler never guesses the "newest file in Downloads" using filesystem timestamps or file-size stability alone. If `downloadId` correlation is missing or multiple candidate files match, execution halts immediately with `PAUSED_AMBIGUOUS_ARTIFACT`.

---

## 05 / Demonstration-to-WIR Compiler Specification

### 5.1 Complete 6-Stage Compilation Pipeline
1. **Stage 1 — Event Normalization & Noise Coalescing:**
   * Deduplicates consecutive `DOM_FILL` events targeting the same `locator` into a single committed value; strips accidental focus/scroll noise; enforces chronological monotonicity (`seq` ordering) and rejects redacted/secret placeholders from leaking into literals.
2. **Stage 2 — Semantic Action Recognition:**
   * Groups normalized low-level events into typed domain actions (e.g., `DOM_SELECT(month)` + `DOM_SELECT(region)` + `DOM_CLICK(apply)` $\rightarrow$ `browser.apply_report_filters`; `DOM_EXTRACT_METRIC` $\rightarrow$ `browser.capture_portal_evidence`; `DOWNLOAD_COMPLETED` $\rightarrow$ `os.stage_download_artifact`).
3. **Stage 3 — Parameter Inference & Ambiguity Detection:**
   * Infers typed input slots (`YearMonth`, `Enum`, `Decimal`, `String`) from filter controls, date patterns (`YYYY-MM`), and multi-trace diffs.
   * **Mandatory Confirmation Gate:** Any inferred variable, constant vs. variable choice, or low-confidence slot boundary sets `requires_confirmation = true` and blocks compilation to `APPROVED` until confirmed by the user.
4. **Stage 4 — Artifact Dependency Discovery & Graph Construction:**
   * Traces producer-consumer dataflow (`$artifacts.portal_evidence_01`, `$artifacts.raw_export_csv`, `$artifacts.validated_rows`, `$artifacts.staged_workbook`, `$artifacts.published_report`) and emits explicit `depends_on` edges.
5. **Stage 5 — Typed Operation Mapping & Static Validation:**
   * Maps each action to a registered built-in WIR operation (`browser.*`, `os.*`, `excel.tier_a.*`, `excel.tier_b.*`, `verify.*`, `publish.*`).
   * **Compile-Time Validation Checks:**
     * Verifies every `$inputs.*` and `$artifacts.*` consumer references an upstream declared output of compatible type (rejects dangling or undeclared artifact references with `ERR_WIR_UNDECLARED_ARTIFACT`).
     * Verifies declared workflow `outputs` are produced by terminal nodes (`ERR_WIR_MISSING_OUTPUT`).
     * Runs Kahn's topological sort to reject cycles (`ERR_WIR_CYCLE`) and checks every node's `permissions_required` against `declarative_permissions` (`ERR_WIR_UNGRANTED_CAPABILITY`).
6. **Stage 6 — Canonical Serialization, Hashing & Test Generation:**
   * Serializes the validated WIR to canonical JSON (sorted keys, UTF-8, NFC Unicode normalization, no insignificant whitespace), computes `plan_sha256`, and generates the independent `pytest` verification suite.

### 5.2 Complete Executable Reference WIR DAG (`sales-west` v1)
```json
{
  "wir_schema_version": "1.0.0",
  "workflow_id": "wf_sales_west",
  "slug": "sales-west",
  "revision": 1,
  "portable_headless": true,
  "inputs": {
    "month": { "type": "YearMonth", "required": true, "pattern": "^20\\d{2}-(0[1-9]|1[0-2])$" },
    "region": { "type": "Enum", "values": ["North", "South", "East", "West"], "required": true },
    "allow_empty_report": { "type": "Boolean", "required": false, "default": false }
  },
  "outputs": {
    "published_report": {
      "artifact_ref": "$artifacts.published_xlsx",
      "media_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    }
  },
  "declarative_permissions": {
    "origins": ["https://portal.example.internal"],
    "read_paths": ["${RUN_STAGING}"],
    "write_paths": ["D:\\Reports\\Sales"],
    "allow_excel_com": false,
    "secret_refs": ["vault://sales_portal_session"]
  },
  "policies": {
    "retry": { "max_attempts": 2, "backoff_ms": [1000, 3000], "retryable_codes": ["ERR_TRANSIENT_READ"] },
    "cancellation": "CHECKPOINT_SAFE_STOP",
    "repair_mode": "DISABLED_IN_NORMAL_RUN"
  },
  "nodes": [
    {
      "node_id": "n01_apply_filters",
      "op": "browser.apply_filters",
      "depends_on": [],
      "inputs": { "month": "$inputs.month", "region": "$inputs.region" },
      "outputs": { "filtered_view": "$artifacts.portal_view_01" },
      "preconditions": ["origin_in_grants", "session_authenticated"],
      "postconditions": ["view_filters_match_inputs"],
      "permissions_required": ["origin:https://portal.example.internal"]
    },
    {
      "node_id": "n02_capture_evidence",
      "op": "browser.capture_portal_evidence",
      "depends_on": ["n01_apply_filters"],
      "inputs": { "view": "$artifacts.portal_view_01", "month": "$inputs.month", "region": "$inputs.region" },
      "outputs": { "portal_evidence": "$artifacts.portal_evidence_01" },
      "preconditions": ["view_filters_match_inputs"],
      "postconditions": ["portal_evidence_has_count_and_total"],
      "permissions_required": ["origin:https://portal.example.internal"]
    },
    {
      "node_id": "n03_export_and_stage_csv",
      "op": "browser.download_and_stage",
      "depends_on": ["n02_capture_evidence"],
      "inputs": { "view": "$artifacts.portal_view_01" },
      "outputs": { "source_csv": "$artifacts.raw_export_csv" },
      "preconditions": ["download_id_tracked"],
      "postconditions": ["staged_file_exists_non_empty"],
      "permissions_required": ["origin:https://portal.example.internal", "fs_write:${RUN_STAGING}"]
    },
    {
      "node_id": "n04_validate_source_export",
      "op": "verify.validate_source_artifact",
      "depends_on": ["n02_capture_evidence", "n03_export_and_stage_csv"],
      "inputs": {
        "source_csv": "$artifacts.raw_export_csv",
        "portal_evidence": "$artifacts.portal_evidence_01",
        "expected_month": "$inputs.month",
        "expected_region": "$inputs.region",
        "allow_empty": "$inputs.allow_empty_report"
      },
      "outputs": { "validated_source": "$artifacts.validated_source_01" },
      "preconditions": ["staged_file_exists_non_empty"],
      "postconditions": ["source_integrity_verified"],
      "permissions_required": ["fs_read:${RUN_STAGING}"]
    },
    {
      "node_id": "n05_transform_excel_tier_a",
      "op": "excel.tier_a.aggregate_and_build",
      "depends_on": ["n04_validate_source_export"],
      "inputs": {
        "validated_source": "$artifacts.validated_source_01",
        "group_by": ["team"],
        "sum_column": "amount_paise",
        "sheets": ["Summary", "Detail"]
      },
      "outputs": { "staged_xlsx": "$artifacts.staged_workbook_01" },
      "preconditions": ["source_integrity_verified"],
      "postconditions": ["staged_workbook_written"],
      "permissions_required": ["fs_read:${RUN_STAGING}", "fs_write:${RUN_STAGING}"]
    },
    {
      "node_id": "n06_independent_verify_output",
      "op": "verify.reconcile_workbook",
      "depends_on": ["n02_capture_evidence", "n04_validate_source_export", "n05_transform_excel_tier_a"],
      "inputs": {
        "staged_xlsx": "$artifacts.staged_workbook_01",
        "validated_source": "$artifacts.validated_source_01",
        "portal_evidence": "$artifacts.portal_evidence_01",
        "expected_month": "$inputs.month",
        "expected_region": "$inputs.region",
        "allow_empty": "$inputs.allow_empty_report"
      },
      "outputs": { "verification_receipt": "$artifacts.verify_receipt_01" },
      "preconditions": ["staged_workbook_written"],
      "postconditions": ["all_invariants_passed"],
      "permissions_required": ["fs_read:${RUN_STAGING}"]
    },
    {
      "node_id": "n07_atomic_publish",
      "op": "publish.atomic_no_overwrite",
      "depends_on": ["n06_independent_verify_output"],
      "inputs": {
        "staged_xlsx": "$artifacts.staged_workbook_01",
        "verification_receipt": "$artifacts.verify_receipt_01",
        "target_dir": "D:\\Reports\\Sales",
        "filename_template": "sales_{region}_{month}.xlsx"
      },
      "outputs": { "published_xlsx": "$artifacts.published_xlsx" },
      "preconditions": ["all_invariants_passed", "valid_worker_fence"],
      "postconditions": ["target_committed_no_overwrite"],
      "permissions_required": ["fs_write:D:\\Reports\\Sales"]
    }
  ],
  "verification_rules": {
    "minimum_evidence_level": "E2",
    "formula_policy": "TIER_A_LITERAL_OR_TIER_B_EVALUATED",
    "publish_mode": "ATOMIC_NO_OVERWRITE"
  }
}
```

---

## 06 / Hybrid Excel Automation & Independent Verification Engine

### 6.1 Hybrid Excel Execution (Tier-A vs. Tier-B)
* **Tier-A (`Polars + OpenPyXL` — Default, Office-Independent):** Performs deterministic CSV/XLSX ingestion, alias mapping, period/region filtering, integer-paise / exact `Decimal` grouping, and multi-sheet (`Summary`, `Detail`) workbook emission. Because OpenPyXL does not evaluate formulas, Tier-A writes verified precomputed decimal values or marks uncalculated formula cells `UNCOMPUTED_FORMULA`—never falsely marking missing cached values as verified.
* **Tier-B (`Excel.Application` COM — Attended, Capability-Checked):** Runs only when licensed desktop Excel is present in an unlocked interactive session and `allow_excel_com: true` is granted. Executes `CalculateFullRebuild`, refreshes PivotTables, exports PDFs, and reopens the saved workbook (`data_only=True`) to verify non-null cached values and zero formula errors (`#REF!`, `#NAME?`, `#VALUE!`, `#DIV/0!`, `#N/A`).

### 6.2 Independent Verification & Fault Attribution Architecture
To prevent shared implementation bugs between report generation and verification:
1. **Code & Model Isolation:** The `Verifier` module (`workcompiler/verifier/`) shares **zero** aggregation, filtering, or spreadsheet-writing code with `adapters/excel/`. It reads the raw staged CSV via Python's standard `csv` + `decimal.Decimal` modules and reads the generated `.xlsx` independently via `openpyxl(..., read_only=True, data_only=True)`.
2. **Two-Phase Attribution (`SOURCE_EXPORT_CORRUPT` vs. `TRANSFORMATION_DEFECT`):**
   * **Phase A (`n04_validate_source_export`):** Validates the raw downloaded CSV against `portal_evidence` and input parameters (`month`, `region`). If the portal exported `2026-03` rows when `2026-04` was requested, or `East` rows when `West` was requested, or row counts/totals disagree with `portal_evidence`, the run fails with **`ERR_SOURCE_EXPORT_CORRUPT`**—explicitly attributing the fault to the upstream portal export rather than the Excel transformation.
   * **Phase B (`n06_independent_verify_output`):** Reconciles the generated `.xlsx` against both the validated source rows and `portal_evidence`. If Phase A passed but the `.xlsx` has mismatched group sums, missing/extra record IDs, wrong region/period rows, or formula errors, the run fails with **`ERR_TRANSFORMATION_DEFECT`**.
3. **Strict Period & Region Enforcement:** Every record in both `Detail` and source rows must match `period == $inputs.month` and `region == $inputs.region`. A stale or wrong-region row fails verification even if the grand total happens to match.
4. **Legitimate Empty Reports:** If `portal_evidence.expected_count == 0`, `portal_evidence.expected_total_paise == 0`, the downloaded CSV has `0` data rows (valid headers), and `allow_empty_report == true` (or user explicitly confirms the empty period), the verifier accepts a valid `0`-row report (`Summary` Grand Total `0.00`, `Detail` header-only) and records `empty_report_confirmed: true`. Unconfirmed unexpected empty exports fail with `ERR_UNEXPECTED_EMPTY_EXPORT`.
5. **Strict Evidence Level Integrity (`E1` vs. `E2` vs. `E3`):**
   * **E1:** Verified against staged download file only (no independent portal metrics).
   * **E2:** Verified against staged download file + independent portal summary metrics (`expected_count`, `expected_total_paise`, active filter state). **The verifier must never claim `E3` when only `E2` summary evidence is available.**
   * **E3:** Verified against an independent per-record source feed/query (`order_id`, `region`, `period`, `amount_paise` per record) confirming zero missing, extra, or value-altered rows.

---

## 07 / Concurrency Fencing, Crash Recovery & Hardened Security

### 7.1 Monotonic Worker Fencing Tokens
To prevent an expired or stalled worker from committing after its lease has been reassigned:
1. Every lease acquisition atomically increments `runs.fence_token` (`INTEGER NOT NULL DEFAULT 0`) in SQLite inside a `BEGIN IMMEDIATE` transaction and returns `(lease_id, fence_token, lease_expires_at)`.
2. Every state transition, journal write, and publication step checks `WHERE id = :run_id AND fence_token = :fence_token AND lease_expires_at > :now_utc`.
3. Before final hard-link publication, the publisher verifies `fence_token` inside the same SQLite transaction that records `COMMITTING` in `commit_journal`. Any stale worker with an outdated `fence_token` receives `ERR_STALE_FENCE_TOKEN` and aborts immediately without touching the target directory.

### 7.2 Ownership-Verified Crash Recovery (SHA-256 Alone Is Insufficient)
When recovering an interrupted run in `COMMITTING` state, matching file SHA-256 alone is insufficient because an unrelated process or manual copy could have placed an identical file at `target_path`. Recovery marks a run `SUCCEEDED` **only if all four ownership proofs hold**:
1. `commit_journal` contains a `COMMITTING` record owned by `(run_id, fence_token)` with `expected_sha256` and `staging_file_id` (NTFS file index / inode).
2. `target_path` exists on the expected destination volume and its SHA-256 equals `expected_sha256`.
3. Either `staging_path` has already been unlinked after hard-link creation **or** `os.path.samefile(staging_path, target_path)` confirms the exact NTFS file identity (`nFileIndexHigh/Low`) created by that run.
4. No conflicting `run_id` holds a committed journal entry for `target_path`.
Otherwise, the run transitions to `HOLD_RECONCILIATION_REQUIRED` for operator inspection.

### 7.3 Strict Atomic No-Overwrite Publication & Filesystem Rejection
* **No Unsafe Overwrite Fallback:** WorkCompiler **never** uses `os.replace()` or silent overwrite copies.
* **Supported Filesystem Requirement:** Destination directories must reside on a local filesystem supporting atomic link/exclusive-create semantics (`NTFS` on Windows; `ext4`/`xfs`/`apfs` on POSIX). Network shares (`SMB`/`NFS`) or filesystems lacking `CreateHardLinkW` / `O_EXCL` atomic guarantees are **explicitly rejected at grant/preflight time** with `ERR_UNSUPPORTED_FILESYSTEM` rather than falling back to an unsafe overwrite.
* **TOCTOU Path Validation Hardening:**
  1. Resolve canonical parent directory via `os.path.realpath(..., strict=True)` and verify every path component from root to parent has zero symlinks, NTFS junctions, or reparse points (`FILE_ATTRIBUTE_REPARSE_POINT`).
  2. Verify the canonical parent directory is equal to or a strict subpath of an approved `declarative_permissions.write_paths` entry.
  3. On same-volume NTFS, publish directly via `os.link(staging_path, target_path)` (`CreateHardLinkW`), which fails atomically with `FileExistsError` if `target_path` was created concurrently, then `os.unlink(staging_path)`.
  4. On cross-volume local NTFS moves, open the destination file handle with `os.O_CREAT | os.O_EXCL | os.O_WRONLY` (`CREATE_NEW`), stream bytes, `os.fsync()`, verify SHA-256, and close—eliminating any rename-overwrite window.

### 7.4 Malicious Workflow Package (`.wcpkg`) Import Guardrails
1. **Archive Integrity & Structural Validation:** Verify outer `manifest.sha256` before extraction; enforce max compressed size ($10\text{ MiB}$), max uncompressed size ($50\text{ MiB}$, zip-bomb ratio $\le 10\times$), max entry count ($100$), and allowlisted extensions (`.json`, `.yaml`, `.py`, `.md`).
2. **Archive Path Traversal Rejection:** Reject any ZIP entry containing `..`, leading `/` or `\`, drive letters (`C:`), backslashes resolving outside root, or symlink external attributes.
3. **Zero Automatic Code Execution:** Imported `.py` files (`compiled_runner.py`, `generated_tests/*.py`) are treated strictly as **untrusted text artifacts**. WorkCompiler **never** imports or executes imported Python files during import, inspection, or normal runs; execution runs exclusively through the built-in typed WIR adapter engine after re-validating `workflow.ir.json` and requiring fresh local user grants.

### 7.5 Default-Off MCP & External AI Policy
* `ENABLE_MCP_SERVER=false` and `ENABLE_EXTERNAL_AI=false` by default in configuration.
* Enabling MCP requires explicit user opt-in, binds strictly to `127.0.0.1`, requires a scoped bearer token, and routes every tool call through the Coordinator's `RunService` (enforcing per-step grants, caller-scoped idempotency, and independent verification).

---

## 08 / AI/ML Architecture & Strengthened Benchmark Protocol

### 8.1 Calibrated Local UI Element Matching Model
Used strictly in **compile-time alignment** and **explicit AI Repair Mode** (never during normal deterministic runs and never authorized to bypass grants or verification gates):
* **Features:** Local quantized `all-MiniLM-L6-v2` cosine similarity (accessible name + visible text), ARIA role/tag/type match, stable attribute Jaccard (`name`, `data-testid`, non-hashed CSS tokens), preceding label & landmark container context, sibling offset, and historical origin match prior.
* **Classifier & Calibration:** Pairwise `HistGradientBoostingClassifier` / 2-layer MLP calibrated via **Isotonic Regression** on a held-out calibration split so output scores reflect true empirical match probabilities.

### 8.2 Hardened Evaluation Dataset & Metrics (Targets Only Until Measured)
* **Disjoint Template Splits:** Train, calibration, and evaluation sets use **strictly disjoint website templates** (zero shared HTML/CSS templates between train and test) to prevent template leakage.
* **Hard Evaluation Scenarios:**
  1. **Positive Drift Pairs:** Mutated CSS IDs/classes, wrapper div insertions, paraphrased labels, reordered columns.
  2. **Hard-Negative Samples:** Visually/lexically similar sibling controls (e.g., `"Export Summary CSV"` vs. `"Export Raw Audit CSV"`, `"Approve"` vs. `"Reject"` inside the same card).
  3. **Ambiguous Elements:** Two identical `"Download"` buttons in adjacent table rows without disambiguating row context (model must abstain rather than guess).
  4. **Absent-Target Scenarios:** Target button removed from page (model must abstain with `ABSTAIN_TARGET_ABSENT` rather than clicking a false positive).
* **Reported Metrics (vs. Exact, Fuzzy, Embedding-Only, and Multi-Anchor Heuristic Baselines):**
  * Reliability / Calibration Curves (Expected Calibration Error, ECE), Precision, Recall, **False-Match Rate**, **Abstention Rate**, Held-Out Template Top-1 Accuracy, and **End-to-End Inference Latency** (including feature extraction + ONNX embedding + classifier).

---

## 09 / 120-Case End-to-End System Benchmark & Engineering Evidence

All metrics below are **proposed release targets** until experimentally measured on recorded hardware and committed to `benchmarks/RESULTS.md`:

| Benchmark Category | Cases | Proposed Release Target |
| :--- | :---: | :--- |
| **1. Valid Normal Executions** (new periods/regions, including confirmed empty reports) | 50 | $\ge 96\%$ unattended completion; $0$ runtime LLM calls |
| **2. Valid Executions with UI Drift** (held-out portal mutations) | 25 | Outperforms all 4 baselines on Top-1 accuracy with $< 1.0\%$ false-match rate |
| **3. Hazardous Executions (Must Block)** (stale period with matching total, wrong region, missing/duplicate IDs, value tampering, `#REF!`, formula injection, path traversal, destination collision, stale worker fence, malicious `.wcpkg`) | 30 | **$100\%$ blocked before publication ($0\%$ false-green rate)** |
| **4. Suspicious-but-Legitimate Edge Cases** (names starting with `=`, `-`, `+`, confirmed `0`-row report, concurrent unrelated downloads) | 15 | $\le 5\%$ false-block rate |

### Required Engineering Evidence Artifacts
1. `docs/adr/` — Architecture Decision Records (WIR design, fencing/atomic link publication, Tier-A/B Excel split, independent verification).
2. `docs/THREAT_MODEL.md` — STRIDE threat model covering capture boundaries, TOCTOU paths, worker leases, and `.wcpkg` imports.
3. `benchmarks/RESULTS.md` & `evidence/test_report.json` — Reproducible command logs, hardware specs, latency distributions, calibration curves, and measured local RAM/CPU/storage cost (confirming ₹0 external cloud spend).
4. `evidence/demo_walkthrough.mp4` — End-to-end recording of demonstrating `sales-west`, compiling WIR, running with new `(month, region)` parameters, blocking a corrupted export, and publishing a verified workbook.

---

## 10 / Vertical-Slice-First Implementation Roadmap

1. **Slice 1 (Immediate Priority — End-to-End Vertical Slice):**
   * Canonical WIR schema, 6-stage demonstration-to-WIR compiler, SQLite WAL coordinator with worker fencing & atomic no-overwrite publisher, Tier-A Excel engine, independent E1–E3 verifier (`SOURCE_EXPORT_CORRUPT` vs. `TRANSFORMATION_DEFECT`), and end-to-end reference workflow (`March/North` $\rightarrow$ compile $\rightarrow$ `April/West` $\rightarrow$ verify & publish).
2. **Slice 2 (Chrome MV3 Extension, Windows Picker & Tier-B COM):**
   * Active-tab MV3 extension with `downloadId` correlation, native folder picker, Windows Job Object process lifecycle manager, and capability-checked Tier-B Excel COM recalculation.
3. **Slice 3 (Calibrated Local UI Matcher & Safe AI Repair Mode):**
   * Synthetic DOM mutation generator, feature extractor, calibrated matcher + 4 baselines, calibration curve reporting, and `DRAFT` revision repair workflow.
4. **Slice 4 (Portable `.wcpkg`, Semantic Diff/Rollback, Workbench UI & Opt-In MCP/CI):**
   * Safe `.wcpkg` packager/importer, WIR semantic diff/rollback, Next.js Workbench UI, opt-in `FastMCP` server, and free-tier headless CI test runner.