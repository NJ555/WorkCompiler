"""Typed Pydantic v2 contracts for WorkCompiler (PRD v3.1)."""

from __future__ import annotations

from datetime import UTC, datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


def utc_now() -> datetime:
    """Return a timezone-aware UTC timestamp."""
    return datetime.now(UTC)


class EvidenceLevel(str, Enum):
    """Strict verification evidence tiers (PRD v3.1 Section 6.2)."""

    E1_OUTPUT_ONLY = "E1_OUTPUT_ONLY"
    E2_EXPORT_FILE = "E2_EXPORT_FILE"
    E3_INDEPENDENT_PORTAL = "E3_INDEPENDENT_PORTAL"


class FaultAttribution(str, Enum):
    """Fault classification distinguishing upstream vs. downstream failures."""

    SOURCE_EXPORT_CORRUPT = "SOURCE_EXPORT_CORRUPT"
    TRANSFORMATION_DEFECT = "TRANSFORMATION_DEFECT"
    EVIDENCE_INSUFFICIENT = "EVIDENCE_INSUFFICIENT"
    POLICY_VIOLATION = "POLICY_VIOLATION"


class FormulaState(str, Enum):
    """Evaluation state for spreadsheet formula cells."""

    UNCOMPUTED_FORMULA = "UNCOMPUTED_FORMULA"
    VERIFIED_CACHED_VALUE = "VERIFIED_CACHED_VALUE"


class RunState(str, Enum):
    """Lifecycle states of a workflow execution run."""

    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    CHECKING = "CHECKING"
    COMMITTING = "COMMITTING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    FAILED_NEEDS_RECONCILIATION = "FAILED_NEEDS_RECONCILIATION"
    CANCELLED = "CANCELLED"
    PAUSED_FOR_INPUT = "PAUSED_FOR_INPUT"


class RevisionState(str, Enum):
    """Lifecycle states of a workflow revision."""

    DRAFT = "DRAFT"
    PUBLISHED = "PUBLISHED"
    ARCHIVED = "ARCHIVED"


class Locator(BaseModel):
    """Multi-anchor element locator captured from a browser or desktop surface."""

    model_config = ConfigDict(extra="forbid")

    primary_css: str | None = None
    xpath: str | None = None
    aria_role: str | None = None
    aria_name: str | None = None
    label_text: str | None = None
    neighbor_texts: list[str] = Field(default_factory=list)
    dom_path_hash: str | None = None

    def identity_key(self) -> str:
        """Stable key used to coalesce consecutive inputs targeting the same control."""
        return (
            self.primary_css
            or self.xpath
            or f"{self.aria_role or ''}:{self.aria_name or ''}:{self.label_text or ''}"
        )


class RecordingEvent(BaseModel):
    """Typed demonstration capture event (RecordingEvent v1.0)."""

    model_config = ConfigDict(extra="forbid")

    event_schema_version: str = "1.0.0"
    session_id: str
    seq: int = Field(ge=0)
    timestamp_utc: datetime = Field(default_factory=utc_now)
    source: str
    tab_id: int | None = None
    origin: str | None = None
    kind: str
    locator: Locator | None = None
    payload: dict[str, Any] = Field(default_factory=dict)


class ParameterSpec(BaseModel):
    """Typed input parameter contract for a WIR plan."""

    model_config = ConfigDict(extra="forbid")

    name: str
    param_type: str  # e.g. "YearMonth", "Enum", "Boolean", "Decimal", "String", "Path"
    required: bool = True
    default: Any = None
    pattern: str | None = None
    allowed_values: list[str] | None = None
    confirmed: bool = False
    requires_confirmation: bool = True
    inferred_from_event_seq: int | None = None
    example_value: Any = None


class ArtifactRef(BaseModel):
    """Typed reference to a workflow artifact produced/consumed between WIR nodes."""

    model_config = ConfigDict(extra="forbid")

    artifact_id: str
    media_type: str = "application/octet-stream"
    description: str = ""
    sha256: str | None = None
    size_bytes: int | None = None
    path: str | None = None


class WIRStep(BaseModel):
    """Single typed node in a WIR DAG."""

    model_config = ConfigDict(extra="forbid")

    node_id: str
    op: str
    depends_on: list[str] = Field(default_factory=list)
    inputs: dict[str, Any] = Field(default_factory=dict)
    outputs: dict[str, str] = Field(default_factory=dict)
    preconditions: list[str] = Field(default_factory=list)
    postconditions: list[str] = Field(default_factory=list)
    permissions_required: list[str] = Field(default_factory=list)


class WIRPlan(BaseModel):
    """Canonical WorkCompiler Intermediate Representation (wir.v3.1)."""

    model_config = ConfigDict(extra="forbid")

    wir_schema_version: str = "wir.v3.1"
    workflow_id: str
    slug: str
    revision: int = Field(ge=1)
    portable_headless: bool = True
    inputs: dict[str, ParameterSpec] = Field(default_factory=dict)
    outputs: dict[str, ArtifactRef] = Field(default_factory=dict)
    declarative_permissions: dict[str, Any] = Field(default_factory=dict)
    policies: dict[str, Any] = Field(
        default_factory=lambda: {
            "retry": {"max_attempts": 2, "backoff_ms": [1000, 3000]},
            "cancellation": "CHECKPOINT_SAFE_STOP",
            "repair_mode": "DISABLED_IN_NORMAL_RUN",
            "enable_mcp_server": False,
            "enable_external_ai": False,
        }
    )
    nodes: list[WIRStep] = Field(default_factory=list)
    verification_rules: dict[str, Any] = Field(
        default_factory=lambda: {
            "minimum_evidence_level": EvidenceLevel.E2_EXPORT_FILE.value,
            "formula_policy": "TIER_A_LITERAL_OR_TIER_B_EVALUATED",
            "publish_mode": "ATOMIC_NO_OVERWRITE",
        }
    )
    plan_sha256: str | None = None


class GrantRecord(BaseModel):
    """Scoped authorization grant bound to owner, workflow, revision, and expiry."""

    model_config = ConfigDict(extra="forbid")

    grant_id: str
    owner_id: str
    workflow_id: str
    revision: int = Field(ge=1)
    scopes: list[str] = Field(default_factory=list)
    allowed_write_paths: list[str] = Field(default_factory=list)
    allowed_origins: list[str] = Field(default_factory=list)
    expires_at: datetime
    revoked: bool = False
    revoked_at: datetime | None = None
    created_at: datetime = Field(default_factory=utc_now)


class PortalEvidenceRecord(BaseModel):
    """Single independent record fetched from the portal for E3 reconciliation."""

    model_config = ConfigDict(extra="forbid")

    order_id: str
    period: str
    region: str
    team: str
    amount_paise: int


class PortalEvidence(BaseModel):
    """Independent portal evidence used by the verifier (E2 summary vs E3 per-record)."""

    model_config = ConfigDict(extra="forbid")

    period: str
    region: str
    expected_count: int = Field(ge=0)
    expected_total_paise: int
    source_origin: str | None = None
    captured_at: datetime = Field(default_factory=utc_now)
    # Present only when independent per-record evidence is available (E3)
    records: list[PortalEvidenceRecord] | None = None

    def available_level(self) -> EvidenceLevel:
        if self.records is not None:
            return EvidenceLevel.E3_INDEPENDENT_PORTAL
        return EvidenceLevel.E2_EXPORT_FILE


class VerificationResult(BaseModel):
    """Structured outcome emitted by the independent verifier."""

    model_config = ConfigDict(extra="forbid")

    passed: bool
    evidence_level: EvidenceLevel
    fault_attribution: FaultAttribution | None = None
    error_code: str | None = None
    message: str = ""
    details: dict[str, Any] = Field(default_factory=dict)
    row_count: int = 0
    total_paise: int = 0
    empty_report_confirmed: bool = False
    formula_state: FormulaState | None = None


class CommitJournalEntry(BaseModel):
    """Persistent commit journal row supporting ownership-verified crash recovery."""

    model_config = ConfigDict(extra="forbid")

    run_id: str
    fence_token: int
    staging_path: str
    target_path: str
    expected_sha256: str
    expected_size_bytes: int
    staging_dev: int | None = None
    staging_ino: int | None = None
    published_dev: int | None = None
    published_ino: int | None = None
    phase: str  # "PREPARED" | "LINKED" | "COMMITTED" | "FAILED" | "NEEDS_RECONCILIATION"
    updated_at: datetime = Field(default_factory=utc_now)
