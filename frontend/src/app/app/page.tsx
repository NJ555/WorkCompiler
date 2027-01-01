"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  FileCode2,
  GitBranch,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useStudio } from "@/components/StudioContext";
import samples from "@/data/samples.json";
import {
  authFetch,
  formatShortHash,
  type StudioRunRecord,
  type StudioWorkflowSummary,
} from "@/lib/studio";

export default function WorkspaceOverviewPage() {
  const { connection, token, setAuthModalOpen, sessionRuns } = useStudio();
  const [workflows, setWorkflows] = useState<StudioWorkflowSummary[] | null>(null);
  const [runs, setRuns] = useState<StudioRunRecord[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLive = async () => {
    if (!token || connection !== "online") return;
    setLoading(true);
    setError(null);
    try {
      const [wfRes, runRes] = await Promise.all([
        authFetch("/v1/workflows", token),
        authFetch("/v1/runs?limit=10", token),
      ]);
      if (wfRes.status === 401 || runRes.status === 401) {
        setError("HTTP 401 — Operator bearer token was rejected by the coordinator.");
        return;
      }
      if (wfRes.ok) {
        const data = await wfRes.json();
        setWorkflows(data.workflows ?? []);
      }
      if (runRes.ok) {
        const data = await runRes.json();
        setRuns(data.runs ?? []);
      }
    } catch {
      setError("Could not reach the coordinator. Confirm the backend is running.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token && connection === "online") {
      loadLive();
    } else {
      setWorkflows(null);
      setRuns(null);
    }
  }, [token, connection]);

  const refPlan = samples.reference_plan;
  const displayedWorkflows: StudioWorkflowSummary[] =
    workflows ?? [
      {
        workflow_id: refPlan.workflow_id,
        revision: refPlan.revision,
        slug: refPlan.slug,
        state: "REFERENCE",
        plan_sha256: refPlan.plan_sha256,
        node_count: refPlan.nodes.length,
        minimum_evidence_level: refPlan.verification_rules.minimum_evidence_level,
      },
    ];

  const liveRuns = runs ?? sessionRuns;

  return (
    <AppShell
      title="Workspace Overview"
      breadcrumb="Overview"
      actions={
        <>
          {token && connection === "online" && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={loadLive} disabled={loading}>
              <RefreshCw style={{ width: 14, height: 14 }} />
              Refresh
            </button>
          )}
          <Link href="/app/compiler" className="btn btn-primary btn-sm">
            <FileCode2 style={{ width: 14, height: 14 }} />
            New Compilation
          </Link>
        </>
      }
    >
      {!token && (
        <div className="banner banner-info" style={{ marginBottom: 18, justifyContent: "space-between", flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <KeyRound style={{ width: 16, height: 16, flex: "none" }} />
            <span>
              Viewing public reference metadata. Authorize with your single-operator bearer token to inspect live coordinator workflows, compile drafts, and trigger verified runs.
            </span>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAuthModalOpen(true)}>
            Authorize session
          </button>
        </div>
      )}

      {error && (
        <div className="banner banner-failed" role="alert" style={{ marginBottom: 18 }}>
          {error}
        </div>
      )}

      {/* Honest status cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: 14,
          marginBottom: 22,
        }}
      >
        <div className="card card-pad">
          <div className="muted" style={{ fontSize: 12 }}>Coordinator status</div>
          <div style={{ fontSize: 20, fontWeight: 600, marginTop: 6, textTransform: "capitalize" }}>
            {connection}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            MCP &amp; external AI default off
          </div>
        </div>

        <div className="card card-pad">
          <div className="muted" style={{ fontSize: 12 }}>
            {workflows ? "Live workflow revisions" : "Reference contracts"}
          </div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 600, marginTop: 6 }}>
            {displayedWorkflows.length}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {workflows ? "Backed by SQLite WAL" : "Authorize for live catalog"}
          </div>
        </div>

        <div className="card card-pad">
          <div className="muted" style={{ fontSize: 12 }}>
            {runs ? "Coordinator runs" : "Session runs"}
          </div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 600, marginTop: 6 }}>
            {liveRuns.length}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {runs ? "Persisted execution receipts" : "2 sanitized samples available"}
          </div>
        </div>

        <div className="card card-pad">
          <div className="muted" style={{ fontSize: 12 }}>Runtime LLM calls</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 600, marginTop: 6 }}>
            0
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            Deterministic WIR v3.1 engine
          </div>
        </div>
      </div>

      {/* Available workflows */}
      <section className="card" style={{ marginBottom: 22 }}>
        <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Available Workflows</h2>
          <Link href="/app/workflows" className="secondary" style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 4 }}>
            View catalog <ArrowRight style={{ width: 13, height: 13 }} />
          </Link>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Workflow</th>
                <th>Revision</th>
                <th>State</th>
                <th>Evidence Floor</th>
                <th>Nodes</th>
                <th>Plan SHA-256</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {displayedWorkflows.map((wf) => (
                <tr key={`${wf.workflow_id}-v${wf.revision}`}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{wf.slug}</div>
                    <div className="mono muted" style={{ fontSize: 11.5 }}>{wf.workflow_id}</div>
                  </td>
                  <td className="mono">v{wf.revision}</td>
                  <td>
                    <span className={`pill ${wf.state === "PUBLISHED" ? "pill-verified" : wf.state === "DRAFT" ? "pill-warning" : "pill-neutral"}`}>
                      <span className="pill-dot" />
                      {wf.state}
                    </span>
                  </td>
                  <td className="mono" style={{ fontSize: 12 }}>
                    {wf.minimum_evidence_level ?? "—"}
                  </td>
                  <td className="mono">{wf.node_count}</td>
                  <td className="mono muted" style={{ fontSize: 12 }}>{formatShortHash(wf.plan_sha256)}</td>
                  <td style={{ textAlign: "right" }}>
                    <Link href={`/app/workflows/${wf.workflow_id}?rev=${wf.revision}`} className="btn btn-secondary btn-sm">
                      Inspect
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Recent real executions */}
      <section className="card" style={{ marginBottom: 22 }}>
        <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            {runs ? "Recent Coordinator Executions" : "Recent Executions"}
          </h2>
          <Link href="/app/runs" className="secondary" style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 4 }}>
            All runs &amp; samples <ArrowRight style={{ width: 13, height: 13 }} />
          </Link>
        </div>

        {liveRuns.length === 0 ? (
          <div style={{ padding: "32px 20px", textAlign: "center" }}>
            <Activity style={{ width: 22, height: 22, color: "var(--ink-muted)", marginBottom: 8 }} />
            <p style={{ margin: 0, fontWeight: 500 }}>No live execution history in this session</p>
            <p className="muted" style={{ margin: "6px 0 16px", fontSize: 13 }}>
              {token
                ? "Run a workflow from the Workflows page or inspect sanitized sample receipts."
                : "Authorize to load coordinator-backed SQLite receipts, or explore genuine sanitized sample receipts."}
            </p>
            <div style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
              <Link href="/app/workflows/wf_sales_west" className="btn btn-primary btn-sm">
                Open Sales West
              </Link>
              <Link href="/app/runs" className="btn btn-secondary btn-sm">
                Explore Sample Receipts
              </Link>
            </div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Run ID</th>
                  <th>Workflow</th>
                  <th>Inputs</th>
                  <th>State</th>
                  <th>Evidence</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {liveRuns.slice(0, 6).map((r) => (
                  <tr key={r.run_id}>
                    <td className="mono" style={{ fontSize: 12 }}>{r.run_id}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{r.workflow_id ?? "wf_sales_west"} v{r.revision ?? 1}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{r.inputs?.month ?? "—"} / {r.inputs?.region ?? "—"}</td>
                    <td>
                      <span className={`pill ${r.state === "SUCCEEDED" ? "pill-verified" : r.state === "FAILED" ? "pill-failed" : "pill-neutral"}`}>
                        <span className="pill-dot" />
                        {r.state}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>{r.evidence_level ?? "—"}</td>
                    <td style={{ textAlign: "right" }}>
                      <Link href={`/app/runs/${r.run_id}`} className="btn btn-secondary btn-sm">
                        Report
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Quick actions */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
        <Link href="/app/compiler" className="card card-pad" style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <FileCode2 style={{ color: "var(--accent)", marginTop: 2 }} />
          <div>
            <div style={{ fontWeight: 600 }}>Compiler Studio</div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>Review events, confirm ambiguous params, compile &amp; hash WIR drafts.</div>
          </div>
        </Link>
        <Link href="/app/workflows/wf_sales_west" className="card card-pad" style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <GitBranch style={{ color: "var(--ink)", marginTop: 2 }} />
          <div>
            <div style={{ fontWeight: 600 }}>Inspect Sales West DAG</div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>Examine contracts, grants, diffs, and run E3 or stale-export tests.</div>
          </div>
        </Link>
        <Link href="/benchmarks" className="card card-pad" style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <BarChart3 style={{ color: "var(--verified)", marginTop: 2 }} />
          <div>
            <div style={{ fontWeight: 600 }}>Benchmark Lab</div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>120-case verification results and ML abstention baselines.</div>
          </div>
        </Link>
      </div>
    </AppShell>
  );
}
