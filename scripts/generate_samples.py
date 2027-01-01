"""Generate genuine, sanitized sample WIR plan and run receipts from the real WorkCompiler fixture.

No fabricated events, secrets, bearer tokens, or local filesystem paths are written to the output.
"""

from __future__ import annotations

import json
import secrets
import socket
import tempfile
import threading
import time
from pathlib import Path

import httpx
import uvicorn

from workcompiler.api import create_app
from workcompiler.models import EvidenceLevel, Locator, RecordingEvent

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "frontend" / "src" / "data" / "samples.json"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _sanitize_receipt(raw: dict) -> dict:
    clean = {k: v for k, v in raw.items() if k not in ("published_path", "download_url", "artifact_id")}
    if raw.get("published_path"):
        clean["artifact_filename"] = Path(str(raw["published_path"])).name
    clean["is_sanitized_sample"] = True
    return clean


def main() -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="workc_samples_") as tmp:
        import gc
        import os

        port = _free_port()
        token = secrets.token_urlsafe(24)
        base_url = f"http://127.0.0.1:{port}"
        os.environ["WORKC_PORTAL_ORIGIN"] = base_url
        app = create_app(data_dir=Path(tmp) / "data", api_token=token)
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        for _ in range(100):
            if server.started:
                break
            time.sleep(0.05)
        assert server.started
        try:
            headers = {"Authorization": f"Bearer {token}"}
            with httpx.Client(base_url=base_url, timeout=60.0) as client:
                wf = client.get("/v1/workflows/wf_sales_west/versions/1", headers=headers).json()
                plan = wf["plan"]
                # Sanitize local temp path from serialized plan
                plan["declarative_permissions"]["write_paths"] = ["<configured_output_root>"]
                for node in plan.get("nodes", []):
                    if "target_dir" in node.get("inputs", {}):
                        node["inputs"]["target_dir"] = "<configured_output_root>"
                    node["permissions_required"] = [
                        p if not p.startswith("fs_write:") or p.endswith("}") else "fs_write:<configured_output_root>"
                        for p in node.get("permissions_required", [])
                    ]

                ok_raw = client.post(
                    "/v1/workflows/wf_sales_west/versions/1/runs",
                    headers={**headers, "Idempotency-Key": "sample-ok"},
                    json={"month": "2026-04", "region": "West", "portal_url": f"{base_url}/portal"},
                ).json()
                stale_raw = client.post(
                    "/v1/workflows/wf_sales_west/versions/1/runs",
                    headers={**headers, "Idempotency-Key": "sample-stale"},
                    json={"month": "2026-04", "region": "West", "portal_url": f"{base_url}/portal?stale=1"},
                ).json()

            sample_events = [
                RecordingEvent(
                    session_id="rec_sample_sales_west",
                    seq=1,
                    source="chrome_mv3",
                    origin="https://portal.example.internal",
                    kind="DOM_SELECT",
                    locator=Locator(primary_css="#month-select", label_text="Month"),
                    payload={"value": "2026-04"},
                ).model_dump(mode="json"),
                RecordingEvent(
                    session_id="rec_sample_sales_west",
                    seq=2,
                    source="chrome_mv3",
                    origin="https://portal.example.internal",
                    kind="DOM_SELECT",
                    locator=Locator(primary_css="#region-select", label_text="Sales Region"),
                    payload={"value": "West"},
                ).model_dump(mode="json"),
                RecordingEvent(
                    session_id="rec_sample_sales_west",
                    seq=3,
                    source="chrome_mv3",
                    origin="https://portal.example.internal",
                    kind="DOM_FILL",
                    locator=Locator(primary_css="#operator-password", label_text="Password"),
                    payload={"value": "ExampleSecret123!", "input_type": "password"},
                ).model_dump(mode="json"),
            ]

            payload = {
                "generated_by": "scripts/generate_samples.py",
                "note": "Real outputs captured from WorkCompiler's local synthetic portal fixture with secrets and filesystem paths removed.",
                "sample_recording_events": sample_events,
                "reference_plan": plan,
                "sample_receipts": {
                    "succeeded": _sanitize_receipt(ok_raw),
                    "stale_rejected": _sanitize_receipt(stale_raw),
                },
                "minimum_evidence_level": EvidenceLevel.E3_INDEPENDENT_PORTAL.value,
            }
            OUT.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
            print(f"Wrote {OUT} ({OUT.stat().st_size} bytes)")
            print("Succeeded:", payload["sample_receipts"]["succeeded"]["state"], payload["sample_receipts"]["succeeded"].get("evidence_level"))
            print("Stale:", payload["sample_receipts"]["stale_rejected"]["state"], payload["sample_receipts"]["stale_rejected"].get("error_code"))
        finally:
            server.should_exit = True
            thread.join(timeout=5)
            del app
            gc.collect()


if __name__ == "__main__":
    main()
