"""Independent workbook verifier decoupled from builder state (PRD v3.1 Section 6.2).

IMPORTANT: This module intentionally imports NOTHING from `excel_tier_a.py`.
It re-parses the raw source CSV with stdlib `csv` + `decimal.Decimal` and reads the
staged `.xlsx` independently via `openpyxl(..., read_only=True, data_only=True)`.
"""

from __future__ import annotations

import csv
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from openpyxl import load_workbook

from .models import (
    EvidenceLevel,
    FaultAttribution,
    FormulaState,
    PortalEvidence,
    VerificationResult,
)

EXCEL_ERROR_TOKENS: frozenset[str] = frozenset(
    {"#REF!", "#NAME?", "#VALUE!", "#DIV/0!", "#N/A", "#NUM!", "#NULL!"}
)


def _strip_escape_quote(val: Any) -> str:
    """Normalize text cells that may have been prefixed with `'` for formula safety."""
    text = "" if val is None else str(val)
    if text.startswith("'") and len(text) > 1 and text[1] in ("=", "+", "-", "@", "\t", "\r"):
        return text[1:]
    return text


def _parse_int_paise_independent(row: dict[str, str]) -> int:
    raw_paise = row.get("amount_paise")
    if raw_paise is not None and raw_paise.strip() != "":
        return int(raw_paise.strip())
    raw_amount = row.get("amount")
    if raw_amount is not None and raw_amount.strip() != "":
        try:
            dec = Decimal(raw_amount.strip())
        except InvalidOperation as exc:
            raise ValueError(f"Invalid amount value: {raw_amount!r}") from exc
        return int((dec * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    raise ValueError(f"Missing monetary value for row {row!r}")


def _fail(
    level: EvidenceLevel,
    attribution: FaultAttribution,
    error_code: str,
    message: str,
    *,
    details: dict[str, Any] | None = None,
    row_count: int = 0,
    total_paise: int = 0,
) -> VerificationResult:
    return VerificationResult(
        passed=False,
        evidence_level=level,
        fault_attribution=attribution,
        error_code=error_code,
        message=message,
        details=details or {},
        row_count=row_count,
        total_paise=total_paise,
    )


def verify_report_artifact(
    source_csv_path: str | Path,
    staged_xlsx_path: str | Path,
    *,
    expected_month: str,
    expected_region: str,
    portal_evidence: PortalEvidence | None = None,
    allow_empty_report: bool = False,
    minimum_evidence_level: EvidenceLevel = EvidenceLevel.E2_EXPORT_FILE,
    formula_state: FormulaState = FormulaState.UNCOMPUTED_FORMULA,
) -> VerificationResult:
    """Verify staged `.xlsx` independently against raw source CSV and `PortalEvidence`.

    Phase A (SOURCE_EXPORT_CORRUPT):
      Validates source CSV schema, period/region scope, unique `order_id`, confirmed-empty
      report rule, and agreement with `PortalEvidence` (summary for E2, per-record for E3).

    Phase B (TRANSFORMATION_DEFECT):
      Scans every cell in `.xlsx` for Excel error tokens, enforces period/region scope on
      `Detail`, reconciles unique `order_id` rows against source CSV, and verifies `Summary`
      team totals and Grand Total.
    """
    if portal_evidence is None:
        evidence_level = EvidenceLevel.E1_OUTPUT_ONLY
    else:
        evidence_level = portal_evidence.available_level()

    rank = {
        EvidenceLevel.E1_OUTPUT_ONLY: 1,
        EvidenceLevel.E2_EXPORT_FILE: 2,
        EvidenceLevel.E3_INDEPENDENT_PORTAL: 3,
    }
    if rank[evidence_level] < rank[minimum_evidence_level]:
        return _fail(
            evidence_level,
            FaultAttribution.EVIDENCE_INSUFFICIENT,
            "ERR_EVIDENCE_INSUFFICIENT",
            f"Available evidence {evidence_level.value} is below required "
            f"{minimum_evidence_level.value}.",
        )

    src_path = Path(source_csv_path)
    xlsx_path = Path(staged_xlsx_path)

    # ------------------------------------------------------------------
    # Phase A: Independent validation of raw source CSV
    # ------------------------------------------------------------------
    if not src_path.is_file():
        return _fail(
            evidence_level,
            FaultAttribution.SOURCE_EXPORT_CORRUPT,
            "ERR_SOURCE_MISSING",
            f"Source CSV does not exist: {src_path}",
        )

    source_by_id: dict[str, tuple[str, str, str, int]] = {}
    source_team_totals: dict[str, int] = defaultdict(int)
    source_team_counts: dict[str, int] = defaultdict(int)
    source_total_paise = 0

    try:
        with src_path.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            if reader.fieldnames is None:
                return _fail(
                    evidence_level,
                    FaultAttribution.SOURCE_EXPORT_CORRUPT,
                    "ERR_SOURCE_EMPTY_HEADER",
                    "Source CSV has no header row.",
                )
            headers = {h.strip() for h in reader.fieldnames if h}
            required = {"order_id", "period", "region", "team"}
            missing_cols = sorted(required - headers)
            if missing_cols:
                return _fail(
                    evidence_level,
                    FaultAttribution.SOURCE_EXPORT_CORRUPT,
                    "ERR_SOURCE_MISSING_COLUMNS",
                    f"Source CSV missing required columns: {missing_cols}",
                )

            for row_num, raw in enumerate(reader, start=2):
                row = {
                    k.strip(): (v.strip() if v is not None else "")
                    for k, v in raw.items()
                    if k
                }
                order_id = row["order_id"]
                period = row["period"]
                region = row["region"]
                team = row["team"]

                if not order_id:
                    return _fail(
                        evidence_level,
                        FaultAttribution.SOURCE_EXPORT_CORRUPT,
                        "ERR_SOURCE_MISSING_ORDER_ID",
                        f"Blank order_id at CSV row {row_num}.",
                    )
                if order_id in source_by_id:
                    return _fail(
                        evidence_level,
                        FaultAttribution.SOURCE_EXPORT_CORRUPT,
                        "ERR_SOURCE_DUPLICATE_ORDER_ID",
                        f"Duplicate order_id '{order_id}' in source CSV at row {row_num}.",
                    )
                if period != expected_month:
                    return _fail(
                        evidence_level,
                        FaultAttribution.SOURCE_EXPORT_CORRUPT,
                        "ERR_SOURCE_PERIOD_MISMATCH",
                        f"Source row '{order_id}' has period '{period}', expected '{expected_month}'.",
                        details={"order_id": order_id, "actual_period": period, "expected_period": expected_month},
                    )
                if region != expected_region:
                    return _fail(
                        evidence_level,
                        FaultAttribution.SOURCE_EXPORT_CORRUPT,
                        "ERR_SOURCE_REGION_MISMATCH",
                        f"Source row '{order_id}' has region '{region}', expected '{expected_region}'.",
                        details={"order_id": order_id, "actual_region": region, "expected_region": expected_region},
                    )

                amount_paise = _parse_int_paise_independent(row)
                source_by_id[order_id] = (period, region, team, amount_paise)
                source_team_totals[team] += amount_paise
                source_team_counts[team] += 1
                source_total_paise += amount_paise
    except ValueError as exc:
        return _fail(
            evidence_level,
            FaultAttribution.SOURCE_EXPORT_CORRUPT,
            "ERR_SOURCE_PARSE",
            str(exc),
        )

    source_count = len(source_by_id)
    empty_confirmed = False

    if source_count == 0:
        if (
            allow_empty_report
            and portal_evidence is not None
            and portal_evidence.expected_count == 0
            and portal_evidence.expected_total_paise == 0
        ):
            empty_confirmed = True
        else:
            return _fail(
                evidence_level,
                FaultAttribution.SOURCE_EXPORT_CORRUPT,
                "ERR_UNEXPECTED_EMPTY_EXPORT",
                "Source CSV contains 0 data rows without a confirmed empty portal report.",
            )

    if portal_evidence is not None:
        if portal_evidence.period != expected_month or portal_evidence.region != expected_region:
            return _fail(
                evidence_level,
                FaultAttribution.SOURCE_EXPORT_CORRUPT,
                "ERR_PORTAL_EVIDENCE_SCOPE_MISMATCH",
                f"Portal evidence scope ({portal_evidence.period}, {portal_evidence.region}) "
                f"does not match requested ({expected_month}, {expected_region}).",
            )
        if source_count != portal_evidence.expected_count:
            return _fail(
                evidence_level,
                FaultAttribution.SOURCE_EXPORT_CORRUPT,
                "ERR_SOURCE_COUNT_MISMATCH",
                f"Source row count {source_count} != portal expected_count {portal_evidence.expected_count}.",
                row_count=source_count,
                total_paise=source_total_paise,
            )
        if source_total_paise != portal_evidence.expected_total_paise:
            return _fail(
                evidence_level,
                FaultAttribution.SOURCE_EXPORT_CORRUPT,
                "ERR_SOURCE_TOTAL_MISMATCH",
                f"Source total {source_total_paise} != portal expected_total_paise "
                f"{portal_evidence.expected_total_paise}.",
                row_count=source_count,
                total_paise=source_total_paise,
            )

        # E3: Strict per-record reconciliation against independent portal records
        if portal_evidence.records is not None:
            portal_by_id: dict[str, tuple[str, str, str, int]] = {}
            for rec in portal_evidence.records:
                if rec.order_id in portal_by_id:
                    return _fail(
                        evidence_level,
                        FaultAttribution.SOURCE_EXPORT_CORRUPT,
                        "ERR_PORTAL_DUPLICATE_ORDER_ID",
                        f"Duplicate order_id '{rec.order_id}' in independent portal records.",
                    )
                portal_by_id[rec.order_id] = (
                    rec.period,
                    rec.region,
                    rec.team,
                    rec.amount_paise,
                )
            if set(source_by_id.keys()) != set(portal_by_id.keys()):
                missing_ids = sorted(set(portal_by_id) - set(source_by_id))
                extra_ids = sorted(set(source_by_id) - set(portal_by_id))
                return _fail(
                    evidence_level,
                    FaultAttribution.SOURCE_EXPORT_CORRUPT,
                    "ERR_SOURCE_RECORD_SET_MISMATCH",
                    "Source CSV order_id set does not match independent portal records.",
                    details={"missing_ids": missing_ids, "extra_ids": extra_ids},
                    row_count=source_count,
                    total_paise=source_total_paise,
                )
            for oid, s_tuple in source_by_id.items():
                if s_tuple != portal_by_id[oid]:
                    return _fail(
                        evidence_level,
                        FaultAttribution.SOURCE_EXPORT_CORRUPT,
                        "ERR_SOURCE_RECORD_VALUE_MISMATCH",
                        f"Source record '{oid}' differs from independent portal record.",
                        details={"order_id": oid, "source": s_tuple, "portal": portal_by_id[oid]},
                        row_count=source_count,
                        total_paise=source_total_paise,
                    )

    # ------------------------------------------------------------------
    # Phase B: Independent verification of staged .xlsx workbook
    # ------------------------------------------------------------------
    if not xlsx_path.is_file():
        return _fail(
            evidence_level,
            FaultAttribution.TRANSFORMATION_DEFECT,
            "ERR_WORKBOOK_MISSING",
            f"Staged workbook does not exist: {xlsx_path}",
        )

    wb = load_workbook(xlsx_path, read_only=True, data_only=True)
    try:
        sheet_names = set(wb.sheetnames)
        if not {"Summary", "Detail"}.issubset(sheet_names):
            return _fail(
                evidence_level,
                FaultAttribution.TRANSFORMATION_DEFECT,
                "ERR_WORKBOOK_MISSING_SHEETS",
                f"Workbook missing required Summary/Detail sheets; found {sorted(sheet_names)}.",
            )

        # Scan all cells across all sheets for Excel error tokens
        for s_name in wb.sheetnames:
            ws = wb[s_name]
            for r_idx, row in enumerate(ws.iter_rows(values_only=True), start=1):
                for c_idx, cell_val in enumerate(row, start=1):
                    if isinstance(cell_val, str) and cell_val.strip() in EXCEL_ERROR_TOKENS:
                        return _fail(
                            evidence_level,
                            FaultAttribution.TRANSFORMATION_DEFECT,
                            "ERR_EXCEL_ERROR_TOKEN",
                            f"Excel error token '{cell_val.strip()}' found in "
                            f"{s_name}!R{r_idx}C{c_idx}.",
                        )

        # Reconcile Detail sheet row-by-row
        ws_detail = wb["Detail"]
        detail_iter = ws_detail.iter_rows(values_only=True)
        try:
            raw_headers = next(detail_iter)
        except StopIteration:
            return _fail(
                evidence_level,
                FaultAttribution.TRANSFORMATION_DEFECT,
                "ERR_DETAIL_EMPTY",
                "Detail sheet has no header row.",
            )

        header_idx = {str(h).strip(): idx for idx, h in enumerate(raw_headers) if h is not None}
        for req in ("order_id", "period", "region", "team", "amount_paise"):
            if req not in header_idx:
                return _fail(
                    evidence_level,
                    FaultAttribution.TRANSFORMATION_DEFECT,
                    "ERR_DETAIL_MISSING_COLUMN",
                    f"Detail sheet missing column '{req}'.",
                )

        xlsx_by_id: dict[str, tuple[str, str, str, int]] = {}
        xlsx_team_totals: dict[str, int] = defaultdict(int)
        xlsx_team_counts: dict[str, int] = defaultdict(int)
        xlsx_total_paise = 0

        for r_idx, row in enumerate(detail_iter, start=2):
            if row is None or all(v is None for v in row):
                continue
            oid = _strip_escape_quote(row[header_idx["order_id"]]).strip()
            period = _strip_escape_quote(row[header_idx["period"]]).strip()
            region = _strip_escape_quote(row[header_idx["region"]]).strip()
            team = _strip_escape_quote(row[header_idx["team"]]).strip()
            amount_raw = row[header_idx["amount_paise"]]
            if amount_raw is None:
                return _fail(
                    evidence_level,
                    FaultAttribution.TRANSFORMATION_DEFECT,
                    "ERR_DETAIL_NULL_AMOUNT",
                    f"Null amount_paise in Detail row {r_idx} (order_id='{oid}').",
                )
            amount_paise = int(amount_raw)

            if oid in xlsx_by_id:
                return _fail(
                    evidence_level,
                    FaultAttribution.TRANSFORMATION_DEFECT,
                    "ERR_DETAIL_DUPLICATE_ORDER_ID",
                    f"Duplicate order_id '{oid}' in Detail sheet row {r_idx}.",
                )
            if period != expected_month or region != expected_region:
                return _fail(
                    evidence_level,
                    FaultAttribution.TRANSFORMATION_DEFECT,
                    "ERR_DETAIL_SCOPE_MISMATCH",
                    f"Detail row '{oid}' has scope ({period}, {region}), "
                    f"expected ({expected_month}, {expected_region}).",
                )
            xlsx_by_id[oid] = (period, region, team, amount_paise)
            xlsx_team_totals[team] += amount_paise
            xlsx_team_counts[team] += 1
            xlsx_total_paise += amount_paise

        if set(xlsx_by_id.keys()) != set(source_by_id.keys()):
            return _fail(
                evidence_level,
                FaultAttribution.TRANSFORMATION_DEFECT,
                "ERR_DETAIL_ROW_SET_MISMATCH",
                "Detail sheet order_id set does not match validated source CSV.",
                details={
                    "missing_in_xlsx": sorted(set(source_by_id) - set(xlsx_by_id)),
                    "extra_in_xlsx": sorted(set(xlsx_by_id) - set(source_by_id)),
                },
            )

        for oid, s_tuple in source_by_id.items():
            if xlsx_by_id[oid] != s_tuple:
                return _fail(
                    evidence_level,
                    FaultAttribution.TRANSFORMATION_DEFECT,
                    "ERR_DETAIL_ROW_VALUE_MISMATCH",
                    f"Detail row '{oid}' does not match source CSV.",
                    details={"order_id": oid, "source": s_tuple, "xlsx": xlsx_by_id[oid]},
                )

        # Reconcile Summary sheet group totals & Grand Total
        ws_summary = wb["Summary"]
        summary_rows = list(ws_summary.iter_rows(values_only=True))
        header_row_pos: int | None = None
        for idx, row in enumerate(summary_rows):
            if row and str(row[0]).strip() == "team":
                header_row_pos = idx
                break
        if header_row_pos is None:
            return _fail(
                evidence_level,
                FaultAttribution.TRANSFORMATION_DEFECT,
                "ERR_SUMMARY_HEADER_MISSING",
                "Summary sheet missing 'team' table header.",
            )

        summary_team_totals: dict[str, int] = {}
        summary_team_counts: dict[str, int] = {}
        grand_total_row: tuple[int, int] | None = None

        for row in summary_rows[header_row_pos + 1 :]:
            if not row or row[0] is None:
                continue
            label = _strip_escape_quote(row[0]).strip()
            count_val = int(row[1])
            paise_val = int(row[2])
            if label == "Grand Total":
                grand_total_row = (count_val, paise_val)
            else:
                summary_team_counts[label] = count_val
                summary_team_totals[label] = paise_val

        if summary_team_totals != dict(source_team_totals) or summary_team_counts != dict(
            source_team_counts
        ):
            return _fail(
                evidence_level,
                FaultAttribution.TRANSFORMATION_DEFECT,
                "ERR_SUMMARY_GROUP_MISMATCH",
                "Summary sheet team totals or counts do not match source CSV.",
                details={
                    "expected_totals": dict(source_team_totals),
                    "actual_totals": summary_team_totals,
                    "expected_counts": dict(source_team_counts),
                    "actual_counts": summary_team_counts,
                },
            )

        if grand_total_row is None or grand_total_row != (source_count, source_total_paise):
            return _fail(
                evidence_level,
                FaultAttribution.TRANSFORMATION_DEFECT,
                "ERR_SUMMARY_GRAND_TOTAL_MISMATCH",
                f"Summary Grand Total {grand_total_row} != expected ({source_count}, {source_total_paise}).",
            )
    finally:
        wb.close()

    return VerificationResult(
        passed=True,
        evidence_level=evidence_level,
        fault_attribution=None,
        error_code=None,
        message=f"Verified {source_count} rows ({source_total_paise} paise) at {evidence_level.value}.",
        row_count=source_count,
        total_paise=source_total_paise,
        empty_report_confirmed=empty_confirmed,
        formula_state=formula_state,
        details={
            "expected_month": expected_month,
            "expected_region": expected_region,
            "teams": sorted(source_team_totals.keys()),
        },
    )
