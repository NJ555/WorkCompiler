"""Comprehensive Playwright acceptance for WorkCompiler 2.0 (The Verification Studio).

Run after building frontend/ with NEXT_PUBLIC_API_URL=http://127.0.0.1:8041
and serving frontend on http://127.0.0.1:3041.
"""

from __future__ import annotations

import gc
import os
import secrets
import sys
import tempfile
import threading
import time
from pathlib import Path

import httpx
import uvicorn
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
FRONT = "http://127.0.0.1:3041"
API = "http://127.0.0.1:8041"


def main() -> None:
    sys.path.insert(0, str(HERE.parents[1]))
    with tempfile.TemporaryDirectory(prefix="workc_studio_acc_") as tmp:
        secret = secrets.token_urlsafe(24)
        os.environ.update(
            WORKC_DATA_DIR=tmp,
            WORKC_API_TOKEN=secret,
            WORKC_PORTAL_ORIGIN=API,
            ALLOWED_ORIGINS=FRONT,
        )
        from workcompiler.api import create_app

        app = create_app(data_dir=Path(tmp) / "data", api_token=secret, allowed_origins=[FRONT])
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=8041, log_level="error"))
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        for _ in range(100):
            if server.started:
                break
            time.sleep(0.05)
        assert server.started

        try:
            # Verify unauthorized requests return 401
            with httpx.Client(base_url=API, timeout=15.0) as client:
                for ep in ("/v1/workflows", "/v1/runs", "/v1/artifacts/nonexistent"):
                    assert client.get(ep).status_code == 401, f"Expected 401 on {ep}"

            with sync_playwright() as p:
                browser = p.chromium.launch(args=["--enable-unsafe-swiftshader"])
                page = browser.new_page(viewport={"width": 1440, "height": 900})
                errors: list[str] = []
                page.on("pageerror", lambda exc: errors.append(str(exc)))
                page.route(
                    "**/*",
                    lambda r: (
                        r.continue_()
                        if r.request.url.startswith((FRONT + "/", API + "/", "blob:", "data:"))
                        else r.abort()
                    ),
                )

                # 1. Landing page across viewports
                page.goto(FRONT + "/", wait_until="networkidle")
                page.get_by_text("Automate the work.").wait_for()
                page.wait_for_timeout(1200)
                for w, h in [(1920, 1080), (1440, 900), (1366, 768), (390, 844)]:
                    page.set_viewport_size({"width": w, "height": h})
                    page.wait_for_timeout(450)
                    overflow = page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1")
                    assert not overflow, f"Horizontal overflow on / at {w}x{h}"
                    if w == 1440:
                        page.screenshot(path=HERE / "landing-1440.png", full_page=True)
                    elif w == 390:
                        page.screenshot(path=HERE / "landing-390.png", full_page=True)

                # Interactive comparison toggle on /
                page.set_viewport_size({"width": 1440, "height": 900})
                page.get_by_text("Recorded fixture evidence", exact=False).wait_for()
                page.get_by_role("tab", name="Stale-Export Blocked").click()
                page.get_by_text("Publication blocked — stale source export caught").wait_for()
                page.get_by_text("Inspect raw sanitized receipt JSON").click()
                page.get_by_text("ERR_SOURCE_PERIOD_MISMATCH", exact=False).first.wait_for()
                page.get_by_role("tab", name="Verified E3 Run").click()
                page.get_by_text("Verified & atomically published").wait_for()

                # 2. Benchmarks page
                page.get_by_role("link", name="Benchmarks").first.click()
                page.wait_for_url("**/benchmarks")
                page.get_by_text("120-Case Benchmark").wait_for()
                page.screenshot(path=HERE / "benchmarks-1440.png", full_page=True)

                # Back/forward navigation
                page.go_back()
                page.wait_for_url(FRONT + "/")
                page.go_forward()
                page.wait_for_url("**/benchmarks")

                # 3. Workspace overview (unauthenticated) + Authorize
                page.goto(FRONT + "/app", wait_until="networkidle")
                page.wait_for_selector('[data-connection="online"]')
                page.get_by_role("button", name="Authorize", exact=True).click()
                page.locator('input[type="password"]').fill(secret)
                page.get_by_role("button", name="Use in session").click()
                page.wait_for_timeout(600)
                # Ensure token never persisted to web storage or URL
                assert page.evaluate("localStorage.length + sessionStorage.length") == 0
                assert secret not in page.url
                page.screenshot(path=HERE / "app-overview-1440.png", full_page=True)

                # 4. Compiler Studio: preview -> 422 ambiguity block -> confirm -> compile -> publish
                page.get_by_role("link", name="Compiler Studio", exact=True).click()
                page.wait_for_url("**/app/compiler")
                page.get_by_role("button", name="Preview & Infer Parameters").click()
                page.get_by_text("Inferred parameters").wait_for()
                page.get_by_role("button", name="Compile Draft WIR").click()
                page.get_by_text("AMBIGUOUS_PARAMETER", exact=False).first.wait_for()
                # Confirm both parameters
                boxes = page.locator('input[type="checkbox"]')
                for i in range(boxes.count()):
                    boxes.nth(i).check()
                page.get_by_role("button", name="Compile Draft WIR").click()
                page.get_by_text("plan_sha256:", exact=False).first.wait_for()
                page.screenshot(path=HERE / "compiler-1440.png", full_page=True)
                page.get_by_role("button", name="Approve & Publish Revision").click()
                page.get_by_text("PUBLISHED", exact=True).first.wait_for()

                # Confirm approved revision immutability (409)
                with httpx.Client(base_url=API, timeout=15.0) as client:
                    res409 = client.post(
                        "/v1/workflows/compile",
                        headers={"Authorization": f"Bearer {secret}"},
                        json={
                            "workflow_id": "wf_studio_demo",
                            "slug": "studio-demo",
                            "revision": 1,
                            "events": [],
                            "target_dir": "",
                            "confirmed_params": {"month": True, "region": True},
                        },
                    )
                    assert res409.status_code == 409, f"Expected 409, got {res409.status_code}"

                # 5. Workflows catalog & detail + DAG (SPA navigation preserves in-memory token)
                page.get_by_role("link", name="Workflows", exact=True).click()
                page.wait_for_url("**/app/workflows")
                page.get_by_text("wf_sales_west").first.wait_for()
                page.locator('a[href^="/app/workflows/wf_sales_west"]').first.click()
                page.wait_for_url("**/app/workflows/wf_sales_west*")
                page.wait_for_selector("svg[aria-label='WIR Contract Dependency Graph']")
                page.screenshot(path=HERE / "workflow-1440.png", full_page=True)

                # Trigger real normal E3 run
                page.get_by_role("button", name="Run E3 Workflow").click()
                page.get_by_role("link", name="Open verification report").first.wait_for(timeout=60000)
                page.get_by_role("link", name="Open verification report").first.click()
                page.wait_for_url("**/app/runs/run_*")
                page.get_by_text("Verified & Published").wait_for()
                # Download & SHA-256 verify inside browser
                with page.expect_download() as dl_info:
                    page.get_by_role("button", name="Download & Verify XLSX").click()
                _ = dl_info.value
                page.get_by_text("SHA-256 Match").wait_for(timeout=15000)
                page.screenshot(path=HERE / "run-verified-1440.png", full_page=True)

                # Trigger stale-export safety demo (SPA nav preserves in-memory token)
                page.get_by_role("link", name="Workflows", exact=True).click()
                page.wait_for_url("**/app/workflows")
                page.locator('a[href^="/app/workflows/wf_sales_west"]').first.click()
                page.wait_for_url("**/app/workflows/wf_sales_west*")
                page.get_by_role("button", name="Test Stale Export").click()
                page.get_by_role("link", name="Open verification report").first.wait_for(timeout=60000)
                page.get_by_role("link", name="Open verification report").first.click()
                page.wait_for_url("**/app/runs/run_*")
                page.get_by_text("Publication Blocked — Source Export Rejected").wait_for()
                assert page.get_by_role("button", name="Download & Verify XLSX").count() == 0
                page.screenshot(path=HERE / "run-stale-1440.png", full_page=True)

                # Runs index (SPA nav preserves in-memory token)
                page.get_by_role("link", name="Runs & Evidence", exact=True).click()
                page.wait_for_url("**/app/runs")
                page.get_by_text("Coordinator-Backed Run History").wait_for()

                # Reduced motion + no 3D check on / + mobile nav + invalid credentials
                page.emulate_media(reduced_motion="reduce")
                page.goto(FRONT + "/", wait_until="networkidle")
                page.get_by_text("01 · Recorded Trace").wait_for()

                # Invalid credentials check on /app
                page.goto(FRONT + "/app", wait_until="networkidle")
                page.get_by_role("button", name="Authorize", exact=True).click()
                page.locator('input[type="password"]').fill("wrong-token")
                page.get_by_role("button", name="Use in session").click()
                page.get_by_text("HTTP 401", exact=False).wait_for()

                # Mobile navigation drawer check
                page.set_viewport_size({"width": 390, "height": 844})
                page.get_by_role("button", name="Open navigation").click()
                page.get_by_role("link", name="Compiler Studio", exact=True).wait_for()
                page.get_by_role("button", name="Close navigation").click()

                # Public sanitized demo inspection works without token
                page.goto(FRONT + "/app/runs", wait_until="networkidle")
                page.get_by_text("Sanitized Reference Fixtures").wait_for()
                page.locator('a[href^="/app/runs/run_"]').first.click()
                page.wait_for_url("**/app/runs/run_*")
                page.get_by_text("Sanitized sample").wait_for()

                # Ensure secret never leaks in rendered HTML
                assert secret not in page.content()
                assert not errors, f"Page errors: {errors}"
                browser.close()
                print("ALL WORKCOMPILER 2.0 PLAYWRIGHT ACCEPTANCE CHECKS PASSED")
        finally:
            server.should_exit = True
            thread.join(timeout=5)
            del app
            gc.collect()


if __name__ == "__main__":
    main()
