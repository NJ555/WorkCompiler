"use client";

import { useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  GitCommitHorizontal,
  Maximize2,
  Minimize2,
  Play,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { NodeExecutionStatus, WIRNodeDef } from "@/lib/wirData";

export type CameraMode = "isometric" | "perspective" | "flat";

interface SpatialDag3DProps {
  nodes: WIRNodeDef[];
  edges: Array<{ from: string; to: string }>;
  selectedNodeId: string;
  onSelectNode: (node: WIRNodeDef) => void;
  nodeStatuses: Record<string, NodeExecutionStatus>;
  runOriginMode: "idle" | "live" | "replay";
  isReplaying: boolean;
  onReplay: () => void;
}

const CAMERA_PRESETS: Record<CameraMode, { rx: number; ry: number; zoom: number; label: string }> = {
  isometric: { rx: 18, ry: -10, zoom: 1.0, label: "Isometric" },
  perspective: { rx: 10, ry: 6, zoom: 1.05, label: "Perspective" },
  flat: { rx: 0, ry: 0, zoom: 1.0, label: "Blueprint" },
};

function getNodeIcon(op: string) {
  if (op.includes("apply_filters")) return Filter;
  if (op.includes("capture_portal_evidence")) return ScanSearch;
  if (op.includes("download_and_stage")) return Download;
  if (op.includes("validate_source")) return ShieldCheck;
  if (op.includes("excel.tier_a")) return FileSpreadsheet;
  if (op.includes("reconcile_workbook")) return CheckCircle2;
  return GitCommitHorizontal;
}

export function SpatialDag3D({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
  nodeStatuses,
  runOriginMode,
  isReplaying,
  onReplay,
}: SpatialDag3DProps) {
  const [cameraMode, setCameraMode] = useState<CameraMode>("isometric");
  const [rotX, setRotX] = useState(CAMERA_PRESETS.isometric.rx);
  const [rotY, setRotY] = useState(CAMERA_PRESETS.isometric.ry);
  const [zoom, setZoom] = useState(CAMERA_PRESETS.isometric.zoom);
  const [fullscreen, setFullscreen] = useState(false);

  const dragging = useRef(false);
  const lastPos = useRef({ x: 0, y: 0 });

  const nodeMap = useMemo(() => {
    const map = new Map<string, WIRNodeDef>();
    for (const n of nodes) map.set(n.node_id, n);
    return map;
  }, [nodes]);

  function applyCamera(mode: CameraMode) {
    setCameraMode(mode);
    setRotX(CAMERA_PRESETS[mode].rx);
    setRotY(CAMERA_PRESETS[mode].ry);
    setZoom(CAMERA_PRESETS[mode].zoom);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (cameraMode === "flat") return;
    dragging.current = true;
    lastPos.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragging.current) return;
    const dx = e.clientX - lastPos.current.x;
    const dy = e.clientY - lastPos.current.y;
    lastPos.current = { x: e.clientX, y: e.clientY };
    setRotY((prev) => Math.max(-28, Math.min(28, prev + dx * 0.18)));
    setRotX((prev) => Math.max(-14, Math.min(34, prev - dy * 0.18)));
  }

  function handlePointerUp() {
    dragging.current = false;
  }

  function handleWheel(e: React.WheelEvent<HTMLDivElement>) {
    e.preventDefault();
    setZoom((prev) => Math.max(0.75, Math.min(1.3, prev - e.deltaY * 0.0008)));
  }

  const wrapperClass = fullscreen
    ? "fixed inset-3 z-40 flex flex-col rounded-2xl border border-slate-700/80 bg-[#07090F] shadow-2xl"
    : "relative flex h-full min-h-[460px] flex-col overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0A0E17]";

  return (
    <div className={wrapperClass}>
      {/* Floating top control bar */}
      <div className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 bg-[#0D111B]/90 px-4 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-800 bg-[#07090F] p-0.5">
            {(["isometric", "perspective", "flat"] as CameraMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => applyCamera(mode)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  cameraMode === mode
                    ? "bg-[#7C9CFF] text-[#07090F]"
                    : "text-[#94A3B8] hover:text-[#F1F5F9]"
                }`}
              >
                {CAMERA_PRESETS[mode].label}
              </button>
            ))}
          </div>
          {runOriginMode !== "idle" && (
            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
                runOriginMode === "live"
                  ? "border-[#64E8D5]/40 bg-[#64E8D5]/10 text-[#64E8D5]"
                  : "border-slate-700 bg-slate-900 text-[#94A3B8]"
              }`}
            >
              {runOriginMode === "live" ? "Live Run" : "Historical Replay"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onReplay}
            disabled={isReplaying}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#131925] px-2.5 py-1.5 text-[11px] font-medium text-[#F1F5F9] transition hover:border-[#7C9CFF]/60 disabled:opacity-50"
            title="Replay last execution"
          >
            <Play className="h-3 w-3 text-[#7C9CFF]" />
            {isReplaying ? "Replaying" : "Replay"}
          </button>
          <button
            type="button"
            onClick={() => applyCamera(cameraMode)}
            className="rounded-lg border border-slate-800 bg-[#131925] p-1.5 text-[#94A3B8] transition hover:border-slate-600 hover:text-[#F1F5F9]"
            title="Reset camera / fit to view"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((prev) => !prev)}
            className="rounded-lg border border-slate-800 bg-[#131925] p-1.5 text-[#94A3B8] transition hover:border-slate-600 hover:text-[#F1F5F9]"
            title={fullscreen ? "Exit fullscreen" : "Fullscreen graph"}
          >
            {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Spatial 3D stage */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        className={`spatial-grid relative flex flex-1 items-center justify-center overflow-hidden bg-[radial-gradient(ellipse_at_50%_30%,rgba(124,156,255,0.10),transparent_65%)] ${
          cameraMode === "flat" ? "cursor-default" : "cursor-grab active:cursor-grabbing"
        }`}
        style={{ perspective: "1400px" }}
      >
        <div
          className="relative h-[380px] w-[960px] shrink-0 transition-transform duration-200 ease-out"
          style={{
            transform: `scale(${zoom}) rotateX(${rotX}deg) rotateY(${rotY}deg)`,
            transformStyle: "preserve-3d",
          }}
        >
          {/* Spatial dependency edges */}
          <svg
            viewBox="0 0 960 380"
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="edgeIdle" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#334155" />
                <stop offset="100%" stopColor="#475569" />
              </linearGradient>
              <linearGradient id="edgeVerified" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#64E8D5" />
                <stop offset="100%" stopColor="#34D399" />
              </linearGradient>
              <linearGradient id="edgeActive" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#7C9CFF" />
                <stop offset="100%" stopColor="#64E8D5" />
              </linearGradient>
            </defs>
            {edges.map((edge) => {
              const fromNode = nodeMap.get(edge.from);
              const toNode = nodeMap.get(edge.to);
              if (!fromNode || !toNode) return null;
              const x1 = fromNode.x + 70;
              const y1 = fromNode.y;
              const x2 = toNode.x - 70;
              const y2 = toNode.y;
              const midX = (x1 + x2) / 2;
              const d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;

              const fromSt = nodeStatuses[edge.from] || "idle";
              const toSt = nodeStatuses[edge.to] || "idle";
              const stroke =
                toSt === "failed" || fromSt === "failed"
                  ? "#FB7185"
                  : fromSt === "verified" && toSt === "verified"
                  ? "url(#edgeVerified)"
                  : toSt === "active"
                  ? "url(#edgeActive)"
                  : "url(#edgeIdle)";
              const opacity = toSt === "blocked" ? 0.25 : 0.9;

              return (
                <g key={`${edge.from}->${edge.to}`} opacity={opacity}>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={fromSt === "verified" || toSt === "active" ? 2.2 : 1.4}
                    strokeLinecap="round"
                  />
                  {(toSt === "active" || (fromSt === "verified" && toSt === "verified")) && (
                    <circle r="3" fill={toSt === "active" ? "#7C9CFF" : "#34D399"}>
                      <animateMotion dur="2.2s" repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                </g>
              );
            })}
          </svg>

          {/* 3D floating node modules */}
          {nodes.map((node, idx) => {
            const Icon = getNodeIcon(node.op);
            const status = nodeStatuses[node.node_id] || "idle";
            const isSelected = node.node_id === selectedNodeId;
            const zOffset =
              cameraMode === "flat"
                ? 0
                : isSelected
                ? 36
                : status === "active"
                ? 28
                : node.layer * 10;

            let borderClass = "border-slate-700/70 hover:border-slate-500";
            let glowStyle = "0 12px 30px rgba(0,0,0,0.45)";
            let accentText = "text-[#94A3B8]";

            if (status === "active") {
              borderClass = "border-[#7C9CFF]";
              glowStyle = "0 0 28px rgba(124,156,255,0.28), 0 14px 30px rgba(0,0,0,0.5)";
              accentText = "text-[#7C9CFF]";
            } else if (status === "verified") {
              borderClass = "border-[#34D399]/75";
              glowStyle = "0 0 20px rgba(52,211,153,0.18), 0 12px 26px rgba(0,0,0,0.45)";
              accentText = "text-[#34D399]";
            } else if (status === "failed") {
              borderClass = "border-[#FB7185]";
              glowStyle = "0 0 26px rgba(251,113,133,0.32), 0 14px 30px rgba(0,0,0,0.5)";
              accentText = "text-[#FB7185]";
            } else if (status === "blocked") {
              borderClass = "border-slate-800/80 opacity-45";
            } else if (isSelected) {
              borderClass = "border-[#7C9CFF]/80";
              glowStyle = "0 0 22px rgba(124,156,255,0.20), 0 14px 32px rgba(0,0,0,0.55)";
            }

            return (
              <button
                key={node.node_id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectNode(node);
                }}
                style={{
                  left: node.x - 76,
                  top: node.y - 34,
                  width: 152,
                  height: 68,
                  transform: `translateZ(${zOffset}px)`,
                  boxShadow: glowStyle,
                }}
                className={`absolute flex flex-col justify-between rounded-xl border bg-[#131925]/90 p-2.5 text-left backdrop-blur-md transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-[#7C9CFF] ${borderClass}`}
              >
                <div className="flex items-center justify-between">
                  <span className={`flex items-center gap-1.5 text-[10px] font-mono ${accentText}`}>
                    <Icon className="h-3.5 w-3.5" />
                    0{idx + 1}
                  </span>
                  {status === "verified" && <CheckCircle2 className="h-3.5 w-3.5 text-[#34D399]" />}
                  {status === "failed" && <XCircle className="h-3.5 w-3.5 text-[#FB7185]" />}
                  {status === "active" && (
                    <span className="h-2 w-2 rounded-full bg-[#7C9CFF] animate-pulse" />
                  )}
                </div>
                <div>
                  <div className="truncate text-[11px] font-semibold text-[#F1F5F9]">
                    {node.shortLabel}
                  </div>
                  <div className="truncate font-mono text-[9px] text-[#94A3B8]">
                    {node.op}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Bottom hint */}
        <div className="pointer-events-none absolute bottom-2.5 left-4 font-mono text-[10px] text-slate-500">
          {cameraMode === "flat"
            ? "Blueprint 2D · Scroll to zoom · Click any node to inspect"
            : "Drag to orbit · Scroll to zoom · Click node to inspect"}
        </div>
      </div>
    </div>
  );
}
