"""WorkCompiler CLI entry point (`workc`)."""

from __future__ import annotations

import argparse
import socket
import tempfile
import threading
import time
from pathlib import Path

import uvicorn

from .api import create_app
from .compiler import compile_reporting_workflow
from .models import EvidenceLevel, Locator, RecordingEvent


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _cmd_serve(args: argparse.Namespace) -> None:
    uvicorn.run(
        "workcompiler.api:app",
        host=args.host,
        port=args.port,
        reload=False,
    )


def _cmd_demo_e2e(args: argparse.Namespace) -> None:
    month = args.month
    region = args.region
    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"

    with tempfile.TemporaryDirectory(prefix="workc_demo_") as tmp:
        tmp_path = Path(tmp)
        app = create_app(data_dir=tmp_path / "data")
        config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
        server = uvicorn.Server(config)
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        for _ in range(50):
            if server.started:
                break
            time.sleep(0.1)

        try:
            events = [
                RecordingEvent(
                    session_id="demo",
                    seq=1,
                    source="chrome_mv3",
                    origin=base_url,
                    kind="DOM_SELECT",
                    locator=Locator(primary_css="#month-select", label_text="Month"),
                    payload={"value": month},
                ),
                RecordingEvent(
                    session_id="demo",
                    seq=2,
                    source="chrome_mv3",
                    origin=base_url,
                    kind="DOM_SELECT",
                    locator=Locator(primary_css="#region-select", label_text="Region"),
                    payload={"value": region},
                ),
            ]
            out_dir = Path(args.output_dir) if args.output_dir else tmp_path / "data" / "published"
            out_dir.mkdir(parents=True, exist_ok=True)
            plan = compile_reporting_workflow(
                events,
                workflow_id="wf_demo_sales",
                slug="demo-sales",
                revision=1,
                target_dir=str(out_dir),
                portal_origin=base_url,
                confirmed_params={"month": True, "region": True},
                minimum_evidence_level=EvidenceLevel.E3_INDEPENDENT_PORTAL,
            )
            coord = app.state.coordinator
            coord.save_draft_revision(plan)
            coord.publish_revision(plan.workflow_id, plan.revision)
            run_id = coord.submit_run(
                caller_id="demo-user",
                workflow_id=plan.workflow_id,
                revision=plan.revision,
                payload={"month": month, "region": region},
            )
            receipt = coord.execute_run(
                run_id,
                staging_dir=tmp_path / "data" / "staging",
                output_dir=out_dir,
                month=month,
                region=region,
                portal_url=f"{base_url}/portal",
                headless=not args.headed,
            )
            print(f"WorkCompiler demo-e2e result: {receipt}")
        finally:
            server.should_exit = True
            thread.join(timeout=5)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="workc", description="WorkCompiler CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    serve_p = sub.add_parser("serve", help="Run the FastAPI control plane + /portal")
    serve_p.add_argument("--host", default="127.0.0.1")
    serve_p.add_argument("--port", type=int, default=8000)
    serve_p.set_defaults(func=_cmd_serve)

    demo_p = sub.add_parser(
        "demo-e2e",
        help="Run a live Playwright browser -> CSV -> Excel -> E3 verify -> atomic publish cycle",
    )
    demo_p.add_argument("--month", default="2026-04")
    demo_p.add_argument("--region", default="West")
    demo_p.add_argument("--output-dir", default=None)
    demo_p.add_argument("--headed", action="store_true")
    demo_p.set_defaults(func=_cmd_demo_e2e)

    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
