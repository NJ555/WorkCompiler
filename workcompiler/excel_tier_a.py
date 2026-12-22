"""Tier-A Office-independent Excel workbook builder (PRD v3.1 Section 6.1)."""

from __future__ import annotations

import csv
import hashlib
from collections import defaultdict
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from openpyxl import Workbook

from .models import FormulaState

_FORMULA_INJECTION_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
REQUIRED_COLUMNS = ("order_id", "period", "region", "team", "amount_paise")


@dataclass(frozen=True)
class ExcelBuildResult:
    """Metadata returned by the Tier-A workbook builder."""

    output_path: Path
    sha256: str
    size_bytes: int
    row_count: int
    total_paise: int
    period: str
    region: str
    teams: tuple[str, ...]
    formula_state: FormulaState


def sanitize_excel_text(value: Any) -> str:
    """Neutralize CSV/Excel formula injection by prefixing leading dangerous chars with `'`."""
    text = "" if value is None else str(value)
    if text and text[0] in _FORMULA_INJECTION_PREFIXES:
        return "'" + text
    return text


def _parse_amount_paise(row: dict[str, str]) -> int:
    """Parse exact integer paise from `amount_paise` or `amount` column."""
    raw_paise = row.get("amount_paise")
    if raw_paise is not None and raw_paise.strip() != "":
        return int(raw_paise.strip())
    raw_amount = row.get("amount")
    if raw_amount is not None and raw_amount.strip() != "":
        try:
            dec = Decimal(raw_amount.strip())
        except InvalidOperation as exc:
            raise ValueError(f"Invalid monetary amount: {raw_amount!r}") from exc
        return int((dec * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    raise ValueError(f"Missing amount_paise/amount for order_id={row.get('order_id')!r}")


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_tier_a_workbook(
    source_csv_path: str | Path,
    output_xlsx_path: str | Path,
    *,
    expected_period: str,
    expected_region: str,
    include_formulas: bool = True,
) -> ExcelBuildResult:
    """Build a macro-free Tier-A `.xlsx` workbook with `Summary` and `Detail` sheets.

    Uses exact integer-paise arithmetic, sanitizes text against formula injection,
    stores IDs as explicit text format (`@`), and returns `FormulaState.UNCOMPUTED_FORMULA`
    because OpenPyXL does not evaluate Excel formulas.
    """
    src = Path(source_csv_path)
    out = Path(output_xlsx_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    detail_rows: list[dict[str, Any]] = []
    team_totals_paise: dict[str, int] = defaultdict(int)
    team_counts: dict[str, int] = defaultdict(int)
    grand_total_paise = 0

    with src.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if reader.fieldnames is None:
            raise ValueError("Source CSV has no header row.")
        headers = {h.strip() for h in reader.fieldnames}
        missing = [c for c in ("order_id", "period", "region", "team") if c not in headers]
        if missing:
            raise ValueError(f"Source CSV missing required columns: {missing}")

        for raw in reader:
            row = {k.strip(): (v.strip() if v is not None else "") for k, v in raw.items() if k}
            order_id = row["order_id"]
            period = row["period"]
            region = row["region"]
            team = row["team"]
            customer = row.get("customer", "")
            amount_paise = _parse_amount_paise(row)

            detail_rows.append(
                {
                    "order_id": order_id,
                    "period": period,
                    "region": region,
                    "team": team,
                    "customer": customer,
                    "amount_paise": amount_paise,
                }
            )
            team_totals_paise[team] += amount_paise
            team_counts[team] += 1
            grand_total_paise += amount_paise

    wb = Workbook()

    # Summary sheet
    ws_summary = wb.active
    ws_summary.title = "Summary"
    ws_summary.append(["Report", "Monthly Sales by Region"])
    ws_summary.append(["Period", sanitize_excel_text(expected_period)])
    ws_summary.append(["Region", sanitize_excel_text(expected_region)])
    ws_summary.append(["FormulaState", FormulaState.UNCOMPUTED_FORMULA.value])
    ws_summary.append([])
    ws_summary.append(["team", "order_count", "total_paise", "total_inr", "excel_check_formula"])

    sorted_teams = sorted(team_totals_paise.keys())
    for idx, team in enumerate(sorted_teams, start=7):
        paise = team_totals_paise[team]
        inr = float(Decimal(paise) / Decimal(100))
        ws_summary.cell(row=idx, column=1, value=sanitize_excel_text(team))
        ws_summary.cell(row=idx, column=2, value=team_counts[team])
        ws_summary.cell(row=idx, column=3, value=paise)
        c_inr = ws_summary.cell(row=idx, column=4, value=inr)
        c_inr.number_format = "0.00"
        if include_formulas:
            ws_summary.cell(row=idx, column=5, value=f"=C{idx}/100")

    total_row_idx = 7 + len(sorted_teams)
    ws_summary.cell(row=total_row_idx, column=1, value="Grand Total")
    ws_summary.cell(row=total_row_idx, column=2, value=len(detail_rows))
    ws_summary.cell(row=total_row_idx, column=3, value=grand_total_paise)
    c_total_inr = ws_summary.cell(
        row=total_row_idx,
        column=4,
        value=float(Decimal(grand_total_paise) / Decimal(100)),
    )
    c_total_inr.number_format = "0.00"
    if include_formulas and sorted_teams:
        ws_summary.cell(row=total_row_idx, column=5, value=f"=SUM(C7:C{total_row_idx - 1})")
    elif include_formulas:
        ws_summary.cell(row=total_row_idx, column=5, value="=0")

    # Detail sheet
    ws_detail = wb.create_sheet(title="Detail")
    ws_detail.append(
        ["order_id", "period", "region", "team", "customer", "amount_paise", "amount_inr"]
    )
    for r_idx, item in enumerate(detail_rows, start=2):
        c_id = ws_detail.cell(row=r_idx, column=1, value=sanitize_excel_text(item["order_id"]))
        c_id.number_format = "@"
        ws_detail.cell(row=r_idx, column=2, value=sanitize_excel_text(item["period"]))
        ws_detail.cell(row=r_idx, column=3, value=sanitize_excel_text(item["region"]))
        ws_detail.cell(row=r_idx, column=4, value=sanitize_excel_text(item["team"]))
        ws_detail.cell(row=r_idx, column=5, value=sanitize_excel_text(item["customer"]))
        ws_detail.cell(row=r_idx, column=6, value=item["amount_paise"])
        c_amt = ws_detail.cell(
            row=r_idx,
            column=7,
            value=float(Decimal(item["amount_paise"]) / Decimal(100)),
        )
        c_amt.number_format = "0.00"

    wb.save(out)
    wb.close()

    size_bytes = out.stat().st_size
    sha256 = _sha256_file(out)

    return ExcelBuildResult(
        output_path=out,
        sha256=sha256,
        size_bytes=size_bytes,
        row_count=len(detail_rows),
        total_paise=grand_total_paise,
        period=expected_period,
        region=expected_region,
        teams=tuple(sorted_teams),
        formula_state=FormulaState.UNCOMPUTED_FORMULA,
    )
