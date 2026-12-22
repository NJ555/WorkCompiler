"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { BenchmarkModal } from "@/components/BenchmarkModal";
import { CommandPalette } from "@/components/CommandPalette";
import { ExecutionTimeline } from "@/components/ExecutionTimeline";
import type { SceneCameraPreset } from "@/components/Spatial3DScene";
import {
  WIR_EDGES,
  WIR_NODES,
  WORKFLOW_META,
  type NodeExecutionStatus,
  type TimelineEvent,
  type WIRNodeDef,
} from "@/lib/wirData";

const Spatial3DScene = dynamic(
  () => import("@/components/Spatial3DScene").then((m) => m.Spatial3DScene),
  { ssr: false }
);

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

const GLASS_PANEL =
  "rounded-2xl border border-white/15 bg-slate-950/45 shadow-[0_24px_80px_rgba(0,0,0,0.7)] backdrop-blur-2xl";

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

export default function WorkbenchPage() {
  const [selectedNode, setSelectedNode] = useState<WIRNodeDef>(WIR_NODES[0]);
  const [month, setMonth] = useState("2026-04");
  const [region, setRegion] = useState("West");
  const [token, setToken] = useState("dev-local-token");

  const [cinemaMode, setCinemaMode] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<SceneCameraPreset>("orbit");
  const [timelineOpen, setTimelineOpen] = useState(false);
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
    (node_id: string, status: TimelineEvent["status"], message: string, durationMs?: number) => {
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

  const animateOutcome = useCallback((haltAtIdx: number | null, mode: "live" | "replay") => {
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
    }, 260);
  }, []);

  async function triggerRun(stale: boolean) {
    setRunning(true);
    setErrorMsg(null);
    setReceipt(null);
    setRunOriginMode("live");
    setNodeStatuses({ n01_apply_filters: "active" });
    setStatusNote("Waking worker and executing workflow...");
    pushEvent(
      "n01_apply_filters",
      "active",
      stale ? `Safety demo started (${month} / ${region}, ?stale=1)` : `Live run started (${month} / ${region})`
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
          `Blocked: ${data.fault_attribution} (${data.error_code})`,
          elapsed
        );
      } else if (data.state === "SUCCEEDED") {
        animateOutcome(null, "live");
        pushEvent(
          "n07_atomic_publish",
          "verified",
          `Verified ${data.row_count} rows (${data.evidence_level}) and published`,
          elapsed
        );
      } else {
        pushEvent("coordinator", "info", `Finished with state: ${data.state}`, elapsed);
      }
    } catch (err) {
      const elapsed = Math.round(performance.now() - startedAt);
      setNodeStatuses({});
      const detail = err instanceof Error ? err.message : String(err);
      setErrorMsg(
        err instanceof DOMException && err.name === "AbortError"
          ? "Request timed out after 90s waiting for the cloud worker."
          : `Network/CORS error calling ${API_BASE}: ${detail}`
      );
      pushEvent("coordinator", "failed", `Connection error: ${detail}`, elapsed);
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
    <div className="relative min-h-screen w-full overflow-hidden text-[#F1F5F9]">
      {/* Full-viewport 3D WebGL Spatial Scene */}
      <Spatial3DScene
        nodes={WIR_NODES}
        edges={WIR_EDGES}
        selectedNodeId={selectedNode.node_id}
        onSelectNode={(n) => setSelectedNode(n)}
        nodeStatuses={nodeStatuses}
        cameraPreset={cameraPreset}
      />

      {/* Floating Spatial Glass Top Bar */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2 p-3">
        <div className={`pointer-events-auto flex items-center gap-3 px-3.5 py-2 ${GLASS_PANEL}`}>
          <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-sky-400/40 bg-sky-400/15 font-mono text-xs font-bold text-sky-300">
            W
          </div>
          <div>
            <div className="text-sm font-semibold leading-none tracking-tight text-white">
              WorkCompiler
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
              {WORKFLOW_META.slug} · v{WORKFLOW_META.revision} · WebGL 3D
            </div>
          </div>
        </div>

        {/* Camera Presets */}
        <div className={`pointer-events-auto hidden items-center gap-1 p-1 md:flex ${GLASS_PANEL}`}>
          {(
            [
              ["orbit", "Spatial Orbit"],
              ["flythrough", "Flythrough"],
              ["blueprint", "Top-Down"],
            ] as Array<[SceneCameraPreset, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setCameraPreset(id)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                cameraPreset === id
                  ? "bg-sky-400 text-slate-950 shadow"
                  : "text-slate-300 hover:bg-white/10 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className={`pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 ${GLASS_PANEL}`}>
          <button
            type="button"
            onClick={() => setCinemaMode((prev) => !prev)}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs text-slate-200 transition hover:bg-white/10"
            title="Toggle Pure 3D Cinema Mode"
          >
            {cinemaMode ? <Eye className="h-3.5 w-3.5 text-sky-300" /> : <EyeOff className="h-3.5 w-3.5 text-slate-400" />}
            <span className="hidden sm:inline">{cinemaMode ? "Show HUD" : "Pure 3D"}</span>
          </button>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs text-slate-200 transition hover:bg-white/10"
          >
            <Search className="h-3.5 w-3.5" />
            <kbd className="hidden rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 sm:inline">
              Ctrl K
            </kbd>
          </button>
          <button
            type="button"
            onClick={() => setBenchOpen(true)}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs text-slate-200 transition hover:bg-white/10"
          >
            <Activity className="h-3.5 w-3.5 text-emerald-300" />
            <span className="hidden sm:inline">Benchmarks</span>
          </button>
          <div className="flex items-center gap-1.5 border-l border-white/10 pl-2 font-mono text-[10px] text-slate-300">
            <span
              className={`h-2 w-2 rounded-full ${
                engineStatus === "online"
                  ? "bg-emerald-400"
                  : engineStatus === "offline"
                  ? "bg-rose-400"
                  : "bg-amber-400 animate-pulse"
              }`}
            />
            <span className="hidden lg:inline">
              {engineStatus === "online" ? "Ready" : engineStatus === "offline" ? "Offline" : "..."}
            </span>
          </div>
        </div>
      </header>

      {/* Left Floating Spatial Glass Dock — Controls */}
      {!cinemaMode && (
        <aside className={`fixed left-3 top-20 z-20 flex w-[calc(100vw-24px)] max-w-[272px] flex-col gap-3.5 p-4 transition-all ${GLASS_PANEL}`}>
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              Workflow Controls
            </h2>
            {runOriginMode !== "idle" && (
              <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[9px] uppercase text-sky-300">
                {runOriginMode}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-slate-400">
                Period
              </label>
              <select
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="w-full rounded-lg border border-white/15 bg-slate-950/70 px-2.5 py-2 font-mono text-xs text-white outline-none focus:border-sky-400"
              >
                <option value="2026-03">2026-03</option>
                <option value="2026-04">2026-04</option>
                <option value="2026-05">2026-05</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-slate-400">
                Region
              </label>
              <select
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="w-full rounded-lg border border-white/15 bg-slate-950/70 px-2.5 py-2 text-xs text-white outline-none focus:border-sky-400"
              >
                <option value="North">North</option>
                <option value="West">West</option>
                <option value="South">South</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[10px] uppercase tracking-wider text-slate-400">
              Bearer Token
            </label>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              className="w-full rounded-lg border border-white/15 bg-slate-950/70 px-3 py-2 font-mono text-xs text-white outline-none focus:border-sky-400"
            />
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={running}
              onClick={() => triggerRun(false)}
              className="flex items-center justify-center gap-2 rounded-lg bg-sky-400 px-4 py-2.5 text-xs font-bold text-slate-950 shadow-lg shadow-sky-500/25 transition hover:bg-sky-300 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {running ? "Executing..." : "Run Workflow"}
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => triggerRun(true)}
              className="flex items-center justify-center gap-2 rounded-lg border border-rose-400/40 bg-rose-500/15 px-4 py-2 text-xs font-medium text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Run Safety Demo (?stale=1)
            </button>
            <button
              type="button"
              disabled={isReplaying}
              onClick={() =>
                animateOutcome(
                  receipt?.fault_attribution === "SOURCE_EXPORT_CORRUPT" ? 3 : null,
                  "replay"
                )
              }
              className="flex items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-white/10 disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              {isReplaying ? "Replaying..." : "Replay in 3D"}
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-white/10 pt-2.5 text-[11px] text-slate-400">
            <a
              href={`${API_BASE}/portal`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 hover:text-white"
            >
              Portal <ExternalLink className="h-3 w-3" />
            </a>
            <span className="font-mono text-[10px]">MCP: OFF · LLM: 0</span>
          </div>
        </aside>
      )}

      {/* Right Floating Spatial Glass Dock — Inspector & Receipt */}
      {!cinemaMode && (
        <aside className={`fixed right-3 top-20 z-20 hidden max-h-[calc(100vh-140px)] w-80 flex-col gap-3 overflow-y-auto p-4 lg:flex ${GLASS_PANEL}`}>
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Inspector &amp; Receipt
          </h2>

          {statusNote && (
            <div className="rounded-xl border border-sky-400/35 bg-sky-500/15 p-3 text-xs text-sky-200">
              {statusNote}
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 p-3 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {receipt ? (
            <div
              className={`rounded-xl border p-3.5 text-xs ${
                receipt.state === "SUCCEEDED"
                  ? "border-emerald-400/40 bg-emerald-500/10"
                  : "border-rose-400/40 bg-rose-500/10"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-white">
                  {receipt.state === "SUCCEEDED" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <XCircle className="h-4 w-4 text-rose-400" />
                  )}
                  {receipt.state === "SUCCEEDED" ? "Published" : "Blocked"}
                </span>
                <span className="font-mono text-[10px] text-slate-300">
                  {receipt.evidence_level || "—"}
                </span>
              </div>
              <div className="mt-2 space-y-1 font-mono text-[10px] text-slate-300">
                <div>run_id: {receipt.run_id}</div>
                {receipt.fault_attribution && (
                  <div className="text-rose-300">
                    fault: {receipt.fault_attribution} ({receipt.error_code})
                  </div>
                )}
                {receipt.row_count !== undefined && (
                  <div>
                    rows: {receipt.row_count} · total_paise: {receipt.total_paise}
                  </div>
                )}
                {receipt.formula_state && <div>formula: {receipt.formula_state}</div>}
              </div>
              {receipt.download_url && (
                <button
                  type="button"
                  onClick={handleDownloadArtifact}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-300"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Verified .xlsx
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-white/15 p-3.5 text-center text-[11px] text-slate-400">
              <ShieldCheck className="mx-auto mb-1 h-4 w-4 text-slate-500" />
              Awaiting validated runtime receipt.
            </div>
          )}

          <div className="rounded-xl border border-white/10 bg-slate-950/60 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-white">{selectedNode.shortLabel}</span>
              <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                {nodeStatuses[selectedNode.node_id] || "idle"}
              </span>
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-sky-300">{selectedNode.op}</div>
            <div className="mt-2.5 space-y-1.5 font-mono text-[10px] text-slate-300">
              <div>in: {selectedNode.inputs.join(", ")}</div>
              <div>out: {selectedNode.outputs.join(", ")}</div>
              <div>perm: {selectedNode.permissions.join(", ")}</div>
            </div>
            <button
              type="button"
              onClick={() => setShowRawJson((p) => !p)}
              className="mt-2.5 flex w-full items-center justify-between border-t border-white/10 pt-2 text-[11px] text-slate-400 hover:text-white"
            >
              <span>Raw WIR JSON</span>
              <ChevronRight className={`h-3.5 w-3.5 transition ${showRawJson ? "rotate-90" : ""}`} />
            </button>
            {showRawJson && (
              <pre className="mt-2 max-h-36 overflow-auto rounded-lg bg-slate-950/90 p-2 font-mono text-[10px] text-slate-300">
                {JSON.stringify(selectedNode, null, 2)}
              </pre>
            )}
          </div>
        </aside>
      )}

      {/* Bottom Floating Timeline */}
      {!cinemaMode && (
        <div className="fixed bottom-3 left-3 right-3 z-20 mx-auto max-w-2xl">
          <div className={GLASS_PANEL}>
            <ExecutionTimeline
              events={timeline}
              expanded={timelineOpen}
              onToggle={() => setTimelineOpen((prev) => !prev)}
            />
          </div>
        </div>
      )}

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
