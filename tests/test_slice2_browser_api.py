"""Slice 2 integration tests: FastAPI Control Plane + Real Playwright Chromium + /portal."""

from __future__ import annotations

import socket
import threading
import time
from pathlib import Path
from typing import Any

import httpx
import pytest
import uvicorn

from workcompiler.api import create_app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.fixture()
def live_server(tmp_path: Path) -> Any:
    port = _free_port()
    token = "test-secret-token"
    app = create_app(data_dir=tmp_path / "data", api_token=token)
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    assert server.started, "Uvicorn test server failed to start"
    base_url = f"http://127.0.0.1:{port}"
    try:
        yield base_url, token, app
    finally:
        server.should_exit = True
        thread.join(timeout=5)


def _sample_compile_events(origin: str) -> list[dict[str, Any]]:
    return [
        {
            "session_id": "rec_s2",
            "seq": 1,
            "source": "chrome_mv3",
            "origin": origin,
            "kind": "DOM_SELECT",
            "locator": {"primary_css": "#month-select", "label_text": "Month"},
            "payload": {"value": "2026-04"},
        },
        {
            "session_id": "rec_s2",
            "seq": 2,
            "source": "chrome_mv3",
            "origin": origin,
            "kind": "DOM_SELECT",
            "locator": {"primary_css": "#region-select", "label_text": "Sales Region"},
            "payload": {"value": "West"},
        },
        {
            "session_id": "rec_s2",
            "seq": 3,
            "source": "chrome_mv3",
            "origin": origin,
            "kind": "DOM_FILL",
            "locator": {"primary_css": "#operator-password", "label_text": "Password"},
            "payload": {"value": "NeverStoreMe!", "input_type": "password"},
        },
    ]


def test_slice2_health_portal_and_compile_validation(live_server: Any) -> None:
    base_url, token, app = live_server
    auth_headers = {"Authorization": f"Bearer {token}"}
    with httpx.Client(base_url=base_url, timeout=15.0) as client:
        h = client.get("/health")
        assert h.status_code == 200
        body = h.json()
        assert body["status"] == "ok"
        assert body["auth_model"] == "single_operator_bearer"
        assert body["enable_mcp_server"] is False
        assert body["enable_external_ai"] is False

        p = client.get("/portal")
        assert p.status_code == 200
        assert "Sales Reporting Portal" in p.text

        # Unauthenticated calls to protected endpoints -> 401
        assert client.post("/v1/recordings", json={"session_id": "rec_x"}).status_code == 401
        assert client.get("/v1/workflows").status_code == 401
        assert client.get("/v1/runs").status_code == 401
        assert client.post("/v1/workflows/compile", json={
            "workflow_id": "wf_x", "slug": "x", "target_dir": "out"
        }).status_code == 401
        assert client.post("/v1/workflows/wf_sales_west/versions/1/publish").status_code == 401
        assert client.post("/v1/workflows/wf_sales_west/versions/1/grants", json={"owner_id": "a"}).status_code == 401
        assert client.get("/v1/artifacts/art_missing").status_code == 401

        # Recording upload
        rec = client.post("/v1/recordings", headers=auth_headers, json={"session_id": "rec_s2"})
        assert rec.status_code == 201
        ev_resp = client.post(
            "/v1/recordings/rec_s2/events",
            headers=auth_headers,
            json={"events": _sample_compile_events(base_url)},
        )
        assert ev_resp.status_code == 200
        assert ev_resp.json()["appended"] == 3

        # Preview with unconfirmed params reports unconfirmed without mutating DB
        prev = client.post(
            "/v1/workflows/preview",
            headers=auth_headers,
            json={
                "workflow_id": "wf_s2_prev",
                "slug": "sales-prev",
                "revision": 1,
                "recording_id": "rec_s2",
                "target_dir": str(app.state.output_root),
                "portal_origin": base_url,
                "confirmed_params": {"month": True},
            },
        )
        assert prev.status_code == 200
        assert prev.json()["ready_to_compile"] is False
        assert "region" in prev.json()["unconfirmed_parameters"]

        # Unconfirmed parameters -> 422
        bad = client.post(
            "/v1/workflows/compile",
            headers=auth_headers,
            json={
                "workflow_id": "wf_s2_bad",
                "slug": "sales-west-s2",
                "revision": 1,
                "recording_id": "rec_s2",
                "target_dir": str(app.state.output_root),
                "portal_origin": base_url,
                "confirmed_params": {"month": True},
            },
        )
        assert bad.status_code == 422
        assert bad.json()["detail"]["error"] == "AMBIGUOUS_PARAMETER"

        # target_dir escape outside output root -> 400
        esc = client.post(
            "/v1/workflows/compile",
            headers=auth_headers,
            json={
                "workflow_id": "wf_s2_esc",
                "slug": "esc",
                "revision": 1,
                "recording_id": "rec_s2",
                "target_dir": str(app.state.output_root.parent / "outside"),
                "portal_origin": base_url,
                "confirmed_params": {"month": True, "region": True},
            },
        )
        assert esc.status_code == 400


def test_slice2_live_playwright_e3_and_stale_block_and_auth_idempotency(live_server: Any) -> None:
    base_url, token, app = live_server
    auth_headers = {"Authorization": f"Bearer {token}"}

    with httpx.Client(base_url=base_url, timeout=60.0) as client:
        # Compile & publish workflow
        comp = client.post(
            "/v1/workflows/compile",
            headers=auth_headers,
            json={
                "workflow_id": "wf_sales_live",
                "slug": "sales-live",
                "revision": 1,
                "events": _sample_compile_events(base_url),
                "target_dir": str(app.state.output_root),
                "portal_origin": base_url,
                "confirmed_params": {"month": True, "region": True},
                "minimum_evidence_level": "E3_INDEPENDENT_PORTAL",
            },
        )
        assert comp.status_code == 201, comp.text

        pub = client.post("/v1/workflows/wf_sales_live/versions/1/publish", headers=auth_headers)
        assert pub.status_code == 200

        grant = client.post(
            "/v1/workflows/wf_sales_live/versions/1/grants",
            headers=auth_headers,
            json={
                "owner_id": "alice",
                "allowed_write_paths": [str(app.state.output_root)],
                "allowed_origins": [base_url],
            },
        )
        assert grant.status_code == 201
        grant_id = grant.json()["grant_id"]

        # Unauthorized without Bearer token -> 401
        unauth = client.post(
            "/v1/workflows/wf_sales_live/versions/1/runs",
            json={"month": "2026-04", "region": "West", "grant_id": grant_id},
        )
        assert unauth.status_code == 401

        # Unauthorized external portal_url origin -> 400
        ssrf = client.post(
            "/v1/workflows/wf_sales_live/versions/1/runs",
            headers=auth_headers,
            json={"month": "2026-04", "region": "West", "portal_url": "https://evil.example/portal"},
        )
        assert ssrf.status_code == 400

        # Live Playwright E3 run for 2026-04 / West
        run_resp = client.post(
            "/v1/workflows/wf_sales_live/versions/1/runs",
            headers={**auth_headers, "Idempotency-Key": "live-apr-west"},
            json={
                "month": "2026-04",
                "region": "West",
                "portal_url": f"{base_url}/portal",
                "grant_id": grant_id,
            },
        )
        assert run_resp.status_code == 200, run_resp.text
        receipt = run_resp.json()
        assert receipt["state"] == "SUCCEEDED"
        assert receipt["evidence_level"] == "E3_INDEPENDENT_PORTAL"
        assert receipt["row_count"] == 3
        assert receipt["total_paise"] == 500000
        assert Path(receipt["published_path"]).name == "sales_report_2026-04_West.xlsx"

        # Download artifact requires Bearer auth
        assert client.get(receipt["download_url"]).status_code == 401
        art_resp = client.get(receipt["download_url"], headers=auth_headers)
        assert art_resp.status_code == 200
        assert len(art_resp.content) > 0

        # Runs list & workflow list return persisted records
        runs_list = client.get("/v1/runs", headers=auth_headers)
        assert runs_list.status_code == 200
        assert any(r["run_id"] == receipt["run_id"] for r in runs_list.json()["runs"])
        wf_list = client.get("/v1/workflows", headers=auth_headers)
        assert wf_list.status_code == 200
        assert any(w["workflow_id"] == "wf_sales_live" for w in wf_list.json()["workflows"])

        # Idempotent replay returns identical run_id
        replay = client.post(
            "/v1/workflows/wf_sales_live/versions/1/runs",
            headers={**auth_headers, "Idempotency-Key": "live-apr-west"},
            json={
                "month": "2026-04",
                "region": "West",
                "portal_url": f"{base_url}/portal",
                "grant_id": grant_id,
            },
        )
        assert replay.status_code == 200
        assert replay.json()["run_id"] == receipt["run_id"]

        # Altered payload with same Idempotency-Key -> 409
        conflict = client.post(
            "/v1/workflows/wf_sales_live/versions/1/runs",
            headers={**auth_headers, "Idempotency-Key": "live-apr-west"},
            json={
                "month": "2026-05",
                "region": "West",
                "portal_url": f"{base_url}/portal",
                "grant_id": grant_id,
            },
        )
        assert conflict.status_code == 409

        # ?stale=1 portal mode must be blocked with SOURCE_EXPORT_CORRUPT
        stale_run = client.post(
            "/v1/workflows/wf_sales_live/versions/1/runs",
            headers={**auth_headers, "Idempotency-Key": "live-stale-check"},
            json={
                "month": "2026-04",
                "region": "West",
                "portal_url": f"{base_url}/portal?stale=1",
                "grant_id": grant_id,
            },
        )
        assert stale_run.status_code == 200
        stale_receipt = stale_run.json()
        assert stale_receipt["state"] == "FAILED"
        assert stale_receipt["fault_attribution"] == "SOURCE_EXPORT_CORRUPT"


def test_production_refuses_missing_or_default_token(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("WORKC_ENV", "production")
    monkeypatch.delenv("WORKC_API_TOKEN", raising=False)
    with pytest.raises(ValueError, match="must be explicitly set"):
        create_app(data_dir=tmp_path / "prod_missing")

    monkeypatch.setenv("WORKC_API_TOKEN", "dev-local-token")
    with pytest.raises(ValueError, match="default dev-local-token"):
        create_app(data_dir=tmp_path / "prod_default")
