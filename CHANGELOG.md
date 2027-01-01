# Changelog

## 2.0.0-rc1 — The Verification Studio (`redesign/verification-studio`)

### Added
- Multi-page Next.js 15 product interface:
  - `/` public product site with layered HTML/CSS data-flow visual, connected 5-stage process rail, recorded verified-vs-blocked comparison with expandable raw JSON, guarantee ledger, and high-contrast graphite benchmark band.
  - `/app` workspace overview with live `/health` state and in-memory single-operator Bearer token authorization.
  - `/app/compiler` real Compiler Studio wired to `/v1/workflows/preview`, `/v1/workflows/compile`, and `/v1/workflows/{id}/versions/{rev}/publish`.
  - `/app/workflows` & `/app/workflows/[id]` workflow catalog, improved 2D `WirDagView` (`depends_on` lineage, larger readable nodes), revision diff, inert `.wcpkg` inspection, and authorized E3 / stale-export triggers.
  - `/app/runs` & `/app/runs/[id]` SQLite-backed run history, separated sanitized sample fixtures, JSON import/export, authenticated workbook download, and browser-local Web Crypto SHA-256 verification.
  - `/benchmarks` Benchmark Lab with exact 120-case denominators, positive `30/30` blocked styling, explicit `10/25` UI-drift abstention count, ML baselines, methodology, and limitations.
- Persistent SQLite `run_receipts` table plus `list_revisions()`, `save_run_receipt()`, `get_run_receipt()`, `get_artifact_path()`, and `list_runs()` on `Coordinator`.
- Genuine sanitized sample generator (`scripts/generate_samples.py`) producing `frontend/src/data/samples.json`.
- Original editorial Blender assets preserved in `design/blender/` and `frontend/public/models/studio/hero.glb` (not loaded on `/`).

### Security & Reliability
- Enforced constant-time Bearer auth (`hmac.compare_digest`) across all privileged API endpoints (only `/health` and `/portal` remain public).
- Added production startup guard refusing missing, empty, or default `dev-local-token` when `WORKC_ENV=production` or `RENDER` is set.
- Added strict path confinement (`target_dir` inside `output_root`, `package_path` inside `packages_root`) and `portal_url` origin allowlisting.
- Added `frontend/tsconfig.tsbuildinfo` to `.gitignore` and expanded `render.yaml` with explicit `WORKC_ENV`, `ALLOWED_ORIGINS`, and `WORKC_PORTAL_ORIGIN`.
- Updated `tests/test_slice2_browser_api.py` and `tests/test_slice3_ml_and_packages.py` with auth headers, 401/400/422/409 security checks, and production token guard test.

### Changed
- Replaced `"LIVE FIXTURE EVIDENCE"` with `"RECORDED FIXTURE EVIDENCE"` for pre-generated sanitized receipts on `/`.
- Improved default `WirDagView` fit-to-view margins and node-label typography.
