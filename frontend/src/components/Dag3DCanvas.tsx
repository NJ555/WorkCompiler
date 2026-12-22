"use client";

import { useRef, useState } from "react";
import type { WIRNodeDef } from "@/lib/wirData";

export type CameraMode = "isometric" | "perspective" | "flat";

interface Dag3DCanvasProps {
  nodes: WIRNodeDef[];
  selectedNodeId: string;
  onSelectNode: (node: WIRNodeDef) => void;
  activeStepIndex: number; // -1 idle, 0..6 animating/completed
  haltedAtIndex: number | null; // 3 for n04_validate_source_export on stale block
  isReplaying: boolean;
  onReplay: () => void;
}

const CAMERA_PRESETS: Record<CameraMode, { rx: number; ry: number; tz: number; label: string }> = {
  isometric: { rx: 22, ry: -14, tz: 0, label: "3D Isometric" },
  perspective: { rx: 14, ry: 8, tz: 20, label: "3D Perspective" },
  flat: { rx: 0, ry: 0, tz: 0, label: "Flat Blueprint" },
};

export function Dag3DCanvas({
  nodes,
  selectedNodeId,
  onSelectNode,
  activeStepIndex,
  haltedAtIndex,
  isReplaying,
  onReplay,
}: Dag3DCanvasProps) {
  const [cameraMode, setCameraMode] = useState<CameraMode>("isometric");
  const [rotX, setRotX] = useState(CAMERA_PRESETS.isometric.rx);
  const [rotY, setRotY] = useState(CAMERA_PRESETS.isometric.ry);
  const dragging = useRef(false);
  const lastPos = useRef({ x: 0, y: 0 });

  function selectCamera(mode: CameraMode) {
    setCameraMode(mode);
    setRotX(CAMERA_PRESETS[mode].rx);
    setRotY(CAMERA_PRESETS[mode].ry);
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
    setRotY((prev) => Math.max(-36, Math.min(36, prev + dx * 0.25)));
    setRotX((prev) => Math.max(-18, Math.min(42, prev - dy * 0.25)));
  }

  function handlePointerUp() {
    dragging.current = false;
  }

  return (
    <div className="relative overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-950/80 p-4 shadow-2xl">
      {/* Toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/90 p-1">
          {(["isometric", "perspective", "flat"] as CameraMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => selectCamera(mode)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                cameraMode === mode
                  ? "bg-sky-500 text-slate-950 shadow"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {CAMERA_PRESETS[mode].label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onReplay}
          disabled={isReplaying}
          className="rounded-lg border border-sky-500/40 bg-sky-950/60 px-3 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-900/60 disabled:opacity-50"
        >
          {isReplaying ? "Replaying DAG..." : "Replay Execution"}
        </button>
      </div>

      {/* Interactive 3D Stage */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative min-h-[420px] select-none rounded-xl border border-slate-800/60 bg-[radial-gradient(circle_at_50%_20%,rgba(56,189,248,0.12),transparent_60%)] p-5 ${
          cameraMode === "flat" ? "cursor-default" : "cursor-grab active:cursor-grabbing"
        }`}
        style={{ perspective: "1200px" }}
      >
        {/* Subtle blueprint grid */}
        <div
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(148,163,184,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.18) 1px, transparent 1px)",
            backgroundSize: "28px 28px",
          }}
        />

        <div
          className="relative mx-auto flex max-w-xl flex-col gap-2.5 transition-transform duration-200 ease-out"
          style={{
            transform: `rotateX(${rotX}deg) rotateY(${rotY}deg) translateZ(${CAMERA_PRESETS[cameraMode].tz}px)`,
            transformStyle: "preserve-3d",
          }}
        >
          {nodes.map((node, idx) => {
            const isSelected = node.node_id === selectedNodeId;
            const isHalted = haltedAtIndex === idx;
            const isPassed =
              activeStepIndex >= idx && (haltedAtIndex === null || idx < haltedAtIndex);
            const isRunningNow = activeStepIndex === idx && isReplaying && !isHalted;
            const depthZ = isSelected ? 26 : isHalted ? 24 : cameraMode === "flat" ? 0 : idx % 2 === 0 ? 8 : 14;

            return (
              <div key={node.node_id} className="relative" style={{ transformStyle: "preserve-3d" }}>
                <button
                  type="button"
                  onClick={() => onSelectNode(node)}
                  className={`group flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left backdrop-blur-md transition-all duration-200 bg-gradient-to-r ${node.stageColor} ${
                    isHalted
                      ? "border-rose-500 bg-rose-950/60 shadow-[0_0_24px_rgba(244,63,94,0.45)] animate-pulse"
                      : isSelected
                      ? "border-sky-400 shadow-[0_0_22px_rgba(56,189,248,0.35)]"
                      : isPassed
                      ? "border-emerald-500/70 shadow-[0_0_16px_rgba(16,185,129,0.22)]"
                      : "border-slate-700/70 hover:border-slate-500"
                  }`}
                  style={{ transform: `translateZ(${depthZ}px)` }}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-md text-[10px] font-bold ${
                        isHalted
                          ? "bg-rose-500 text-white"
                          : isPassed
                          ? "bg-emerald-500 text-slate-950"
                          : isRunningNow
                          ? "bg-sky-400 text-slate-950"
                          : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      0{idx + 1}
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-slate-100">
                        {node.shortLabel}
                      </div>
                      <div className="font-mono text-[10px] text-slate-400">{node.node_id}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="hidden font-mono text-[10px] text-slate-400 sm:inline">
                      {node.op}
                    </span>
                    {isHalted && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-bold text-rose-300">
                        BLOCKED
                      </span>
                    )}
                    {isPassed && !isHalted && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                        OK
                      </span>
                    )}
                  </div>
                </button>

                {/* Animated connector packet between nodes */}
                {idx < nodes.length - 1 && (
                  <div className="mx-auto flex h-3.5 w-6 items-center justify-center">
                    <div
                      className={`h-full w-0.5 ${
                        haltedAtIndex === idx
                          ? "bg-rose-500/70"
                          : activeStepIndex > idx
                          ? "bg-emerald-400"
                          : "bg-sky-500/35"
                      }`}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <p className="mt-4 text-center text-[10px] text-slate-500">
          {cameraMode === "flat"
            ? "Blueprint mode · Click any node to inspect contract details"
            : "Drag canvas to orbit in 3D · Click any glass node to inspect its WIR contract"}
        </p>
      </div>
    </div>
  );
}
