# WorkCompiler 2.0 Release Checklist & Deployment Sequence

## Pre-Release Verification Checklist
- [x] Branch isolated on `redesign/verification-studio` (unrelated user files preserved).
- [x] All privileged API endpoints gated by constant-time Bearer auth (`hmac.compare_digest`).
- [x] Production startup guard refuses missing, empty, or `dev-local-token` when `WORKC_ENV=production` or `RENDER` is set.
- [x] Path confinement verified for `target_dir` (`output_root`) and `package_path` (`packages_root`).
- [x] `portal_url` origin allowlist enforced to prevent arbitrary SSRF.
- [x] Browser Bearer token strictly held in React memory (zero `localStorage`, `sessionStorage`, cookies, or URLs).
- [x] Public sanitized demo works without credentials; clearly labeled *"Recorded fixture evidence"*.
- [x] No secrets, `.env` files, SQLite DBs, or `tsconfig.tsbuildinfo` tracked in git.
- [x] `pytest -q`, `ruff check`, `npx tsc --noEmit`, `npm run build`, and Playwright acceptance suite passed.

## Required Production Environment Variables

### Backend (Render — `render.yaml`)
- `WORKC_ENV=production`
- `WORKC_API_TOKEN` — strong randomly generated secret (`generateValue: true` in Render; **never** `dev-local-token`)
- `WORKC_DATA_DIR=/tmp/workc_data` *(note: ephemeral on Render free tier — resets on restart/redeploy/spin-down)*
- `ALLOWED_ORIGINS=https://workcompiler.vercel.app` (comma-separated, no wildcard `*`)
- `WORKC_PORTAL_ORIGIN=https://workcompiler-api.onrender.com`

### Frontend (Vercel)
- `NEXT_PUBLIC_API_URL=https://workcompiler-api.onrender.com`
- Root Directory: `frontend`
- Build Command: `npm run build`

## Exact Deployment Sequence (After Owner Approval)
1. Push branch `redesign/verification-studio` (or merge to `main` after review).
2. **Backend (Render):** Deploy from repo Docker config (`render.yaml`). Verify `GET https://workcompiler-api.onrender.com/health` returns `{"status":"ok","auth_model":"single_operator_bearer","enable_mcp_server":false,"enable_external_ai":false}`.
3. Verify unauthenticated `GET /v1/workflows` returns `HTTP 401`.
4. **Frontend (Vercel):** Set `NEXT_PUBLIC_API_URL=https://workcompiler-api.onrender.com` and deploy `frontend/`.
5. Smoke test live site:
   - Public `/` loads with zero 3D/GLB requests and working Verified vs. Stale-Export toggle.
   - `/app/runs` shows sanitized fixtures without credentials.
   - Authorizing with production `WORKC_API_TOKEN` loads `/app`, compiles/publishes a draft in `/app/compiler`, runs `wf_sales_west` E3 + SHA-256 verification, and blocks stale-export publication.
