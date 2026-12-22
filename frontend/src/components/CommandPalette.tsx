"use client";

import { useEffect, useState } from "react";
import type { WIRNodeDef } from "@/lib/wirData";

interface CommandItem {
  id: string;
  label: string;
  hint: string;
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
    { id: "run-e3", label: "Run 2026-04 / West (E3 Verified)", hint: "Live Render", action: onRunE3 },
    { id: "run-stale", label: "Run ?stale=1 (Test Safety Block)", hint: "SOURCE_EXPORT_CORRUPT", action: onRunStale },
    { id: "replay", label: "Replay Last Execution in 3D", hint: "Animation", action: onReplay },
    { id: "bench", label: "Open 120-Case Benchmark & ML Calibration Drawer", hint: "RESULTS.md", action: onOpenBenchmarks },
    ...(onDownloadArtifact
      ? [{ id: "dl", label: "Download Latest Verified .xlsx Report", hint: "Artifact", action: onDownloadArtifact }]
      : []),
    ...nodes.map((n, i) => ({
      id: `node-${n.node_id}`,
      label: `Inspect 0${i + 1} ${n.node_id}`,
      hint: n.op,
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
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/75 px-4 pt-24 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-slate-800 px-4 py-3">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command or WIR node (e.g. n04, stale, benchmark)..."
            className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="ml-2 rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400 hover:text-slate-200"
          >
            ESC
          </button>
        </div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-slate-500">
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
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs text-slate-200 hover:bg-sky-500/15 hover:text-sky-200"
                >
                  <span>{item.label}</span>
                  <span className="font-mono text-[10px] text-slate-500">{item.hint}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
