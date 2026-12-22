"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Terminal } from "lucide-react";
import type { TimelineEvent } from "@/lib/wirData";

interface ExecutionTimelineProps {
  events: TimelineEvent[];
  expanded: boolean;
  onToggle: () => void;
}

const DOT_CLASS: Record<TimelineEvent["status"], string> = {
  info: "bg-[#94A3B8]",
  active: "bg-[#7C9CFF] animate-pulse",
  verified: "bg-[#34D399]",
  failed: "bg-[#FB7185]",
  blocked: "bg-slate-600",
};

export function ExecutionTimeline({ events, expanded, onToggle }: ExecutionTimelineProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  return (
    <section className="rounded-2xl border border-slate-800/80 bg-[#0D111B]">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-4 py-2.5 text-left transition hover:bg-slate-800/30"
      >
        <div className="flex items-center gap-2 text-xs font-medium text-[#F1F5F9]">
          <Terminal className="h-3.5 w-3.5 text-[#7C9CFF]" />
          <span>Execution Timeline</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-[#94A3B8]">
            {events.length} events
          </span>
        </div>
        {expanded ? (
          <ChevronDown className="h-4 w-4 text-[#94A3B8]" />
        ) : (
          <ChevronUp className="h-4 w-4 text-[#94A3B8]" />
        )}
      </button>

      {expanded && (
        <div className="max-h-48 overflow-y-auto border-t border-slate-800/80 px-4 py-2">
          {events.length === 0 ? (
            <div className="py-4 text-center font-mono text-[11px] text-slate-500">
              No execution events recorded yet. Run the workflow to stream real verification events.
            </div>
          ) : (
            <ul className="divide-y divide-slate-800/60">
              {events.map((ev) => (
                <li key={ev.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(selectedId === ev.id ? null : ev.id)}
                    className="flex w-full items-center justify-between gap-3 py-2 text-left text-[11px] hover:bg-slate-800/20"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${DOT_CLASS[ev.status]}`} />
                      <span className="shrink-0 font-mono text-[10px] text-slate-500">
                        {ev.timestamp}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[#7C9CFF]">
                        {ev.node_id}
                      </span>
                      <span className="truncate text-[#F1F5F9]">{ev.message}</span>
                    </div>
                    {ev.durationMs !== undefined && (
                      <span className="shrink-0 font-mono text-[10px] text-[#94A3B8]">
                        {ev.durationMs} ms
                      </span>
                    )}
                  </button>
                  {selectedId === ev.id && (
                    <pre className="mb-2 overflow-x-auto rounded-lg border border-slate-800 bg-[#07090F] p-2 font-mono text-[10px] text-[#94A3B8]">
                      {JSON.stringify(ev, null, 2)}
                    </pre>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
