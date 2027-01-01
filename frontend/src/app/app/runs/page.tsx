"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Download, RefreshCw, Search, Upload } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useStudio } from "@/components/StudioContext";
import samples from "@/data/samples.json";
import { authFetch, formatShortHash, type StudioRunRecord } from "@/lib/studio";

const SAMPLE_RUNS: StudioRunRecord[] = [
  samples.sample_receipts.succeeded as unknown as StudioRunRecord,
  samples.sample_receipts.stale_rejected as unknown as StudioRunRecord,
];

export default function RunsPage() {
  const { token, connection, sessionRuns, importSessionRuns } = useStudio();
  const [serverRuns, setServerRuns] = useState<StudioRunRecord[] | null>(null);
  const [filter, setFilter] = useState<"ALL" | "SUCCEEDED" | "FAILED">("ALL");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadRuns = async () => {
    if (!token || connection !== "online") return;
    setLoading(true);
    try {
      const res = await authFetch("/v1/runs?limit=100", token);
      if (res.ok) {
        const data = await res.json();
        setServerRuns(data.runs ?? []);
      }
    } catch {
      // handled silently with empty state
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token && connection === "online") loadRuns();
    else setServerRuns(null);
  }, [token, connection]);

  const combinedLive: StudioRunRecord[] = [];
  const seen = new Set<string>();
  for (const r of [...(serverRuns ?? []), ...sessionRuns]) {
    if (!seen.has(r.run_id)) {
      seen.add(r.run_id);
      combinedLive.push(r);
    }
  }

  const matches = (r: StudioRunRecord) => {
    if (filter !== "ALL" && r.state !== filter) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      return (
        r.run_id.toLowerCase().includes(q) ||
        (r.error_code ?? "").toLowerCase().includes(q) ||
        (r.inputs?.month ?? "").toLowerCase().includes(q) ||
        (r.inputs?.region ?? "").toLowerCase().includes(q)
      );
    }
    return true;
  };

  const exportReceipts = () => {
    const payload = JSON.stringify(combinedLive, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "workcompiler-session-receipts.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      importSessionRuns(list);
      setNotice(`Imported ${list.length} receipt(s) into session index.`);
    } catch {
      setNotice("Invalid JSON receipt file.");
    } finally {
      e.target.value = "";
    }
  };

  const renderTable = (rows: StudioRunRecord[], emptyText: string) =>
    rows.length === 0 ? (
      <div style={{ padding: "26px 20px", textAlign: "center" }} className="muted">
        {emptyText}
      </div>
    ) : (
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Run ID</th>
              <th>Revision</th>
              <th>Inputs</th>
              <th>State</th>
              <th>Evidence</th>
              <th>Fault / Error</th>
              <th>SHA-256</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.run_id}>
                <td className="mono" style={{ fontSize: 12, fontWeight: 500 }}>{r.run_id}</td>
                <td className="mono" style={{ fontSize: 12 }}>
                  {r.workflow_id ?? "wf_sales_west"} v{r.revision ?? 1}
                </td>
                <td className="mono" style={{ fontSize: 12 }}>
                  {r.inputs?.month ?? "—"} / {r.inputs?.region ?? "—"}
                </td>
                <td>
                  <span className={`pill ${r.state === "SUCCEEDED" ? "pill-verified" : r.state === "FAILED" ? "pill-failed" : "pill-neutral"}`}>
                    <span className="pill-dot" />
                    {r.state}
                  </span>
                </td>
                <td className="mono" style={{ fontSize: 12 }}>{r.evidence_level ?? "—"}</td>
                <td className="mono" style={{ fontSize: 11.5, color: r.error_code ? "var(--failed)" : "var(--ink-muted)" }}>
                  {r.error_code ?? r.fault_attribution ?? "—"}
                </td>
                <td className="mono muted" style={{ fontSize: 11.5 }}>{formatShortHash(r.sha256)}</td>
                <td style={{ textAlign: "right" }}>
                  <Link href={`/app/runs/${r.run_id}`} className="btn btn-secondary btn-sm">
                    Report <ArrowRight style={{ width: 13, height: 13 }} />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );

  return (
    <AppShell
      title="Runs & Verification Evidence"
      breadcrumb="Runs"
      actions={
        <>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={handleImport} />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
            <Upload style={{ width: 14, height: 14 }} />
            Import JSON
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={combinedLive.length === 0} onClick={exportReceipts}>
            <Download style={{ width: 14, height: 14 }} />
            Export JSON
          </button>
          {token && connection === "online" && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={loadRuns} disabled={loading}>
              <RefreshCw style={{ width: 14, height: 14 }} />
              Refresh
            </button>
          )}
        </>
      }
    >
      {notice && (
        <div className="banner banner-info" role="status" style={{ marginBottom: 16 }}>
          {notice}
        </div>
      )}

      {/* Filters */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 6 }}>
          {(["ALL", "SUCCEEDED", "FAILED"] as const).map((f) => (
            <button
              key={f}
              type="button"
              className={`btn btn-sm ${filter === f ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setFilter(f)}
            >
              {f === "ALL" ? "All states" : f}
            </button>
          ))}
        </div>
        <div style={{ position: "relative", minWidth: 240 }}>
          <Search style={{ position: "absolute", left: 10, top: 10, color: "var(--ink-muted)", width: 15, height: 15 }} />
          <input
            className="input"
            style={{ width: "100%", paddingLeft: 32 }}
            placeholder="Filter by run ID, error, period…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Live coordinator / session receipts */}
      <section className="card" style={{ marginBottom: 20 }}>
        <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            {serverRuns ? "Coordinator-Backed Run History (SQLite)" : "Session Receipt Index"}
          </h2>
          <span className="muted mono" style={{ fontSize: 11.5 }}>{combinedLive.length} record(s)</span>
        </div>
        {renderTable(
          combinedLive.filter(matches),
          token
            ? "No coordinator executions recorded yet. Trigger a run from Workflows."
            : "No session runs imported or executed yet. Authorize to load SQLite history.",
        )}
      </section>

      {/* Sanitized fixture samples */}
      <section className="card">
        <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--border)", display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Sanitized Reference Fixtures</h2>
            <p className="muted" style={{ margin: "2px 0 0", fontSize: 12 }}>
              Captured from WorkCompiler&apos;s isolated synthetic portal fixture with secrets and filesystem paths stripped. Available without a token.
            </p>
          </div>
          <span className="pill pill-neutral">Read-only samples</span>
        </div>
        {renderTable(SAMPLE_RUNS.filter(matches), "No sample receipts match the active filter.")}
      </section>
    </AppShell>
  );
}
