"""Comprehensive Slice 1 end-to-end tests (PRD v3.1)."""

from __future__ import annotations

import csv
import errno
import os
import shutil
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from openpyxl import load_workbook

from workcompiler import (
    ENABLE_EXTERNAL_AI,
    ENABLE_MCP_SERVER,
    AmbiguousParameterError,
    Coordinator,
    EvidenceLevel,
    FaultAttribution,
    FormulaState,
    GrantAuthorizationError,
    GrantRecord,
    IdempotencyConflictError,
    ImmutableRevisionError,
    Locator,
    PortalEvidence,
    PortalEvidenceRecord,
    PublicationError,
    RecordingEvent,
    RevisionState,
    RunState,
    SecurityError,
    StaleFenceError,
    UnsupportedFilesystemError,
    WIRValidationError,
    build_tier_a_workbook,
    compile_reporting_workflow,
    compute_wir_sha256,
    infer_parameters,
    normalize_events,
    publish_atomic_no_overwrite,
    validate_safe_destination,
    validate_wir_plan,
    verify_report_artifact,
)
from workcompiler.publisher import compute_file_sha256


def _write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = ["order_id", "period", "region", "team", "customer", "amount_paise"]
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


def _sample_events(origin: str = "https://portal.example.internal") -> list[RecordingEvent]:
    return [
        RecordingEvent(
            session_id="rec_01",
            seq=1,
            source="chrome_mv3",
            origin=origin,
            kind="DOM_FOCUS",
            locator=Locator(primary_css="#month-input", label_text="Month"),
        ),
        RecordingEvent(
            session_id="rec_01",
            seq=2,
            source="chrome_mv3",
            origin=origin,
            kind="DOM_FILL",
            locator=Locator(primary_css="#month-input", label_text="Month"),
            payload={"value": "2026-03"},
        ),
        RecordingEvent(
            session_id="rec_01",
            seq=3,
            source="chrome_mv3",
            origin=origin,
            kind="DOM_FILL",
            locator=Locator(primary_css="#month-input", label_text="Month"),
            payload={"value": "2026-04"},
        ),
        RecordingEvent(
            session_id="rec_01",
            seq=4,
            source="chrome_mv3",
            origin=origin,
            kind="DOM_SELECT",
            locator=Locator(primary_css="#region-select", label_text="Sales Region"),
            payload={"value": "West"},
        ),
        RecordingEvent(
            session_id="rec_01",
            seq=5,
            source="chrome_mv3",
            origin=origin,
            kind="DOM_FILL",
            locator=Locator(primary_css="#password", label_text="Password"),
            payload={"value": "SuperSecret123!", "input_type": "password"},
        ),
    ]


def _april_west_rows() -> list[dict[str, Any]]:
    return [
        {
            "order_id": "00101",
            "period": "2026-04",
            "region": "West",
            "team": "Alpha",
            "customer": "=HYPERLINK('https://evil.example')",
            "amount_paise": 125050,
        },
        {
            "order_id": "00102",
            "period": "2026-04",
            "region": "West",
            "team": "Alpha",
            "customer": "Acme Corp",
            "amount_paise": 74950,
        },
        {
            "order_id": "00103",
            "period": "2026-04",
            "region": "West",
            "team": "Beta",
            "customer": "+Bob's Mart",
            "amount_paise": 300000,
        },
    ]


def _make_grant(
    owner_id: str,
    workflow_id: str,
    revision: int,
    write_dir: Path,
    *,
    grant_id: str = "grant_01",
    expires_in_hours: int = 2,
) -> GrantRecord:
    return GrantRecord(
        grant_id=grant_id,
        owner_id=owner_id,
        workflow_id=workflow_id,
        revision=revision,
        scopes=["workflow:run", "artifact:publish"],
        allowed_write_paths=[str(write_dir)],
        allowed_origins=["https://portal.example.internal"],
        expires_at=datetime.now(UTC) + timedelta(hours=expires_in_hours),
    )


def test_default_off_flags_and_compiler_guards(tmp_path: Path) -> None:
    assert ENABLE_MCP_SERVER is False
    assert ENABLE_EXTERNAL_AI is False

    events = _sample_events()
    norm = normalize_events(events)
    # Noise stripped, consecutive #month-input fills coalesced, password redacted
    assert len(norm) == 3
    assert norm[0].payload["value"] == "2026-04"
    assert norm[2].payload["value"] == "[REDACTED]"
    assert norm[2].payload["is_redacted"] is True

    with pytest.raises(AmbiguousParameterError):
        infer_parameters(norm, confirmed_params={"month": True}, require_confirmed=True)

    plan = compile_reporting_workflow(
        events,
        workflow_id="wf_sales_west",
        slug="sales-west",
        revision=1,
        target_dir=str(tmp_path / "out"),
        confirmed_params={"month": True, "region": True},
        minimum_evidence_level=EvidenceLevel.E3_INDEPENDENT_PORTAL,
    )
    assert plan.wir_schema_version == "wir.v3.1"
    assert len(plan.nodes) == 7
    assert plan.plan_sha256 == compute_wir_sha256(plan)

    # Kahn cycle detection
    cyclic_nodes = [n.model_copy(deep=True) for n in plan.nodes]
    cyclic_nodes[0].depends_on = [cyclic_nodes[1].node_id]
    cyclic_plan = plan.model_copy(update={"nodes": cyclic_nodes})
    with pytest.raises(WIRValidationError, match="CYCLE"):
        validate_wir_plan(cyclic_plan)


# (a) End-to-end E3 compilation, execution, cross-volume atomic publication, workbook verification
def test_a_e3_end_to_end_cross_volume_publish(tmp_path: Path) -> None:
    staging_dir = tmp_path / "staging"
    out_dir = tmp_path / "published"
    staging_dir.mkdir()
    out_dir.mkdir()
    db_path = tmp_path / "coord.db"

    events = _sample_events()
    plan = compile_reporting_workflow(
        events,
        workflow_id="wf_sales_west",
        slug="sales-west",
        revision=1,
        target_dir=str(out_dir),
        confirmed_params={"month": True, "region": True},
        minimum_evidence_level=EvidenceLevel.E3_INDEPENDENT_PORTAL,
    )

    coord = Coordinator(db_path)
    coord.save_draft_revision(plan)
    coord.publish_revision(plan.workflow_id, plan.revision)
    assert coord.get_revision_state(plan.workflow_id, plan.revision) == RevisionState.PUBLISHED

    # PUBLISHED revision must be immutable
    with pytest.raises(ImmutableRevisionError):
        coord.save_draft_revision(plan.model_copy(update={"slug": "mutated"}))

    grant = _make_grant("alice", plan.workflow_id, plan.revision, out_dir)
    coord.store_grant(grant)

    run_id = coord.submit_run(
        caller_id="alice",
        workflow_id=plan.workflow_id,
        revision=plan.revision,
        payload={"month": "2026-04", "region": "West"},
        idempotency_key="apr-west-001",
        grant_id=grant.grant_id,
        required_scope="artifact:publish",
    )
    fence = coord.acquire_lease(run_id, worker_id="worker-1", ttl_seconds=60)

    rows = _april_west_rows()
    csv_path = staging_dir / "raw_export.csv"
    _write_csv(csv_path, rows)
    staged_xlsx = staging_dir / "staged_sales.xlsx"

    build_res = build_tier_a_workbook(
        csv_path,
        staged_xlsx,
        expected_period="2026-04",
        expected_region="West",
    )
    assert build_res.formula_state == FormulaState.UNCOMPUTED_FORMULA
    assert build_res.row_count == 3
    assert build_res.total_paise == 500000

    portal_ev = PortalEvidence(
        period="2026-04",
        region="West",
        expected_count=3,
        expected_total_paise=500000,
        records=[
            PortalEvidenceRecord(
                order_id=r["order_id"],
                period=r["period"],
                region=r["region"],
                team=r["team"],
                amount_paise=r["amount_paise"],
            )
            for r in rows
        ],
    )
    v_res = verify_report_artifact(
        csv_path,
        staged_xlsx,
        expected_month="2026-04",
        expected_region="West",
        portal_evidence=portal_ev,
        minimum_evidence_level=EvidenceLevel.E3_INDEPENDENT_PORTAL,
        formula_state=build_res.formula_state,
    )
    assert v_res.passed is True
    assert v_res.evidence_level == EvidenceLevel.E3_INDEPENDENT_PORTAL
    assert v_res.formula_state == FormulaState.UNCOMPUTED_FORMULA

    target_xlsx = out_dir / "sales_West_2026-04.xlsx"
    pub_res = publish_atomic_no_overwrite(
        staged_xlsx,
        target_xlsx,
        allowed_roots=[out_dir],
        fence_token=fence,
        fence_check=lambda ft: coord.verify_fence(run_id, ft, check_grant_scope="artifact:publish"),
        expected_sha256=build_res.sha256,
        force_cross_volume=True,
        on_prepared=lambda sha, sz, dev, ino: coord.record_commit_prepared(
            run_id=run_id,
            fence_token=fence,
            staging_path=str(staged_xlsx),
            target_path=str(target_xlsx),
            expected_sha256=sha,
            expected_size_bytes=sz,
            staging_dev=dev,
            staging_ino=ino,
        ),
        on_linked=lambda pdev, pino: coord.record_commit_linked(
            run_id=run_id, fence_token=fence, published_dev=pdev, published_ino=pino
        ),
    )
    coord.record_commit_succeeded(run_id=run_id, fence_token=fence)

    assert pub_res.cross_volume is True
    assert target_xlsx.is_file()
    assert coord.get_run_state(run_id) == RunState.SUCCEEDED

    # Inspect published workbook directly
    wb = load_workbook(target_xlsx, data_only=False)
    try:
        assert set(wb.sheetnames) == {"Summary", "Detail"}
        ws_detail = wb["Detail"]
        # Leading zero preserved and text format set
        assert ws_detail.cell(row=2, column=1).value == "00101"
        assert ws_detail.cell(row=2, column=1).number_format == "@"
        # Formula injection neutralized
        assert str(ws_detail.cell(row=2, column=5).value).startswith("'=HYPERLINK")
        assert str(ws_detail.cell(row=4, column=5).value).startswith("'+Bob")
        ws_summary = wb["Summary"]
        assert ws_summary.cell(row=9, column=1).value == "Grand Total"
        assert ws_summary.cell(row=9, column=2).value == 3
        assert ws_summary.cell(row=9, column=3).value == 500000
    finally:
        wb.close()

    # Overwriting existing target must be refused
    with pytest.raises(PublicationError, match="already exists"):
        publish_atomic_no_overwrite(
            staged_xlsx,
            target_xlsx,
            allowed_roots=[out_dir],
            fence_token=fence,
        )


# (b) Stale March export whose total and row count match April -> SOURCE_EXPORT_CORRUPT, 0 outputs
def test_b_stale_march_export_matching_total_blocked(tmp_path: Path) -> None:
    staging_dir = tmp_path / "staging"
    out_dir = tmp_path / "published"
    staging_dir.mkdir()
    out_dir.mkdir()

    # Same row count (3) and exact same total (500000 paise), but stale period 2026-03
    stale_rows = [
        {**r, "period": "2026-03", "order_id": f"M{r['order_id']}"} for r in _april_west_rows()
    ]
    csv_path = staging_dir / "stale_march.csv"
    _write_csv(csv_path, stale_rows)
    staged_xlsx = staging_dir / "staged.xlsx"
    build_tier_a_workbook(csv_path, staged_xlsx, expected_period="2026-04", expected_region="West")

    # E2 portal summary matches count=3, total=500000 for April West
    portal_ev = PortalEvidence(
        period="2026-04",
        region="West",
        expected_count=3,
        expected_total_paise=500000,
    )
    res = verify_report_artifact(
        csv_path,
        staged_xlsx,
        expected_month="2026-04",
        expected_region="West",
        portal_evidence=portal_ev,
    )
    assert res.passed is False
    assert res.fault_attribution == FaultAttribution.SOURCE_EXPORT_CORRUPT
    assert res.error_code == "ERR_SOURCE_PERIOD_MISMATCH"
    assert res.evidence_level == EvidenceLevel.E2_EXPORT_FILE
    assert list(out_dir.iterdir()) == []


# (c) Expired / stolen worker lease (fence_token mismatch) blocked immediately before publication
def test_c_stolen_worker_lease_blocked_before_publish(tmp_path: Path) -> None:
    staging_dir = tmp_path / "staging"
    out_dir = tmp_path / "published"
    staging_dir.mkdir()
    out_dir.mkdir()

    coord = Coordinator(tmp_path / "coord.db")
    run_id = coord.submit_run(
        caller_id="alice",
        workflow_id="wf_sales_west",
        revision=1,
        payload={"month": "2026-04", "region": "West"},
    )
    stale_fence = coord.acquire_lease(run_id, worker_id="worker-old", ttl_seconds=10)
    new_fence = coord.acquire_lease(run_id, worker_id="worker-new", ttl_seconds=60)
    assert new_fence > stale_fence

    staged_xlsx = staging_dir / "staged.xlsx"
    staged_xlsx.write_bytes(b"fake-xlsx-payload")
    target_xlsx = out_dir / "sales_West_2026-04.xlsx"

    with pytest.raises(StaleFenceError, match="ERR_STALE_FENCE_TOKEN"):
        publish_atomic_no_overwrite(
            staged_xlsx,
            target_xlsx,
            allowed_roots=[out_dir],
            fence_token=stale_fence,
            fence_check=lambda ft: coord.verify_fence(run_id, ft),
        )
    assert not target_xlsx.exists()


# (d) Crash recovery: after os.link -> SUCCEEDED; before os.link with identical planted file -> NEEDS_RECONCILIATION
def test_d_crash_recovery_inode_and_sha256(tmp_path: Path) -> None:
    staging_dir = tmp_path / "staging"
    out_dir = tmp_path / "published"
    staging_dir.mkdir()
    out_dir.mkdir()
    coord = Coordinator(tmp_path / "coord.db")

    # Case 1: Crash immediately after os.link (same inode + SHA-256)
    run1 = coord.submit_run(
        caller_id="alice",
        workflow_id="wf_sales_west",
        revision=1,
        payload={"case": "after_link"},
    )
    fence1 = coord.acquire_lease(run1, "worker-1")
    src1 = staging_dir / "file1.xlsx"
    src1.write_bytes(b"workcompiler-bytes-case-1")
    dst1 = out_dir / "out1.xlsx"
    sha1, sz1 = compute_file_sha256(src1)
    st1 = os.stat(src1)

    coord.record_commit_prepared(
        run_id=run1,
        fence_token=fence1,
        staging_path=str(src1),
        target_path=str(dst1),
        expected_sha256=sha1,
        expected_size_bytes=sz1,
        staging_dev=int(st1.st_dev),
        staging_ino=int(st1.st_ino),
    )
    os.link(src1, dst1)  # Link succeeded, then process crashed before marking SUCCEEDED
    rec1 = coord.recover_crashed_run(run1)
    assert rec1.run_state == RunState.SUCCEEDED
    assert rec1.verified is True
    assert coord.get_run_state(run1) == RunState.SUCCEEDED

    # Case 2: Crash before os.link, unrelated identical-byte file planted at destination
    run2 = coord.submit_run(
        caller_id="alice",
        workflow_id="wf_sales_west",
        revision=1,
        payload={"case": "before_link_planted"},
    )
    fence2 = coord.acquire_lease(run2, "worker-1")
    src2 = staging_dir / "file2.xlsx"
    src2.write_bytes(b"workcompiler-bytes-case-2-identical")
    dst2 = out_dir / "out2.xlsx"
    sha2, sz2 = compute_file_sha256(src2)
    st2 = os.stat(src2)

    coord.record_commit_prepared(
        run_id=run2,
        fence_token=fence2,
        staging_path=str(src2),
        target_path=str(dst2),
        expected_sha256=sha2,
        expected_size_bytes=sz2,
        staging_dev=int(st2.st_dev),
        staging_ino=int(st2.st_ino),
    )
    # Plant an unrelated file with identical bytes (different inode!)
    shutil.copyfile(src2, dst2)
    assert compute_file_sha256(dst2) == (sha2, sz2)
    assert os.stat(dst2).st_ino != st2.st_ino

    rec2 = coord.recover_crashed_run(run2)
    assert rec2.run_state == RunState.FAILED_NEEDS_RECONCILIATION
    assert rec2.verified is False
    assert coord.get_run_state(run2) == RunState.FAILED_NEEDS_RECONCILIATION


# (e) Scoped idempotency and mid-run grant revocation
def test_e_scoped_idempotency_and_mid_run_grant_revocation(tmp_path: Path) -> None:
    out_dir = tmp_path / "published"
    out_dir.mkdir()
    coord = Coordinator(tmp_path / "coord.db")

    grant_a = _make_grant("alice", "wf_sales_west", 1, out_dir, grant_id="g_alice")
    grant_b = _make_grant("bob", "wf_sales_west", 1, out_dir, grant_id="g_bob")
    coord.store_grant(grant_a)
    coord.store_grant(grant_b)

    payload = {"month": "2026-04", "region": "West"}
    run_a1 = coord.submit_run(
        caller_id="alice",
        workflow_id="wf_sales_west",
        revision=1,
        payload=payload,
        idempotency_key="idem-123",
        grant_id="g_alice",
        required_scope="artifact:publish",
    )
    # Replay returns identical run_id
    run_a2 = coord.submit_run(
        caller_id="alice",
        workflow_id="wf_sales_west",
        revision=1,
        payload=payload,
        idempotency_key="idem-123",
        grant_id="g_alice",
        required_scope="artifact:publish",
    )
    assert run_a2 == run_a1

    # Altered payload raises conflict (409)
    with pytest.raises(IdempotencyConflictError) as exc_info:
        coord.submit_run(
            caller_id="alice",
            workflow_id="wf_sales_west",
            revision=1,
            payload={"month": "2026-05", "region": "West"},
            idempotency_key="idem-123",
            grant_id="g_alice",
        )
    assert exc_info.value.status_code == 409

    # Different caller is isolated even with same idempotency key
    run_b = coord.submit_run(
        caller_id="bob",
        workflow_id="wf_sales_west",
        revision=1,
        payload=payload,
        idempotency_key="idem-123",
        grant_id="g_bob",
    )
    assert run_b != run_a1

    # Mid-run grant revocation blocks execution/publish
    fence = coord.acquire_lease(run_a1, "worker-1")
    coord.revoke_grant("g_alice")
    with pytest.raises(GrantAuthorizationError, match="revoked"):
        coord.verify_fence(run_a1, fence, check_grant_scope="artifact:publish")


# (f) Unsupported filesystem (ENOTSUP on os.link) raises UnsupportedFilesystemError without overwriting
def test_f_unsupported_filesystem_enotsup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    staging_dir = tmp_path / "staging"
    out_dir = tmp_path / "published"
    staging_dir.mkdir()
    out_dir.mkdir()

    src = staging_dir / "report.xlsx"
    src.write_bytes(b"new-report-bytes")
    dst = out_dir / "report.xlsx"

    def _raise_enotsup(_src: str, _dst: str) -> None:
        raise OSError(errno.ENOTSUP, "Operation not supported")

    monkeypatch.setattr(os, "link", _raise_enotsup)

    with pytest.raises(UnsupportedFilesystemError):
        publish_atomic_no_overwrite(
            src,
            dst,
            allowed_roots=[out_dir],
            fence_token=1,
        )
    assert not dst.exists()


def test_path_traversal_and_e2_never_claims_e3_and_confirmed_empty(tmp_path: Path) -> None:
    root = tmp_path / "allowed"
    root.mkdir()
    with pytest.raises(SecurityError, match="traversal"):
        validate_safe_destination(root / ".." / "escape.xlsx", [root])
    with pytest.raises(SecurityError, match="outside"):
        validate_safe_destination(tmp_path / "outside.xlsx", [root])

    # Confirmed empty report passes at E2 (and must NOT claim E3 when records=None)
    csv_path = tmp_path / "empty.csv"
    _write_csv(csv_path, [])
    xlsx_path = tmp_path / "empty.xlsx"
    build_tier_a_workbook(csv_path, xlsx_path, expected_period="2026-04", expected_region="West")
    portal_e2 = PortalEvidence(
        period="2026-04",
        region="West",
        expected_count=0,
        expected_total_paise=0,
    )
    res_ok = verify_report_artifact(
        csv_path,
        xlsx_path,
        expected_month="2026-04",
        expected_region="West",
        portal_evidence=portal_e2,
        allow_empty_report=True,
        minimum_evidence_level=EvidenceLevel.E2_EXPORT_FILE,
    )
    assert res_ok.passed is True
    assert res_ok.empty_report_confirmed is True
    assert res_ok.evidence_level == EvidenceLevel.E2_EXPORT_FILE

    # Requiring E3 when only E2 exists fails with EVIDENCE_INSUFFICIENT
    res_e3_fail = verify_report_artifact(
        csv_path,
        xlsx_path,
        expected_month="2026-04",
        expected_region="West",
        portal_evidence=portal_e2,
        allow_empty_report=True,
        minimum_evidence_level=EvidenceLevel.E3_INDEPENDENT_PORTAL,
    )
    assert res_e3_fail.passed is False
    assert res_e3_fail.fault_attribution == FaultAttribution.EVIDENCE_INSUFFICIENT
