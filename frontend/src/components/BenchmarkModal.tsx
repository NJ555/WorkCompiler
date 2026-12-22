"use client";

import { BENCHMARK_CATEGORIES, ML_BASELINES } from "@/lib/wirData";

interface BenchmarkModalProps {
  open: boolean;
  onClose: () => void;
}

const TONE_CLASSES: Record<string, string> = {
  emerald: "border-emerald-700/50 bg-emerald-950/30 text-emerald-300",
  sky: "border-sky-700/50 bg-sky-950/30 text-sky-300",
  rose: "border-rose-700/50 bg-rose-950/30 text-rose-300",
  amber: "border-amber-700/50 bg-amber-950/30 text-amber-300",
};

export function BenchmarkModal({ open, onClose }: BenchmarkModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-50">
              120-Case Benchmark &amp; ML Calibration
            </h2>
            <p className="text-xs text-slate-400">
              Genuine measured results from <code className="text-sky-300">benchmarks/RESULTS.md</code> (CPU-only, ₹0 external cost)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            Close
          </button>
        </div>

        {/* Security posture badges */}
        <div className="mb-5 flex flex-wrap gap-2 text-[11px]">
          <span className="rounded-full border border-emerald-700/60 bg-emerald-950/60 px-3 py-1 text-emerald-300">
            MCP: OFF by default
          </span>
          <span className="rounded-full border border-sky-700/60 bg-sky-950/60 px-3 py-1 text-sky-300">
            Runtime LLM Calls: 0
          </span>
          <span className="rounded-full border border-violet-700/60 bg-violet-950/60 px-3 py-1 text-violet-300">
            Atomic No-Overwrite: os.link
          </span>
        </div>

        {/* 4-category breakdown */}
        <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {BENCHMARK_CATEGORIES.map((cat) => (
            <div
              key={cat.label}
              className={`rounded-xl border p-4 ${TONE_CLASSES[cat.tone]}`}
            >
              <div className="text-[11px] uppercase tracking-wider opacity-80">
                {cat.label}
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-slate-50">{cat.score}</span>
                <span className="text-xs font-semibold">{cat.rate}</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">{cat.detail}</div>
            </div>
          ))}
        </div>

        {/* Visual comparison bars */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Held-Out UI Element Matching Baselines (Top-1 Accuracy)
          </h3>
          <div className="space-y-3">
            {ML_BASELINES.map((b) => {
              const isOurs = b.name.includes("Ours");
              return (
                <div key={b.name}>
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className={isOurs ? "font-bold text-sky-300" : "text-slate-300"}>
                      {b.name}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      Top-1: {b.top1.toFixed(1)}% · False-Match: {b.falseMatch.toFixed(1)}% · Abstain: {b.abstention.toFixed(1)}%
                      {b.brier !== null ? ` · Brier: ${b.brier.toFixed(4)}` : ""}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all ${
                        isOurs
                          ? "bg-gradient-to-r from-sky-400 to-emerald-400"
                          : "bg-slate-600"
                      }`}
                      style={{ width: `${b.top1}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
