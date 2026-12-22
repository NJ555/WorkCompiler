"use client";

import { useState } from "react";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

interface WIRNodeView {
  node_id: string;
  op: string;
  preconditions: string[];
  postconditions: string[];
  permissions: string[];
}

interface RunReceipt {
  run_id: string;
  state: string;
  evidence_level?: string;
  fault_attribution?: string;
  error_code?: string;
  message?: string;
  formula_state?: string;
  row_count?: number;
  total_paise?: number;
  sha256?: string;
  download_url?: string;
}

const WIR_NODES: WIRNodeView[] = [
  {
    node_id: "n01_apply_filters",
    op: "browser.apply_filters",
    preconditions: ["origin_in_grants", "session_authenticated"],
    postconditions: ["view_filters_match_inputs"],
    permissions: ["origin:portal"],
  },
  {
    node_id: "n02_capture_evidence",
    op: "browser.capture_portal_evidence",
    preconditions: ["view_filters_match_inputs"],
    postconditions: ["portal_evidence_has_count_and_total"],
    permissions: ["origin:portal"],
  },
  {
    node_id: "n03_export_and_stage_csv",
    op: "browser.download_and_stage",
    preconditions: ["download_id_tracked"],
    postconditions: ["staged_file_exists_non_empty"],
    permissions: ["origin:portal", "fs_write:${RUN_STAGING}"],
  },
  {
    node_id: "n04_validate_source_export",
    op: "verify.validate_source_artifact",
    preconditions: ["staged_file_exists_non_empty"],
    postconditions: ["source_integrity_verified"],
    permissions: ["fs_read:${RUN_STAGING}"],
  },
  {
    node_id: "n05_transform_excel_tier_a",
    op: "excel.tier_a.aggregate_and_build",
    preconditions: ["source_integrity_verified"],
    postconditions: ["staged_workbook_written"],
    permissions: ["fs_read:${RUN_STAGING}", "fs_write:${RUN_STAGING}"],
  },
  {
    node_id: "n06_independent_verify_output",
    op: "verify.reconcile_workbook",
    preconditions: ["staged_workbook_written"],
    postconditions: ["all_invariants_passed"],
    permissions: ["fs_read:${RUN_STAGING}"],
  },
  {
    node_id: "n07_atomic_publish",
    op: "publish.atomic_no_overwrite",
    preconditions: ["all_invariants_passed", "valid_worker_fence"],
    postconditions: ["target_committed_no_overwrite"],
    permissions: ["fs_write:output_dir"],
  },
];

export default function WorkbenchPage() {
  const [selectedNode, setSelectedNode] = useState<WIRNodeView>(WIR_NODES[0]);
  const [running, setRunning] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [token, setToken] = useState("dev-local-token");
  const [receipt, setReceipt] = useState<RunReceipt | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function triggerDemo(stale: boolean) {
    setRunning(true);
    setErrorMsg(null);
    setStatusNote("Waking Render cloud worker (~40s on cold start) and executing workflow...");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const portalUrl = stale
        ? `${API_BASE}/portal?stale=1`
        : `${API_BASE}/portal`;
      const resp = await fetch(
        `${API_BASE}/v1/workflows/wf_sales_west/versions/1/runs`,
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": `ui-${stale ? "stale" : "e3"}-${Date.now()}`,
          },
          body: JSON.stringify({
            month: "2026-04",
            region: "West",
            portal_url: portalUrl,
          }),
        }
      );
      if (!resp.ok) {
        const text = await resp.text();
        setErrorMsg(`HTTP ${resp.status} (${resp.statusText}): ${text || "Empty error body"}`);
        setReceipt(null);
      } else {
        const data = (await resp.json()) as RunReceipt;
        setReceipt(data);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setErrorMsg("Request timed out after 90s while waiting for the cloud worker.");
      } else {
        const detail = err instanceof Error ? err.message : String(err);
        setErrorMsg(
          `Network/CORS error calling ${API_BASE}: ${detail}. Verify the backend is awake (/health) and CORS allows this origin.`
        );
      }
    } finally {
      clearTimeout(timer);
      setStatusNote(null);
      setRunning(false);
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-6 py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50">
            WorkCompiler Workbench
          </h1>
          <p className="text-sm text-slate-400">
            Demonstrate once. Compile into an inspectable WIR DAG. Verify every
            output.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded-full border border-emerald-700/60 bg-emerald-950/60 px-3 py-1 text-emerald-300">
            MCP: OFF (default)
          </span>
          <span className="rounded-full border border-sky-700/60 bg-sky-950/60 px-3 py-1 text-sky-300">
            Runtime LLM Calls: 0
          </span>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Pane 1: Workflow Library & Demo Runner */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">
            1. Workflow Library &amp; Demo Runner
          </h2>
          <div className="mb-4 rounded-lg border border-slate-800 bg-slate-950 p-3">
            <div className="font-semibold text-slate-100">
              sales-west (wf_sales_west v1)
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Monthly Sales by Region &middot; wir.v3.1 &middot; Atomic
              No-Overwrite
            </div>
          </div>

          <label className="mb-1 block text-xs text-slate-400">
            API Bearer Token
          </label>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="mb-4 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />

          <div className="flex flex-col gap-2.5">
            <button
              disabled={running}
              onClick={() => triggerDemo(false)}
              className="rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              {running ? "Running..." : "Run 2026-04 / West (E3 Verified)"}
            </button>
            <button
              disabled={running}
              onClick={() => triggerDemo(true)}
              className="rounded-lg border border-amber-500/60 bg-amber-950/40 px-4 py-2.5 text-sm font-semibold text-amber-300 hover:bg-amber-900/40 disabled:opacity-50"
            >
              Run ?stale=1 (Test Safety Block)
            </button>
            <a
              href={`${API_BASE}/portal`}
              target="_blank"
              rel="noreferrer"
              className="mt-1 text-center text-xs text-sky-400 hover:underline"
            >
              Open Synthetic Sales Portal &rarr;
            </a>
          </div>
        </section>

        {/* Pane 2: Interactive WIR DAG & Step Inspector */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">
            2. Interactive WIR DAG (7 Nodes)
          </h2>
          <div className="space-y-2">
            {WIR_NODES.map((node, idx) => {
              const active = selectedNode.node_id === node.node_id;
              return (
                <button
                  key={node.node_id}
                  onClick={() => setSelectedNode(node)}
                  className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition ${
                    active
                      ? "border-sky-500 bg-sky-950/50 text-sky-200"
                      : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <span>
                    <strong className="mr-2 text-slate-500">0{idx + 1}</strong>
                    {node.node_id}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {node.op}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
            <div className="font-semibold text-sky-300">
              {selectedNode.node_id}
            </div>
            <div className="mt-1 text-slate-400">
              Pre: {selectedNode.preconditions.join(", ")}
            </div>
            <div className="mt-1 text-slate-400">
              Post: {selectedNode.postconditions.join(", ")}
            </div>
            <div className="mt-1 text-slate-400">
              Grants: {selectedNode.permissions.join(", ")}
            </div>
          </div>
        </section>

        {/* Pane 3: Verification Receipt & Benchmark Viewer */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">
            3. Verification Receipt &amp; Benchmarks
          </h2>

          {statusNote && (
            <div className="mb-3 rounded-lg border border-sky-700/60 bg-sky-950/40 p-3 text-xs text-sky-200">
              {statusNote}
            </div>
          )}

          {errorMsg && (
            <div className="mb-3 rounded-lg border border-rose-700/60 bg-rose-950/40 p-3 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {receipt ? (
            <div className="mb-4 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono text-slate-400">
                  {receipt.run_id}
                </span>
                <span
                  className={`rounded px-2 py-0.5 font-semibold ${
                    receipt.state === "SUCCEEDED"
                      ? "bg-emerald-900/60 text-emerald-300"
                      : "bg-rose-900/60 text-rose-300"
                  }`}
                >
                  {receipt.state}
                </span>
              </div>
              <div className="mt-2 space-y-1 text-slate-300">
                <div>Evidence: {receipt.evidence_level || "N/A"}</div>
                {receipt.fault_attribution && (
                  <div className="text-amber-300">
                    Fault: {receipt.fault_attribution} ({receipt.error_code})
                  </div>
                )}
                {receipt.row_count !== undefined && (
                  <div>
                    Rows: {receipt.row_count} | Total Paise:{" "}
                    {receipt.total_paise}
                  </div>
                )}
                {receipt.formula_state && (
                  <div>Formula State: {receipt.formula_state}</div>
                )}
              </div>
              {receipt.download_url && (
                <a
                  href={`${API_BASE}${receipt.download_url}`}
                  className="mt-3 inline-block rounded bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  Download Verified .xlsx
                </a>
              )}
            </div>
          ) : (
            <div className="mb-4 rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
              Trigger a workflow run to inspect its E1–E3 verification receipt.
            </div>
          )}

          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
            <div className="mb-2 font-semibold text-slate-200">
              Benchmark Suite Targets &amp; Results
            </div>
            <p className="text-slate-400">
              120-case reproducible benchmark (50 valid normal, 25 UI-drift, 30
              hazardous, 15 suspicious-but-legitimate) recorded in{" "}
              <code className="text-sky-300">benchmarks/RESULTS.md</code>.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
