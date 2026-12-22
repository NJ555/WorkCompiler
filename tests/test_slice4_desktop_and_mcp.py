"""Slice 4 tests: Windows Job Object lifecycle, Excel COM probe, and opt-in MCP server."""

from __future__ import annotations

import csv
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from workcompiler.adapters.windows_desktop import (
    JobObjectHandle,
    check_excel_com_capability,
    validate_dialog_folder_selection,
)
from workcompiler.compiler import compile_reporting_workflow
from workcompiler.coordinator import Coordinator
from workcompiler.mcp_server import WorkCompilerMCPServer
from workcompiler.models import (
    EvidenceLevel,
    GrantRecord,
    Locator,
    PortalEvidence,
    PortalEvidenceRecord,
    RecordingEvent,
)
from workcompiler.security import SecurityError


def test_job_object_and_excel_com_probe_and_folder_validation(tmp_path: Path) -> None:
    with JobObjectHandle() as job:
        assert job.active is True
    assert job.closed is True

    cap = check_excel_com_capability()
    assert isinstance(cap.available, bool)
    assert isinstance(cap.reason, str)

    allowed = tmp_path / "reports"
    allowed.mkdir()
    sub = allowed / "2026-04"
    sub.mkdir()
    assert validate_dialog_folder_selection(sub, [allowed]) == sub.resolve()

    with pytest.raises(SecurityError):
        validate_dialog_folder_selection(tmp_path / "outside", [allowed])


def test_mcp_disabled_by_default_and_routed_through_coordinator(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("ENABLE_MCP_SERVER", raising=False)
    coord = Coordinator(tmp_path / "coord.db")

    # Strictly disabled by default
    with pytest.raises(PermissionError, match="disabled by default"):
        WorkCompilerMCPServer(coord)

    # Explicitly opt in
    monkeypatch.setenv("ENABLE_MCP_SERVER", "true")
    out_dir = tmp_path / "published"
    out_dir.mkdir()
    events = [
        RecordingEvent(
            session_id="mcp_s4",
            seq=1,
            source="chrome_mv3",
            origin="http://127.0.0.1:8000",
            kind="DOM_SELECT",
            locator=Locator(primary_css="#month-select", label_text="Month"),
            payload={"value": "2026-04"},
        ),
        RecordingEvent(
            session_id="mcp_s4",
            seq=2,
            source="chrome_mv3",
            origin="http://127.0.0.1:8000",
            kind="DOM_SELECT",
            locator=Locator(primary_css="#region-select", label_text="Region"),
            payload={"value": "West"},
        ),
    ]
    plan = compile_reporting_workflow(
        events,
        workflow_id="wf_mcp_s4",
        slug="mcp-s4",
        revision=1,
        target_dir=str(out_dir),
        portal_origin="http://127.0.0.1:8000",
        confirmed_params={"month": True, "region": True},
        minimum_evidence_level=EvidenceLevel.E3_INDEPENDENT_PORTAL,
    )
    coord.save_draft_revision(plan)
    coord.publish_revision(plan.workflow_id, plan.revision)

    grant = GrantRecord(
        grant_id="g_mcp",
        owner_id="mcp-user",
        workflow_id=plan.workflow_id,
        revision=plan.revision,
        scopes=["workflow:run", "artifact:publish"],
        allowed_write_paths=[str(out_dir)],
        allowed_origins=["http://127.0.0.1:8000"],
        expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
    )
    coord.store_grant(grant)

    csv_path = tmp_path / "src.csv"
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(
            f, fieldnames=["order_id", "period", "region", "team", "customer", "amount_paise"]
        )
        w.writeheader()
        w.writerow(
            {
                "order_id": "M001",
                "period": "2026-04",
                "region": "West",
                "team": "Alpha",
                "customer": "MCP Client",
                "amount_paise": 250000,
            }
        )

    ev = PortalEvidence(
        period="2026-04",
        region="West",
        expected_count=1,
        expected_total_paise=250000,
        records=[
            PortalEvidenceRecord(
                order_id="M001",
                period="2026-04",
                region="West",
                team="Alpha",
                amount_paise=250000,
            )
        ],
    )

    mcp = WorkCompilerMCPServer(coord)
    listed = mcp.list_published_workflows()
    assert len(listed) == 1
    assert listed[0]["workflow_id"] == "wf_mcp_s4"

    receipt = mcp.run_verified_workflow(
        caller_id="mcp-user",
        workflow_id=plan.workflow_id,
        revision=plan.revision,
        month="2026-04",
        region="West",
        staging_dir=tmp_path / "staging",
        output_dir=out_dir,
        idempotency_key="mcp-run-001",
        grant_id="g_mcp",
        source_csv_path=csv_path,
        portal_evidence=ev,
    )
    assert receipt["state"] == "SUCCEEDED"
    assert receipt["evidence_level"] == "E3_INDEPENDENT_PORTAL"
    assert mcp.get_run_receipt(receipt["run_id"])["state"] == "SUCCEEDED"
