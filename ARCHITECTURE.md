# WorkCompiler Architecture (Slice 1)

WorkCompiler is a local-first, deterministic workflow compiler that turns bounded human demonstrations into a canonically serialized, SHA-256-hashed **WorkCompiler Intermediate Representation (`wir.v3.1`)** DAG, executes only allowlisted typed operations, independently verifies outputs, and publishes atomically without silent overwrites.

## Slice 1 Module Layout

```
workcompiler/
├── __init__.py       # Public package exports and version
├── models.py         # Typed Pydantic v2 contracts (WIR v3.1, events, grants, evidence, run states)
├── security.py       # Sensitive redaction, TOCTOU-hardened path checks, grant authorization, default-off flags
├── compiler.py       # Event normalization, parameter inference, 7-node reporting DAG compiler, Kahn DAG validator
├── excel_tier_a.py   # Office-independent Tier-A XLSX builder (Summary + Detail, integer-paise math, injection sanitization)
├── verifier.py       # Completely decoupled CSV + XLSX independent verifier (E1/E2/E3, fault attribution, error scan)
├── publisher.py      # Atomic no-overwrite publisher (os.link / O_EXCL cross-volume temp, fencing, crash reconciliation)
└── coordinator.py    # SQLite WAL coordinator (immutable PUBLISHED revisions, scoped idempotency, leasing, commit_journal)
```

## Core Guarantees

1. **Deterministic Normal Execution:** Zero runtime LLM calls; `ENABLE_MCP_SERVER=false` and `ENABLE_EXTERNAL_AI=false` by default.
2. **Canonical WIR & Static Verification:** Every `WIRPlan` (`wir.v3.1`) is validated for allowlisted operations, producer/consumer artifact lineage, parameter references, and acyclicity (Kahn's topological sort). Canonical JSON serialization yields a stable `plan_sha256`.
3. **Decoupled Verification & Attribution:** `verifier.py` imports zero code from `excel_tier_a.py`. It parses the raw CSV with `csv` + `decimal.Decimal` and the staged `.xlsx` with `openpyxl(..., read_only=True, data_only=True)`.
   - Phase A failures (source CSV vs. `PortalEvidence` / scope) attribute `FaultAttribution.SOURCE_EXPORT_CORRUPT`.
   - Phase B failures (staged `.xlsx` vs. validated source / error tokens) attribute `FaultAttribution.TRANSFORMATION_DEFECT`.
   - `E2_EXPORT_FILE` (summary-only portal evidence) is strictly separated from `E3_INDEPENDENT_PORTAL` (per-record verification).
   - Tier-A formulas are explicitly tagged `FormulaState.UNCOMPUTED_FORMULA` until evaluated by a calculation engine.
4. **Fenced Atomic No-Overwrite Publication:**
   - Never uses `os.replace()`.
   - Same-volume publishes via `os.link(staging_path, target_path)`.
   - Cross-volume stages a temp file in the destination directory with `os.O_CREAT | os.O_EXCL | os.O_WRONLY`, `fsync`s, re-reads size + SHA-256, checks `fence_token`, and links with `os.link`.
   - Unsupported filesystems (`ENOTSUP` / `EOPNOTSUPP` / etc.) fail cleanly with `UnsupportedFilesystemError` and zero unsafe fallback.
   - `reconcile_crashed_publication` requires **both** file identity (`st_dev`, `st_ino`) and SHA-256 match (otherwise `RunState.FAILED_NEEDS_RECONCILIATION`).
5. **SQLite WAL Coordination:**
   - `PUBLISHED` revisions are immutable.
   - Idempotency keys are scoped by `(caller_id, workflow_id, revision, idempotency_key)` with payload SHA-256 conflict detection (`409` / `IdempotencyConflictError`).
   - Worker leases issue monotonic `fence_token` values verified inside the commit transaction immediately before publication.
   - Mid-run grant revocation is checked before executing side effects and before committing.
