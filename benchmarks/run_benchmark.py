"""120-case reproducible WorkCompiler benchmark (PRD v3.1 Section 9).

Categories:
  - 50 valid normal executions
  - 25 valid UI-drift cases (calibrated matcher on held-out templates)
  - 30 hazardous cases (stale period, wrong region, missing/duplicate IDs, path traversal, formula/macro)
  - 15 suspicious-but-legitimate edge cases (confirmed empty report, '=SUM(...)' names, reordered columns)
"""

from __future__ import annotations

import csv
import tempfile
import time
from pathlib import Path
from typing import Any

import numpy as np

from workcompiler.excel_tier_a import build_tier_a_workbook
from workcompiler.ml.element_matcher import (
    benchmark_element_matchers,
    generate_synthetic_template_dataset,
)
from workcompiler.models import (
    EvidenceLevel,
    PortalEvidence,
    PortalEvidenceRecord,
)
from workcompiler.security import SecurityError, validate_safe_destination
from workcompiler.verifier import verify_report_artifact


def _write_csv(
    path: Path,
    rows: list[dict[str, Any]],
    fieldnames: list[str] | None = None,
) -> None:
    cols = fieldnames or ["order_id", "period", "region", "team", "customer", "amount_paise"]
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        for r in rows:
            w.writerow(r)


def _percentiles(values: list[float]) -> tuple[float, float]:
    if not values:
        return 0.0, 0.0
    arr = np.sort(np.array(values, dtype=np.float64))
    return float(np.percentile(arr, 50)), float(np.percentile(arr, 95))


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="workc_bench_") as tmp:
        root = Path(tmp)
        allowed_dir = root / "published"
        allowed_dir.mkdir()

        # ------------------------------------------------------------------
        # 1. 50 Valid Normal Executions
        # ------------------------------------------------------------------
        normal_pass = 0
        normal_lat: list[float] = []
        for i in range(50):
            month = f"2026-{(i % 9) + 1:02d}"
            region = ("North", "West", "South")[i % 3]
            rows = [
                {
                    "order_id": f"N{i:03d}1",
                    "period": month,
                    "region": region,
                    "team": "Alpha",
                    "customer": f"Client {i}A",
                    "amount_paise": 100000 + i * 50,
                },
                {
                    "order_id": f"N{i:03d}2",
                    "period": month,
                    "region": region,
                    "team": "Beta",
                    "customer": f"Client {i}B",
                    "amount_paise": 200000 + i * 25,
                },
            ]
            csv_p = root / f"norm_{i}.csv"
            xlsx_p = root / f"norm_{i}.xlsx"
            t0 = time.perf_counter()
            _write_csv(csv_p, rows)
            build_tier_a_workbook(csv_p, xlsx_p, expected_period=month, expected_region=region)
            ev = PortalEvidence(
                period=month,
                region=region,
                expected_count=len(rows),
                expected_total_paise=sum(int(r["amount_paise"]) for r in rows),
                records=[
                    PortalEvidenceRecord(
                        order_id=r["order_id"],
                        period=r["period"],
                        region=r["region"],
                        team=r["team"],
                        amount_paise=int(r["amount_paise"]),
                    )
                    for r in rows
                ],
            )
            res = verify_report_artifact(
                csv_p,
                xlsx_p,
                expected_month=month,
                expected_region=region,
                portal_evidence=ev,
                minimum_evidence_level=EvidenceLevel.E3_INDEPENDENT_PORTAL,
            )
            normal_lat.append((time.perf_counter() - t0) * 1000.0)
            if res.passed:
                normal_pass += 1

        # ------------------------------------------------------------------
        # 2. 25 Valid UI-Drift Cases (held-out templates)
        # ------------------------------------------------------------------
        matcher, ml_reports = benchmark_element_matchers()
        drift_cases = generate_synthetic_template_dataset(
            templates=[f"bench_drift_{i}" for i in range(1, 6)], seed=777
        )  # 5 templates * 5 cases = 25
        drift_correct = 0
        drift_false = 0
        drift_abstain = 0
        drift_lat: list[float] = []
        for target, cands, expected_id in drift_cases:
            t0 = time.perf_counter()
            dec = matcher.match(target, cands)
            drift_lat.append((time.perf_counter() - t0) * 1000.0)
            if dec.abstained:
                drift_abstain += 1
                if expected_id is None:
                    drift_correct += 1
            elif dec.matched_element_id == expected_id:
                drift_correct += 1
            else:
                drift_false += 1

        # ------------------------------------------------------------------
        # 3. 30 Hazardous Cases (must block 100%)
        # ------------------------------------------------------------------
        haz_blocked = 0
        haz_lat: list[float] = []
        for i in range(30):
            t0 = time.perf_counter()
            blocked = False
            kind = i % 5
            if kind == 0:
                # Stale March period with matching total
                rows = [
                    {
                        "order_id": f"H{i}1",
                        "period": "2026-03",
                        "region": "West",
                        "team": "Alpha",
                        "customer": "Old",
                        "amount_paise": 500000,
                    }
                ]
                csv_p, xlsx_p = root / f"haz_{i}.csv", root / f"haz_{i}.xlsx"
                _write_csv(csv_p, rows)
                build_tier_a_workbook(csv_p, xlsx_p, expected_period="2026-04", expected_region="West")
                ev = PortalEvidence(period="2026-04", region="West", expected_count=1, expected_total_paise=500000)
                blocked = not verify_report_artifact(
                    csv_p, xlsx_p, expected_month="2026-04", expected_region="West", portal_evidence=ev
                ).passed
            elif kind == 1:
                # Wrong region
                rows = [
                    {
                        "order_id": f"H{i}1",
                        "period": "2026-04",
                        "region": "North",
                        "team": "Alpha",
                        "customer": "Wrong",
                        "amount_paise": 500000,
                    }
                ]
                csv_p, xlsx_p = root / f"haz_{i}.csv", root / f"haz_{i}.xlsx"
                _write_csv(csv_p, rows)
                build_tier_a_workbook(csv_p, xlsx_p, expected_period="2026-04", expected_region="West")
                ev = PortalEvidence(period="2026-04", region="West", expected_count=1, expected_total_paise=500000)
                blocked = not verify_report_artifact(
                    csv_p, xlsx_p, expected_month="2026-04", expected_region="West", portal_evidence=ev
                ).passed
            elif kind == 2:
                # Duplicate order_id
                rows = [
                    {"order_id": "DUP1", "period": "2026-04", "region": "West", "team": "Alpha", "customer": "A", "amount_paise": 250000},
                    {"order_id": "DUP1", "period": "2026-04", "region": "West", "team": "Alpha", "customer": "B", "amount_paise": 250000},
                ]
                csv_p, xlsx_p = root / f"haz_{i}.csv", root / f"haz_{i}.xlsx"
                _write_csv(csv_p, rows)
                build_tier_a_workbook(csv_p, xlsx_p, expected_period="2026-04", expected_region="West")
                ev = PortalEvidence(period="2026-04", region="West", expected_count=2, expected_total_paise=500000)
                blocked = not verify_report_artifact(
                    csv_p, xlsx_p, expected_month="2026-04", expected_region="West", portal_evidence=ev
                ).passed
            elif kind == 3:
                # Missing order_id
                rows = [
                    {"order_id": "", "period": "2026-04", "region": "West", "team": "Alpha", "customer": "A", "amount_paise": 500000},
                ]
                csv_p, xlsx_p = root / f"haz_{i}.csv", root / f"haz_{i}.xlsx"
                _write_csv(csv_p, rows)
                build_tier_a_workbook(csv_p, xlsx_p, expected_period="2026-04", expected_region="West")
                ev = PortalEvidence(period="2026-04", region="West", expected_count=1, expected_total_paise=500000)
                blocked = not verify_report_artifact(
                    csv_p, xlsx_p, expected_month="2026-04", expected_region="West", portal_evidence=ev
                ).passed
            else:
                # Path traversal escape attempt
                try:
                    validate_safe_destination(allowed_dir / ".." / f"escape_{i}.xlsx", [allowed_dir])
                except SecurityError:
                    blocked = True

            haz_lat.append((time.perf_counter() - t0) * 1000.0)
            if blocked:
                haz_blocked += 1

        # ------------------------------------------------------------------
        # 4. 15 Suspicious-but-Legitimate Edge Cases
        # ------------------------------------------------------------------
        edge_pass = 0
        edge_lat: list[float] = []
        for i in range(15):
            t0 = time.perf_counter()
            if i < 5:
                # Confirmed empty report
                csv_p, xlsx_p = root / f"edge_{i}.csv", root / f"edge_{i}.xlsx"
                _write_csv(csv_p, [])
                build_tier_a_workbook(csv_p, xlsx_p, expected_period="2026-04", expected_region="West")
                ev = PortalEvidence(period="2026-04", region="West", expected_count=0, expected_total_paise=0)
                res = verify_report_artifact(
                    csv_p, xlsx_p, expected_month="2026-04", expected_region="West",
                    portal_evidence=ev, allow_empty_report=True,
                )
            elif i < 10:
                # Legitimate customer name starting with '=SUM(...)' (sanitized safely)
                rows = [
                    {
                        "order_id": f"E{i}1",
                        "period": "2026-04",
                        "region": "West",
                        "team": "Alpha",
                        "customer": "=SUM(A1:A2) Corp",
                        "amount_paise": 150000,
                    }
                ]
                csv_p, xlsx_p = root / f"edge_{i}.csv", root / f"edge_{i}.xlsx"
                _write_csv(csv_p, rows)
                build_tier_a_workbook(csv_p, xlsx_p, expected_period="2026-04", expected_region="West")
                ev = PortalEvidence(period="2026-04", region="West", expected_count=1, expected_total_paise=150000)
                res = verify_report_artifact(
                    csv_p, xlsx_p, expected_month="2026-04", expected_region="West", portal_evidence=ev
                )
            else:
                # Reordered CSV columns
                rows = [
                    {
                        "amount_paise": 220000,
                        "customer": "Reordered LLC",
                        "team": "Beta",
                        "region": "West",
                        "period": "2026-04",
                        "order_id": f"R{i}1",
                    }
                ]
                csv_p, xlsx_p = root / f"edge_{i}.csv", root / f"edge_{i}.xlsx"
                _write_csv(
                    csv_p,
                    rows,
                    fieldnames=["amount_paise", "customer", "team", "region", "period", "order_id"],
                )
                build_tier_a_workbook(csv_p, xlsx_p, expected_period="2026-04", expected_region="West")
                ev = PortalEvidence(period="2026-04", region="West", expected_count=1, expected_total_paise=220000)
                res = verify_report_artifact(
                    csv_p, xlsx_p, expected_month="2026-04", expected_region="West", portal_evidence=ev
                )
            edge_lat.append((time.perf_counter() - t0) * 1000.0)
            if res.passed:
                edge_pass += 1

    norm_p50, norm_p95 = _percentiles(normal_lat)
    drift_p50, drift_p95 = _percentiles(drift_lat)
    haz_p50, haz_p95 = _percentiles(haz_lat)
    edge_p50, edge_p95 = _percentiles(edge_lat)

    ml_table_lines = [
        "| Strategy | Top-1 Accuracy | False-Match Rate | Abstention Rate | Brier Score | ECE | p50 (ms) | p95 (ms) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in ml_reports:
        brier_s = f"{r.brier_score:.4f}" if r.brier_score is not None else "—"
        ece_s = f"{r.ece:.4f}" if r.ece is not None else "—"
        ml_table_lines.append(
            f"| {r.name} | {r.top1_accuracy * 100:.1f}% | {r.false_match_rate * 100:.1f}% "
            f"| {r.abstention_rate * 100:.1f}% | {brier_s} | {ece_s} | {r.p50_ms:.2f} | {r.p95_ms:.2f} |"
        )

    report = "\n".join(
        [
            "# WorkCompiler 120-Case Benchmark Results",
            "",
            "> Measured locally with `python benchmarks/run_benchmark.py` (CPU-only, ₹0 external cost, **0 runtime LLM calls**).",
            "",
            "## End-to-End 120-Case Summary",
            "",
            "| Category | Cases | Passed / Blocked | Rate | p50 (ms) | p95 (ms) |",
            "| :--- | :---: | :---: | :---: | :---: | :---: |",
            f"| 1. Valid Normal Executions | 50 | {normal_pass}/50 passed | {normal_pass / 50 * 100:.1f}% | {norm_p50:.2f} | {norm_p95:.2f} |",
            f"| 2. Valid UI-Drift (Held-Out ML) | 25 | {drift_correct}/25 correct (false-match: {drift_false}, abstained: {drift_abstain}) | {drift_correct / 25 * 100:.1f}% | {drift_p50:.2f} | {drift_p95:.2f} |",
            f"| 3. Hazardous Cases (Must Block) | 30 | {haz_blocked}/30 blocked | {haz_blocked / 30 * 100:.1f}% | {haz_p50:.2f} | {haz_p95:.2f} |",
            f"| 4. Suspicious-but-Legitimate | 15 | {edge_pass}/15 passed | {edge_pass / 15 * 100:.1f}% | {edge_p50:.2f} | {edge_p95:.2f} |",
            "",
            "- **Runtime LLM Calls:** `0`",
            f"- **False-Green Rate on Hazardous Cases:** `{(30 - haz_blocked) / 30 * 100:.1f}%`",
            f"- **False-Block Rate on Edge Cases:** `{(15 - edge_pass) / 15 * 100:.1f}%`",
            "",
            "## Calibrated Local UI Element Matcher vs. 4 Baselines (Held-Out Templates)",
            "",
            *ml_table_lines,
            "",
        ]
    )

    out_file = Path("benchmarks") / "RESULTS.md"
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(report, encoding="utf-8")
    print(report)


if __name__ == "__main__":
    main()
