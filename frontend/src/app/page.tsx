"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  FileCheck2,
  GitBranch,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { ProductFlowVisual } from "@/components/ProductFlowVisual";
import samples from "@/data/samples.json";
import { GITHUB_URL, formatPaise, formatShortHash } from "@/lib/studio";

const STAGES = [
  {
    num: "01",
    title: "Demonstrate",
    benefit: "Record a workflow once with secrets stripped automatically.",
    tech: "DOM_SELECT / DOM_FILL · redacted",
    tone: "neutral",
  },
  {
    num: "02",
    title: "Compile",
    benefit: "Turn actions into a typed, hash-locked contract before anything runs.",
    tech: "wir.v3.1 · plan_sha256",
    tone: "accent",
  },
  {
    num: "03",
    title: "Execute",
    benefit: "Replay approved steps predictably—no brittle AI loops in production.",
    tech: "allowlisted ops · fenced leases",
    tone: "neutral",
  },
  {
    num: "04",
    title: "Verify",
    benefit: "Check every row and total independently against the source portal.",
    tech: "E1 / E2 / E3 decoupled verifier",
    tone: "verified",
  },
  {
    num: "05",
    title: "Publish",
    benefit: "Deliver the final spreadsheet only when every check passes.",
    tech: "os.link atomic no-overwrite",
    tone: "verified",
  },
];

const GUARANTEES = [
  {
    icon: Terminal,
    title: "Zero runtime LLM calls",
    body: "Normal executions run compiled deterministic steps only—no token drift, latency spikes, or unpredictable agent retries.",
  },
  {
    icon: GitBranch,
    title: "Immutable workflow revisions",
    body: "Once approved, a revision is frozen in SQLite WAL with canonical serialization and a stable SHA-256 contract digest.",
  },
  {
    icon: FileCheck2,
    title: "Completely decoupled verification",
    body: "verifier.py imports zero transformation code. Phase A catches bad exports; Phase B catches spreadsheet defects.",
  },
  {
    icon: Lock,
    title: "Atomic no-overwrite publishing",
    body: "Commits use hard-linked staging with fsync, SHA-256 re-checks, and monotonic fence tokens—never silent os.replace.",
  },
  {
    icon: ShieldAlert,
    title: "Safe abstention on UI drift",
    body: "During repair mode, the local element matcher abstains when targets disappear instead of clicking the wrong button.",
  },
  {
    icon: ShieldCheck,
    title: "Locked-down defaults",
    body: "MCP and external runtime AI stay disabled by default. API reads and mutations require single-operator bearer auth.",
  },
];

export default function LandingPage() {
  const [compareMode, setCompareMode] = useState<"ok" | "stale">("ok");
  const ok = samples.sample_receipts.succeeded;
  const stale = samples.sample_receipts.stale_rejected;
  const active = compareMode === "ok" ? ok : stale;
  const isOk = compareMode === "ok";

  return (
    <div style={{ minHeight: "100svh", background: "var(--bg)" }}>
      <header className="pub-header">
        <div className="container pub-header-inner">
          <Link href="/" className="brand">
            <BrandMark size={26} />
            <span>WorkCompiler</span>
          </Link>

          <nav className="pub-nav" aria-label="Primary navigation">
            <a href="#how-it-works">How it works</a>
            <a href="#verification">Verification</a>
            <Link href="/benchmarks">Benchmarks</Link>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              GitHub <ArrowUpRight style={{ width: 13.5, height: 13.5 }} />
            </a>
          </nav>

          <div className="pub-actions">
            <Link href="/app/runs" className="btn btn-secondary">
              Explore Demo
            </Link>
            <Link href="/app" className="btn btn-primary">
              Launch Workbench
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="hero-section">
          <div className="container">
            <div className="hero-grid">
              <div>
                <span className="eyebrow">The Verification Studio · WIR v3.1</span>
                <h1 className="display-h1" style={{ marginTop: 16 }}>
                  Automate the work.
                  <br />
                  Verify the result.
                </h1>
                <p className="lead" style={{ marginTop: 20 }}>
                  Turn repetitive browser-to-spreadsheet workflows into typed contracts that execute deterministically, prove their output against the source portal, and refuse to publish stale or corrupted data.
                </p>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 30 }}>
                  <Link href="/app" className="btn btn-primary btn-lg">
                    Launch Workbench
                    <ArrowRight />
                  </Link>
                  <Link href="/app/runs" className="btn btn-secondary btn-lg">
                    Explore Demo
                  </Link>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "10px 22px",
                    marginTop: 24,
                    fontSize: 13,
                    color: "var(--ink-muted)",
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <CheckCircle2 style={{ width: 14, height: 14, color: "var(--verified)" }} />
                    0 runtime LLM calls
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <CheckCircle2 style={{ width: 14, height: 14, color: "var(--verified)" }} />
                    E1–E3 verification
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <CheckCircle2 style={{ width: 14, height: 14, color: "var(--verified)" }} />
                    No-overwrite commit
                  </span>
                </div>
              </div>

              <ProductFlowVisual />
            </div>
          </div>
        </section>

        {/* Connected Process Band */}
        <section id="how-it-works" className="process-band">
          <div className="container">
            <div style={{ maxWidth: 640 }}>
              <span className="eyebrow eyebrow-neutral">Deterministic pipeline</span>
              <h2 className="section-h2" style={{ marginTop: 8 }}>
                Five bounded stages from trace to spreadsheet
              </h2>
            </div>

            <div className="process-rail">
              {STAGES.map((s) => (
                <div key={s.num} className="process-node" data-tone={s.tone}>
                  <div className="process-dot">{s.num}</div>
                  <h3>{s.title}</h3>
                  <p>{s.benefit}</p>
                  <div className="process-tech">{s.tech}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Verified vs Blocked Highlight */}
        <section id="verification" style={{ padding: "76px 0 64px" }}>
          <div className="container">
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "flex-end",
                justifyContent: "space-between",
                gap: 20,
                marginBottom: 28,
              }}
            >
              <div>
                <span className="eyebrow eyebrow-neutral">Recorded fixture evidence · No token required</span>
                <h2 className="section-h2" style={{ marginTop: 8 }}>
                  See why bad exports never reach your folder
                </h2>
              </div>

              <div
                role="tablist"
                aria-label="Compare execution outcomes"
                style={{
                  display: "inline-flex",
                  padding: 4,
                  borderRadius: 9,
                  background: "#e8e4da",
                  border: "1px solid var(--border)",
                  gap: 3,
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isOk}
                  className={`btn btn-sm ${isOk ? "btn-primary" : "btn-ghost"}`}
                  onClick={() => setCompareMode("ok")}
                >
                  <CheckCircle2 style={{ width: 14, height: 14 }} />
                  Verified E3 Run
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isOk}
                  className={`btn btn-sm ${!isOk ? "btn-primary" : "btn-ghost"}`}
                  onClick={() => setCompareMode("stale")}
                >
                  <XCircle style={{ width: 14, height: 14 }} />
                  Stale-Export Blocked
                </button>
              </div>
            </div>

            <div
              className="card"
              style={{
                overflow: "hidden",
                borderColor: isOk ? "#bdd6c8" : "#e2baba",
                boxShadow: "0 12px 32px -16px rgba(32, 37, 34, 0.12)",
              }}
            >
              {/* Status Strip */}
              <div
                style={{
                  padding: "16px 26px",
                  background: isOk ? "var(--verified-soft)" : "var(--failed-soft)",
                  borderBottom: `1px solid ${isOk ? "#c6ddd0" : "#e6c6c6"}`,
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {isOk ? (
                    <ShieldCheck style={{ width: 20, height: 20, color: "var(--verified)" }} />
                  ) : (
                    <XCircle style={{ width: 20, height: 20, color: "var(--failed)" }} />
                  )}
                  <div>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: 15,
                        color: isOk ? "#1d4a33" : "#842626",
                      }}
                    >
                      {isOk
                        ? "Verified & atomically published"
                        : "Publication blocked — stale source export caught"}
                    </div>
                    <div style={{ fontSize: 12.5, color: isOk ? "#2d6046" : "#8e3a3a" }}>
                      {isOk
                        ? "Every row reconciled against independent portal evidence before commit."
                        : stale.message}
                    </div>
                  </div>
                </div>
                <span className="mono" style={{ fontSize: 11.5, color: isOk ? "#286044" : "#842626" }}>
                  {active.run_id}
                </span>
              </div>

              {/* Human-Readable Evidence Grid */}
              <div style={{ padding: "26px" }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: 18,
                    marginBottom: 22,
                  }}
                >
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>Requested scope</div>
                    <div style={{ fontSize: 17, fontWeight: 600, marginTop: 4 }} className="mono">
                      {active.inputs?.month} / {active.inputs?.region}
                    </div>
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>Evidence check</div>
                    <div style={{ fontSize: 17, fontWeight: 600, marginTop: 4 }} className="mono">
                      {active.evidence_level}
                    </div>
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {isOk ? "Reconciled output" : "Fault attribution"}
                    </div>
                    <div
                      style={{
                        fontSize: 17,
                        fontWeight: 600,
                        marginTop: 4,
                        color: isOk ? "var(--verified)" : "var(--failed)",
                      }}
                      className="mono"
                    >
                      {isOk ? `${ok.row_count} rows · ${formatPaise(ok.total_paise)}` : stale.fault_attribution}
                    </div>
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {isOk ? "Published artifact" : "Publication status"}
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 600, marginTop: 6 }} className="mono">
                      {isOk ? formatShortHash(ok.sha256) : "Blocked (no file promoted)"}
                    </div>
                  </div>
                </div>

                {/* Human-readable verification checklist */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                    gap: 10,
                    padding: 16,
                    borderRadius: 10,
                    background: "var(--surface-muted)",
                    border: "1px solid var(--border)",
                    fontSize: 13,
                  }}
                >
                  {(isOk
                    ? [
                        { pass: true, text: "Exported period matches 2026-04" },
                        { pass: true, text: "All 3 records match portal evidence" },
                        { pass: true, text: "No Excel error tokens detected" },
                        { pass: true, text: "Atomic no-overwrite commit succeeded" },
                      ]
                    : [
                        { pass: true, text: "Browser capture & CSV staging completed" },
                        { pass: false, text: "Row STALE001 carried period 2026-03" },
                        { pass: false, text: "Downstream build & verify blocked" },
                        { pass: false, text: "Output directory remained untouched" },
                      ]
                  ).map((item) => (
                    <div key={item.text} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      {item.pass ? (
                        <CheckCircle2 style={{ width: 15, height: 15, color: "var(--verified)" }} />
                      ) : (
                        <XCircle style={{ width: 15, height: 15, color: "var(--failed)" }} />
                      )}
                      <span style={{ color: "var(--ink)" }}>{item.text}</span>
                    </div>
                  ))}
                </div>

                {/* Secondary expandable raw JSON */}
                <div
                  style={{
                    marginTop: 18,
                    paddingTop: 16,
                    borderTop: "1px solid var(--border)",
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 12,
                  }}
                >
                  <details className="json-disclosure" style={{ flex: "1 1 320px" }}>
                    <summary>
                      <ChevronDown style={{ width: 14, height: 14 }} />
                      Inspect raw sanitized receipt JSON
                    </summary>
                    <pre className="code-box" style={{ marginTop: 12, maxHeight: 280 }}>
                      {JSON.stringify(active, null, 2)}
                    </pre>
                  </details>

                  <Link href={`/app/runs/${active.run_id}`} className="btn btn-secondary btn-sm">
                    Open full report
                    <ArrowRight style={{ width: 13, height: 13 }} />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Open Guarantee Ledger (distinct visual rhythm) */}
        <section style={{ padding: "24px 0 64px" }}>
          <div className="container">
            <div style={{ maxWidth: 640 }}>
              <span className="eyebrow eyebrow-neutral">Documented architecture</span>
              <h2 className="section-h2" style={{ marginTop: 8 }}>
                Engineered invariants, not prompt promises
              </h2>
            </div>

            <div className="guarantee-ledger">
              {GUARANTEES.map((g) => {
                const Icon = g.icon;
                return (
                  <div key={g.title} className="guarantee-row">
                    <div className="guarantee-icon">
                      <Icon style={{ width: 15, height: 15 }} />
                    </div>
                    <div>
                      <h3 style={{ margin: "0 0 4px", fontSize: 15.5, fontWeight: 600 }}>
                        {g.title}
                      </h3>
                      <p className="secondary" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.58 }}>
                        {g.body}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* High-Contrast Graphite Benchmark Band */}
        <section className="bench-band">
          <div className="container">
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "flex-end",
                justifyContent: "space-between",
                gap: 18,
              }}
            >
              <div>
                <span className="eyebrow" style={{ color: "#d69477" }}>
                  benchmarks/RESULTS.md · CPU-only local evaluation
                </span>
                <h2 className="section-h2" style={{ marginTop: 10, color: "#faf8f4" }}>
                  120-case reproducible benchmark
                </h2>
              </div>
              <Link
                href="/benchmarks"
                className="btn"
                style={{
                  background: "#f5f3ee",
                  color: "#202522",
                  borderColor: "#f5f3ee",
                }}
              >
                Open Benchmark Lab
                <ArrowRight />
              </Link>
            </div>

            <div className="bench-stat-grid">
              <div className="bench-stat">
                <div className="bench-stat-num" style={{ color: "#7fd1a6" }}>50/50</div>
                <div className="bench-stat-label">Valid normal runs passed</div>
                <div className="bench-stat-sub">p50 174.3 ms · p95 255.7 ms · E3 reconciled</div>
              </div>
              <div className="bench-stat">
                <div className="bench-stat-num" style={{ color: "#7fd1a6" }}>30/30</div>
                <div className="bench-stat-label">Hazardous cases blocked</div>
                <div className="bench-stat-sub">Positive safety result · 0.0% false-green rate</div>
              </div>
              <div className="bench-stat">
                <div className="bench-stat-num" style={{ color: "#f5f3ee" }}>25/25</div>
                <div className="bench-stat-label">UI-drift decisions correct</div>
                <div className="bench-stat-sub">15 matched · 10 safely abstained · 0 false matches</div>
              </div>
              <div className="bench-stat">
                <div className="bench-stat-num" style={{ color: "#f5f3ee" }}>15/15</div>
                <div className="bench-stat-label">Legitimate edge cases passed</div>
                <div className="bench-stat-sub">0.0% false-block rate · sanitized names &amp; empty reports</div>
              </div>
            </div>

            <p style={{ margin: "24px 0 0", fontSize: 12.5, color: "#9da6a0" }}>
              Reproduce locally with{" "}
              <code
                className="mono"
                style={{
                  background: "rgba(255,255,255,0.08)",
                  padding: "2px 6px",
                  borderRadius: 4,
                  color: "#e6e3dc",
                }}
              >
                python benchmarks/run_benchmark.py
              </code>
              . Synthetic fixtures only; no external validation or GPU FPS claims are implied.
            </p>
          </div>
        </section>
      </main>

      <footer className="pub-footer">
        <div
          className="container"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 28,
            alignItems: "start",
            fontSize: 13.5,
            color: "var(--ink-secondary)",
          }}
        >
          <div>
            <div className="brand" style={{ marginBottom: 10 }}>
              <BrandMark size={22} />
              <span>WorkCompiler</span>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.6, maxWidth: 340 }}>
              Local-first deterministic workflow compiler (PRD v3.1). Single-operator control plane with MCP and external runtime AI disabled by default.
            </p>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="eyebrow eyebrow-neutral" style={{ marginBottom: 2 }}>Workspace</span>
            <Link href="/app">Overview</Link>
            <Link href="/app/compiler">Compiler Studio</Link>
            <Link href="/app/workflows">Workflows</Link>
            <Link href="/app/runs">Runs &amp; Evidence</Link>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="eyebrow eyebrow-neutral" style={{ marginBottom: 2 }}>Evidence</span>
            <Link href="/benchmarks">Benchmark Lab</Link>
            <a href={`${GITHUB_URL}/blob/main/benchmarks/RESULTS.md`} target="_blank" rel="noreferrer">
              RESULTS.md
            </a>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              GitHub Repository
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
