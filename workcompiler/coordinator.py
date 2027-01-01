"""SQLite WAL Coordinator: immutable revisions, scoped idempotency, fencing, grants, journal."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from .models import (
    CommitJournalEntry,
    GrantRecord,
    RevisionState,
    RunState,
    WIRPlan,
)
from .publisher import ReconciliationResult, reconcile_crashed_publication
from .security import GrantAuthorizationError, authorize_grant

__all__ = [
    "Coordinator",
    "GrantAuthorizationError",
    "IdempotencyConflictError",
    "ImmutableRevisionError",
    "StaleFenceError",
]


class ImmutableRevisionError(RuntimeError):
    """Raised when attempting to mutate a PUBLISHED workflow revision."""


class IdempotencyConflictError(RuntimeError):
    """Raised when an idempotency key is reused with a different payload digest (HTTP 409)."""

    status_code: int = 409


class StaleFenceError(RuntimeError):
    """Raised when a worker's fence_token is stale or its lease has expired."""


def _utc_iso(dt: datetime | None = None) -> str:
    val = dt or datetime.now(UTC)
    if val.tzinfo is None:
        val = val.replace(tzinfo=UTC)
    return val.isoformat()


def _parse_iso(value: str) -> datetime:
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt


def _payload_digest(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode(
        "utf-8"
    )
    return hashlib.sha256(encoded).hexdigest()


class Coordinator:
    """Local-first SQLite WAL execution coordinator."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), isolation_level=None, timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=FULL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS workflow_revisions (
                    workflow_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    slug TEXT NOT NULL,
                    state TEXT NOT NULL,
                    plan_json TEXT NOT NULL,
                    plan_sha256 TEXT,
                    created_at TEXT NOT NULL,
                    published_at TEXT,
                    PRIMARY KEY (workflow_id, revision)
                );

                CREATE TABLE IF NOT EXISTS grants (
                    grant_id TEXT PRIMARY KEY,
                    owner_id TEXT NOT NULL,
                    workflow_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    scopes_json TEXT NOT NULL,
                    allowed_write_paths_json TEXT NOT NULL,
                    allowed_origins_json TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    revoked INTEGER NOT NULL DEFAULT 0,
                    revoked_at TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS runs (
                    run_id TEXT PRIMARY KEY,
                    caller_id TEXT NOT NULL,
                    workflow_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    grant_id TEXT,
                    state TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    payload_sha256 TEXT NOT NULL,
                    idempotency_key TEXT,
                    fence_token INTEGER NOT NULL DEFAULT 0,
                    lease_owner TEXT,
                    lease_expires_at TEXT,
                    error_code TEXT,
                    error_message TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE UNIQUE INDEX IF NOT EXISTS idx_runs_scoped_idempotency
                ON runs (caller_id, workflow_id, revision, idempotency_key)
                WHERE idempotency_key IS NOT NULL;

                CREATE TABLE IF NOT EXISTS commit_journal (
                    run_id TEXT PRIMARY KEY,
                    fence_token INTEGER NOT NULL,
                    staging_path TEXT NOT NULL,
                    target_path TEXT NOT NULL,
                    expected_sha256 TEXT NOT NULL,
                    expected_size_bytes INTEGER NOT NULL,
                    staging_dev INTEGER,
                    staging_ino INTEGER,
                    published_dev INTEGER,
                    published_ino INTEGER,
                    phase TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (run_id) REFERENCES runs(run_id)
                );

                CREATE TABLE IF NOT EXISTS run_receipts (
                    run_id TEXT PRIMARY KEY,
                    receipt_json TEXT NOT NULL,
                    artifact_id TEXT UNIQUE,
                    published_path TEXT,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (run_id) REFERENCES runs(run_id)
                );
                """
            )

    # ------------------------------------------------------------------
    # Workflow Revisions (immutable once PUBLISHED)
    # ------------------------------------------------------------------
    def save_draft_revision(self, plan: WIRPlan) -> None:
        now = _utc_iso()
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            row = conn.execute(
                "SELECT state FROM workflow_revisions WHERE workflow_id = ? AND revision = ?",
                (plan.workflow_id, plan.revision),
            ).fetchone()
            if row is not None and row["state"] == RevisionState.PUBLISHED.value:
                conn.execute("ROLLBACK;")
                raise ImmutableRevisionError(
                    f"Workflow '{plan.workflow_id}' v{plan.revision} is PUBLISHED and immutable."
                )
            conn.execute(
                """
                INSERT INTO workflow_revisions (
                    workflow_id, revision, slug, state, plan_json, plan_sha256, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(workflow_id, revision) DO UPDATE SET
                    slug = excluded.slug,
                    plan_json = excluded.plan_json,
                    plan_sha256 = excluded.plan_sha256
                """,
                (
                    plan.workflow_id,
                    plan.revision,
                    plan.slug,
                    RevisionState.DRAFT.value,
                    plan.model_dump_json(),
                    plan.plan_sha256,
                    now,
                ),
            )
            conn.execute("COMMIT;")

    def publish_revision(self, workflow_id: str, revision: int) -> None:
        now = _utc_iso()
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            row = conn.execute(
                "SELECT state FROM workflow_revisions WHERE workflow_id = ? AND revision = ?",
                (workflow_id, revision),
            ).fetchone()
            if row is None:
                conn.execute("ROLLBACK;")
                raise KeyError(f"Revision not found: {workflow_id} v{revision}")
            if row["state"] == RevisionState.PUBLISHED.value:
                conn.execute("COMMIT;")
                return
            conn.execute(
                """
                UPDATE workflow_revisions
                SET state = ?, published_at = ?
                WHERE workflow_id = ? AND revision = ?
                """,
                (RevisionState.PUBLISHED.value, now, workflow_id, revision),
            )
            conn.execute("COMMIT;")

    def get_revision_state(self, workflow_id: str, revision: int) -> RevisionState:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT state FROM workflow_revisions WHERE workflow_id = ? AND revision = ?",
                (workflow_id, revision),
            ).fetchone()
            if row is None:
                raise KeyError(f"Revision not found: {workflow_id} v{revision}")
            return RevisionState(row["state"])

    def get_revision_plan(self, workflow_id: str, revision: int) -> WIRPlan:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT plan_json FROM workflow_revisions WHERE workflow_id = ? AND revision = ?",
                (workflow_id, revision),
            ).fetchone()
            if row is None:
                raise KeyError(f"Revision not found: {workflow_id} v{revision}")
            return WIRPlan.model_validate_json(row["plan_json"])

    def list_revisions(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT workflow_id, revision, slug, state, plan_sha256, plan_json, created_at, published_at
                FROM workflow_revisions
                ORDER BY workflow_id ASC, revision DESC
                """
            ).fetchall()
        results: list[dict[str, Any]] = []
        for row in rows:
            plan = json.loads(row["plan_json"])
            results.append(
                {
                    "workflow_id": row["workflow_id"],
                    "revision": int(row["revision"]),
                    "slug": row["slug"],
                    "state": row["state"],
                    "plan_sha256": row["plan_sha256"],
                    "node_count": len(plan.get("nodes", [])),
                    "minimum_evidence_level": plan.get("verification_rules", {}).get(
                        "minimum_evidence_level"
                    ),
                    "publish_mode": plan.get("verification_rules", {}).get("publish_mode"),
                    "created_at": row["created_at"],
                    "published_at": row["published_at"],
                }
            )
        return results

    def execute_run(
        self,
        run_id: str,
        *,
        worker_id: str = "local-worker",
        staging_dir: str | Path,
        output_dir: str | Path,
        month: str,
        region: str,
        source_csv_path: str | Path | None = None,
        portal_evidence: Any = None,
        portal_url: str | None = None,
        allow_empty_report: bool = False,
        minimum_evidence_level: Any = None,
        headless: bool = True,
    ) -> dict[str, Any]:
        """Execute a queued run end-to-end (browser/CSV -> Tier-A Excel -> verify -> atomic publish)."""
        from .adapters.browser_playwright import run_portal_browser_steps
        from .excel_tier_a import build_tier_a_workbook
        from .models import EvidenceLevel, PortalEvidence
        from .publisher import publish_atomic_no_overwrite
        from .verifier import verify_report_artifact

        with self._connect() as conn:
            row = conn.execute("SELECT * FROM runs WHERE run_id = ?", (run_id,)).fetchone()
            if row is None:
                raise KeyError(f"Run not found: {run_id}")
            workflow_id = str(row["workflow_id"])
            revision = int(row["revision"])

        plan = self.get_revision_plan(workflow_id, revision)
        fence = self.acquire_lease(run_id, worker_id=worker_id, ttl_seconds=120)

        stage_dir = Path(staging_dir) / run_id
        stage_dir.mkdir(parents=True, exist_ok=True)
        out_dir = Path(output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)

        if source_csv_path is None:
            if not portal_url:
                self.transition_state(
                    run_id,
                    RunState.FAILED,
                    fence_token=fence,
                    error_code="ERR_MISSING_SOURCE",
                    error_message="Neither source_csv_path nor portal_url was supplied.",
                )
                return {
                    "run_id": run_id,
                    "state": RunState.FAILED.value,
                    "error_code": "ERR_MISSING_SOURCE",
                }
            allowed_origins = list(plan.declarative_permissions.get("origins", []))
            capture = run_portal_browser_steps(
                portal_url,
                month=month,
                region=region,
                staging_dir=stage_dir,
                allowed_origins=allowed_origins,
                headless=headless,
            )
            csv_path = capture.source_csv_path
            ev: PortalEvidence | None = capture.portal_evidence
        else:
            csv_path = Path(source_csv_path)
            ev = portal_evidence

        staged_xlsx = stage_dir / f"staged_{month}_{region}.xlsx"
        build_res = build_tier_a_workbook(
            csv_path,
            staged_xlsx,
            expected_period=month,
            expected_region=region,
        )

        min_level = minimum_evidence_level or EvidenceLevel(
            plan.verification_rules.get(
                "minimum_evidence_level", EvidenceLevel.E2_EXPORT_FILE.value
            )
        )
        self.transition_state(run_id, RunState.CHECKING, fence_token=fence)
        v_res = verify_report_artifact(
            csv_path,
            staged_xlsx,
            expected_month=month,
            expected_region=region,
            portal_evidence=ev,
            allow_empty_report=allow_empty_report,
            minimum_evidence_level=min_level,
            formula_state=build_res.formula_state,
        )

        if not v_res.passed:
            fault = v_res.fault_attribution.value if v_res.fault_attribution else "UNKNOWN"
            self.transition_state(
                run_id,
                RunState.FAILED,
                fence_token=fence,
                error_code=v_res.error_code or fault,
                error_message=v_res.message,
            )
            return {
                "run_id": run_id,
                "state": RunState.FAILED.value,
                "fault_attribution": fault,
                "error_code": v_res.error_code,
                "message": v_res.message,
                "evidence_level": v_res.evidence_level.value,
            }

        target_xlsx = out_dir / f"sales_report_{month}_{region}.xlsx"
        pub_res = publish_atomic_no_overwrite(
            staged_xlsx,
            target_xlsx,
            allowed_roots=[out_dir],
            fence_token=fence,
            fence_check=lambda ft: self.verify_fence(run_id, ft),
            expected_sha256=build_res.sha256,
            on_prepared=lambda sha, sz, dev, ino: self.record_commit_prepared(
                run_id=run_id,
                fence_token=fence,
                staging_path=str(staged_xlsx),
                target_path=str(target_xlsx),
                expected_sha256=sha,
                expected_size_bytes=sz,
                staging_dev=dev,
                staging_ino=ino,
            ),
            on_linked=lambda pdev, pino: self.record_commit_linked(
                run_id=run_id, fence_token=fence, published_dev=pdev, published_ino=pino
            ),
        )
        self.record_commit_succeeded(run_id=run_id, fence_token=fence)

        return {
            "run_id": run_id,
            "state": RunState.SUCCEEDED.value,
            "evidence_level": v_res.evidence_level.value,
            "formula_state": build_res.formula_state.value,
            "row_count": v_res.row_count,
            "total_paise": v_res.total_paise,
            "published_path": str(pub_res.target_path),
            "sha256": pub_res.sha256,
        }

    # ------------------------------------------------------------------
    # Grants & mid-run revocation
    # ------------------------------------------------------------------
    def store_grant(self, grant: GrantRecord) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO grants (
                    grant_id, owner_id, workflow_id, revision,
                    scopes_json, allowed_write_paths_json, allowed_origins_json,
                    expires_at, revoked, revoked_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(grant_id) DO UPDATE SET
                    revoked = excluded.revoked,
                    revoked_at = excluded.revoked_at,
                    expires_at = excluded.expires_at
                """,
                (
                    grant.grant_id,
                    grant.owner_id,
                    grant.workflow_id,
                    grant.revision,
                    json.dumps(grant.scopes),
                    json.dumps(grant.allowed_write_paths),
                    json.dumps(grant.allowed_origins),
                    _utc_iso(grant.expires_at),
                    1 if grant.revoked else 0,
                    _utc_iso(grant.revoked_at) if grant.revoked_at else None,
                    _utc_iso(grant.created_at),
                ),
            )

    def revoke_grant(self, grant_id: str) -> None:
        now = _utc_iso()
        with self._connect() as conn:
            conn.execute(
                "UPDATE grants SET revoked = 1, revoked_at = ? WHERE grant_id = ?",
                (now, grant_id),
            )

    def get_grant(self, grant_id: str) -> GrantRecord | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM grants WHERE grant_id = ?", (grant_id,)).fetchone()
            if row is None:
                return None
            return GrantRecord(
                grant_id=row["grant_id"],
                owner_id=row["owner_id"],
                workflow_id=row["workflow_id"],
                revision=row["revision"],
                scopes=json.loads(row["scopes_json"]),
                allowed_write_paths=json.loads(row["allowed_write_paths_json"]),
                allowed_origins=json.loads(row["allowed_origins_json"]),
                expires_at=_parse_iso(row["expires_at"]),
                revoked=bool(row["revoked"]),
                revoked_at=_parse_iso(row["revoked_at"]) if row["revoked_at"] else None,
                created_at=_parse_iso(row["created_at"]),
            )

    def check_grant(
        self,
        grant_id: str | None,
        *,
        owner_id: str,
        workflow_id: str,
        revision: int,
        required_scope: str | None = None,
    ) -> GrantRecord:
        grant = self.get_grant(grant_id) if grant_id else None
        return authorize_grant(
            grant,
            owner_id=owner_id,
            workflow_id=workflow_id,
            revision=revision,
            required_scope=required_scope,
        )

    # ------------------------------------------------------------------
    # Runs & caller/workflow/revision-scoped idempotency
    # ------------------------------------------------------------------
    def submit_run(
        self,
        *,
        caller_id: str,
        workflow_id: str,
        revision: int,
        payload: dict[str, Any],
        idempotency_key: str | None = None,
        grant_id: str | None = None,
        required_scope: str | None = None,
    ) -> str:
        if grant_id is not None:
            self.check_grant(
                grant_id,
                owner_id=caller_id,
                workflow_id=workflow_id,
                revision=revision,
                required_scope=required_scope,
            )

        digest = _payload_digest(payload)
        now = _utc_iso()

        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            if idempotency_key is not None:
                existing = conn.execute(
                    """
                    SELECT run_id, payload_sha256 FROM runs
                    WHERE caller_id = ? AND workflow_id = ? AND revision = ? AND idempotency_key = ?
                    """,
                    (caller_id, workflow_id, revision, idempotency_key),
                ).fetchone()
                if existing is not None:
                    if existing["payload_sha256"] != digest:
                        conn.execute("ROLLBACK;")
                        raise IdempotencyConflictError(
                            f"Idempotency key '{idempotency_key}' reused with different payload digest (409)."
                        )
                    conn.execute("COMMIT;")
                    return str(existing["run_id"])

            run_id = f"run_{uuid.uuid4().hex[:16]}"
            conn.execute(
                """
                INSERT INTO runs (
                    run_id, caller_id, workflow_id, revision, grant_id,
                    state, payload_json, payload_sha256, idempotency_key,
                    fence_token, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
                """,
                (
                    run_id,
                    caller_id,
                    workflow_id,
                    revision,
                    grant_id,
                    RunState.QUEUED.value,
                    json.dumps(payload, sort_keys=True),
                    digest,
                    idempotency_key,
                    now,
                    now,
                ),
            )
            conn.execute("COMMIT;")
            return run_id

    def get_run_state(self, run_id: str) -> RunState:
        with self._connect() as conn:
            row = conn.execute("SELECT state FROM runs WHERE run_id = ?", (run_id,)).fetchone()
            if row is None:
                raise KeyError(f"Run not found: {run_id}")
            return RunState(row["state"])

    # ------------------------------------------------------------------
    # Monotonic worker lease fencing
    # ------------------------------------------------------------------
    def acquire_lease(
        self,
        run_id: str,
        worker_id: str,
        *,
        ttl_seconds: int = 30,
        now: datetime | None = None,
    ) -> int:
        ts = now or datetime.now(UTC)
        expires = ts + timedelta(seconds=ttl_seconds)
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            row = conn.execute(
                "SELECT fence_token, state FROM runs WHERE run_id = ?",
                (run_id,),
            ).fetchone()
            if row is None:
                conn.execute("ROLLBACK;")
                raise KeyError(f"Run not found: {run_id}")
            new_token = int(row["fence_token"]) + 1
            conn.execute(
                """
                UPDATE runs
                SET fence_token = ?, lease_owner = ?, lease_expires_at = ?,
                    state = ?, updated_at = ?
                WHERE run_id = ?
                """,
                (
                    new_token,
                    worker_id,
                    _utc_iso(expires),
                    RunState.RUNNING.value,
                    _utc_iso(ts),
                    run_id,
                ),
            )
            conn.execute("COMMIT;")
            return new_token

    def verify_fence(
        self,
        run_id: str,
        fence_token: int,
        *,
        now: datetime | None = None,
        check_grant_scope: str | None = None,
    ) -> None:
        ts = now or datetime.now(UTC)
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT fence_token, lease_expires_at, grant_id, caller_id, workflow_id, revision
                FROM runs WHERE run_id = ?
                """,
                (run_id,),
            ).fetchone()
            if row is None:
                raise KeyError(f"Run not found: {run_id}")
            if int(row["fence_token"]) != fence_token:
                raise StaleFenceError(
                    f"ERR_STALE_FENCE_TOKEN: run '{run_id}' has fence {row['fence_token']}, "
                    f"worker presented stale fence {fence_token}."
                )
            exp_str = row["lease_expires_at"]
            if exp_str is None or _parse_iso(exp_str) <= ts:
                raise StaleFenceError(
                    f"ERR_LEASE_EXPIRED: lease for run '{run_id}' has expired."
                )
            grant_id = row["grant_id"]
            caller_id = row["caller_id"]
            workflow_id = row["workflow_id"]
            revision = int(row["revision"])

        if grant_id is not None:
            self.check_grant(
                grant_id,
                owner_id=caller_id,
                workflow_id=workflow_id,
                revision=revision,
                required_scope=check_grant_scope,
            )

    def transition_state(
        self,
        run_id: str,
        new_state: RunState,
        *,
        fence_token: int | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
    ) -> None:
        now = _utc_iso()
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            if fence_token is not None:
                row = conn.execute(
                    "SELECT fence_token FROM runs WHERE run_id = ?",
                    (run_id,),
                ).fetchone()
                if row is None or int(row["fence_token"]) != fence_token:
                    conn.execute("ROLLBACK;")
                    raise StaleFenceError(
                        f"ERR_STALE_FENCE_TOKEN: cannot transition run '{run_id}' with fence {fence_token}."
                    )
            conn.execute(
                """
                UPDATE runs
                SET state = ?, error_code = ?, error_message = ?, updated_at = ?
                WHERE run_id = ?
                """,
                (new_state.value, error_code, error_message, now, run_id),
            )
            conn.execute("COMMIT;")

    # ------------------------------------------------------------------
    # Commit journal & crash recovery
    # ------------------------------------------------------------------
    def record_commit_prepared(
        self,
        *,
        run_id: str,
        fence_token: int,
        staging_path: str,
        target_path: str,
        expected_sha256: str,
        expected_size_bytes: int,
        staging_dev: int,
        staging_ino: int,
    ) -> CommitJournalEntry:
        self.verify_fence(run_id, fence_token)
        now = datetime.now(UTC)
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            conn.execute(
                """
                INSERT INTO commit_journal (
                    run_id, fence_token, staging_path, target_path,
                    expected_sha256, expected_size_bytes,
                    staging_dev, staging_ino, phase, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PREPARED', ?)
                ON CONFLICT(run_id) DO UPDATE SET
                    fence_token = excluded.fence_token,
                    staging_path = excluded.staging_path,
                    target_path = excluded.target_path,
                    expected_sha256 = excluded.expected_sha256,
                    expected_size_bytes = excluded.expected_size_bytes,
                    staging_dev = excluded.staging_dev,
                    staging_ino = excluded.staging_ino,
                    phase = 'PREPARED',
                    updated_at = excluded.updated_at
                """,
                (
                    run_id,
                    fence_token,
                    staging_path,
                    target_path,
                    expected_sha256,
                    expected_size_bytes,
                    staging_dev,
                    staging_ino,
                    _utc_iso(now),
                ),
            )
            conn.execute(
                "UPDATE runs SET state = ?, updated_at = ? WHERE run_id = ?",
                (RunState.COMMITTING.value, _utc_iso(now), run_id),
            )
            conn.execute("COMMIT;")

        return CommitJournalEntry(
            run_id=run_id,
            fence_token=fence_token,
            staging_path=staging_path,
            target_path=target_path,
            expected_sha256=expected_sha256,
            expected_size_bytes=expected_size_bytes,
            staging_dev=staging_dev,
            staging_ino=staging_ino,
            phase="PREPARED",
            updated_at=now,
        )

    def record_commit_linked(
        self,
        *,
        run_id: str,
        fence_token: int,
        published_dev: int,
        published_ino: int,
    ) -> None:
        now = _utc_iso()
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            conn.execute(
                """
                UPDATE commit_journal
                SET published_dev = ?, published_ino = ?, phase = 'LINKED', updated_at = ?
                WHERE run_id = ? AND fence_token = ?
                """,
                (published_dev, published_ino, now, run_id, fence_token),
            )
            conn.execute("COMMIT;")

    def record_commit_succeeded(self, *, run_id: str, fence_token: int) -> None:
        now = _utc_iso()
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            conn.execute(
                """
                UPDATE commit_journal SET phase = 'COMMITTED', updated_at = ?
                WHERE run_id = ? AND fence_token = ?
                """,
                (now, run_id, fence_token),
            )
            conn.execute(
                "UPDATE runs SET state = ?, updated_at = ? WHERE run_id = ?",
                (RunState.SUCCEEDED.value, now, run_id),
            )
            conn.execute("COMMIT;")

    def get_journal_entry(self, run_id: str) -> CommitJournalEntry | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM commit_journal WHERE run_id = ?", (run_id,)
            ).fetchone()
            if row is None:
                return None
            return CommitJournalEntry(
                run_id=row["run_id"],
                fence_token=int(row["fence_token"]),
                staging_path=row["staging_path"],
                target_path=row["target_path"],
                expected_sha256=row["expected_sha256"],
                expected_size_bytes=int(row["expected_size_bytes"]),
                staging_dev=row["staging_dev"],
                staging_ino=row["staging_ino"],
                published_dev=row["published_dev"],
                published_ino=row["published_ino"],
                phase=row["phase"],
                updated_at=_parse_iso(row["updated_at"]),
            )

    def recover_crashed_run(self, run_id: str) -> ReconciliationResult:
        entry = self.get_journal_entry(run_id)
        if entry is None:
            self.transition_state(
                run_id,
                RunState.FAILED_NEEDS_RECONCILIATION,
                error_code="ERR_MISSING_JOURNAL",
                error_message="No commit_journal entry found for crashed run.",
            )
            return ReconciliationResult(
                run_state=RunState.FAILED_NEEDS_RECONCILIATION,
                verified=False,
                reason="Missing commit_journal entry.",
            )

        rec = reconcile_crashed_publication(entry)
        new_phase = "COMMITTED" if rec.run_state == RunState.SUCCEEDED else "NEEDS_RECONCILIATION"
        now = _utc_iso()
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            conn.execute(
                "UPDATE commit_journal SET phase = ?, updated_at = ? WHERE run_id = ?",
                (new_phase, now, run_id),
            )
            conn.execute(
                "UPDATE runs SET state = ?, error_code = ?, error_message = ?, updated_at = ? WHERE run_id = ?",
                (
                    rec.run_state.value,
                    None if rec.verified else "ERR_RECONCILIATION_REQUIRED",
                    None if rec.verified else rec.reason,
                    now,
                    run_id,
                ),
            )
            conn.execute("COMMIT;")
        return rec

    # ------------------------------------------------------------------
    # Receipt persistence & read queries
    # ------------------------------------------------------------------
    def save_run_receipt(
        self,
        run_id: str,
        receipt: dict[str, Any],
        *,
        artifact_id: str | None = None,
        published_path: str | None = None,
    ) -> None:
        now = _utc_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO run_receipts (run_id, receipt_json, artifact_id, published_path, created_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(run_id) DO UPDATE SET
                    receipt_json = excluded.receipt_json,
                    artifact_id = excluded.artifact_id,
                    published_path = excluded.published_path
                """,
                (run_id, json.dumps(receipt, sort_keys=True), artifact_id, published_path, now),
            )

    def get_run_receipt(self, run_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT receipt_json FROM run_receipts WHERE run_id = ?", (run_id,)
            ).fetchone()
            if row is None:
                return None
            return dict(json.loads(row["receipt_json"]))

    def get_artifact_path(self, artifact_id: str) -> Path | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT published_path FROM run_receipts WHERE artifact_id = ?",
                (artifact_id,),
            ).fetchone()
            if row is None or not row["published_path"]:
                return None
            return Path(str(row["published_path"]))

    def list_runs(self, *, limit: int = 100) -> list[dict[str, Any]]:
        safe_limit = max(1, min(limit, 500))
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT r.run_id, r.caller_id, r.workflow_id, r.revision, r.state,
                       r.payload_json, r.error_code, r.error_message, r.created_at, r.updated_at,
                       rr.receipt_json
                FROM runs r
                LEFT JOIN run_receipts rr ON rr.run_id = r.run_id
                ORDER BY r.created_at DESC
                LIMIT ?
                """,
                (safe_limit,),
            ).fetchall()
        results: list[dict[str, Any]] = []
        for row in rows:
            receipt = json.loads(row["receipt_json"]) if row["receipt_json"] else {}
            payload = json.loads(row["payload_json"]) if row["payload_json"] else {}
            results.append(
                {
                    "run_id": row["run_id"],
                    "workflow_id": row["workflow_id"],
                    "revision": int(row["revision"]),
                    "state": receipt.get("state") or row["state"],
                    "inputs": {
                        k: v for k, v in payload.items() if k in ("month", "region", "portal_url")
                    },
                    "evidence_level": receipt.get("evidence_level"),
                    "fault_attribution": receipt.get("fault_attribution"),
                    "error_code": receipt.get("error_code") or row["error_code"],
                    "message": receipt.get("message") or row["error_message"],
                    "formula_state": receipt.get("formula_state"),
                    "row_count": receipt.get("row_count"),
                    "total_paise": receipt.get("total_paise"),
                    "sha256": receipt.get("sha256"),
                    "artifact_id": receipt.get("artifact_id"),
                    "download_url": receipt.get("download_url"),
                    "created_at": row["created_at"],
                    "updated_at": row["updated_at"],
                }
            )
        return results
