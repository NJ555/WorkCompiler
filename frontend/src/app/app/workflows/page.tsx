"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, FileCode2, KeyRound, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useStudio } from "@/components/StudioContext";
import samples from "@/data/samples.json";
import { authFetch, formatShortHash, type StudioWorkflowSummary } from "@/lib/studio";

export default function WorkflowsCatalogPage() {
  const { token, connection, setAuthModalOpen } = useStudio();
  const [items, setItems] = useState<StudioWorkflowSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!token || connection !== "online") return;
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch("/v1/workflows", token);
      if (res.status === 401) {
        setError("HTTP 401 — Bearer token rejected.");
        return;
      }
      if (!res.ok) {
        setError(`HTTP ${res.status} loading workflows.`);
        return;
      }
      const data = await res.json();
      setItems(data.workflows ?? []);
    } catch {
      setError("Could not reach coordinator.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token && connection === "online") load();
    else setItems(null);
  }, [token, connection]);

  const refPlan = samples.reference_plan;
  const rows: StudioWorkflowSummary[] = items ?? [
    {
      workflow_id: refPlan.workflow_id,
      revision: refPlan.revision,
      slug: refPlan.slug,
      state: "REFERENCE",
      plan_sha256: refPlan.plan_sha256,
      node_count: refPlan.nodes.length,
      minimum_evidence_level: refPlan.verification_rules.minimum_evidence_level,
      publish_mode: refPlan.verification_rules.publish_mode,
    },
  ];

  return (
    <AppShell
      title="Workflows"
      breadcrumb="Workflows"
      actions={
        <>
          {token && connection === "online" && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
              <RefreshCw style={{ width: 14, height: 14 }} />
              Refresh
            </button>
          )}
          <Link href="/app/compiler" className="btn btn-primary btn-sm">
            <FileCode2 style={{ width: 14, height: 14 }} />
            Compile Workflow
          </Link>
        </>
      }
    >
      {!items && (
        <div className="banner banner-info" style={{ marginBottom: 18, justifyContent: "space-between", flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <KeyRound style={{ width: 16, height: 16 }} />
            <span>Showing read-only reference contract. Authorize to view live SQLite revisions.</span>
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

      <div className="card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Slug / ID</th>
                <th>Revision</th>
                <th>State</th>
                <th>Evidence</th>
                <th>Publish Mode</th>
                <th>Nodes</th>
                <th>Plan Hash</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((wf) => (
                <tr key={`${wf.workflow_id}-${wf.revision}`}>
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
                  <td className="mono" style={{ fontSize: 12 }}>{wf.minimum_evidence_level ?? "—"}</td>
                  <td className="mono muted" style={{ fontSize: 11.5 }}>{wf.publish_mode ?? "—"}</td>
                  <td className="mono">{wf.node_count}</td>
                  <td className="mono muted" style={{ fontSize: 12 }}>{formatShortHash(wf.plan_sha256)}</td>
                  <td style={{ textAlign: "right" }}>
                    <Link href={`/app/workflows/${wf.workflow_id}?rev=${wf.revision}`} className="btn btn-secondary btn-sm">
                      Open <ArrowRight style={{ width: 13, height: 13 }} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
