"""FastAPI Control Plane for WorkCompiler (Slice 2)."""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel, Field

from .compiler import AmbiguousParameterError, compile_reporting_workflow, normalize_events
from .coordinator import (
    Coordinator,
    IdempotencyConflictError,
    ImmutableRevisionError,
)
from .models import EvidenceLevel, GrantRecord, RecordingEvent
from .packaging import PackageSecurityError, diff_wir_plans, export_wcpkg, inspect_wcpkg
from .security import ENABLE_EXTERNAL_AI, ENABLE_MCP_SERVER, GrantAuthorizationError

_REPO_ROOT = Path(__file__).resolve().parent.parent
_PORTAL_HTML = _REPO_ROOT / "fixtures" / "portal" / "index.html"


class CreateRecordingRequest(BaseModel):
    session_id: str | None = None


class AppendEventsRequest(BaseModel):
    events: list[RecordingEvent]


class CompileWorkflowRequest(BaseModel):
    workflow_id: str
    slug: str
    revision: int = 1
    recording_id: str | None = None
    events: list[RecordingEvent] = Field(default_factory=list)
    target_dir: str
    portal_origin: str | None = None
    confirmed_params: dict[str, bool] = Field(default_factory=dict)
    minimum_evidence_level: EvidenceLevel = EvidenceLevel.E2_EXPORT_FILE


class CreateGrantRequest(BaseModel):
    owner_id: str
    scopes: list[str] = Field(default_factory=lambda: ["workflow:run", "artifact:publish"])
    allowed_write_paths: list[str] = Field(default_factory=list)
    allowed_origins: list[str] = Field(default_factory=list)
    expires_in_hours: int = 24


class TriggerRunRequest(BaseModel):
    month: str
    region: str
    portal_url: str | None = None
    grant_id: str | None = None
    allow_empty_report: bool = False
    headless: bool = True


def create_app(
    *,
    data_dir: str | Path | None = None,
    api_token: str | None = None,
    allowed_origins: list[str] | None = None,
) -> FastAPI:
    """Create and configure the WorkCompiler FastAPI application."""
    base_dir = Path(data_dir or os.environ.get("WORKC_DATA_DIR", _REPO_ROOT / ".workc_data"))
    base_dir.mkdir(parents=True, exist_ok=True)
    staging_root = base_dir / "staging"
    output_root = base_dir / "published"
    staging_root.mkdir(exist_ok=True)
    output_root.mkdir(exist_ok=True)

    coord = Coordinator(base_dir / "coordinator.db")
    expected_token = api_token or os.environ.get("WORKC_API_TOKEN", "dev-local-token")

    recordings: dict[str, list[RecordingEvent]] = {}
    artifacts: dict[str, Path] = {}
    run_receipts: dict[str, dict[str, Any]] = {}

    app = FastAPI(title="WorkCompiler Control Plane", version="0.1.0")
    app.state.coordinator = coord
    app.state.output_root = output_root
    app.state.staging_root = staging_root
    app.state.artifacts = artifacts

    env_origins = os.environ.get(
        "ALLOWED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000,https://workcompiler.vercel.app",
    )
    default_origins = [o.strip().rstrip("/") for o in env_origins.split(",") if o.strip()]
    if "https://workcompiler.vercel.app" not in default_origins:
        default_origins.append("https://workcompiler.vercel.app")
    cors_origins = (
        [o.strip().rstrip("/") for o in allowed_origins if o.strip()]
        if allowed_origins is not None
        else default_origins
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
    )

    def _require_bearer(authorization: str | None = Header(default=None)) -> str:
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing or invalid Bearer token.",
            )
        token = authorization.removeprefix("Bearer ").strip()
        if token != expected_token:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid Bearer token.",
            )
        return token

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "version": "0.1.0",
            "enable_mcp_server": ENABLE_MCP_SERVER,
            "enable_external_ai": ENABLE_EXTERNAL_AI,
        }

    @app.get("/portal", response_class=HTMLResponse)
    def serve_portal() -> HTMLResponse:
        if not _PORTAL_HTML.is_file():
            raise HTTPException(status_code=404, detail="Synthetic portal fixture not found.")
        return HTMLResponse(_PORTAL_HTML.read_text(encoding="utf-8"))

    @app.post("/v1/recordings", status_code=status.HTTP_201_CREATED)
    def create_recording(req: CreateRecordingRequest) -> dict[str, Any]:
        rec_id = req.session_id or f"rec_{uuid.uuid4().hex[:12]}"
        recordings.setdefault(rec_id, [])
        return {"recording_id": rec_id, "event_count": len(recordings[rec_id])}

    @app.post("/v1/recordings/{recording_id}/events")
    def append_recording_events(recording_id: str, req: AppendEventsRequest) -> dict[str, Any]:
        if recording_id not in recordings:
            recordings[recording_id] = []
        cleaned = normalize_events(req.events)
        recordings[recording_id].extend(cleaned)
        return {
            "recording_id": recording_id,
            "appended": len(cleaned),
            "total_events": len(recordings[recording_id]),
        }

    @app.post("/v1/workflows/compile", status_code=status.HTTP_201_CREATED)
    def compile_workflow(req: CompileWorkflowRequest) -> dict[str, Any]:
        source_events = list(req.events)
        if req.recording_id:
            source_events = list(recordings.get(req.recording_id, [])) + source_events
        try:
            plan = compile_reporting_workflow(
                source_events,
                workflow_id=req.workflow_id,
                slug=req.slug,
                revision=req.revision,
                target_dir=req.target_dir,
                portal_origin=req.portal_origin,
                confirmed_params=req.confirmed_params,
                minimum_evidence_level=req.minimum_evidence_level,
            )
            coord.save_draft_revision(plan)
        except AmbiguousParameterError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={"error": "AMBIGUOUS_PARAMETER", "message": str(exc)},
            ) from exc
        except ImmutableRevisionError as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        return {
            "workflow_id": plan.workflow_id,
            "revision": plan.revision,
            "plan_sha256": plan.plan_sha256,
            "node_count": len(plan.nodes),
            "state": "DRAFT",
        }

    @app.post("/v1/workflows/{workflow_id}/versions/{revision}/publish")
    def publish_workflow(workflow_id: str, revision: int) -> dict[str, Any]:
        try:
            coord.publish_revision(workflow_id, revision)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"workflow_id": workflow_id, "revision": revision, "state": "PUBLISHED"}

    @app.post(
        "/v1/workflows/{workflow_id}/versions/{revision}/grants",
        status_code=status.HTTP_201_CREATED,
    )
    def create_grant(workflow_id: str, revision: int, req: CreateGrantRequest) -> dict[str, Any]:
        grant_id = f"grant_{uuid.uuid4().hex[:12]}"
        grant = GrantRecord(
            grant_id=grant_id,
            owner_id=req.owner_id,
            workflow_id=workflow_id,
            revision=revision,
            scopes=req.scopes,
            allowed_write_paths=req.allowed_write_paths or [str(output_root)],
            allowed_origins=req.allowed_origins,
            expires_at=datetime.now(UTC) + timedelta(hours=req.expires_in_hours),
        )
        coord.store_grant(grant)
        return {"grant_id": grant_id, "workflow_id": workflow_id, "revision": revision}

    @app.post("/v1/workflows/{workflow_id}/versions/{revision}/runs")
    def trigger_run(
        workflow_id: str,
        revision: int,
        req: TriggerRunRequest,
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        caller_id = "api-caller"
        if req.grant_id:
            grant = coord.get_grant(req.grant_id)
            if grant is not None:
                caller_id = grant.owner_id

        payload = {"month": req.month, "region": req.region, "portal_url": req.portal_url}
        try:
            run_id = coord.submit_run(
                caller_id=caller_id,
                workflow_id=workflow_id,
                revision=revision,
                payload=payload,
                idempotency_key=idempotency_key,
                grant_id=req.grant_id,
                required_scope="artifact:publish" if req.grant_id else None,
            )
        except IdempotencyConflictError as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        except GrantAuthorizationError as exc:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc

        if run_id in run_receipts:
            return run_receipts[run_id]

        portal_url = req.portal_url or f"{str(request.base_url).rstrip('/')}/portal"
        try:
            receipt = coord.execute_run(
                run_id,
                staging_dir=staging_root,
                output_dir=output_root,
                month=req.month,
                region=req.region,
                portal_url=portal_url,
                allow_empty_report=req.allow_empty_report,
                headless=req.headless,
            )
        except KeyError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

        if receipt.get("state") == "SUCCEEDED" and receipt.get("published_path"):
            artifact_id = f"art_{uuid.uuid4().hex[:16]}"
            artifacts[artifact_id] = Path(receipt["published_path"])
            receipt["artifact_id"] = artifact_id
            receipt["download_url"] = f"/v1/artifacts/{artifact_id}"

        run_receipts[run_id] = receipt
        return receipt

    @app.get("/v1/runs/{run_id}")
    def get_run(run_id: str) -> dict[str, Any]:
        if run_id in run_receipts:
            return run_receipts[run_id]
        try:
            state = coord.get_run_state(run_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"run_id": run_id, "state": state.value}

    @app.get("/v1/artifacts/{artifact_id}")
    def download_artifact(artifact_id: str) -> FileResponse:
        path = artifacts.get(artifact_id)
        if path is None or not path.is_file():
            raise HTTPException(status_code=404, detail="Artifact not found.")
        return FileResponse(
            path=str(path),
            filename=path.name,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )

    @app.post("/v1/packages/export")
    def export_package(payload: dict[str, Any]) -> dict[str, Any]:
        workflow_id = str(payload.get("workflow_id", ""))
        revision = int(payload.get("revision", 1))
        try:
            plan = coord.get_revision_plan(workflow_id, revision)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        pkg_dir = base_dir / "packages"
        pkg_dir.mkdir(exist_ok=True)
        out_path = pkg_dir / f"{plan.slug}_v{plan.revision}.wcpkg"
        return export_wcpkg(plan, out_path)

    @app.post("/v1/packages/inspect")
    def inspect_package(payload: dict[str, Any]) -> dict[str, Any]:
        pkg_path = str(payload.get("package_path", ""))
        try:
            return inspect_wcpkg(pkg_path)
        except PackageSecurityError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"error": "PACKAGE_SECURITY_VIOLATION", "message": str(exc)},
            ) from exc

    @app.get("/v1/workflows/{workflow_id}/diff")
    def workflow_diff(workflow_id: str, from_rev: int = 1, to_rev: int = 2) -> dict[str, Any]:
        try:
            plan_a = coord.get_revision_plan(workflow_id, from_rev)
            plan_b = coord.get_revision_plan(workflow_id, to_rev)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return diff_wir_plans(plan_a, plan_b)

    # Seed the reference demo workflow (`wf_sales_west` v1) on fresh ephemeral storage
    try:
        coord.get_revision_plan("wf_sales_west", 1)
    except KeyError:
        from .models import Locator

        seed_origin = os.environ.get(
            "WORKC_PORTAL_ORIGIN", "https://workcompiler-api.onrender.com"
        ).rstrip("/")
        seed_events = [
            RecordingEvent(
                session_id="seed_demo",
                seq=1,
                source="chrome_mv3",
                origin=seed_origin,
                kind="DOM_SELECT",
                locator=Locator(primary_css="#month-select", label_text="Month"),
                payload={"value": "2026-04"},
            ),
            RecordingEvent(
                session_id="seed_demo",
                seq=2,
                source="chrome_mv3",
                origin=seed_origin,
                kind="DOM_SELECT",
                locator=Locator(primary_css="#region-select", label_text="Region"),
                payload={"value": "West"},
            ),
        ]
        seed_plan = compile_reporting_workflow(
            seed_events,
            workflow_id="wf_sales_west",
            slug="sales-west",
            revision=1,
            target_dir=str(output_root),
            portal_origin=seed_origin,
            confirmed_params={"month": True, "region": True},
            minimum_evidence_level=EvidenceLevel.E3_INDEPENDENT_PORTAL,
        )
        origins = list(seed_plan.declarative_permissions.get("origins", []))
        for extra in ("http://127.0.0.1:8000", "http://localhost:8000", "https://workcompiler-api.onrender.com"):
            if extra not in origins:
                origins.append(extra)
        seed_plan.declarative_permissions["origins"] = origins
        coord.save_draft_revision(seed_plan)
        coord.publish_revision("wf_sales_west", 1)

    return app


app = create_app()
