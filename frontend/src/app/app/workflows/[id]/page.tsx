"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  GitCompare,
  KeyRound,
  Package,
  Play,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useStudio } from "@/components/StudioContext";
import { WirDagView } from "@/components/WirDagView";
import samples from "@/data/samples.json";
import {
  authFetch,
  type StudioRunRecord,
  type WirPlan,
} from "@/lib/studio";

function WorkflowDetailInner() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const workflowId = decodeURIComponent(params.id);
  const requestedRev = Number(search.get("rev") || "1") || 1;

  const { token, connection, apiBase, setAuthModalOpen, addSessionRun } = useStudio();
  const [revisions, setRevisions] = useState<number[]>([requestedRev]);
  const [activeRev, setActiveRev] = useState<number>(requestedRev);
  const [revState, setRevState] = useState<string>("REFERENCE");
  const [plan, setPlan] = useState<WirPlan>(samples.reference_plan as unknown as WirPlan);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(samples.reference_plan.nodes[0].node_id);
  const [showJson, setShowJson] = useState(false);

  // Execution form
  const [month, setMonth] = useState("2026-04");
  const [region, setRegion] = useState("West");
  const [running, setRunning] = useState(false);
  const [execError, setExecError] = useState<string | null>(null);
  const [lastReceipt, setLastReceipt] = useState<StudioRunRecord | null>(null);

  // Diff & package inspection (P1)
  const [diffResult, setDiffResult] = useState<Record<string, unknown> | null>(null);
  const [pkgResult, setPkgResult] = useState<Record<string, unknown> | null>(null);
  const [toolError, setToolError] = useState<string | null>(null);

  useEffect(() => {
    setActiveRev(requestedRev);
  }, [requestedRev]);

  useEffect(() => {
    if (!token || connection !== "online") {
      if (workflowId === samples.reference_plan.workflow_id) {
        setPlan(samples.reference_plan as unknown as WirPlan);
        setRevState("REFERENCE");
        setSelectedNodeId(samples.reference_plan.nodes[0].node_id);
      }
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const listRes = await authFetch("/v1/workflows", token);
        if (listRes.ok && !cancelled) {
          const listData = await listRes.json();
          const matching = (listData.workflows ?? [])
            .filter((w: { workflow_id: string }) => w.workflow_id === workflowId)
            .map((w: { revision: number }) => w.revision)
            .sort((a: number, b: number) => a - b);
          if (matching.length) setRevisions(matching);
        }
        const res = await authFetch(`/v1/workflows/${encodeURIComponent(workflowId)}/versions/${activeRev}`, token);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        setPlan(data.plan);
        setRevState(data.state);
        if (data.plan?.nodes?.length) setSelectedNodeId(data.plan.nodes[0].node_id);
      } catch {
        // leave existing view
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workflowId, activeRev, token, connection]);

  const selectedNode = plan.nodes.find((n) => n.node_id === selectedNodeId) ?? plan.nodes[0];

  const triggerRun = async (stale: boolean) => {
    if (!token) {
      setAuthModalOpen(true);
      return;
    }
    setRunning(true);
    setExecError(null);
    setLastReceipt(null);
    try {
      const portalUrl = `${apiBase}/portal${stale ? "?stale=1" : ""}`;
      const res = await authFetch(
        `/v1/workflows/${encodeURIComponent(workflowId)}/versions/${activeRev}/runs`,
        token,
        {
          method: "POST",
          headers: { "Idempotency-Key": `studio-${stale ? "stale" : "e3"}-${crypto.randomUUID()}` },
          body: JSON.stringify({ month, region, portal_url: portalUrl }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setExecError(`HTTP ${res.status}: ${typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail ?? "Run failed.")}`);
        return;
      }
      const record: StudioRunRecord = {
        ...data,
        workflow_id: workflowId,
        revision: activeRev,
        inputs: { month, region },
      };
      setLastReceipt(record);
      addSessionRun(record);
    } catch {
      setExecError("Could not reach coordinator. Outcome unknown — check before retrying.");
    } finally {
      setRunning(false);
    }
  };

  const runDiff = async () => {
    if (!token || revisions.length < 2) return;
    setToolError(null);
    try {
      const from = revisions[0];
      const to = revisions[revisions.length - 1];
      const res = await authFetch(
        `/v1/workflows/${encodeURIComponent(workflowId)}/diff?from_rev=${from}&to_rev=${to}`,
        token,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToolError(`Diff failed: HTTP ${res.status}`);
        return;
      }
      setDiffResult(data);
    } catch {
      setToolError("Could not fetch revision diff.");
    }
  };

  const runExportInspect = async () => {
    if (!token) return;
    setToolError(null);
    try {
      const expRes = await authFetch("/v1/packages/export", token, {
        method: "POST",
        body: JSON.stringify({ workflow_id: workflowId, revision: activeRev }),
      });
      const expData = await expRes.json().catch(() => ({}));
      if (!expRes.ok) {
        setToolError(`Export failed: HTTP ${expRes.status}`);
        return;
      }
      const inspRes = await authFetch("/v1/packages/inspect", token, {
        method: "POST",
        body: JSON.stringify({ package_path: expData.package_path }),
      });
      const inspData = await inspRes.json().catch(() => ({}));
      if (!inspRes.ok) {
        setToolError(`Inspect failed: HTTP ${inspRes.status}`);
        return;
      }
      setPkgResult(inspData);
    } catch {
      setToolError("Package export/inspect failed.");
    }
  };

  return (
    <AppShell
      title={`${plan.slug} · v${activeRev}`}
      breadcrumb={workflowId}
      actions={
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span className={`pill ${revState === "PUBLISHED" ? "pill-verified" : revState === "DRAFT" ? "pill-warning" : "pill-neutral"}`}>
            <span className="pill-dot" />
            {revState}
          </span>
          {revisions.length > 1 && (
            <select
              className="select mono"
              aria-label="Select revision"
              value={activeRev}
              onChange={(e) => {
                const next = Number(e.target.value);
                setActiveRev(next);
                router.replace(`/app/workflows/${encodeURIComponent(workflowId)}?rev=${next}`);
              }}
            >
              {revisions.map((r) => (
                <option key={r} value={r}>v{r}</option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowJson((v) => !v)}
          >
            {showJson ? "Hide Plan JSON" : "View Plan JSON"}
          </button>
        </div>
      }
    >
      {/* Plan metadata & hash */}
      <div className="card card-pad" style={{ marginBottom: 18 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14, fontSize: 12.5 }}>
          <div>
            <div className="muted">Workflow ID</div>
            <div className="mono" style={{ fontWeight: 500, marginTop: 2 }}>{plan.workflow_id}</div>
          </div>
          <div>
            <div className="muted">Schema</div>
            <div className="mono" style={{ fontWeight: 500, marginTop: 2 }}>{plan.wir_schema_version}</div>
          </div>
          <div>
            <div className="muted">Evidence floor</div>
            <div className="mono" style={{ fontWeight: 500, marginTop: 2 }}>
              {plan.verification_rules?.minimum_evidence_level ?? "—"}
            </div>
          </div>
          <div>
            <div className="muted">Publish mode</div>
            <div className="mono" style={{ fontWeight: 500, marginTop: 2 }}>
              {plan.verification_rules?.publish_mode ?? "—"}
            </div>
          </div>
        </div>
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)", fontSize: 12 }}>
          <span className="muted">Canonical plan_sha256: </span>
          <code className="mono" style={{ wordBreak: "break-all" }}>{plan.plan_sha256 ?? "—"}</code>
        </div>
      </div>

      {/* Execute bar */}
      <section className="card card-pad" style={{ marginBottom: 18 }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 14 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
            <label className="field">
              <span className="field-label">Period (month)</span>
              <select className="select mono" value={month} onChange={(e) => setMonth(e.target.value)} disabled={running}>
                <option value="2026-03">2026-03 (March)</option>
                <option value="2026-04">2026-04 (April)</option>
                <option value="2026-05">2026-05 (May)</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Region</span>
              <select className="select mono" value={region} onChange={(e) => setRegion(e.target.value)} disabled={running}>
                <option value="North">North</option>
                <option value="West">West</option>
                <option value="South">South</option>
              </select>
            </label>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={running || connection !== "online"}
              onClick={() => triggerRun(true)}
            >
              <ShieldAlert style={{ color: "var(--warning)" }} />
              Test Stale Export
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={running || connection !== "online"}
              onClick={() => triggerRun(false)}
            >
              <Play style={{ width: 14, height: 14 }} />
              {running ? "Running…" : "Run E3 Workflow"}
            </button>
          </div>
        </div>

        {!token && (
          <div style={{ marginTop: 12, fontSize: 12.5, color: "var(--ink-muted)", display: "flex", alignItems: "center", gap: 8 }}>
            <KeyRound style={{ width: 14, height: 14 }} />
            <span>Authorization required to execute runs.</span>
            <button type="button" className="btn btn-ghost btn-sm" style={{ height: 24, padding: "0 8px", textDecoration: "underline" }} onClick={() => setAuthModalOpen(true)}>
              Set token
            </button>
          </div>
        )}

        {execError && (
          <div className="banner banner-failed" role="alert" style={{ marginTop: 12 }}>
            <AlertTriangle style={{ width: 16, height: 16 }} />
            <span>{execError}</span>
          </div>
        )}

        {lastReceipt && (
          <div className={`banner ${lastReceipt.state === "SUCCEEDED" ? "banner-verified" : "banner-failed"}`} role="status" style={{ marginTop: 12, justifyContent: "space-between", flexWrap: "wrap", alignItems: "center" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {lastReceipt.state === "SUCCEEDED" ? <ShieldCheck style={{ width: 16, height: 16 }} /> : <AlertTriangle style={{ width: 16, height: 16 }} />}
              <span>
                <strong>{lastReceipt.state}</strong> · <span className="mono">{lastReceipt.run_id}</span>
                {lastReceipt.error_code ? ` · ${lastReceipt.error_code}` : ` · ${lastReceipt.evidence_level}`}
              </span>
            </div>
            <Link href={`/app/runs/${lastReceipt.run_id}`} className="btn btn-secondary btn-sm">
              Open verification report <ArrowRight style={{ width: 13, height: 13 }} />
            </Link>
          </div>
        )}
      </section>

      {/* DAG + Node Inspector */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.55fr) minmax(290px, 0.95fr)", gap: 16, alignItems: "start", marginBottom: 18 }}>
        <WirDagView nodes={plan.nodes} selectedId={selectedNode.node_id} onSelect={setSelectedNodeId} />

        <aside className="card card-pad" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <span className="eyebrow eyebrow-neutral">Selected contract node</span>
            <h2 style={{ margin: "6px 0 4px", fontSize: 16, fontWeight: 600 }} className="mono">
              {selectedNode.node_id}
            </h2>
            <div className="mono" style={{ fontSize: 12, color: "var(--accent)" }}>
              {selectedNode.op}
            </div>
          </div>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <div className="field-label" style={{ marginBottom: 4 }}>Dependencies</div>
            {selectedNode.depends_on.length === 0 ? (
              <span className="muted" style={{ fontSize: 12 }}>None (entry node)</span>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {selectedNode.depends_on.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className="btn btn-secondary btn-sm mono"
                    style={{ height: 24, fontSize: 11, padding: "0 7px" }}
                    onClick={() => setSelectedNodeId(d)}
                  >
                    {d}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <div className="field-label" style={{ marginBottom: 4 }}>Inputs</div>
            <pre className="code-box" style={{ fontSize: 11 }}>{JSON.stringify(selectedNode.inputs, null, 2)}</pre>
          </div>

          <div>
            <div className="field-label" style={{ marginBottom: 4 }}>Outputs</div>
            <pre className="code-box" style={{ fontSize: 11 }}>{JSON.stringify(selectedNode.outputs, null, 2)}</pre>
          </div>

          <div>
            <div className="field-label" style={{ marginBottom: 4 }}>Declared permissions</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {selectedNode.permissions_required.map((p) => (
                <code key={p} className="code-inline" style={{ fontSize: 11 }}>{p}</code>
              ))}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 10, fontSize: 11.5 }}>
            <div>
              <div className="field-label" style={{ marginBottom: 4 }}>Preconditions</div>
              <ul style={{ margin: 0, paddingLeft: 16 }} className="secondary">
                {selectedNode.preconditions.map((c) => <li key={c} className="mono">{c}</li>)}
              </ul>
            </div>
            <div>
              <div className="field-label" style={{ marginBottom: 4 }}>Postconditions</div>
              <ul style={{ margin: 0, paddingLeft: 16 }} className="secondary">
                {selectedNode.postconditions.map((c) => <li key={c} className="mono">{c}</li>)}
              </ul>
            </div>
          </div>
        </aside>
      </div>

      {/* P1 tools: Diff & Safe Package Inspection */}
      {token && connection === "online" && (
        <section className="card card-pad" style={{ marginBottom: 18 }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Revision Diff &amp; Package Inspection</h2>
              <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>
                Uses real <span className="code-inline">diff_wir_plans</span> and inert <span className="code-inline">.wcpkg</span> inspection (<span className="code-inline">executed_code: false</span>).
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-secondary btn-sm" disabled={revisions.length < 2} onClick={runDiff}>
                <GitCompare style={{ width: 14, height: 14 }} />
                Compare v{revisions[0]} → v{revisions[revisions.length - 1]}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={runExportInspect}>
                <Package style={{ width: 14, height: 14 }} />
                Export &amp; Inspect .wcpkg
              </button>
            </div>
          </div>
          {toolError && <p style={{ color: "var(--failed)", fontSize: 12.5, margin: "10px 0 0" }}>{toolError}</p>}
          {diffResult && <pre className="code-box" style={{ marginTop: 12, maxHeight: 220 }}>{JSON.stringify(diffResult, null, 2)}</pre>}
          {pkgResult && <pre className="code-box" style={{ marginTop: 12, maxHeight: 220 }}>{JSON.stringify(pkgResult, null, 2)}</pre>}
        </section>
      )}

      {showJson && (
        <section className="card card-pad">
          <div className="field-label" style={{ marginBottom: 8 }}>Full WIR v3.1 JSON</div>
          <pre className="code-box" style={{ maxHeight: 420 }}>{JSON.stringify(plan, null, 2)}</pre>
        </section>
      )}
    </AppShell>
  );
}

export default function WorkflowDetailPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, color: "#69706b" }}>Loading workflow…</div>}>
      <WorkflowDetailInner />
    </Suspense>
  );
}
