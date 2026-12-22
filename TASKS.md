# WorkCompiler Implementation Tasks

Status legend: `NOT_STARTED | IN_PROGRESS | IMPLEMENTED | TESTING | VERIFIED | BLOCKED`

## Phase 0 — Environment & Discovery
| Task | Status | Notes |
| :--- | :--- | :--- |
| Check Python (`>=3.11`), pip, Node.js, Chrome | VERIFIED | Python 3.13.1, pip 26.0.1, Node v26.15.1, Chrome 159.0.8154.112 |
| Check Profile 3 & MCP configs | VERIFIED | `Profile 3` exists; default-off in WorkCompiler |
| Create `docs/ENVIRONMENT.md` & `ARCHITECTURE.md` | VERIFIED | Complete hardware/volume/architecture docs |

## Slice 1 — Core Vertical Slice Backend + Tests
| Task | Status | Notes |
| :--- | :--- | :--- |
| `workcompiler/models.py`, `security.py`, `compiler.py`, `excel_tier_a.py`, `verifier.py`, `publisher.py`, `coordinator.py` | VERIFIED | All core modules intact and passing |
| `tests/test_slice1_e2e.py` | VERIFIED | 8/8 passed |

## Slice 2 — FastAPI Control Plane, Live Playwright, MV3 Extension & Cloud Packaging
| Task | Status | Notes |
| :--- | :--- | :--- |
| `fixtures/portal/index.html` | VERIFIED | Interactive portal with `?drift=1` and `?stale=1` toggles |
| `workcompiler/api.py` & `adapters/browser_playwright.py` | VERIFIED | Live Chromium E3 capture, Bearer auth (`401`), Idempotency (`409`), opaque artifacts, `ALLOWED_ORIGINS` CORS |
| `extension/` (Chrome MV3) | VERIFIED | `manifest.json`, `background.js`, `content.js`, `popup.html`, `popup.js` |
| `workcompiler/cli.py`, `Dockerfile`, `render.yaml` | VERIFIED | `workc serve`, `workc demo-e2e`, Docker & Render free tier |
| `tests/test_slice2_browser_api.py` | VERIFIED | 2/2 passed |

## Slice 3 — Calibrated Local ML Matcher, `.wcpkg` Packaging, Next.js 15 Workbench & 120-Case Benchmark
| Task | Status | Notes |
| :--- | :--- | :--- |
| `workcompiler/ml/element_matcher.py` & Repair Mode | VERIFIED | Platt-calibrated Logistic Regression + `tau_abstain` + 4 baselines |
| `workcompiler/packaging.py` + API routes | VERIFIED | `.wcpkg` export/inspect + `diff_wir_plans` |
| `benchmarks/run_benchmark.py` & `benchmarks/RESULTS.md` | VERIFIED | 50/50 normal, 25/25 drift, 30/30 hazardous blocked, 15/15 edge passed, 0 LLM calls |
| `tests/test_slice3_ml_and_packages.py` | VERIFIED | 2/2 passed |

## Slice 4 — Production Hardening, Desktop/MCP Modules, Next.js Patch, CI/CD & Git Push
| Task | Status | Notes |
| :--- | :--- | :--- |
| Patch `frontend/` to Next.js `15.5.31` & rebuild | VERIFIED | `npm run build` succeeded cleanly (0 TS/lint errors) |
| `ALLOWED_ORIGINS` env var in `workcompiler/api.py` | VERIFIED | Defaults to `http://localhost:3000,http://127.0.0.1:3000` (no wildcard) |
| `workcompiler/adapters/windows_desktop.py` | VERIFIED | Job Object (`KILL_ON_JOB_CLOSE`), Excel COM probe, folder validation |
| `workcompiler/mcp_server.py` | VERIFIED | Strictly disabled by default; routes through `Coordinator` when opted in |
| `tests/test_slice4_desktop_and_mcp.py` | VERIFIED | 2/2 passed |
| `.gitignore` & `.github/workflows/ci.yml` | VERIFIED | Backend (`mypy` + `pytest`) and frontend (`npm run build`) CI |
| `mypy workcompiler` & full `pytest -v` | VERIFIED | `mypy`: 0 issues in 18 files; `pytest`: **14 passed in 37.92s** |
