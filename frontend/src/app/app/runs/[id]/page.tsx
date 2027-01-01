"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileCheck2,
  Play,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useStudio } from "@/components/StudioContext";
import { WirDagView, type DagStatus } from "@/components/WirDagView";
import samples from "@/data/samples.json";
import {
  EVIDENCE_LEVELS,
  MAX_LOCAL_HASH_BYTES,
  authFetch,
  evidenceInfo,
  formatPaise,
  sha256Hex,
  type StudioRunRecord,
  type WirPlan,
} from "@/lib/studio";

const SAMPLE_LIST: StudioRunRecord[] = [
  samples.sample_receipts.succeeded as unknown as StudioRunRecord,
  samples.sample_receipts.stale_rejected as unknown as StudioRunRecord,
];

function contractStates(receipt: StudioRunRecord): Record<string, DagStatus> {
  if (receipt.state === "SUCCEEDED") {
    return {
      n01_apply_filters: "complete",
      n02_capture_evidence: "complete",
      n03_export_and_stage_csv: "complete",
      n04_validate_source_export: "verified",
      n05_transform_excel_tier_a: "complete",
      n06_independent_verify_output: "verified",
      n07_atomic_publish: "published",
    };
  }
  if (receipt.fault_attribution === "SOURCE_EXPORT_CORRUPT") {
    return {
      n01_apply_filters: "complete",
      n02_capture_evidence: "complete",
      n03_export_and_stage_csv: "complete",
      n04_validate_source_export: "failed",
      n05_transform_excel_tier_a: "blocked",
      n06_independent_verify_output: "blocked",
      n07_atomic_publish: "blocked",
    };
  }
  if (receipt.fault_attribution === "TRANSFORMATION_DEFECT") {
    return {
      n01_apply_filters: "complete",
      n02_capture_evidence: "complete",
      n03_export_and_stage_csv: "complete",
      n04_validate_source_export: "verified",
      n05_transform_excel_tier_a: "failed",
      n06_independent_verify_output: "failed",
      n07_atomic_publish: "blocked",
    };
  }
  return {};
}

export default function RunReportPage() {
  const params = useParams<{ id: string }>();
  const runId = decodeURIComponent(params.id);
  const { token, connection, sessionRuns } = useStudio();
  const [receipt, setReceipt] = useState<StudioRunRecord | null>(() => {
    return (
      sessionRuns.find((r) => r.run_id === runId) ??
      SAMPLE_LIST.find((r) => r.run_id === runId) ??
      null
    );
  });
  const [selectedNode, setSelectedNode] = useState("n01_apply_filters");
  const [replayStep, setReplayStep] = useState<number | null>(null);
  const [hashState, setHashState] = useState<{
    status: "idle" | "computing" | "match" | "mismatch" | "unavailable" | "error";
    computed?: string;
    filename?: string;
    detail?: string;
  }>({ status: "idle" });
  const fileRef = useRef<HTMLInputElement>(null);
  const plan = samples.reference_plan as unknown as WirPlan;

  useEffect(() => {
    if (receipt) return;
    if (!token || connection !== "online") return;
    let cancelled = false;
    (async () => {
      try {
        const res = await authFetch(`/v1/runs/${encodeURIComponent(runId)}`, token);
        if (res.ok && !cancelled) {
          const data = await res.json();
          setReceipt(data);
        }
      } catch {
        // leave null
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [runId, receipt, token, connection]);

  // Illustrative contract replay timer (explicitly labeled, zero fabricated timestamps)
  useEffect(() => {
    if (replayStep === null || !receipt) return;
    const node = plan.nodes[replayStep];
    if (node) setSelectedNode(node.node_id);
    const maxIdx = receipt.fault_attribution === "SOURCE_EXPORT_CORRUPT" ? 3 : plan.nodes.length - 1;
    const t = setTimeout(() => {
      setReplayStep(replayStep >= maxIdx ? null : replayStep + 1);
    }, 650);
    return () => clearTimeout(t);
  }, [replayStep, receipt, plan.nodes]);

  const verifyBuffer = async (buf: ArrayBuffer, filename: string) => {
    if (buf.byteLength > MAX_LOCAL_HASH_BYTES) {
      setHashState({ status: "error", detail: "File exceeds 25 MB browser verification limit." });
      return;
    }
    const hex = await sha256Hex(buf);
    if (!hex) {
      setHashState({ status: "unavailable", detail: "Web Crypto SHA-256 unavailable in this browser context." });
      return;
    }
    if (!receipt?.sha256) {
      setHashState({ status: "unavailable", computed: hex, filename, detail: "No receipt SHA-256 available to compare against." });
      return;
    }
    const match = hex.toLowerCase() === receipt.sha256.toLowerCase();
    setHashState({
      status: match ? "match" : "mismatch",
      computed: hex,
      filename,
    });
  };

  const downloadAndVerify = async () => {
    if (!receipt?.download_url || !token) return;
    setHashState({ status: "computing" });
    try {
      const res = await authFetch(receipt.download_url, token);
      if (!res.ok) {
        setHashState({ status: "error", detail: `Download failed: HTTP ${res.status}` });
        return;
      }
      const buf = await res.arrayBuffer();
      const fname = `sales_report_${receipt.inputs?.month ?? "report"}_${receipt.inputs?.region ?? "region"}.xlsx`;
      await verifyBuffer(buf, fname);
      const blob = new Blob([buf], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fname;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setHashState({ status: "error", detail: "Could not download artifact from coordinator." });
    }
  };

  const onLocalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setHashState({ status: "computing" });
    try {
      const buf = await file.arrayBuffer();
      await verifyBuffer(buf, file.name);
    } catch {
      setHashState({ status: "error", detail: "Failed to read selected file." });
    } finally {
      e.target.value = "";
    }
  };

  if (!receipt) {
    return (
      <AppShell title="Run Not Found" breadcrumb={runId}>
        <div className="card card-pad">
          <p className="secondary" style={{ margin: "0 0 14px" }}>
            Receipt <span className="code-inline">{runId}</span> was not found in the current session, sanitized samples, or authorized coordinator.
          </p>
          <Link href="/app/runs" className="btn btn-secondary btn-sm">
            <ArrowLeft style={{ width: 14, height: 14 }} /> Back to runs
          </Link>
        </div>
      </AppShell>
    );
  }

  const succeeded = receipt.state === "SUCCEEDED";
  const evInfo = evidenceInfo(receipt.evidence_level);
  const baseStates = contractStates(receipt);
  const displayedStates: Record<string, DagStatus> = {};
  plan.nodes.forEach((n, idx) => {
    if (replayStep === null) displayedStates[n.node_id] = baseStates[n.node_id] ?? "idle";
    else if (idx < replayStep) displayedStates[n.node_id] = baseStates[n.node_id] ?? "complete";
    else if (idx === replayStep) displayedStates[n.node_id] = "active";
    else displayedStates[n.node_id] = "idle";
  });

  return (
    <AppShell
      title={`Run ${receipt.run_id}`}
      breadcrumb={receipt.run_id}
      actions={
        <>
          <Link href="/app/runs" className="btn btn-secondary btn-sm">
            <ArrowLeft style={{ width: 14, height: 14 }} />
            All runs
          </Link>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setReplayStep(0)}
          >
            <Play style={{ width: 13, height: 13 }} />
            Illustrative contract replay
          </button>
        </>
      }
    >
      {/* Top outcome banner */}
      <div className={`banner ${succeeded ? "banner-verified" : "banner-failed"}`} style={{ marginBottom: 18 }}>
        {succeeded ? <ShieldCheck style={{ width: 18, height: 18, marginTop: 1 }} /> : <XCircle style={{ width: 18, height: 18, marginTop: 1 }} />}
        <div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>
            {succeeded
              ? "Verified & Published"
              : receipt.fault_attribution === "SOURCE_EXPORT_CORRUPT"
                ? "Publication Blocked — Source Export Rejected"
                : receipt.fault_attribution === "TRANSFORMATION_DEFECT"
                  ? "Publication Blocked — Transformation Defect"
                  : `Run ${receipt.state}`}
            {receipt.is_sanitized_sample && (
              <span className="pill pill-neutral" style={{ marginLeft: 8 }}>Sanitized sample</span>
            )}
          </div>
          <div style={{ marginTop: 4 }}>
            {succeeded
              ? `Output passed ${receipt.evidence_level ?? "verification"} checks and committed via atomic no-overwrite link.`
              : `${receipt.message ?? receipt.error_code ?? "Verification failed."} A staged workbook is never promoted to a published artifact.`}
          </div>
        </div>
      </div>

      {/* Receipt Metadata */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 18 }}>
        <div className="card card-pad">
          <div className="muted" style={{ fontSize: 12 }}>Workflow / Revision</div>
          <div className="mono" style={{ fontWeight: 600, marginTop: 4 }}>
            {receipt.workflow_id ?? "wf_sales_west"} · v{receipt.revision ?? 1}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            Inputs: {receipt.inputs?.month ?? "—"} / {receipt.inputs?.region ?? "—"}
          </div>
        </div>

        <div className="card card-pad">
          <div className="muted" style={{ fontSize: 12 }}>Evidence Level</div>
          <div className="mono" style={{ fontWeight: 600, marginTop: 4 }}>
            {receipt.evidence_level ?? "Unavailable"}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {evInfo ? evInfo.label : "Not inferred from partial metadata"}
          </div>
        </div>

        <div className="card card-pad">
          <div className="muted" style={{ fontSize: 12 }}>
            {succeeded ? "Reconciled Data" : "Fault Attribution"}
          </div>
          {succeeded ? (
            <>
              <div className="mono" style={{ fontWeight: 600, marginTop: 4 }}>
                {receipt.row_count ?? "—"} rows · {formatPaise(receipt.total_paise)}
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                Formula state: <span className="mono">{receipt.formula_state ?? "—"}</span>
              </div>
            </>
          ) : (
            <>
              <div className="mono" style={{ fontWeight: 600, marginTop: 4, color: "var(--failed)" }}>
                {receipt.fault_attribution ?? "UNKNOWN"}
              </div>
              <div className="mono muted" style={{ fontSize: 12, marginTop: 4 }}>
                {receipt.error_code ?? "—"}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Artifact Download & Web Crypto SHA-256 Integrity Check */}
      <section className="card card-pad" style={{ marginBottom: 18 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, display: "flex", alignItems: "center", gap: 8 }}>
              <FileCheck2 /> Artifact &amp; Browser SHA-256 Integrity Check
            </h2>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
              Hash integrity confirms byte equality against the receipt digest. It is distinct from cryptographic signing and independent business-data verification.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input ref={fileRef} type="file" hidden onChange={onLocalFile} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
              Verify local file (≤ 25 MB)
            </button>
            {succeeded && receipt.download_url && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!token}
                onClick={downloadAndVerify}
              >
                <Download style={{ width: 14, height: 14 }} />
                Download &amp; Verify XLSX
              </button>
            )}
          </div>
        </div>

        <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)", fontSize: 12 }}>
          <div>
            <span className="muted">Receipt SHA-256: </span>
            <code className="mono" style={{ wordBreak: "break-all" }}>
              {receipt.sha256 ?? "Not published (no artifact digest)"}
            </code>
          </div>
          {!succeeded && (
            <div style={{ marginTop: 8, color: "var(--failed)", fontWeight: 500 }}>
              Publication blocked — no downloadable artifact exists for this failed run.
            </div>
          )}
          {hashState.status === "match" && (
            <div className="banner banner-verified" role="status" style={{ marginTop: 10 }}>
              <CheckCircle2 style={{ width: 16, height: 16 }} />
              <div>
                <strong>SHA-256 Match</strong> ({hashState.filename}) — <span className="mono" style={{ fontSize: 11 }}>{hashState.computed}</span>
              </div>
            </div>
          )}
          {hashState.status === "mismatch" && (
            <div className="banner banner-failed" role="alert" style={{ marginTop: 10 }}>
              <AlertTriangle style={{ width: 16, height: 16 }} />
              <div>
                <strong>SHA-256 Mismatch</strong> ({hashState.filename}) — computed <span className="mono" style={{ fontSize: 11 }}>{hashState.computed}</span>
              </div>
            </div>
          )}
          {(hashState.status === "unavailable" || hashState.status === "error") && (
            <div className="banner banner-warning" role="status" style={{ marginTop: 10 }}>
              <ShieldAlert style={{ width: 16, height: 16 }} />
              <span>{hashState.detail}</span>
            </div>
          )}
        </div>
      </section>

      {/* Illustrative Contract Graph */}
      <section className="card card-pad" style={{ marginBottom: 18 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Contract Dependency Outcome</h2>
            <p className="muted" style={{ margin: "2px 0 0", fontSize: 12 }}>
              Inferred from final run receipt only. Synchronous runs do not emit live per-node timestamps. Playback is an <strong>illustrative contract replay</strong>.
            </p>
          </div>
          {replayStep !== null && (
            <span className="pill pill-accent">
              <span className="pill-dot" />
              Illustrative replay · step {replayStep + 1}
            </span>
          )}
        </div>
        <WirDagView
          nodes={plan.nodes}
          selectedId={selectedNode}
          onSelect={setSelectedNode}
          states={displayedStates}
        />
      </section>

      {/* Evidence Level Reference & Raw Receipt */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16 }}>
        <section className="card card-pad">
          <h2 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 600 }}>Evidence Level Definitions</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {EVIDENCE_LEVELS.map((lvl) => {
              const active = lvl.code === receipt.evidence_level;
              return (
                <div
                  key={lvl.code}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    border: `1px solid ${active ? "var(--verified)" : "var(--border)"}`,
                    background: active ? "var(--verified-soft)" : "var(--surface-muted)",
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ fontWeight: 600 }} className="mono">
                    {lvl.short} · {lvl.code}
                  </div>
                  <div className="secondary" style={{ marginTop: 3 }}>{lvl.description}</div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card card-pad">
          <h2 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 600 }}>Raw Receipt JSON</h2>
          <pre className="code-box" style={{ maxHeight: 330 }}>
            {JSON.stringify(receipt, null, 2)}
          </pre>
        </section>
      </div>
    </AppShell>
  );
}
