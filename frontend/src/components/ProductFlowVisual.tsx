"use client";

import { CheckCircle2, FileSpreadsheet, GitBranch, Lock, ShieldCheck, Terminal } from "lucide-react";
import samples from "@/data/samples.json";
import { formatPaise, formatShortHash } from "@/lib/studio";

/**
 * Original layered product visualization built directly from WorkCompiler's real
 * sanitized fixtures (`samples.json`). Uses accessible HTML/CSS with subtle depth,
 * zero WebGL overhead, and zero rotation chrome.
 */
export function ProductFlowVisual() {
  const plan = samples.reference_plan;
  const ok = samples.sample_receipts.succeeded;
  const sha = ok.sha256 ?? "";

  return (
    <div
      className="flow-visual"
      role="region"
      aria-label="WorkCompiler data flow: recorded browser actions compiled to a typed WIR contract, independently verified, and published as a spreadsheet"
    >
      {/* Subtle architectural connecting spine */}
      <svg
        className="flow-connectors"
        viewBox="0 0 560 460"
        fill="none"
        aria-hidden="true"
        preserveAspectRatio="none"
      >
        <path d="M126 118 C126 156, 178 156, 178 178" stroke="#c8bfb0" strokeWidth="1.35" strokeDasharray="3 4" />
        <path d="M276 264 C276 294, 212 294, 212 314" stroke="#c8bfb0" strokeWidth="1.35" />
        <path d="M352 356 C394 356, 394 356, 408 356" stroke="#286044" strokeWidth="1.6" strokeOpacity="0.65" />
        <circle cx="178" cy="178" r="3.5" fill="#b45f3b" />
        <circle cx="212" cy="314" r="3.5" fill="#286044" />
      </svg>

      {/* Layer 1: Recorded browser actions */}
      <div className="flow-layer flow-layer-1">
        <div className="flow-layer-head">
          <span className="flow-layer-label">
            <Terminal style={{ width: 13, height: 13 }} />
            01 · Recorded Trace
          </span>
          <span className="flow-meta mono">chrome_mv3</span>
        </div>
        <div className="flow-rows">
          <div className="flow-row">
            <span className="mono flow-k">DOM_SELECT</span>
            <span className="mono flow-sel">#month-select</span>
            <span className="mono flow-v">2026-04</span>
          </div>
          <div className="flow-row">
            <span className="mono flow-k">DOM_SELECT</span>
            <span className="mono flow-sel">#region-select</span>
            <span className="mono flow-v">West</span>
          </div>
          <div className="flow-row flow-row-redacted">
            <span className="mono flow-k">DOM_FILL</span>
            <span className="mono flow-sel">#operator-password</span>
            <span className="flow-redacted">
              <Lock style={{ width: 10, height: 10 }} />
              Redacted
            </span>
          </div>
        </div>
      </div>

      {/* Layer 2: Compiled typed WIR contract */}
      <div className="flow-layer flow-layer-2">
        <div className="flow-layer-head">
          <span className="flow-layer-label flow-label-accent">
            <GitBranch style={{ width: 13, height: 13 }} />
            02 · Typed WIR Contract
          </span>
          <span className="flow-chip-terracotta mono">{plan.wir_schema_version}</span>
        </div>
        <div className="flow-contract-grid">
          <div>
            <span className="flow-micro">Workflow</span>
            <strong className="mono">{plan.workflow_id} · v{plan.revision}</strong>
          </div>
          <div>
            <span className="flow-micro">Validated DAG</span>
            <strong className="mono">{plan.nodes.length} typed nodes</strong>
          </div>
        </div>
        <div className="flow-hash-bar mono">
          <span>plan_sha256</span>
          <span>{formatShortHash(plan.plan_sha256)}</span>
        </div>
      </div>

      {/* Layer 3: Independent Verification */}
      <div className="flow-layer flow-layer-3">
        <div className="flow-layer-head">
          <span className="flow-layer-label flow-label-verified">
            <ShieldCheck style={{ width: 13, height: 13 }} />
            03 · Independent Check
          </span>
          <span className="flow-chip-verified mono">E3 PASS</span>
        </div>
        <div className="flow-check-list">
          <div className="flow-check-item">
            <CheckCircle2 style={{ width: 13, height: 13, color: "var(--verified)" }} />
            <span>Period &amp; region match</span>
            <span className="mono flow-muted-right">2026-04 / West</span>
          </div>
          <div className="flow-check-item">
            <CheckCircle2 style={{ width: 13, height: 13, color: "var(--verified)" }} />
            <span>Per-record reconciliation</span>
            <span className="mono flow-muted-right">
              {ok.row_count} rows · {formatPaise(ok.total_paise)}
            </span>
          </div>
        </div>
      </div>

      {/* Layer 4: Published Spreadsheet Artifact */}
      <div className="flow-layer flow-layer-4">
        <div className="flow-artifact-icon">
          <FileSpreadsheet style={{ width: 18, height: 18 }} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="flow-micro" style={{ color: "#9eb8a9" }}>04 · Atomically Published</div>
          <div className="mono flow-artifact-name">{ok.artifact_filename}</div>
          <div className="mono flow-artifact-hash">SHA-256 {formatShortHash(sha)}</div>
        </div>
      </div>
    </div>
  );
}
