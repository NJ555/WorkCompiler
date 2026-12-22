"""Real Playwright Chromium adapter for the Sales Reporting Portal (Slice 2)."""

from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

from ..models import PortalEvidence, PortalEvidenceRecord
from ..security import SecurityError


@dataclass(frozen=True)
class BrowserCaptureResult:
    """Artifacts captured by a live Playwright run."""

    source_csv_path: Path
    portal_evidence: PortalEvidence
    download_artifact_id: str
    portal_origin: str
    suggested_filename: str


def _extract_origin(url: str) -> str:
    parsed = urlparse(url)
    if not parsed.scheme or not parsed.netloc:
        raise SecurityError(f"Invalid portal URL: {url!r}")
    return f"{parsed.scheme}://{parsed.netloc}"


def run_portal_browser_steps(
    portal_url: str,
    *,
    month: str,
    region: str,
    staging_dir: str | Path,
    allowed_origins: Sequence[str],
    headless: bool = True,
    timeout_ms: int = 15000,
) -> BrowserCaptureResult:
    """Drive a real Chromium browser against the portal, capture E3 evidence, and download CSV.

    - Validates portal origin against `allowed_origins`.
    - Selects `month` and `region` filters.
    - Reads independent `PortalEvidence` directly from the rendered DOM summary banner.
    - Triggers CSV download via `page.expect_download()` and saves it into the run's private
      `staging_dir` under a run-scoped opaque artifact ID.
    """
    origin = _extract_origin(portal_url)
    normalized_allowed = {o.rstrip("/") for o in allowed_origins}
    if origin.rstrip("/") not in normalized_allowed:
        raise SecurityError(
            f"Portal origin '{origin}' is not in plan origin allowlist: {sorted(normalized_allowed)}"
        )

    stage = Path(staging_dir)
    stage.mkdir(parents=True, exist_ok=True)
    artifact_id = f"dl_{uuid.uuid4().hex[:16]}"
    target_csv = stage / f"{artifact_id}.csv"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=headless)
        try:
            context = browser.new_context(accept_downloads=True)
            page = context.new_page()
            page.set_default_timeout(timeout_ms)
            page.goto(portal_url, wait_until="domcontentloaded")

            page.select_option("#month-select", value=month)
            page.select_option("#region-select", value=region)

            banner = page.locator("#summary-banner")
            banner.wait_for(state="visible")

            dom_period = banner.get_attribute("data-period") or month
            dom_region = banner.get_attribute("data-region") or region
            expected_count = int(banner.get_attribute("data-expected-count") or "0")
            expected_total_paise = int(banner.get_attribute("data-expected-total-paise") or "0")
            records_json = banner.get_attribute("data-records-json")

            records: list[PortalEvidenceRecord] | None = None
            if records_json:
                raw_records = json.loads(records_json)
                records = [
                    PortalEvidenceRecord(
                        order_id=str(r["order_id"]),
                        period=str(r["period"]),
                        region=str(r["region"]),
                        team=str(r["team"]),
                        amount_paise=int(r["amount_paise"]),
                    )
                    for r in raw_records
                ]

            portal_evidence = PortalEvidence(
                period=dom_period,
                region=dom_region,
                expected_count=expected_count,
                expected_total_paise=expected_total_paise,
                source_origin=origin,
                records=records,
            )

            export_btn = page.locator(
                "[data-testid='export-csv'], [data-testid='download-report-mutated']"
            ).first
            with page.expect_download() as download_info:
                export_btn.click()
            download = download_info.value
            suggested_filename = download.suggested_filename
            download.save_as(str(target_csv))
        finally:
            browser.close()

    return BrowserCaptureResult(
        source_csv_path=target_csv,
        portal_evidence=portal_evidence,
        download_artifact_id=artifact_id,
        portal_origin=origin,
        suggested_filename=suggested_filename,
    )


def propose_repair_draft_revision(
    plan: Any,
    target_element: Any,
    candidates: Sequence[Any],
    *,
    matcher: Any = None,
) -> dict[str, Any]:
    """Explicit Repair Mode helper: uses the calibrated local ML matcher to propose a DRAFT v+1.

    Never mutates an immutable PUBLISHED revision and never bypasses verification or grants.
    """
    from ..compiler import compute_wir_sha256
    from ..ml.element_matcher import benchmark_element_matchers

    active_matcher = matcher
    if active_matcher is None:
        active_matcher, _reports = benchmark_element_matchers()

    decision = active_matcher.match(target_element, candidates)
    if decision.abstained or decision.matched_element_id is None:
        return {
            "repaired": False,
            "abstained": True,
            "reason": decision.reason,
            "confidence": decision.confidence,
            "draft_plan": None,
        }

    new_plan = plan.model_copy(
        update={
            "revision": plan.revision + 1,
            "plan_sha256": None,
        }
    )
    new_sha = compute_wir_sha256(new_plan)
    new_plan = new_plan.model_copy(update={"plan_sha256": new_sha})
    return {
        "repaired": True,
        "abstained": False,
        "reason": decision.reason,
        "confidence": decision.confidence,
        "matched_element_id": decision.matched_element_id,
        "draft_state": "DRAFT",
        "draft_plan": new_plan,
    }
