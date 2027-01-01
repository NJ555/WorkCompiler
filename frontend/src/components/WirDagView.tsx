"use client";

import { useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import type { WirPlanNode } from "@/lib/studio";

const NODE_POSITIONS: Record<string, { x: number; y: number; short: string; role: string }> = {
  n01_apply_filters: { x: 18, y: 124, short: "Apply Filters", role: "Browser" },
  n02_capture_evidence: { x: 212, y: 34, short: "Capture Evidence", role: "Browser" },
  n03_export_and_stage_csv: { x: 212, y: 214, short: "Export & Stage CSV", role: "Browser" },
  n04_validate_source_export: { x: 416, y: 124, short: "Validate Source", role: "Verifier A" },
  n05_transform_excel_tier_a: { x: 618, y: 34, short: "Build Tier-A XLSX", role: "Transform" },
  n06_independent_verify_output: { x: 618, y: 214, short: "Independent Verify", role: "Verifier B" },
  n07_atomic_publish: { x: 822, y: 124, short: "Atomic Publish", role: "Publisher" },
};

const NODE_W = 166;
const NODE_H = 74;

export type DagStatus = "idle" | "active" | "complete" | "verified" | "failed" | "blocked" | "published" | "unknown";

function statusColors(state: DagStatus) {
  switch (state) {
    case "verified":
    case "complete":
    case "published":
      return { fill: "#eef5f1", stroke: "#286044", badge: "#286044" };
    case "failed":
      return { fill: "#faf0f0", stroke: "#b43c3c", badge: "#b43c3c" };
    case "blocked":
      return { fill: "#fbf4e8", stroke: "#925b10", badge: "#925b10" };
    case "active":
      return { fill: "#f7eee9", stroke: "#b45f3b", badge: "#b45f3b" };
    default:
      return { fill: "#ffffff", stroke: "#cfc8bc", badge: "#69706b" };
  }
}

export function WirDagView({
  nodes,
  selectedId,
  onSelect,
  states = {},
}: {
  nodes: WirPlanNode[];
  selectedId: string;
  onSelect: (id: string) => void;
  states?: Record<string, DagStatus>;
}) {
  const [zoom, setZoom] = useState(1);

  const posFor = (node: WirPlanNode, index: number) => {
    const known = NODE_POSITIONS[node.node_id];
    if (known) return known;
    return {
      x: 40 + (index % 4) * 200,
      y: 60 + Math.floor(index / 4) * 140,
      short: node.node_id,
      role: node.op.split(".")[0] || "Node",
    };
  };

  const nodeMap = new Map(nodes.map((n, i) => [n.node_id, { node: n, pos: posFor(n, i) }]));

  const edges: Array<{ from: string; to: string; fx: number; fy: number; tx: number; ty: number }> = [];
  for (const n of nodes) {
    const to = nodeMap.get(n.node_id);
    if (!to) continue;
    for (const dep of n.depends_on) {
      const from = nodeMap.get(dep);
      if (!from) continue;
      edges.push({
        from: dep,
        to: n.node_id,
        fx: from.pos.x + NODE_W,
        fy: from.pos.y + NODE_H / 2,
        tx: to.pos.x,
        ty: to.pos.y + NODE_H / 2,
      });
    }
  }

  return (
    <div className="dag-shell">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 12px",
          borderBottom: "1px solid var(--border)",
          background: "#f4f1ea",
          fontSize: 12,
        }}
      >
        <span className="secondary">
          Logical WIR dependency graph (<span className="mono">depends_on</span> lineage)
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ height: 26, width: 26, padding: 0 }}
            aria-label="Zoom out graph"
            onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.12).toFixed(2)))}
          >
            <Minus style={{ width: 13, height: 13 }} />
          </button>
          <span className="mono muted" style={{ fontSize: 11, minWidth: 38, textAlign: "center" }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ height: 26, width: 26, padding: 0 }}
            aria-label="Zoom in graph"
            onClick={() => setZoom((z) => Math.min(1.4, +(z + 0.12).toFixed(2)))}
          >
            <Plus style={{ width: 13, height: 13 }} />
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ height: 26, padding: "0 8px", fontSize: 11 }}
            aria-label="Reset graph zoom"
            onClick={() => setZoom(1)}
          >
            <RotateCcw style={{ width: 12, height: 12 }} />
          </button>
        </div>
      </div>

      <div style={{ overflow: "auto", padding: "10px 10px 12px" }}>
        <svg
          viewBox="0 0 1006 318"
          style={{
            width: `${Math.round(zoom * 100)}%`,
            minWidth: 680,
            height: "auto",
            display: "block",
          }}
          role="group"
          aria-label="WIR Contract Dependency Graph"
        >
          <defs>
            <marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <path d="M0,0 L7,3.5 L0,7 Z" fill="#8b8579" />
            </marker>
            <marker id="arrow-active" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <path d="M0,0 L7,3.5 L0,7 Z" fill="#b45f3b" />
            </marker>
          </defs>

          {edges.map((e) => {
            const dx = Math.max(38, (e.tx - e.fx) * 0.45);
            const active = e.from === selectedId || e.to === selectedId;
            return (
              <path
                key={`${e.from}-${e.to}`}
                d={`M${e.fx},${e.fy} C${e.fx + dx},${e.fy} ${e.tx - dx},${e.ty} ${e.tx - 2},${e.ty}`}
                fill="none"
                stroke={active ? "#b45f3b" : "#b8b0a1"}
                strokeWidth={active ? 2 : 1.4}
                markerEnd={active ? "url(#arrow-active)" : "url(#arrow)"}
              />
            );
          })}

          {nodes.map((node, i) => {
            const p = posFor(node, i);
            const selected = node.node_id === selectedId;
            const st = states[node.node_id] ?? "idle";
            const sc = statusColors(st);
            return (
              <g
                key={node.node_id}
                className="dag-node"
                role="button"
                tabIndex={0}
                aria-pressed={selected}
                aria-label={`${node.node_id} ${st}`}
                onClick={() => onSelect(node.node_id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(node.node_id);
                  }
                }}
              >
                <rect
                  x={p.x}
                  y={p.y}
                  width={NODE_W}
                  height={NODE_H}
                  rx={8}
                  fill={selected ? "#fffaf7" : sc.fill}
                  stroke={selected ? "#b45f3b" : sc.stroke}
                  strokeWidth={selected ? 2 : 1.25}
                />
                <text
                  x={p.x + 13}
                  y={p.y + 22}
                  fontSize="10.5"
                  fontWeight="500"
                  fontFamily="var(--mono)"
                  fill={selected ? "#b45f3b" : "#5e6560"}
                >
                  {String(i + 1).padStart(2, "0")} · {p.role.toUpperCase()}
                </text>
                <text
                  x={p.x + 13}
                  y={p.y + 44}
                  fontSize="13.5"
                  fontWeight="600"
                  fill="#202522"
                >
                  {p.short}
                </text>
                <text
                  x={p.x + 13}
                  y={p.y + 62}
                  fontSize="11"
                  fontWeight="500"
                  fontFamily="var(--mono)"
                  fill={sc.badge}
                >
                  {st === "idle" ? node.op.split(".")[0] : st}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
