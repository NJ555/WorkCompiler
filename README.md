# WorkCompiler — The Verification Studio

> **Automate the work. Verify the result.**

WorkCompiler is a local-first, deterministic workflow compiler (PRD v3.1) for recurring browser-to-spreadsheet reporting. It converts bounded browser demonstrations into typed, canonical SHA-256-hashed **`wir.v3.1`** contracts, executes approved operations with **zero runtime LLM calls**, independently verifies outputs against portal evidence (**E1–E3**), and publishes atomically without silent overwrites.

## Live Links
- **Frontend (Vercel):** https://workcompiler.vercel.app
- **Control Plane & Synthetic Portal (Render):** https://workcompiler-api.onrender.com (`/health`, `/portal`)
- **Repository:** https://github.com/NJ555/WorkCompiler

![WorkCompiler 2.0 — The Verification Studio Homepage](docs/ui-studio/final-1440-abovefold.png)

## The Problem & WorkCompiler's Solution

Recurring reporting workflows often fail silently: a browser exports last month's stale CSV with matching totals, a transformation drops a row, or an LLM-driven agent clicks the wrong button after a minor UI change.

WorkCompiler separates **compilation**, **execution**, **verification**, and **publication**:
1. **Demonstrate** — Capture bounded browser interactions while stripping noise and redacting sensitive fields (passwords, secrets).
2. **Compile** — Infer typed parameters, block unconfirmed single-trace variables (`422 AMBIGUOUS_PARAMETER`), and emit a canonical SHA-256-hashed 7-node `wir.v3.1` DAG.
3. **Execute** — Run allowlisted deterministic operations under scoped grants, idempotency keys (`409` on payload mismatch), and monotonic worker lease fencing.
4. **Verify** — Reconcile raw CSV and staged `.xlsx` through a completely decoupled verifier (`verifier.py` imports zero transformation code).
5. **Publish** — Commit via `os.link` / `O_EXCL` atomic no-overwrite staging with `fsync` and SHA-256 re-verification. Never uses `os.replace`.

## Screenshots

| Workspace Overview | Verified E3 Run (SHA-256 Match) | Stale-Export Rejection |
| :---: | :---: | :---: |
| ![Workspace Overview](docs/ui-studio/app-overview-1440.png) | ![Verified E3 Run](docs/ui-studio/run-verified-1440.png) | ![Stale Export Blocked](docs/ui-studio/run-stale-1440.png) |

## Evidence Levels (E1–E3)

| Level | Identifier | What It Proves |
| :---: | :--- | :--- |
| **E1** | `E1_STAGED_FILE` | Structural and arithmetic invariants of the staged workbook against the raw CSV alone. Does not prove the CSV matched the portal. |
| **E2** | `E2_EXPORT_FILE` | Reconciles staged workbook totals and counts against independent portal summary metrics. Cannot catch offsetting row swaps with identical totals. |
| **E3** | `E3_INDEPENDENT_PORTAL` | Reconciles every record (`order_id`, `period`, `region`, `team`, integer-paise amount) against independently captured portal rows and the staged workbook. |

> Browser-local SHA-256 verification confirms byte equality against the receipt digest. It is distinct from cryptographic signing and independent business-data verification.

## Multi-Page Application

- **`/`** — Public product overview with layered HTML/CSS data-flow visual, 5-stage pipeline, interactive comparison of recorded sanitized receipts (no token required), guarantee ledger, and 120-case benchmark summary.
- **`/app`** — Workspace overview with live `/health` status, in-memory single-operator Bearer token session, SQLite-backed workflow/run counts, and honest empty states.
- **`/app/compiler`** — Real Compiler Studio backed by `/v1/workflows/preview`, `/v1/workflows/compile`, and `/v1/workflows/{id}/versions/{rev}/publish`.
- **`/app/workflows` & `/app/workflows/[id]`** — Catalog, revision inspector, keyboard-accessible 2D WIR dependency DAG, semantic revision diff, inert `.wcpkg` inspection (`executed_code: false`), and authorized E3 / stale-export execution.
- **`/app/runs` & `/app/runs/[id]`** — SQLite-backed run history separated from sanitized reference fixtures, JSON import/export, authenticated workbook download + Web Crypto SHA-256 integrity check, and explicitly labeled *"Illustrative contract replay"*.
- **`/benchmarks`** — Full 120-case evaluation and ML baseline comparison with denominators, latency bars, methodology, limitations, and copyable reproduction command.

## Architecture & Security Guarantees

- **Zero Runtime LLM Calls:** Normal executions run compiled deterministic steps only; `ENABLE_MCP_SERVER=false` and `ENABLE_EXTERNAL_AI=false` by default.
- **Constant-Time Bearer Auth:** All privileged reads and mutations (`/v1/recordings`, `/v1/workflows/*`, `/v1/runs/*`, `/v1/artifacts/*`, `/v1/packages/*`) require `Authorization: Bearer <WORKC_API_TOKEN>` verified with `hmac.compare_digest`. Only `/health` and `/portal` remain public.
- **Production Token Guard:** When `WORKC_ENV=production` or `RENDER` is set, startup refuses to boot if `WORKC_API_TOKEN` is missing, empty, or set to `dev-local-token`.
- **Path & Origin Confinement:** `target_dir` is confined inside `output_root`, `package_path` is confined inside `packages_root`, and `portal_url` origin must match the workflow revision's allowlist or the server's own origin.
- **In-Memory Browser Credentials:** Operator tokens stay strictly inside React component memory (`StudioContext`) — never written to `localStorage`, `sessionStorage`, cookies, or URLs.
- **Immutable Revisions & Fault Attribution:** Published revisions are frozen in SQLite WAL (`409` on mutation). Phase A failures attribute `SOURCE_EXPORT_CORRUPT`; Phase B failures attribute `TRANSFORMATION_DEFECT`.

## Measured 120-Case Benchmark (`benchmarks/RESULTS.md`)

Reproduce locally on CPU (`₹0` external cost, **0 runtime LLM calls**):

```powershell
.\.venv\Scripts\python.exe benchmarks/run_benchmark.py
```

| Category | Cases | Result | Rate | p50 (ms) | p95 (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 1. Valid Normal Executions | 50 | 50/50 passed | 100.0% | 174.30 | 255.71 |
| 2. Valid UI-Drift (Held-Out ML) | 25 | 25/25 correct (**15 matched · 10 abstained** · 0 false-match) | 100.0% | 12.87 | 14.44 |
| 3. Hazardous Cases (Must Block) | 30 | 30/30 blocked (**positive safety result**) | 100.0% | 84.11 | 143.09 |
| 4. Suspicious-but-Legitimate | 15 | 15/15 passed | 100.0% | 148.30 | 186.06 |

### Calibrated Local UI Element Matcher vs. 4 Baselines (`n = 25` held-out cases)

Trained on 6 synthetic templates (`30` cases, seed `42`); evaluated on 5 disjoint held-out synthetic templates (`25` cases, seed `101`: **15 present targets + 10 absent targets**). Safe abstention is **never** counted as successful element execution.

| Strategy | Decision Accuracy* | False-Match Rate | Abstention Rate | Active Coverage | Brier Score | ECE |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Exact Locator | 60.0% | 0.0% | 80.0% | 20.0% | — | — |
| Fuzzy Text | 60.0% | 0.0% | 80.0% | 20.0% | — | — |
| TF-IDF Cosine | 80.0% | 0.0% | 60.0% | 40.0% | — | — |
| Multi-Anchor Heuristic | 60.0% | 40.0% | 0.0% | 100.0% | — | — |
| **Calibrated Local ML (Ours)** | **100.0%** | **0.0%** | **40.0%** | **60.0%** | **0.1293** | **0.2035** |

\* Counts both correctly matched present targets (`15/15` for ours) and correctly abstained absent targets (`10/10` for ours) over `n = 25`.

## Local Setup & Quickstart (PowerShell)

```powershell
# 1. Backend virtualenv & dependencies
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m playwright install chromium

# 2. Run backend test suite
.\.venv\Scripts\python.exe -m pytest -q

# 3. Start FastAPI control plane + synthetic portal (/portal)
.\.venv\Scripts\python.exe -m uvicorn workcompiler.api:app --host 127.0.0.1 --port 8000

# 4. In a second terminal, start Next.js frontend
cd frontend
npm install
npm run dev
# Open http://127.0.0.1:3000 — click "Authorize" and enter WORKC_API_TOKEN (default dev-local-token)
```

## Technology Stack
- **Backend:** Python 3.13 / 3.12 (Docker), FastAPI, Pydantic v2, SQLite WAL, Playwright Chromium, openpyxl, scikit-learn.
- **Frontend:** Next.js 15.5, React 19, TypeScript, Tailwind CSS, Lucide icons, Web Crypto SHA-256.
- **Deployment:** Docker / Render (backend), Vercel (frontend).

## Current Limitations
- **Render free-tier ephemeral storage:** `render.yaml` stores SQLite (`coordinator.db`) and published `.xlsx` artifacts in `/tmp/workc_data`, which resets on restarts, redeploys, or free-tier spin-downs. Attach a persistent volume for durable production history.
- **Single-operator auth:** One shared `WORKC_API_TOKEN` protects the control plane (not multi-tenant RBAC).
- **Bounded compiler scope:** Compiler Studio supports validated reporting `RecordingEvent` contracts (`DOM_SELECT`, `DOM_FILL`, etc.), not a general-purpose visual workflow builder.
- **Synchronous execution receipts:** Live per-node streaming timestamps are unavailable; graph replay on `/app/runs/[id]` is explicitly labeled *"Illustrative contract replay"*.
- **Synthetic benchmarks:** Local CPU fixtures only; no external validation study or physical Intel Iris Xe sustained FPS claims are made.
- **Formula state:** Tier-A workbooks are tagged `UNCOMPUTED_FORMULA` until evaluated by Excel or LibreOffice.
