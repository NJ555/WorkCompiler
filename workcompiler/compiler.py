"""Deterministic 6-stage Demonstration-to-WIR compiler (PRD v3.1 Section 5)."""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections import deque
from collections.abc import Mapping, Sequence
from typing import Any

from .models import (
    ArtifactRef,
    EvidenceLevel,
    ParameterSpec,
    RecordingEvent,
    WIRPlan,
    WIRStep,
)
from .security import redact_event_payload

ALLOWED_OPERATIONS: frozenset[str] = frozenset(
    {
        "browser.apply_filters",
        "browser.capture_portal_evidence",
        "browser.download_and_stage",
        "os.stage_download_artifact",
        "verify.validate_source_artifact",
        "excel.tier_a.aggregate_and_build",
        "verify.reconcile_workbook",
        "publish.atomic_no_overwrite",
    }
)

_YEAR_MONTH_RE = re.compile(r"^20\d{2}-(0[1-9]|1[0-2])$")
_REGION_VALUES = ("North", "South", "East", "West")
_COALESCE_KINDS = frozenset({"DOM_FILL", "DOM_SELECT"})
_NOISE_KINDS = frozenset({"DOM_FOCUS", "DOM_BLUR", "DOM_SCROLL", "MOUSE_MOVE"})


class AmbiguousParameterError(ValueError):
    """Raised when a single-trace dynamic variable has not been explicitly confirmed."""


class WIRValidationError(ValueError):
    """Raised when a WIRPlan fails static validation (allowlist, DAG, refs, outputs)."""


def _locator_key(event: RecordingEvent) -> str:
    if event.locator is None:
        return ""
    return event.locator.identity_key()


def normalize_events(events: Sequence[RecordingEvent]) -> list[RecordingEvent]:
    """Stage 1: Order chronologically, strip noise, redact secrets, coalesce consecutive inputs."""
    ordered = sorted(events, key=lambda e: e.seq)
    normalized: list[RecordingEvent] = []

    for event in ordered:
        if event.kind in _NOISE_KINDS:
            continue

        field_hint = None
        if event.locator is not None:
            field_hint = " ".join(
                part
                for part in (
                    event.locator.primary_css,
                    event.locator.aria_name,
                    event.locator.label_text,
                )
                if part
            )
        cleaned_payload = redact_event_payload(event.payload, field_hint=field_hint)
        cleaned_event = event.model_copy(update={"payload": cleaned_payload})

        if (
            normalized
            and cleaned_event.kind in _COALESCE_KINDS
            and normalized[-1].kind == cleaned_event.kind
            and _locator_key(normalized[-1])
            and _locator_key(normalized[-1]) == _locator_key(cleaned_event)
            and normalized[-1].origin == cleaned_event.origin
        ):
            normalized[-1] = cleaned_event
        else:
            normalized.append(cleaned_event)

    return normalized


def _infer_param_name(event: RecordingEvent) -> str | None:
    """Infer a logical parameter slot name from locator text/attributes."""
    hint = " ".join(
        part
        for part in (
            event.locator.primary_css if event.locator else None,
            event.locator.aria_name if event.locator else None,
            event.locator.label_text if event.locator else None,
            str(event.payload.get("name", "")),
        )
        if part
    ).lower()

    if any(tok in hint for tok in ("month", "period", "date")):
        return "month"
    if "region" in hint:
        return "region"
    return None


def infer_parameters(
    events: Sequence[RecordingEvent],
    *,
    confirmed_params: Mapping[str, bool] | None = None,
    require_confirmed: bool = True,
) -> dict[str, ParameterSpec]:
    """Stage 3: Infer typed parameters and escalate unconfirmed single-trace variables."""
    confirmed = dict(confirmed_params or {})
    inferred: dict[str, ParameterSpec] = {}
    unconfirmed_names: list[str] = []

    for event in events:
        if event.kind not in _COALESCE_KINDS:
            continue
        if event.payload.get("is_redacted"):
            continue
        raw_val = event.payload.get("value")
        if raw_val is None:
            continue

        val_str = str(raw_val).strip()
        param_name = _infer_param_name(event)

        if param_name == "month" or _YEAR_MONTH_RE.match(val_str):
            name = param_name or "month"
            is_conf = bool(confirmed.get(name, False))
            inferred[name] = ParameterSpec(
                name=name,
                param_type="YearMonth",
                required=True,
                pattern=r"^20\d{2}-(0[1-9]|1[0-2])$",
                confirmed=is_conf,
                requires_confirmation=not is_conf,
                inferred_from_event_seq=event.seq,
                example_value=val_str,
            )
        elif param_name == "region" or val_str in _REGION_VALUES:
            name = param_name or "region"
            is_conf = bool(confirmed.get(name, False))
            inferred[name] = ParameterSpec(
                name=name,
                param_type="Enum",
                required=True,
                allowed_values=list(_REGION_VALUES),
                confirmed=is_conf,
                requires_confirmation=not is_conf,
                inferred_from_event_seq=event.seq,
                example_value=val_str,
            )
        else:
            name = param_name or f"input_{event.seq}"
            is_conf = bool(confirmed.get(name, False))
            inferred[name] = ParameterSpec(
                name=name,
                param_type="String",
                required=True,
                confirmed=is_conf,
                requires_confirmation=not is_conf,
                inferred_from_event_seq=event.seq,
                example_value=val_str,
            )

    for name, spec in inferred.items():
        if not spec.confirmed:
            unconfirmed_names.append(name)

    if require_confirmed and unconfirmed_names:
        names = ", ".join(sorted(unconfirmed_names))
        raise AmbiguousParameterError(
            f"Unconfirmed single-trace parameter(s) require explicit user confirmation: {names}"
        )

    return inferred


def _iter_refs(value: Any, prefix: str) -> list[str]:
    """Recursively extract `$inputs.*` or `$artifacts.*` references from node inputs."""
    refs: list[str] = []
    if isinstance(value, str) and value.startswith(prefix):
        refs.append(value)
    elif isinstance(value, Mapping):
        for v in value.values():
            refs.extend(_iter_refs(v, prefix))
    elif isinstance(value, list):
        for item in value:
            refs.extend(_iter_refs(item, prefix))
    return refs


def validate_wir_plan(plan: WIRPlan) -> list[str]:
    """Stage 5: Validate allowlist, artifact lineage, parameter refs, outputs, and DAG acyclicity.

    Returns the topologically sorted list of node IDs on success.
    """
    if plan.wir_schema_version != "wir.v3.1":
        raise WIRValidationError(
            f"Unsupported WIR schema version '{plan.wir_schema_version}', expected 'wir.v3.1'."
        )

    if not plan.nodes:
        raise WIRValidationError("WIR plan contains zero nodes.")

    node_by_id: dict[str, WIRStep] = {}
    artifact_producers: dict[str, str] = {}

    for node in plan.nodes:
        if node.node_id in node_by_id:
            raise WIRValidationError(f"Duplicate node_id '{node.node_id}'.")
        if node.op not in ALLOWED_OPERATIONS:
            raise WIRValidationError(
                f"Operation '{node.op}' in node '{node.node_id}' is not in the allowlist."
            )
        node_by_id[node.node_id] = node

        for out_ref in node.outputs.values():
            if not out_ref.startswith("$artifacts."):
                raise WIRValidationError(
                    f"Node '{node.node_id}' output '{out_ref}' must start with '$artifacts.'."
                )
            if out_ref in artifact_producers:
                raise WIRValidationError(
                    f"Artifact '{out_ref}' produced by multiple nodes: "
                    f"'{artifact_producers[out_ref]}' and '{node.node_id}'."
                )
            artifact_producers[out_ref] = node.node_id

    # Verify dependency existence and build graph for Kahn's topological sort
    adj: dict[str, list[str]] = {nid: [] for nid in node_by_id}
    in_degree: dict[str, int] = {nid: 0 for nid in node_by_id}

    for node in plan.nodes:
        seen_deps: set[str] = set()
        for dep in node.depends_on:
            if dep not in node_by_id:
                raise WIRValidationError(
                    f"Node '{node.node_id}' depends on unknown node '{dep}'."
                )
            if dep == node.node_id:
                raise WIRValidationError(f"Node '{node.node_id}' depends on itself (cycle).")
            if dep not in seen_deps:
                adj[dep].append(node.node_id)
                in_degree[node.node_id] += 1
                seen_deps.add(dep)

    # Kahn's algorithm for cycle detection
    queue = deque(nid for nid, deg in in_degree.items() if deg == 0)
    topo_order: list[str] = []
    while queue:
        nid = queue.popleft()
        topo_order.append(nid)
        for nxt in adj[nid]:
            in_degree[nxt] -= 1
            if in_degree[nxt] == 0:
                queue.append(nxt)

    if len(topo_order) != len(node_by_id):
        raise WIRValidationError("ERR_WIR_CYCLE: Cycle detected in WIR DAG.")

    # Verify parameter and artifact references against topological ancestors
    ancestors: dict[str, set[str]] = {nid: set() for nid in node_by_id}
    for nid in topo_order:
        node = node_by_id[nid]
        for dep in node.depends_on:
            ancestors[nid].add(dep)
            ancestors[nid].update(ancestors[dep])

        # Validate $inputs.* references
        for ref in _iter_refs(node.inputs, "$inputs."):
            param_name = ref.removeprefix("$inputs.")
            if param_name not in plan.inputs:
                raise WIRValidationError(
                    f"Node '{nid}' references undeclared input parameter '{ref}'."
                )

        # Validate $artifacts.* consumer references
        for ref in _iter_refs(node.inputs, "$artifacts."):
            producer = artifact_producers.get(ref)
            if producer is None:
                raise WIRValidationError(
                    f"ERR_WIR_UNDECLARED_ARTIFACT: Node '{nid}' consumes undeclared artifact '{ref}'."
                )
            if producer not in ancestors[nid]:
                raise WIRValidationError(
                    f"Node '{nid}' consumes '{ref}' from '{producer}' without an upstream dependency edge."
                )

    # Verify declared workflow outputs are produced by some node
    for out_name, plan_out_ref in plan.outputs.items():
        if plan_out_ref.artifact_id not in artifact_producers:
            raise WIRValidationError(
                f"ERR_WIR_MISSING_OUTPUT: Declared output '{out_name}' ({plan_out_ref.artifact_id}) "
                "is not produced by any node."
            )

    return topo_order


def canonical_wir_json(plan: WIRPlan) -> str:
    """Serialize WIRPlan canonically (UTF-8, NFC normalized, sorted keys, compact)."""
    payload = plan.model_dump(mode="json", exclude={"plan_sha256"})
    text = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return unicodedata.normalize("NFC", text)


def compute_wir_sha256(plan: WIRPlan) -> str:
    """Compute SHA-256 digest of the canonical WIR JSON representation."""
    return hashlib.sha256(canonical_wir_json(plan).encode("utf-8")).hexdigest()


def compile_reporting_workflow(
    events: Sequence[RecordingEvent],
    *,
    workflow_id: str,
    slug: str,
    revision: int = 1,
    target_dir: str,
    filename_template: str = "sales_{region}_{month}.xlsx",
    confirmed_params: Mapping[str, bool] | None = None,
    portal_origin: str | None = None,
    minimum_evidence_level: EvidenceLevel = EvidenceLevel.E2_EXPORT_FILE,
) -> WIRPlan:
    """Compile normalized demonstration events into a validated 7-node `wir.v3.1` DAG."""
    normalized = normalize_events(events)
    inferred = infer_parameters(
        normalized,
        confirmed_params=confirmed_params,
        require_confirmed=True,
    )

    # Ensure core reporting parameters exist
    if "month" not in inferred:
        inferred["month"] = ParameterSpec(
            name="month",
            param_type="YearMonth",
            required=True,
            pattern=r"^20\d{2}-(0[1-9]|1[0-2])$",
            confirmed=True,
            requires_confirmation=False,
        )
    if "region" not in inferred:
        inferred["region"] = ParameterSpec(
            name="region",
            param_type="Enum",
            required=True,
            allowed_values=list(_REGION_VALUES),
            confirmed=True,
            requires_confirmation=False,
        )
    inferred.setdefault(
        "allow_empty_report",
        ParameterSpec(
            name="allow_empty_report",
            param_type="Boolean",
            required=False,
            default=False,
            confirmed=True,
            requires_confirmation=False,
        ),
    )

    origin = portal_origin or next(
        (e.origin for e in normalized if e.origin), "https://portal.example.internal"
    )

    nodes = [
        WIRStep(
            node_id="n01_apply_filters",
            op="browser.apply_filters",
            depends_on=[],
            inputs={"month": "$inputs.month", "region": "$inputs.region"},
            outputs={"filtered_view": "$artifacts.portal_view_01"},
            preconditions=["origin_in_grants", "session_authenticated"],
            postconditions=["view_filters_match_inputs"],
            permissions_required=[f"origin:{origin}"],
        ),
        WIRStep(
            node_id="n02_capture_evidence",
            op="browser.capture_portal_evidence",
            depends_on=["n01_apply_filters"],
            inputs={
                "view": "$artifacts.portal_view_01",
                "month": "$inputs.month",
                "region": "$inputs.region",
            },
            outputs={"portal_evidence": "$artifacts.portal_evidence_01"},
            preconditions=["view_filters_match_inputs"],
            postconditions=["portal_evidence_has_count_and_total"],
            permissions_required=[f"origin:{origin}"],
        ),
        WIRStep(
            node_id="n03_export_and_stage_csv",
            op="browser.download_and_stage",
            depends_on=["n02_capture_evidence"],
            inputs={"view": "$artifacts.portal_view_01"},
            outputs={"source_csv": "$artifacts.raw_export_csv"},
            preconditions=["download_id_tracked"],
            postconditions=["staged_file_exists_non_empty"],
            permissions_required=[f"origin:{origin}", "fs_write:${RUN_STAGING}"],
        ),
        WIRStep(
            node_id="n04_validate_source_export",
            op="verify.validate_source_artifact",
            depends_on=["n02_capture_evidence", "n03_export_and_stage_csv"],
            inputs={
                "source_csv": "$artifacts.raw_export_csv",
                "portal_evidence": "$artifacts.portal_evidence_01",
                "expected_month": "$inputs.month",
                "expected_region": "$inputs.region",
                "allow_empty": "$inputs.allow_empty_report",
            },
            outputs={"validated_source": "$artifacts.validated_source_01"},
            preconditions=["staged_file_exists_non_empty"],
            postconditions=["source_integrity_verified"],
            permissions_required=["fs_read:${RUN_STAGING}"],
        ),
        WIRStep(
            node_id="n05_transform_excel_tier_a",
            op="excel.tier_a.aggregate_and_build",
            depends_on=["n04_validate_source_export"],
            inputs={
                "validated_source": "$artifacts.validated_source_01",
                "group_by": ["team"],
                "sum_column": "amount_paise",
                "sheets": ["Summary", "Detail"],
            },
            outputs={"staged_xlsx": "$artifacts.staged_workbook_01"},
            preconditions=["source_integrity_verified"],
            postconditions=["staged_workbook_written"],
            permissions_required=["fs_read:${RUN_STAGING}", "fs_write:${RUN_STAGING}"],
        ),
        WIRStep(
            node_id="n06_independent_verify_output",
            op="verify.reconcile_workbook",
            depends_on=[
                "n02_capture_evidence",
                "n04_validate_source_export",
                "n05_transform_excel_tier_a",
            ],
            inputs={
                "staged_xlsx": "$artifacts.staged_workbook_01",
                "validated_source": "$artifacts.validated_source_01",
                "portal_evidence": "$artifacts.portal_evidence_01",
                "expected_month": "$inputs.month",
                "expected_region": "$inputs.region",
                "allow_empty": "$inputs.allow_empty_report",
            },
            outputs={"verification_receipt": "$artifacts.verify_receipt_01"},
            preconditions=["staged_workbook_written"],
            postconditions=["all_invariants_passed"],
            permissions_required=["fs_read:${RUN_STAGING}"],
        ),
        WIRStep(
            node_id="n07_atomic_publish",
            op="publish.atomic_no_overwrite",
            depends_on=["n06_independent_verify_output"],
            inputs={
                "staged_xlsx": "$artifacts.staged_workbook_01",
                "verification_receipt": "$artifacts.verify_receipt_01",
                "target_dir": target_dir,
                "filename_template": filename_template,
            },
            outputs={"published_xlsx": "$artifacts.published_xlsx"},
            preconditions=["all_invariants_passed", "valid_worker_fence"],
            postconditions=["target_committed_no_overwrite"],
            permissions_required=[f"fs_write:{target_dir}"],
        ),
    ]

    plan = WIRPlan(
        wir_schema_version="wir.v3.1",
        workflow_id=workflow_id,
        slug=slug,
        revision=revision,
        portable_headless=True,
        inputs=inferred,
        outputs={
            "published_report": ArtifactRef(
                artifact_id="$artifacts.published_xlsx",
                media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                description="Atomically published and verified reporting workbook",
            )
        },
        declarative_permissions={
            "origins": [origin],
            "read_paths": ["${RUN_STAGING}"],
            "write_paths": [target_dir],
            "allow_excel_com": False,
            "enable_mcp_server": False,
            "enable_external_ai": False,
        },
        nodes=nodes,
        verification_rules={
            "minimum_evidence_level": minimum_evidence_level.value,
            "formula_policy": "TIER_A_LITERAL_OR_TIER_B_EVALUATED",
            "publish_mode": "ATOMIC_NO_OVERWRITE",
        },
    )

    validate_wir_plan(plan)
    sha = compute_wir_sha256(plan)
    return plan.model_copy(update={"plan_sha256": sha})
