"""Opt-in MCP tool interface (PRD v3.1 Section 7.5).

Strictly disabled by default (`ENABLE_MCP_SERVER=false`). Every tool call routes
directly through `Coordinator` so all grant, idempotency, and verification checks
apply identically to REST and CLI calls.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from .coordinator import Coordinator
from .security import ENABLE_MCP_SERVER


def is_mcp_enabled() -> bool:
    """Return True only when explicitly opted in via config or `ENABLE_MCP_SERVER=true`."""
    env_val = os.environ.get("ENABLE_MCP_SERVER", "").strip().lower()
    return ENABLE_MCP_SERVER or env_val in {"1", "true", "yes"}


def _require_mcp_enabled() -> None:
    if not is_mcp_enabled():
        raise PermissionError(
            "MCP server is disabled by default (PRD v3.1 Section 7.5). "
            "Set ENABLE_MCP_SERVER=true to explicitly opt in."
        )


class WorkCompilerMCPServer:
    """Bounded loopback MCP tool wrapper backed by `Coordinator`."""

    def __init__(self, coordinator: Coordinator) -> None:
        _require_mcp_enabled()
        self.coordinator = coordinator

    def list_published_workflows(self) -> list[dict[str, Any]]:
        """List immutable PUBLISHED workflow revisions."""
        _require_mcp_enabled()
        with self.coordinator._connect() as conn:  # noqa: SLF001
            rows = conn.execute(
                """
                SELECT workflow_id, revision, slug, plan_sha256, published_at
                FROM workflow_revisions
                WHERE state = 'PUBLISHED'
                ORDER BY workflow_id, revision
                """
            ).fetchall()
        return [
            {
                "workflow_id": str(r["workflow_id"]),
                "revision": int(r["revision"]),
                "slug": str(r["slug"]),
                "plan_sha256": r["plan_sha256"],
                "published_at": r["published_at"],
            }
            for r in rows
        ]

    def run_verified_workflow(
        self,
        *,
        caller_id: str,
        workflow_id: str,
        revision: int,
        month: str,
        region: str,
        staging_dir: str | Path,
        output_dir: str | Path,
        idempotency_key: str,
        grant_id: str | None = None,
        source_csv_path: str | Path | None = None,
        portal_evidence: Any = None,
        portal_url: str | None = None,
    ) -> dict[str, Any]:
        """Submit and execute a verified workflow run through `Coordinator`."""
        _require_mcp_enabled()
        run_id = self.coordinator.submit_run(
            caller_id=caller_id,
            workflow_id=workflow_id,
            revision=revision,
            payload={"month": month, "region": region, "portal_url": portal_url},
            idempotency_key=idempotency_key,
            grant_id=grant_id,
            required_scope="artifact:publish" if grant_id else None,
        )
        return self.coordinator.execute_run(
            run_id,
            staging_dir=staging_dir,
            output_dir=output_dir,
            month=month,
            region=region,
            source_csv_path=source_csv_path,
            portal_evidence=portal_evidence,
            portal_url=portal_url,
        )

    def get_run_receipt(self, run_id: str) -> dict[str, Any]:
        """Return the current state of a workflow run."""
        _require_mcp_enabled()
        state = self.coordinator.get_run_state(run_id)
        return {"run_id": run_id, "state": state.value}
