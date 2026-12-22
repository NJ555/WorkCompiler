"use client";

import { Activity, ShieldCheck, X } from "lucide-react";
import { BENCHMARK_CATEGORIES, ML_BASELINES } from "@/lib/wirData";

interface BenchmarkModalProps {
  open: boolean;
  onClose: () => void;
}

const TONE_BORDER: Record<string, string> = {
  verified: "border-[#34D399]/35 bg-[#34D399]/5",
  primary: "border-[#7C9CFF]/35 bg-[#7C9CFF]/5",
  blocked: "border-[#FB7185]/35 bg-[#FB7185]/5",
  warning: "border-[#FBBF24]/35 bg-[#FBBF24]/5",
};

const TONE_TEXT: Record<string, string> = {
  verified: "text-[#34D399]",
  primary: "text-[#7C9CFF]",
  blocked: "text-[#FB7185]",
  warning: "text-[#FBBF24]",
};

export function BenchmarkModal({ open, onClose }: BenchmarkModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#07090F]/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-700/80 bg-[#0D111B] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#64E8D5]" />
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                120-Case Benchmark &amp; ML Calibration
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Experimentally measured locally via{" "}
              <code className="text-[#64E8D5]">benchmarks/run_benchmark.py</code>{" "}
              (HP 15s, CPU-only, 0 runtime LLM calls, ₹0 infrastructure cost).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-800 bg-[#131925] p-1.5 text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Security posture row */}
        <div className="mb-5 flex flex-wrap gap-2 text-[11px]">
          <span className="flex items-center gap-1.5 rounded-full border border-slate-800 bg-[#131925] px-3 py-1 text-[#94A3B8]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#34D399]" />
            MCP: OFF by default
          </span>
          <span className="rounded-full border border-slate-800 bg-[#131925] px-3 py-1 font-mono text-[#94A3B8]">
            Runtime LLM Calls: 0
          </span>
          <span className="rounded-full border border-slate-800 bg-[#131925] px-3 py-1 font-mono text-[#94A3B8]">
            Publish Mode: os.link (no-overwrite)
          </span>
        </div>

        {/* 4-category measured cards */}
        <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {BENCHMARK_CATEGORIES.map((cat) => (
            <div
              key={cat.label}
              className={`rounded-xl border p-4 ${TONE_BORDER[cat.tone]}`}
            >
              <div className="text-[11px] text-[#94A3B8]">{cat.label}</div>
              <div className="mt-2 text-2xl font-semibold tracking-tight text-[#F1F5F9]">
                {cat.score}
              </div>
              <div className={`mt-0.5 font-mono text-xs ${TONE_TEXT[cat.tone]}`}>
                {cat.rate}
              </div>
              <div className="mt-2 font-mono text-[10px] text-slate-500">
                p50 {cat.p50.toFixed(1)} ms · p95 {cat.p95.toFixed(1)} ms
              </div>
            </div>
          ))}
        </div>

        {/* Baseline comparison */}
        <div className="mb-5 rounded-xl border border-slate-800 bg-[#131925] p-5">
          <h3 className="mb-4 text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
            Held-Out UI Element Matching — Baseline Comparison
          </h3>
          <div className="space-y-3.5">
            {ML_BASELINES.map((b) => {
              const isOurs = b.name.includes("Ours");
              return (
                <div key={b.name}>
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className={isOurs ? "font-semibold text-[#64E8D5]" : "text-[#F1F5F9]"}>
                      {b.name}
                    </span>
                    <span className="font-mono text-[10px] text-[#94A3B8]">
                      Top-1 {b.top1.toFixed(1)}% · False-Match {b.falseMatch.toFixed(1)}% · Abstain {b.abstention.toFixed(1)}%
                      {b.brier !== null ? ` · Brier ${b.brier.toFixed(4)} · ECE ${b.ece?.toFixed(4)}` : ""}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#07090F]">
                    <div
                      className={`h-full rounded-full transition-all ${
                        isOurs ? "bg-[#64E8D5]" : "bg-slate-600"
                      }`}
                      style={{ width: `${b.top1}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <p className="text-[11px] text-slate-500">
          Methodology: UI element matchers are trained and evaluated on strictly disjoint synthetic DOM templates.
          Platt scaling (`CalibratedClassifierCV`) produces calibrated match probabilities with an explicit abstention threshold (`tau_abstain`).
        </p>
      </div>
    </div>
  );
}
