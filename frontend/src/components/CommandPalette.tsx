"use client";

import { useEffect, useState } from "react";
import { BarChart3, Download, Play, Search, ShieldAlert } from "lucide-react";
import type { WIRNodeDef } from "@/lib/wirData";

interface CommandItem {
  id: string;
  label: string;
  hint: string;
  icon: "play" | "alert" | "chart" | "download" | "node";
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  nodes: WIRNodeDef[];
  onRunE3: () => void;
  onRunStale: () => void;
  onReplay: () => void;
  onSelectNode: (node: WIRNodeDef) => void;
  onOpenBenchmarks: () => void;
  onDownloadArtifact: (() => void) | null;
}

export function CommandPalette({
  open,
  onClose,
  nodes,
  onRunE3,
  onRunStale,
  onReplay,
  onSelectNode,
  onOpenBenchmarks,
  onDownloadArtifact,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  if (!open) return null;

  const items: CommandItem[] = [
    { id: "run-e3", label: "Run 2026-04 / West (E3 Verified)", hint: "Live API", icon: "play", action: onRunE3 },
    { id: "run-stale", label: "Run ?stale=1 Safety Demonstration", hint: "SOURCE_EXPORT_CORRUPT", icon: "alert", action: onRunStale },
    { id: "replay", label: "Replay Execution in 3D Graph", hint: "Historical", icon: "play", action: onReplay },
    { id: "bench", label: "Open 120-Case Benchmark Dashboard", hint: "RESULTS.md", icon: "chart", action: onOpenBenchmarks },
    ...(onDownloadArtifact
      ? [{ id: "dl", label: "Download Verified .xlsx Artifact", hint: "Artifact", icon: "download" as const, action: onDownloadArtifact }]
      : []),
    ...nodes.map((n, i) => ({
      id: `node-${n.node_id}`,
      label: `Inspect 0${i + 1} ${n.shortLabel}`,
      hint: n.node_id,
      icon: "node" as const,
      action: () => onSelectNode(n),
    })),
  ];

  const q = query.trim().toLowerCase();
  const filtered = q
    ? items.filter(
        (it) =>
          it.label.toLowerCase().includes(q) || it.hint.toLowerCase().includes(q)
      )
    : items;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#07090F]/80 px-4 pt-24 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-700/80 bg-[#131925] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-4 py-3">
          <Search className="h-4 w-4 text-[#94A3B8]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands, workflows, or WIR nodes..."
            className="w-full bg-transparent text-sm text-[#F1F5F9] placeholder-slate-500 outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            ESC
          </button>
        </div>
        <ul className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <li className="px-3 py-8 text-center text-xs text-slate-500">
              No matching commands.
            </li>
          ) : (
            filtered.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    item.action();
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs text-[#F1F5F9] transition hover:bg-[#7C9CFF]/15"
                >
                  <span className="flex items-center gap-2.5">
                    {item.icon === "play" && <Play className="h-3.5 w-3.5 text-[#7C9CFF]" />}
                    {item.icon === "alert" && <ShieldAlert className="h-3.5 w-3.5 text-[#FB7185]" />}
                    {item.icon === "chart" && <BarChart3 className="h-3.5 w-3.5 text-[#64E8D5]" />}
                    {item.icon === "download" && <Download className="h-3.5 w-3.5 text-[#34D399]" />}
                    {item.icon === "node" && <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />}
                    <span>{item.label}</span>
                  </span>
                  <span className="font-mono text-[10px] text-[#94A3B8]">{item.hint}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
