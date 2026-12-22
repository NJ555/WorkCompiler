"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronRight,
  Download,
  ExternalLink,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { BenchmarkModal } from "@/components/BenchmarkModal";
import { CommandPalette } from "@/components/CommandPalette";
import { ExecutionTimeline } from "@/components/ExecutionTimeline";
import { SpatialDag3D } from "@/components/SpatialDag3D";
import {
  WIR_EDGES,
  WIR_NODES,
  WORKFLOW_META,
  type NodeExecutionStatus,
  type TimelineEvent,
  type WIRNodeDef,
} from "@/lib/wirData";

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

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

export default function WorkbenchPage() {
  const [selectedNode, setSelectedNode] = useState<WIRNodeDef>(WIR_NODES[0]);
  const [month, setMonth] = useState("2026-04");
  const [region, setRegion] = useState("West");
  const [token, setToken] = useState("dev-local-token");

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [timelineOpen, setTimelineOpen] = useState(true);
  const [showRawJson, setShowRawJson] = useState(false);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [benchOpen, setBenchOpen] = useState(false);

  const [engineStatus, setEngineStatus] = useState<"checking" | "online" | "offline">("checking");
  const [running, setRunning] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [runOriginMode, setRunOriginMode] = useState<"idle" | "live" | "replay">("idle");
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<RunReceipt | null>(null);
  const [nodeStatuses, setNodeStatuses] = useState<Record<string, NodeExecutionStatus>>({});
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);

  // Live /health engine connection probe
  useEffect(() => {
    let active = true;
    fetch(`${API_BASE}/health`)
      .then((r) => {
        if (!active) return;
        setEngineStatus(r.ok ? "online" : "offline");
      })
      .catch(() => {
        if (!active) return;
        setEngineStatus("offline");
      });
    return () => {
      active = false;
    };
  }, []);

  // Global keyboard shortcuts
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

  const pushEvent = useCallback(
    (
      node_id: string,
      status: TimelineEvent["status"],
      message: string,
      durationMs?: number
    ) => {
      setTimeline((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowTimeLabel(),
          node_id,
          status,
          message,
          durationMs,
        },
        ...prev,
      ]);
    },
    []
  );

  const animateOutcome = useCallback(
    (haltAtIdx: number | null, mode: "live" | "replay") => {
      setRunOriginMode(mode);
      setIsReplaying(true);
      const stopIdx = haltAtIdx !== null ? haltAtIdx : WIR_NODES.length - 1;
      const initial: Record<string, NodeExecutionStatus> = {};
      WIR_NODES.forEach((n, i) => {
        initial[n.node_id] = i === 0 ? "active" : "idle";
      });
      setNodeStatuses(initial);

      let idx = 0;
      const timer = window.setInterval(() => {
        const currentNode = WIR_NODES[idx];
        if (idx >= stopIdx) {
          window.clearInterval(timer);
          setNodeStatuses((prev) => {
            const next = { ...prev };
            if (haltAtIdx !== null) {
              next[currentNode.node_id] = "failed";
              for (let j = idx + 1; j < WIR_NODES.length; j += 1) {
                next[WIR_NODES[j].node_id] = "blocked";
              }
            } else {
              next[currentNode.node_id] = "verified";
            }
            return next;
          });
          setSelectedNode(currentNode);
          setIsReplaying(false);
          return;
        }

        const nextNode = WIR_NODES[idx + 1];
        setNodeStatuses((prev) => ({
          ...prev,
          [currentNode.node_id]: "verified",
          [nextNode.node_id]: "active",
        }));
        setSelectedNode(nextNode);
        idx += 1;
      }, 240);
    },
    []
  );

  async function triggerRun(stale: boolean) {
    setRunning(true);
    setErrorMsg(null);
    setReceipt(null);
    setRunOriginMode("live");
    setNodeStatuses({ n01_apply_filters: "active" });
    setStatusNote("Connecting to engine and executing workflow...");
    pushEvent(
      "n01_apply_filters",
      "active",
      stale
        ? `Started safety demo run (${month} / ${region}, ?stale=1)`
        : `Started live run (${month} / ${region})`
    );

    const startedAt = performance.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90000);

    try {
      const portalUrl = stale ? `${API_BASE}/portal?stale=1` : `${API_BASE}/portal`;
      const resp = await fetch(
        `${API_BASE}/v1/workflows/${WORKFLOW_META.workflow_id}/versions/${WORKFLOW_META.revision}/runs`,
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": `wb-${stale ? "stale" : "e3"}-${Date.now()}`,
          },
          body: JSON.stringify({ month, region, portal_url: portalUrl }),
        }
      );

      const elapsed = Math.round(performance.now() - startedAt);
      if (!resp.ok) {
        const body = await resp.text();
        setErrorMsg(`HTTP ${resp.status} (${resp.statusText}): ${body || "Empty response"}`);
        setNodeStatuses({});
        pushEvent("coordinator", "failed", `HTTP ${resp.status} from backend`, elapsed);
        return;
      }

      const data = (await resp.json()) as RunReceipt;
      setReceipt(data);
      setEngineStatus("online");

      if (data.fault_attribution === "SOURCE_EXPORT_CORRUPT") {
        animateOutcome(3, "live");
        pushEvent(
          "n04_validate_source_export",
          "failed",
          `Publication blocked: ${data.fault_attribution} (${data.error_code})`,
          elapsed
        );
      } else if (data.state === "SUCCEEDED") {
        animateOutcome(null, "live");
        pushEvent(
          "n07_atomic_publish",
          "verified",
          `Verified ${data.row_count} rows (${data.evidence_level}) and published atomically`,
          elapsed
        );
      } else {
        pushEvent("coordinator", "info", `Run finished with state: ${data.state}`, elapsed);
      }
    } catch (err) {
      const elapsed = Math.round(performance.now() - startedAt);
      setNodeStatuses({});
      if (err instanceof DOMException && err.name === "AbortError") {
        setErrorMsg("Request timed out after 90s waiting for the cloud worker.");
        pushEvent("coordinator", "failed", "Request timed out (90s)", elapsed);
      } else {
        const detail = err instanceof Error ? err.message : String(err);
        setErrorMsg(`Network/CORS error calling ${API_BASE}: ${detail}`);
        pushEvent("coordinator", "failed", `Connection error: ${detail}`, elapsed);
      }
    } finally {
      clearTimeout(timeout);
      setStatusNote(null);
      setRunning(false);
    }
  }

  function handleDownloadArtifact() {
    if (!receipt?.download_url) return;
    window.open(`${API_BASE}${receipt.download_url}`, "_blank", "noreferrer");
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#07090F] text-[#F1F5F9]">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-800/80 bg-[#0D111B]/95 px-4 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#7C9CFF]/40 bg-[#7C9CFF]/15 font-mono text-xs font-bold text-[#7C9CFF]">
            W
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-semibold tracking-tight text-[#F1F5F9]">
              WorkCompiler
            </span>
            <span className="hidden font-mono text-[10px] text-[#94A3B8] sm:inline">
              {WORKFLOW_META.slug} · v{WORKFLOW_META.revision}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#131925] px-3 py-1.5 text-xs text-[#94A3B8] transition hover:border-slate-600 hover:text-[#F1F5F9]"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Command</span>
            <kbd className="rounded bg-[#07090F] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
              Ctrl K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => setBenchOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#131925] px-3 py-1.5 text-xs text-[#94A3B8] transition hover:border-slate-600 hover:text-[#F1F5F9]"
          >
            <Activity className="h-3.5 w-3.5 text-[#64E8D5]" />
            <span className="hidden sm:inline">Benchmarks</span>
          </button>

          <div
            className="flex items-center gap-1.5 rounded-full border border-slate-800 bg-[#131925] px-2.5 py-1 font-mono text-[10px] text-[#94A3B8]"
            title={`Engine endpoint: ${API_BASE}`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                engineStatus === "online"
                  ? "bg-[#34D399]"
                  : engineStatus === "offline"
                  ? "bg-[#FB7185]"
                  : "bg-[#FBBF24] animate-pulse"
              }`}
            />
            <span className="hidden md:inline">
              {engineStatus === "online"
                ? "Engine Ready"
                : engineStatus === "offline"
                ? "Engine Offline"
                : "Connecting"}
            </span>
          </div>
        </div>
      </header>

      {/* Main 3-Pane Workspace */}
      <div className="flex flex-1 flex-col gap-3 p-3">
        <div className="flex flex-1 flex-col gap-3 lg:flex-row">
          {/* Left Panel — Workflow Controls */}
          {leftOpen ? (
            <aside className="flex w-full shrink-0 flex-col gap-4 rounded-2xl border border-slate-800/80 bg-[#0D111B] p-4 lg:w-72">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Workflow Controls
                </h2>
                <button
                  type="button"
                  onClick={() => setLeftOpen(false)}
                  className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-[#F1F5F9]"
                  title="Collapse panel"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="rounded-xl border border-slate-800 bg-[#131925] p-3">
                <div className="text-xs font-semibold text-[#F1F5F9]">
                  Monthly Sales by Region
                </div>
                <div className="mt-1 font-mono text-[10px] text-[#94A3B8]">
                  {WORKFLOW_META.workflow_id} · {WORKFLOW_META.schema_version}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] text-[#94A3B8]">Period</label>
                  <select
                    value={month}
                    onChange={(e) => setMonth(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-[#131925] px-2.5 py-2 font-mono text-xs text-[#F1F5F9] outline-none focus:border-[#7C9CFF]"
                  >
                    <option value="2026-03">2026-03</option>
                    <option value="2026-04">2026-04</option>
                    <option value="2026-05">2026-05</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#94A3B8]">Region</label>
                  <select
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-[#131925] px-2.5 py-2 text-xs text-[#F1F5F9] outline-none focus:border-[#7C9CFF]"
                  >
                    <option value="North">North</option>
                    <option value="West">West</option>
                    <option value="South">South</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#94A3B8]">
                  Bearer Token
                </label>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-[#131925] px-3 py-2 font-mono text-xs text-[#F1F5F9] outline-none focus:border-[#7C9CFF]"
                />
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  disabled={running}
                  onClick={() => triggerRun(false)}
                  className="flex items-center justify-center gap-2 rounded-lg bg-[#7C9CFF] px-4 py-2.5 text-xs font-semibold text-[#07090F] transition hover:brightness-110 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {running ? "Executing..." : "Run Workflow"}
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => triggerRun(true)}
                  className="flex items-center justify-center gap-2 rounded-lg border border-[#FB7185]/40 bg-[#FB7185]/10 px-4 py-2 text-xs font-medium text-[#FB7185] transition hover:bg-[#FB7185]/15 disabled:opacity-50"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Run Safety Demo (?stale=1)
                </button>
              </div>

              <div className="mt-auto border-t border-slate-800/80 pt-3">
                <a
                  href={`${API_BASE}/portal`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[11px] text-[#94A3B8] transition hover:bg-slate-800/40 hover:text-[#F1F5F9]"
                >
                  <span>Synthetic Sales Portal</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
                <div className="mt-1 flex items-center justify-between px-2 font-mono text-[10px] text-slate-500">
                  <span>MCP: OFF</span>
                  <span>LLM Calls: 0</span>
                </div>
              </div>
            </aside>
          ) : (
            <button
              type="button"
              onClick={() => setLeftOpen(true)}
              className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-[#0D111B] text-[#94A3B8] hover:text-[#F1F5F9] lg:flex"
              title="Expand Workflow Controls"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}

          {/* Center — Spatial 3D Workflow Canvas */}
          <main className="min-w-0 flex-1">
            <SpatialDag3D
              nodes={WIR_NODES}
              edges={WIR_EDGES}
              selectedNodeId={selectedNode.node_id}
              onSelectNode={setSelectedNode}
              nodeStatuses={nodeStatuses}
              runOriginMode={runOriginMode}
              isReplaying={isReplaying}
              onReplay={() =>
                animateOutcome(
                  receipt?.fault_attribution === "SOURCE_EXPORT_CORRUPT" ? 3 : null,
                  "replay"
                )
              }
            />
          </main>

          {/* Right Panel — Contextual Inspector & Verification Receipt */}
          {rightOpen ? (
            <aside className="flex w-full shrink-0 flex-col gap-4 rounded-2xl border border-slate-800/80 bg-[#0D111B] p-4 lg:w-80">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Inspector &amp; Receipt
                </h2>
                <button
                  type="button"
                  onClick={() => setRightOpen(false)}
                  className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-[#F1F5F9]"
                  title="Collapse panel"
                >
                  <PanelRightClose className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Verification Receipt */}
              {statusNote && (
                <div className="rounded-xl border border-[#7C9CFF]/30 bg-[#7C9CFF]/10 p-3 text-xs text-[#7C9CFF]">
                  {statusNote}
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-[#FB7185]/40 bg-[#FB7185]/10 p-3 text-xs text-[#FB7185]">
                  {errorMsg}
                </div>
              )}

              {receipt ? (
                <div
                  className={`rounded-xl border p-3.5 text-xs ${
                    receipt.state === "SUCCEEDED"
                      ? "border-[#34D399]/40 bg-[#34D399]/5"
                      : "border-[#FB7185]/40 bg-[#FB7185]/5"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-semibold text-[#F1F5F9]">
                      {receipt.state === "SUCCEEDED" ? (
                        <CheckCircle2 className="h-4 w-4 text-[#34D399]" />
                      ) : (
                        <XCircle className="h-4 w-4 text-[#FB7185]" />
                      )}
                      {receipt.state === "SUCCEEDED" ? "Published" : "Blocked"}
                    </span>
                    <span className="font-mono text-[10px] text-[#94A3B8]">
                      {receipt.evidence_level || "—"}
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1 font-mono text-[10px] text-[#94A3B8]">
                    <div>run_id: {receipt.run_id}</div>
                    {receipt.fault_attribution && (
                      <div className="text-[#FB7185]">
                        fault: {receipt.fault_attribution} ({receipt.error_code})
                      </div>
                    )}
                    {receipt.message && (
                      <div className="font-sans text-[11px] text-[#F1F5F9]/90">
                        {receipt.message}
                      </div>
                    )}
                    {receipt.row_count !== undefined && (
                      <div>
                        rows: {receipt.row_count} · total_paise: {receipt.total_paise}
                      </div>
                    )}
                    {receipt.formula_state && (
                      <div>formula_state: {receipt.formula_state}</div>
                    )}
                  </div>
                  {receipt.download_url && (
                    <button
                      type="button"
                      onClick={handleDownloadArtifact}
                      className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#34D399] px-3 py-2 text-xs font-semibold text-[#07090F] transition hover:brightness-110"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Verified .xlsx
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-[11px] text-slate-500">
                  <ShieldCheck className="mx-auto mb-1.5 h-4 w-4 text-slate-600" />
                  Awaiting validated runtime receipt.
                </div>
              )}

              {/* Selected Node Details */}
              <div className="rounded-xl border border-slate-800 bg-[#131925] p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#F1F5F9]">
                    {selectedNode.shortLabel}
                  </span>
                  <span className="rounded bg-[#07090F] px-1.5 py-0.5 font-mono text-[10px] text-[#64E8D5]">
                    {nodeStatuses[selectedNode.node_id] || "idle"}
                  </span>
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-[#7C9CFF]">
                  {selectedNode.op}
                </div>

                <dl className="mt-3 space-y-2 text-[11px]">
                  <div>
                    <dt className="text-[10px] uppercase tracking-wider text-slate-500">Inputs</dt>
                    <dd className="font-mono text-[#94A3B8]">{selectedNode.inputs.join(", ")}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-wider text-slate-500">Outputs</dt>
                    <dd className="font-mono text-[#94A3B8]">{selectedNode.outputs.join(", ")}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-wider text-slate-500">Permissions</dt>
                    <dd className="font-mono text-[#94A3B8]">{selectedNode.permissions.join(", ")}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-wider text-slate-500">Guards</dt>
                    <dd className="font-mono text-[#94A3B8]">
                      pre: {selectedNode.preconditions.join(", ")} · post:{" "}
                      {selectedNode.postconditions.join(", ")}
                    </dd>
                  </div>
                </dl>

                <button
                  type="button"
                  onClick={() => setShowRawJson((prev) => !prev)}
                  className="mt-3 flex w-full items-center justify-between border-t border-slate-800 pt-2.5 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9]"
                >
                  <span>Raw WIR Node JSON</span>
                  <ChevronRight
                    className={`h-3.5 w-3.5 transition ${showRawJson ? "rotate-90" : ""}`}
                  />
                </button>
                {showRawJson && (
                  <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-slate-800 bg-[#07090F] p-2 font-mono text-[10px] text-[#94A3B8]">
                    {JSON.stringify(selectedNode, null, 2)}
                  </pre>
                )}
              </div>
            </aside>
          ) : (
            <button
              type="button"
              onClick={() => setRightOpen(true)}
              className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-[#0D111B] text-[#94A3B8] hover:text-[#F1F5F9] lg:flex"
              title="Expand Inspector"
            >
              <PanelRightOpen className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Bottom Panel — Execution Timeline */}
        <ExecutionTimeline
          events={timeline}
          expanded={timelineOpen}
          onToggle={() => setTimelineOpen((prev) => !prev)}
        />
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        nodes={WIR_NODES}
        onRunE3={() => triggerRun(false)}
        onRunStale={() => triggerRun(true)}
        onReplay={() =>
          animateOutcome(
            receipt?.fault_attribution === "SOURCE_EXPORT_CORRUPT" ? 3 : null,
            "replay"
          )
        }
        onSelectNode={setSelectedNode}
        onOpenBenchmarks={() => setBenchOpen(true)}
        onDownloadArtifact={receipt?.download_url ? handleDownloadArtifact : null}
      />

      <BenchmarkModal open={benchOpen} onClose={() => setBenchOpen(false)} />
    </div>
  );
}
