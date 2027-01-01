"""FastAPI Control Plane for WorkCompiler (Slice 2)."""

from __future__ import annotations

import hmac
import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel, Field

from .compiler import (
    AmbiguousParameterError,
    compile_reporting_workflow,
    infer_parameters,
    normalize_events,
)
from .coordinator import (
    Coordinator,
    IdempotencyConflictError,
    ImmutableRevisionError,
)
from .models import EvidenceLevel, GrantRecord, RecordingEvent
from .packaging import PackageSecurityError, diff_wir_plans, export_wcpkg, inspect_wcpkg
from .security import (
    ENABLE_EXTERNAL_AI,
    ENABLE_MCP_SERVER,
    GrantAuthorizationError,
    SecurityError,
    validate_safe_destination,
)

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
    packages_root = base_dir / "packages"
    staging_root.mkdir(exist_ok=True)
    output_root.mkdir(exist_ok=True)
    packages_root.mkdir(exist_ok=True)

    coord = Coordinator(base_dir / "coordinator.db")
    is_production = (
        os.environ.get("WORKC_ENV", "").strip().lower() in ("prod", "production")
        or bool(os.environ.get("RENDER"))
    )
    raw_token = api_token if api_token is not None else os.environ.get("WORKC_API_TOKEN")
    if is_production:
        if not raw_token or not raw_token.strip():
            raise ValueError("WORKC_API_TOKEN must be explicitly set in production.")
        if raw_token.strip() == "dev-local-token":
            raise ValueError("Refusing to start in production with the default dev-local-token.")
        expected_token = raw_token.strip()
    else:
        expected_token = (raw_token if raw_token is not None else "dev-local-token").strip()
    if not expected_token:
        raise ValueError("WORKC_API_TOKEN must not be empty.")

    recordings: dict[str, list[RecordingEvent]] = {}
    artifacts: dict[str, Path] = {}
    run_receipts: dict[str, dict[str, Any]] = {}

    app = FastAPI(title="WorkCompiler Control Plane", version="0.1.0")
    app.state.coordinator = coord
    app.state.output_root = output_root
    app.state.staging_root = staging_root
    app.state.packages_root = packages_root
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
        if not hmac.compare_digest(token, expected_token):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid Bearer token.",
            )
        return token

    def _origin_of(url: str) -> str:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return ""
        return f"{parsed.scheme}://{parsed.netloc}".rstrip("/")

    def _constrain_target_dir(raw_target: str | None) -> Path:
        if not raw_target or not raw_target.strip():
            return output_root
        candidate = Path(raw_target)
        try:
            safe = validate_safe_destination(
                (candidate if candidate.is_absolute() else output_root / candidate) / "__probe__.xlsx",
                [output_root],
            )
            return safe.parent
        except SecurityError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "error": "INVALID_TARGET_DIR",
                    "message": f"target_dir must reside within the configured output root: {exc}",
                },
            ) from exc

    def _constrain_package_path(raw_path: str) -> Path:
        if not raw_path or not raw_path.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"error": "INVALID_PACKAGE_PATH", "message": "package_path is required."},
            )
        candidate = Path(raw_path)
        resolved = (candidate if candidate.is_absolute() else packages_root / candidate).resolve()
        try:
            resolved.relative_to(packages_root.resolve())
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "error": "PACKAGE_PATH_OUTSIDE_ROOT",
                    "message": "package_path must reside inside the configured packages directory.",
                },
            ) from exc
        return resolved

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "version": "0.1.0",
            "auth_model": "single_operator_bearer",
            "enable_mcp_server": ENABLE_MCP_SERVER,
            "enable_external_ai": ENABLE_EXTERNAL_AI,
        }

    @app.get("/portal", response_class=HTMLResponse)
    def serve_portal() -> HTMLResponse:
        if not _PORTAL_HTML.is_file():
            raise HTTPException(status_code=404, detail="Synthetic portal fixture not found.")
        return HTMLResponse(_PORTAL_HTML.read_text(encoding="utf-8"))

    @app.post("/v1/recordings", status_code=status.HTTP_201_CREATED)
    def create_recording(
        req: CreateRecordingRequest,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        rec_id = req.session_id or f"rec_{uuid.uuid4().hex[:12]}"
        recordings.setdefault(rec_id, [])
        return {"recording_id": rec_id, "event_count": len(recordings[rec_id])}

    @app.post("/v1/recordings/{recording_id}/events")
    def append_recording_events(
        recording_id: str,
        req: AppendEventsRequest,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        if recording_id not in recordings:
            recordings[recording_id] = []
        cleaned = normalize_events(req.events)
        recordings[recording_id].extend(cleaned)
        return {
            "recording_id": recording_id,
            "appended": len(cleaned),
            "total_events": len(recordings[recording_id]),
        }

    @app.post("/v1/workflows/preview")
    def preview_workflow(
        req: CompileWorkflowRequest,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        source_events = list(req.events)
        if req.recording_id:
            source_events = list(recordings.get(req.recording_id, [])) + source_events
        safe_target = _constrain_target_dir(req.target_dir)
        normalized = normalize_events(source_events)
        inferred = infer_parameters(
            normalized,
            confirmed_params=req.confirmed_params,
            require_confirmed=False,
        )
        unconfirmed = sorted(name for name, spec in inferred.items() if not spec.confirmed)
        plan_preview: dict[str, Any] | None = None
        if not unconfirmed:
            plan = compile_reporting_workflow(
                source_events,
                workflow_id=req.workflow_id,
                slug=req.slug,
                revision=req.revision,
                target_dir=str(safe_target),
                portal_origin=req.portal_origin,
                confirmed_params=req.confirmed_params,
                minimum_evidence_level=req.minimum_evidence_level,
            )
            plan_preview = plan.model_dump(mode="json")
        return {
            "normalized_events": [e.model_dump(mode="json") for e in normalized],
            "inferred_parameters": {k: v.model_dump(mode="json") for k, v in inferred.items()},
            "unconfirmed_parameters": unconfirmed,
            "ready_to_compile": len(unconfirmed) == 0,
            "plan": plan_preview,
        }

    @app.post("/v1/workflows/compile", status_code=status.HTTP_201_CREATED)
    def compile_workflow(
        req: CompileWorkflowRequest,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        source_events = list(req.events)
        if req.recording_id:
            source_events = list(recordings.get(req.recording_id, [])) + source_events
        safe_target = _constrain_target_dir(req.target_dir)
        try:
            plan = compile_reporting_workflow(
                source_events,
                workflow_id=req.workflow_id,
                slug=req.slug,
                revision=req.revision,
                target_dir=str(safe_target),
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
            "plan": plan.model_dump(mode="json"),
        }

    @app.get("/v1/workflows")
    def list_workflows(_token: str = Depends(_require_bearer)) -> dict[str, Any]:
        return {"workflows": coord.list_revisions()}

    @app.get("/v1/workflows/{workflow_id}/versions/{revision}")
    def get_workflow_revision(
        workflow_id: str,
        revision: int,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        try:
            plan = coord.get_revision_plan(workflow_id, revision)
            rev_state = coord.get_revision_state(workflow_id, revision)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {
            "workflow_id": workflow_id,
            "revision": revision,
            "state": rev_state.value,
            "plan": plan.model_dump(mode="json"),
        }

    @app.post("/v1/workflows/{workflow_id}/versions/{revision}/publish")
    def publish_workflow(
        workflow_id: str,
        revision: int,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        try:
            coord.publish_revision(workflow_id, revision)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"workflow_id": workflow_id, "revision": revision, "state": "PUBLISHED"}

    @app.post(
        "/v1/workflows/{workflow_id}/versions/{revision}/grants",
        status_code=status.HTTP_201_CREATED,
    )
    def create_grant(
        workflow_id: str,
        revision: int,
        req: CreateGrantRequest,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        safe_paths = [str(_constrain_target_dir(p)) for p in req.allowed_write_paths] or [
            str(output_root)
        ]
        grant_id = f"grant_{uuid.uuid4().hex[:12]}"
        grant = GrantRecord(
            grant_id=grant_id,
            owner_id=req.owner_id,
            workflow_id=workflow_id,
            revision=revision,
            scopes=req.scopes,
            allowed_write_paths=safe_paths,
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
        try:
            plan = coord.get_revision_plan(workflow_id, revision)
        except KeyError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

        portal_url = req.portal_url or f"{str(request.base_url).rstrip('/')}/portal"
        req_origin = _origin_of(portal_url)
        allowed_origins = {
            _origin_of(o) for o in plan.declarative_permissions.get("origins", []) if o
        }
        server_origin = _origin_of(str(request.base_url))
        if server_origin:
            allowed_origins.add(server_origin)
        if not req_origin or req_origin not in allowed_origins:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "error": "PORTAL_ORIGIN_NOT_ALLOWED",
                    "message": "Requested portal_url origin is not authorized for this workflow revision.",
                },
            )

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

        cached = run_receipts.get(run_id) or coord.get_run_receipt(run_id)
        if cached is not None:
            return cached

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

        artifact_id: str | None = None
        published_path: str | None = None
        if receipt.get("state") == "SUCCEEDED" and receipt.get("published_path"):
            artifact_id = f"art_{uuid.uuid4().hex[:16]}"
            published_path = str(receipt["published_path"])
            artifacts[artifact_id] = Path(published_path)
            receipt["artifact_id"] = artifact_id
            receipt["download_url"] = f"/v1/artifacts/{artifact_id}"

        receipt["workflow_id"] = workflow_id
        receipt["revision"] = revision
        receipt["inputs"] = {"month": req.month, "region": req.region}
        run_receipts[run_id] = receipt
        coord.save_run_receipt(
            run_id, receipt, artifact_id=artifact_id, published_path=published_path
        )
        return receipt

    @app.get("/v1/runs")
    def list_runs(
        limit: int = 100,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        return {"runs": coord.list_runs(limit=limit)}

    @app.get("/v1/runs/{run_id}")
    def get_run(
        run_id: str,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        stored = run_receipts.get(run_id) or coord.get_run_receipt(run_id)
        if stored is not None:
            return stored
        try:
            state = coord.get_run_state(run_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"run_id": run_id, "state": state.value}

    @app.get("/v1/artifacts/{artifact_id}")
    def download_artifact(
        artifact_id: str,
        _token: str = Depends(_require_bearer),
    ) -> FileResponse:
        path = artifacts.get(artifact_id) or coord.get_artifact_path(artifact_id)
        if path is None or not path.is_file():
            raise HTTPException(status_code=404, detail="Artifact not found.")
        try:
            path.resolve().relative_to(output_root.resolve())
        except ValueError as exc:
            raise HTTPException(status_code=403, detail="Artifact path outside output root.") from exc
        return FileResponse(
            path=str(path),
            filename=path.name,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )

    @app.post("/v1/packages/export")
    def export_package(
        payload: dict[str, Any],
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        workflow_id = str(payload.get("workflow_id", ""))
        revision = int(payload.get("revision", 1))
        try:
            plan = coord.get_revision_plan(workflow_id, revision)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        out_path = packages_root / f"{plan.slug}_v{plan.revision}.wcpkg"
        return export_wcpkg(plan, out_path)

    @app.post("/v1/packages/inspect")
    def inspect_package(
        payload: dict[str, Any],
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
        pkg_path = _constrain_package_path(str(payload.get("package_path", "")))
        try:
            return inspect_wcpkg(pkg_path)
        except PackageSecurityError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"error": "PACKAGE_SECURITY_VIOLATION", "message": str(exc)},
            ) from exc

    @app.get("/v1/workflows/{workflow_id}/diff")
    def workflow_diff(
        workflow_id: str,
        from_rev: int = 1,
        to_rev: int = 2,
        _token: str = Depends(_require_bearer),
    ) -> dict[str, Any]:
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
