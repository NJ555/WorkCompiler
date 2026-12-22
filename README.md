# WorkCompiler

> *Demonstrate once. Compile into an inspectable workflow contract. Verify every output.*

**WorkCompiler** is a local-first, deterministic cross-application workflow compiler (PRD v3.1) for recurring browser-to-Excel reporting. Normal executions run with **zero runtime LLM calls**, **MCP and external AI disabled by default**, independent `E1`–`E3` verification, fenced concurrency, and atomic no-overwrite publication.

## Live Deployment
- **Frontend Workbench (Vercel):** https://workcompiler.vercel.app
- **Backend Control Plane & Portal (Render):** https://workcompiler-api.onrender.com (health: `/health`, synthetic portal: `/portal`)

## Quickstart

```powershell
# 1. Create virtualenv and install dependencies
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m playwright install chromium

# 2. Run the full test suite (12 tests: Slice 1 + Slice 2 + Slice 3)
.\.venv\Scripts\python.exe -m pytest -v

# 3. Start the FastAPI Control Plane + Synthetic Sales Portal (/portal)
.\.venv\Scripts\workc.exe serve

# 4. Run a live end-to-end Playwright -> CSV -> Excel -> E3 verify -> atomic publish demo
.\.venv\Scripts\workc.exe demo-e2e --month 2026-04 --region West

# 5. Run the 120-case reproducible benchmark
.\.venv\Scripts\python.exe benchmarks/run_benchmark.py
```

### Frontend Workbench (Next.js 15)
```powershell
cd frontend
npm install
npm run dev
```
Configure `NEXT_PUBLIC_API_URL` (defaults to `http://127.0.0.1:8000`).

## Measured 120-Case Benchmark (`benchmarks/RESULTS.md`)

Measured locally on CPU (`₹0` external cost, **0 runtime LLM calls**):

| Category | Cases | Result | Rate | p50 (ms) | p95 (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 1. Valid Normal Executions | 50 | 50/50 passed | 100.0% | 174.30 | 255.71 |
| 2. Valid UI-Drift (Held-Out ML) | 25 | 25/25 correct (0 false-match, 10 abstained) | 100.0% | 12.87 | 14.44 |
| 3. Hazardous Cases (Must Block) | 30 | 30/30 blocked | 100.0% | 84.11 | 143.09 |
| 4. Suspicious-but-Legitimate | 15 | 15/15 passed | 100.0% | 148.30 | 186.06 |

### Calibrated Local UI Element Matcher vs. 4 Baselines

| Strategy | Top-1 Accuracy | False-Match Rate | Abstention Rate | Brier Score | ECE |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Exact Locator | 60.0% | 0.0% | 80.0% | — | — |
| Fuzzy Text | 60.0% | 0.0% | 80.0% | — | — |
| TF-IDF Cosine | 80.0% | 0.0% | 60.0% | — | — |
| Multi-Anchor Heuristic | 60.0% | 40.0% | 0.0% | — | — |
| **Calibrated Local ML (Ours)** | **100.0%** | **0.0%** | **40.0%** | **0.1293** | **0.2035** |
