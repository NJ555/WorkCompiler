"use client";

import { useCallback, useEffect, useState } from "react";
import { BenchmarkModal } from "@/components/BenchmarkModal";
import { CommandPalette } from "@/components/CommandPalette";
import { Dag3DCanvas } from "@/components/Dag3DCanvas";
import { PLAN_SHA256_DISPLAY, WIR_NODES, type WIRNodeDef } from "@/lib/wirData";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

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

export default function WorkbenchPage() {
  const [selectedNode, setSelectedNode] = useState<WIRNodeDef>(WIR_NODES[0]);
  const [running, setRunning] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [token, setToken] = useState("dev-local-token");
  const [receipt, setReceipt] = useState<RunReceipt | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [benchOpen, setBenchOpen] = useState(false);

  const [activeStepIndex, setActiveStepIndex] = useState(-1);
  const [haltedAtIndex, setHaltedAtIndex] = useState<number | null>(null);
  const [isReplaying, setIsReplaying] = useState(false);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
        setBenchOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const replayExecution = useCallback((haltAt: number | null) => {
    setIsReplaying(true);
    setHaltedAtIndex(null);
    setActiveStepIndex(0);
    const stopIdx = haltAt !== null ? haltAt : WIR_NODES.length - 1;
    let current = 0;
    const interval = window.setInterval(() => {
      if (current >= stopIdx) {
        window.clearInterval(interval);
        setActiveStepIndex(stopIdx);
        if (haltAt !== null) {
          setHaltedAtIndex(haltAt);
          setSelectedNode(WIR_NODES[haltAt]);
        }
        setIsReplaying(false);
        return;
      }
      current += 1;
      setActiveStepIndex(current);
      setSelectedNode(WIR_NODES[current]);
    }, 280);
  }, []);

  async function triggerDemo(stale: boolean) {
    setRunning(true);
    setErrorMsg(null);
    setHaltedAtIndex(null);
    setActiveStepIndex(0);
    setStatusNote(
      "Waking Render cloud worker (~40s on cold start) and executing workflow..."
    );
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
        setErrorMsg(
          `HTTP ${resp.status} (${resp.statusText}): ${text || "Empty error body"}`
        );
        setReceipt(null);
        setActiveStepIndex(-1);
      } else {
        const data = (await resp.json()) as RunReceipt;
        setReceipt(data);
        if (data.fault_attribution === "SOURCE_EXPORT_CORRUPT") {
          replayExecution(3); // n04_validate_source_export
        } else if (data.state === "SUCCEEDED") {
          replayExecution(null);
        }
      }
    } catch (err) {
      setActiveStepIndex(-1);
      if (err instanceof DOMException && err.name === "AbortError") {
        setErrorMsg(
          "Request timed out after 90s while waiting for the cloud worker."
        );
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

  function handleDownloadArtifact() {
    if (!receipt?.download_url) return;
    window.open(`${API_BASE}${receipt.download_url}`, "_blank", "noreferrer");
  }

  return (
    <main className="mx-auto max-w-7xl px-5 py-7">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="bg-gradient-to-r from-slate-50 via-sky-200 to-emerald-200 bg-clip-text text-2xl font-bold tracking-tight text-transparent">
            WorkCompiler Workbench
          </h1>
          <p className="text-xs text-slate-400">
            Demonstrate once. Compile into an inspectable 3D WIR DAG. Verify
            every output.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-300 transition hover:border-sky-500/60 hover:text-sky-200"
          >
            <span>Command Palette</span>
            <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
              Ctrl+K
            </kbd>
          </button>
          <button
            type="button"
            onClick={() => setBenchOpen(true)}
            className="rounded-lg border border-violet-700/60 bg-violet-950/50 px-3 py-1.5 font-medium text-violet-200 transition hover:bg-violet-900/50"
          >
            120-Case Benchmarks
          </button>
          <span className="rounded-full border border-emerald-700/60 bg-emerald-950/60 px-3 py-1 text-emerald-300">
            MCP: OFF
          </span>
          <span className="rounded-full border border-sky-700/60 bg-sky-950/60 px-3 py-1 text-sky-300">
            LLM Calls: 0
          </span>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Pane: Workflow Library & Demo Runner */}
        <section className="space-y-4 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5 lg:col-span-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Workflow Runner
          </h2>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="text-sm font-semibold text-slate-100">
              sales-west (v1)
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {PLAN_SHA256_DISPLAY}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">
              API Bearer Token
            </label>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
            />
          </div>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              disabled={running}
              onClick={() => triggerDemo(false)}
              className="rounded-lg bg-gradient-to-r from-sky-500 to-emerald-400 px-4 py-2.5 text-xs font-bold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:brightness-110 disabled:opacity-50"
            >
              {running ? "Running..." : "Run 2026-04 / West (E3 Verified)"}
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => triggerDemo(true)}
              className="rounded-lg border border-amber-500/60 bg-amber-950/40 px-4 py-2.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-900/40 disabled:opacity-50"
            >
              Run ?stale=1 (Test Safety Block)
            </button>
            <a
              href={`${API_BASE}/portal`}
              target="_blank"
              rel="noreferrer"
              className="mt-1 text-center text-[11px] text-sky-400 hover:underline"
            >
              Open Synthetic Sales Portal &rarr;
            </a>
          </div>
        </section>

        {/* Center Pane: Interactive 3D Spatial WIR DAG */}
        <section className="lg:col-span-5">
          <Dag3DCanvas
            nodes={WIR_NODES}
            selectedNodeId={selectedNode.node_id}
            onSelectNode={setSelectedNode}
            activeStepIndex={activeStepIndex}
            haltedAtIndex={haltedAtIndex}
            isReplaying={isReplaying}
            onReplay={() =>
              replayExecution(
                receipt?.fault_attribution === "SOURCE_EXPORT_CORRUPT" ? 3 : null
              )
            }
          />
        </section>

        {/* Right Pane: Node Inspector & Verification Receipt */}
        <section className="space-y-4 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5 lg:col-span-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Node Inspector &amp; Receipt
          </h2>

          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sky-300">
                {selectedNode.shortLabel}
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                {selectedNode.op}
              </span>
            </div>
            <div className="mt-2 space-y-1.5 text-[11px] text-slate-300">
              <div>
                <span className="text-slate-500">ID:</span>{" "}
                <code className="text-slate-200">{selectedNode.node_id}</code>
              </div>
              <div>
                <span className="text-slate-500">Inputs:</span>{" "}
                {selectedNode.inputs.join(", ")}
              </div>
              <div>
                <span className="text-slate-500">Outputs:</span>{" "}
                {selectedNode.outputs.join(", ")}
              </div>
              <div>
                <span className="text-slate-500">Pre:</span>{" "}
                {selectedNode.preconditions.join(", ")}
              </div>
              <div>
                <span className="text-slate-500">Post:</span>{" "}
                {selectedNode.postconditions.join(", ")}
              </div>
              <div>
                <span className="text-slate-500">Grants:</span>{" "}
                {selectedNode.permissions.join(", ")}
              </div>
            </div>
          </div>

          {statusNote && (
            <div className="rounded-lg border border-sky-700/60 bg-sky-950/40 p-3 text-xs text-sky-200">
              {statusNote}
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-700/60 bg-rose-950/40 p-3 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {receipt ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] text-slate-400">
                  {receipt.run_id}
                </span>
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                    receipt.state === "SUCCEEDED"
                      ? "bg-emerald-900/60 text-emerald-300"
                      : "bg-rose-900/60 text-rose-300"
                  }`}
                >
                  {receipt.state}
                </span>
              </div>
              <div className="mt-2 space-y-1 text-[11px] text-slate-300">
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
                  className="mt-3 inline-block rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                >
                  Download Verified .xlsx
                </a>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-[11px] text-slate-500">
              Trigger a workflow run to inspect its E1–E3 verification receipt.
            </div>
          )}

          <button
            type="button"
            onClick={() => setBenchOpen(true)}
            className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-left text-[11px] text-slate-400 transition hover:border-violet-500/50 hover:text-slate-200"
          >
            <div className="font-semibold text-violet-300">
              View 120-Case Benchmark &amp; ML Calibration &rarr;
            </div>
            <div className="mt-0.5">
              50/50 normal · 25/25 drift · 30/30 blocked · 15/15 edge
            </div>
          </button>
        </section>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        nodes={WIR_NODES}
        onRunE3={() => triggerDemo(false)}
        onRunStale={() => triggerDemo(true)}
        onReplay={() =>
          replayExecution(
            receipt?.fault_attribution === "SOURCE_EXPORT_CORRUPT" ? 3 : null
          )
        }
        onSelectNode={setSelectedNode}
        onOpenBenchmarks={() => setBenchOpen(true)}
        onDownloadArtifact={receipt?.download_url ? handleDownloadArtifact : null}
      />

      <BenchmarkModal open={benchOpen} onClose={() => setBenchOpen(false)} />
    </main>
  );
}
