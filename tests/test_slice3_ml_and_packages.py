"""Slice 3 tests: calibrated local ML UI matcher, .wcpkg packaging, semantic diff, and API routes."""

from __future__ import annotations

import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from workcompiler.adapters.browser_playwright import propose_repair_draft_revision
from workcompiler.api import create_app
from workcompiler.compiler import compile_reporting_workflow
from workcompiler.ml.element_matcher import (
    ElementDescriptor,
    benchmark_element_matchers,
)
from workcompiler.models import EvidenceLevel, Locator, RecordingEvent
from workcompiler.packaging import (
    PackageSecurityError,
    diff_wir_plans,
    export_wcpkg,
    inspect_wcpkg,
)


def _make_plan(tmp_path: Path, *, revision: int = 1, ev: EvidenceLevel = EvidenceLevel.E2_EXPORT_FILE):
    events = [
        RecordingEvent(
            session_id="s3",
            seq=1,
            source="chrome_mv3",
            origin="http://127.0.0.1:8000",
            kind="DOM_SELECT",
            locator=Locator(primary_css="#month-select", label_text="Month"),
            payload={"value": "2026-04"},
        ),
        RecordingEvent(
            session_id="s3",
            seq=2,
            source="chrome_mv3",
            origin="http://127.0.0.1:8000",
            kind="DOM_SELECT",
            locator=Locator(primary_css="#region-select", label_text="Region"),
            payload={"value": "West"},
        ),
    ]
    return compile_reporting_workflow(
        events,
        workflow_id="wf_s3",
        slug="sales-s3",
        revision=revision,
        target_dir=str(tmp_path / "out"),
        portal_origin="http://127.0.0.1:8000",
        confirmed_params={"month": True, "region": True},
        minimum_evidence_level=ev,
    )


def test_calibrated_ml_matcher_and_repair_mode(tmp_path: Path) -> None:
    matcher, reports = benchmark_element_matchers()
    assert len(reports) == 5
    by_name = {r.name: r for r in reports}
    ours = by_name["Calibrated Local ML (Ours)"]
    assert ours.top1_accuracy >= 0.8
    assert ours.brier_score is not None and ours.brier_score < 0.25

    # Absent target must abstain
    target = ElementDescriptor(
        element_id="t",
        tag="button",
        role="button",
        accessible_name="Export CSV",
        css_id="export-csv",
    )
    absent_dec = matcher.match(target, [])
    assert absent_dec.abstained is True
    assert absent_dec.reason == "ABSTAIN_TARGET_ABSENT"

    # Repair Mode creates DRAFT v+1 without mutating v1
    plan_v1 = _make_plan(tmp_path, revision=1)
    drifted = ElementDescriptor(
        element_id="btn_drifted",
        tag="button",
        role="button",
        accessible_name="Download Report CSV",
        label_text="Export Report CSV",
        css_id="dl-mutated",
        name_attr="download_csv",
        data_testid="download-report-mutated",
        parent_tag="div",
        parent_role="toolbar",
        neighbor_texts=("Apply Filters", "Reporting Period"),
        historical_prior=0.85,
    )
    repair = propose_repair_draft_revision(plan_v1, target, [drifted], matcher=matcher)
    if repair["repaired"]:
        assert repair["draft_state"] == "DRAFT"
        assert repair["draft_plan"].revision == 2
        assert plan_v1.revision == 1


def test_wcpkg_export_inspect_traversal_and_semantic_diff(tmp_path: Path) -> None:
    plan_v1 = _make_plan(tmp_path, revision=1, ev=EvidenceLevel.E2_EXPORT_FILE)
    plan_v2 = _make_plan(tmp_path, revision=2, ev=EvidenceLevel.E3_INDEPENDENT_PORTAL)

    pkg_path = tmp_path / "sales_s3_v1.wcpkg"
    exp = export_wcpkg(
        plan_v1,
        pkg_path,
        extra_files={"compiled_runner.py": "raise RuntimeError('MUST NEVER EXECUTE')\n"},
    )
    assert Path(exp["package_path"]).is_file()

    # Inert inspection must succeed without executing compiled_runner.py
    inspected = inspect_wcpkg(pkg_path)
    assert inspected["valid"] is True
    assert inspected["executed_code"] is False
    assert inspected["import_state"] == "DRAFT"
    assert inspected["requires_fresh_grants"] is True
    assert "compiled_runner.py" in inspected["untrusted_python_files"]

    # Path traversal archive must be rejected
    evil_zip = tmp_path / "evil.wcpkg"
    with zipfile.ZipFile(evil_zip, "w") as zf:
        zf.writestr("../escape.txt", "boom")
    with pytest.raises(PackageSecurityError, match="traversal"):
        inspect_wcpkg(evil_zip)

    # Semantic diff
    d = diff_wir_plans(plan_v1, plan_v2)
    assert d["from_revision"] == 1
    assert d["to_revision"] == 2
    assert d["evidence_level_shift"]["changed"] is True
    assert d["evidence_level_shift"]["from"] == "E2_EXPORT_FILE"
    assert d["evidence_level_shift"]["to"] == "E3_INDEPENDENT_PORTAL"

    # REST routes (auth required + package_path confinement)
    app = create_app(data_dir=tmp_path / "api_data", api_token="s3-token")
    app.state.coordinator.save_draft_revision(plan_v1)
    app.state.coordinator.save_draft_revision(plan_v2)
    client = TestClient(app)
    auth = {"Authorization": "Bearer s3-token"}

    assert client.post("/v1/packages/export", json={"workflow_id": "wf_s3", "revision": 1}).status_code == 401
    assert client.get("/v1/workflows/wf_s3/diff?from_rev=1&to_rev=2").status_code == 401

    exp_resp = client.post(
        "/v1/packages/export", headers=auth, json={"workflow_id": "wf_s3", "revision": 1}
    )
    assert exp_resp.status_code == 200
    insp_resp = client.post(
        "/v1/packages/inspect",
        headers=auth,
        json={"package_path": exp_resp.json()["package_path"]},
    )
    assert insp_resp.status_code == 200
    assert insp_resp.json()["executed_code"] is False

    # Inspecting path outside configured packages directory -> 400
    esc_insp = client.post(
        "/v1/packages/inspect",
        headers=auth,
        json={"package_path": str(evil_zip)},
    )
    assert esc_insp.status_code == 400

    diff_resp = client.get("/v1/workflows/wf_s3/diff?from_rev=1&to_rev=2", headers=auth)
    assert diff_resp.status_code == 200
    assert diff_resp.json()["evidence_level_shift"]["changed"] is True
