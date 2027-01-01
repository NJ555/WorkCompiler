"use client";

import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Copy, Check } from "lucide-react";
import { useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import { BENCHMARK_SUMMARY, GITHUB_URL } from "@/lib/studio";

export default function BenchmarksPage() {
  const [copied, setCopied] = useState(false);
  const cmd = ".\\.venv\\Scripts\\python.exe benchmarks/run_benchmark.py";

  const copyCmd = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard optional
    }
  };

  return (
    <div style={{ minHeight: "100svh", background: "var(--bg)" }}>
      <header className="pub-header">
        <div className="container pub-header-inner">
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <Link href="/" className="brand">
              <BrandMark size={24} />
              <span>WorkCompiler</span>
            </Link>
            <span className="muted">/</span>
            <span style={{ fontSize: 13.5, fontWeight: 500 }}>Benchmark Lab</span>
          </div>

          <div className="pub-actions">
            <Link href="/" className="btn btn-ghost btn-sm">
              <ArrowLeft style={{ width: 14, height: 14 }} />
              Home
            </Link>
            <Link href="/app" className="btn btn-primary btn-sm">
              Launch Workbench
            </Link>
          </div>
        </div>
      </header>

      <main className="container" style={{ padding: "36px 0 64px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: 18, marginBottom: 26 }}>
          <div>
            <span className="eyebrow">benchmarks/RESULTS.md · Verified repository artifact</span>
            <h1 className="page-h1" style={{ marginTop: 8 }}>
              120-Case Benchmark &amp; ML Evaluation
            </h1>
            <p className="secondary" style={{ margin: "8px 0 0", maxWidth: "66ch", fontSize: 14 }}>
              All values below are sourced directly from <span className="code-inline">benchmarks/RESULTS.md</span> and <span className="code-inline">benchmarks/run_benchmark.py</span>. Executed locally on CPU with zero runtime LLM calls and zero external API cost.
            </p>
          </div>

          <div className="card" style={{ padding: "10px 14px", display: "flex", alignItems: "center", gap: 10 }}>
            <code className="mono" style={{ fontSize: 12 }}>{cmd}</code>
            <button type="button" className="btn btn-secondary btn-sm" style={{ height: 28, padding: "0 8px" }} onClick={copyCmd} aria-label="Copy reproduction command">
              {copied ? <Check style={{ width: 13, height: 13, color: "var(--verified)" }} /> : <Copy style={{ width: 13, height: 13 }} />}
            </button>
          </div>
        </div>

        {/* Summary KPI row */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 14,
            marginBottom: 22,
          }}
        >
          <div className="card card-pad">
            <div className="muted" style={{ fontSize: 12 }}>Total benchmark cases</div>
            <div className="mono" style={{ fontSize: 28, fontWeight: 600, marginTop: 6 }}>120</div>
            <div className="secondary" style={{ fontSize: 12, marginTop: 4 }}>50 normal · 30 hazardous · 15 edge · 25 drift</div>
          </div>
          <div className="card card-pad">
            <div className="muted" style={{ fontSize: 12 }}>Runtime LLM calls</div>
            <div className="mono" style={{ fontSize: 28, fontWeight: 600, marginTop: 6 }}>0</div>
            <div className="secondary" style={{ fontSize: 12, marginTop: 4 }}>Deterministic compiled execution</div>
          </div>
          <div className="card card-pad">
            <div className="muted" style={{ fontSize: 12 }}>Hazardous false-green rate</div>
            <div className="mono" style={{ fontSize: 28, fontWeight: 600, marginTop: 6, color: "var(--verified)" }}>0.0%</div>
            <div className="secondary" style={{ fontSize: 12, marginTop: 4 }}>Denominator: 30 hazardous cases</div>
          </div>
          <div className="card card-pad">
            <div className="muted" style={{ fontSize: 12 }}>UI-drift abstention count</div>
            <div className="mono" style={{ fontSize: 28, fontWeight: 600, marginTop: 6 }}>10 / 25</div>
            <div className="secondary" style={{ fontSize: 12, marginTop: 4 }}>15 matched · 10 safely abstained · 0 false matches</div>
          </div>
        </div>

        {/* Category cards + latency SVG bars */}
        <section className="card card-pad" style={{ marginBottom: 22 }}>
          <h2 style={{ margin: "0 0 6px", fontSize: 17, fontWeight: 600 }}>End-to-End Category Results &amp; Latency</h2>
          <p className="muted" style={{ margin: "0 0 18px", fontSize: 13 }}>
            Local CPU wall-clock timings (milliseconds). Bars show p50 (solid) and p95 (translucent) scaled to 260 ms max.
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {BENCHMARK_SUMMARY.categories.map((cat) => {
              const p50w = Math.max(2, (cat.p50 / 260) * 100);
              const p95w = Math.max(2, (cat.p95 / 260) * 100);
              const fill =
                cat.tone === "verified" || cat.tone === "failed"
                  ? "#286044"
                  : cat.tone === "warning"
                    ? "#925b10"
                    : "#b45f3b";
              const pillCls =
                cat.tone === "verified" || cat.tone === "failed"
                  ? "pill-verified"
                  : cat.tone === "warning"
                    ? "pill-warning"
                    : "pill-accent";
              return (
                <div
                  key={cat.id}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(220px, 1.1fr) minmax(240px, 1.6fr) auto",
                    gap: 16,
                    alignItems: "center",
                    paddingBottom: 14,
                    borderBottom: "1px solid #ece8df",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{cat.name}</div>
                    <div className="secondary" style={{ fontSize: 12, marginTop: 2 }}>{cat.detail}</div>
                  </div>
                  <div>
                    <div style={{ position: "relative", height: 14, borderRadius: 4, background: "#efece5", overflow: "hidden" }}>
                      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${p95w}%`, background: fill, opacity: 0.25 }} />
                      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${p50w}%`, background: fill }} />
                    </div>
                    <div className="mono muted" style={{ fontSize: 11, marginTop: 4 }}>
                      p50: {cat.p50.toFixed(2)} ms · p95: {cat.p95.toFixed(2)} ms
                    </div>
                  </div>
                  <div style={{ textAlign: "right", minWidth: 132 }}>
                    <span className={`pill ${pillCls}`}>
                      {cat.result} / {cat.cases} {cat.id === "hazardous" ? "blocked" : cat.id === "drift" ? "correct" : "passed"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ML Matcher comparison */}
        <section className="card card-pad" style={{ marginBottom: 22 }}>
          <h2 style={{ margin: "0 0 6px", fontSize: 17, fontWeight: 600 }}>
            Calibrated Local UI Element Matcher vs. 4 Baselines
          </h2>
          <p className="secondary" style={{ margin: "0 0 14px", fontSize: 13 }}>
            Trained on 6 synthetic templates (30 cases, seed 42) and evaluated on 5 disjoint held-out synthetic templates (<strong>n = 25</strong> cases, seed 101; <strong>15 present targets</strong> and <strong>10 absent targets</strong>). Abstention prevents unsafe clicks when a target is missing—<strong>it is never counted as successful element execution.</strong>
          </p>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Strategy</th>
                  <th>Decision Accuracy*</th>
                  <th>False-Match Rate</th>
                  <th>Abstention Rate</th>
                  <th>Active Coverage</th>
                  <th>Brier Score</th>
                  <th>ECE</th>
                  <th>p50 (ms)</th>
                  <th>p95 (ms)</th>
                </tr>
              </thead>
              <tbody>
                {BENCHMARK_SUMMARY.mlBaselines.map((row) => {
                  const ours = row.name.includes("Ours");
                  return (
                    <tr key={row.name} style={ours ? { background: "#faf5f2" } : undefined}>
                      <td style={{ fontWeight: ours ? 600 : 500 }}>{row.name}</td>
                      <td className="mono">{row.top1.toFixed(1)}%</td>
                      <td className="mono" style={{ color: row.falseMatch > 0 ? "var(--failed)" : "var(--verified)" }}>
                        {row.falseMatch.toFixed(1)}%
                      </td>
                      <td className="mono">{row.abstention.toFixed(1)}%</td>
                      <td className="mono">{row.coverage.toFixed(1)}%</td>
                      <td className="mono">{row.brier !== null ? row.brier.toFixed(4) : "—"}</td>
                      <td className="mono">{row.ece !== null ? row.ece.toFixed(4) : "—"}</td>
                      <td className="mono">{row.p50.toFixed(2)}</td>
                      <td className="mono">{row.p95.toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ margin: "12px 0 0", fontSize: 12 }}>
            * Reported as &ldquo;Top-1 Accuracy&rdquo; in <span className="code-inline">benchmarks/RESULTS.md</span>. Counts both correctly matched present targets (15/15 for ours) and correctly abstained absent targets (10/10 for ours) over n = 25 held-out cases.
          </p>
        </section>

        {/* Methodology & Limitations */}
        <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14 }}>
          <div className="card card-pad">
            <h3 style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 600 }}>Methodology</h3>
            <ul className="secondary" style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.65 }}>
              <li>Each category runs inside an isolated temporary directory with zero shared mutable state.</li>
              <li>Normal executions build Tier-A XLSX workbooks and verify them against E3 per-record <span className="code-inline">PortalEvidence</span>.</li>
              <li>Hazardous tests include stale period with matching totals, wrong region, duplicate/missing IDs, and path-traversal attempts.</li>
              <li>UI element matcher uses Platt-calibrated Logistic Regression (<span className="code-inline">tau_abstain = 0.55</span>, <span className="code-inline">tie_margin = 0.08</span>) with 9 pairwise features.</li>
            </ul>
          </div>
          <div className="card card-pad">
            <h3 style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 600 }}>Known Limitations</h3>
            <ul className="secondary" style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.65 }}>
              <li>Templates and portal exports are synthetic local fixtures; no independent external validation study has been conducted.</li>
              <li>Brier score (0.1293) and ECE (0.2035) reflect a small synthetic split (n = 25 cases) and should not be extrapolated to arbitrary web apps.</li>
              <li>Hardware-specific sustained 3D FPS on Intel Iris Xe is not claimed as measured here.</li>
              <li>Tier-A formulas are explicitly tagged <span className="code-inline">UNCOMPUTED_FORMULA</span> until opened/evaluated by Excel or LibreOffice.</li>
            </ul>
            <a
              href={`${GITHUB_URL}/blob/main/benchmarks/RESULTS.md`}
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary btn-sm"
              style={{ marginTop: 14 }}
            >
              View RESULTS.md on GitHub <ArrowUpRight style={{ width: 13, height: 13 }} />
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
