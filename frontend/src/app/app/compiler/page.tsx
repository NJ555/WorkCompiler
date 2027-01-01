"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, FileCode2, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useStudio } from "@/components/StudioContext";
import samples from "@/data/samples.json";
import { authFetch, type WirPlan } from "@/lib/studio";

interface PreviewResponse {
  normalized_events: Array<{
    seq: number;
    kind: string;
    origin: string;
    locator?: { primary_css?: string; label_text?: string } | null;
    payload: Record<string, unknown>;
  }>;
  inferred_parameters: Record<
    string,
    {
      name: string;
      param_type: string;
      confirmed: boolean;
      requires_confirmation: boolean;
      example_value?: string | null;
    }
  >;
  unconfirmed_parameters: string[];
  ready_to_compile: boolean;
  plan: WirPlan | null;
}

export default function CompilerStudioPage() {
  const { token, connection, setAuthModalOpen } = useStudio();
  const [workflowId, setWorkflowId] = useState("wf_studio_demo");
  const [slug, setSlug] = useState("studio-demo");
  const [revision, setRevision] = useState(1);
  const [eventsJson, setEventsJson] = useState(
    JSON.stringify(samples.sample_recording_events, null, 2),
  );
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [compiled, setCompiled] = useState<{
    workflow_id: string;
    revision: number;
    plan_sha256: string;
    state: string;
    plan: WirPlan;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const parseEvents = () => {
    const parsed = JSON.parse(eventsJson);
    if (!Array.isArray(parsed)) throw new Error("Recording JSON must be an array of RecordingEvent objects.");
    return parsed;
  };

  const runPreview = async () => {
    if (!token) {
      setAuthModalOpen(true);
      return;
    }
    setError(null);
    setCompiled(null);
    setBusy(true);
    try {
      const events = parseEvents();
      const res = await authFetch("/v1/workflows/preview", token, {
        method: "POST",
        body: JSON.stringify({
          workflow_id: workflowId.trim(),
          slug: slug.trim(),
          revision: Number(revision),
          events,
          target_dir: "",
          confirmed_params: confirmed,
          minimum_evidence_level: "E3_INDEPENDENT_PORTAL",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(`HTTP ${res.status}: ${typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail ?? data)}`);
        return;
      }
      setPreview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to preview recording.");
    } finally {
      setBusy(false);
    }
  };

  const runCompile = async () => {
    if (!token) {
      setAuthModalOpen(true);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const events = parseEvents();
      const res = await authFetch("/v1/workflows/compile", token, {
        method: "POST",
        body: JSON.stringify({
          workflow_id: workflowId.trim(),
          slug: slug.trim(),
          revision: Number(revision),
          events,
          target_dir: "",
          confirmed_params: confirmed,
          minimum_evidence_level: "E3_INDEPENDENT_PORTAL",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          typeof data.detail === "object" && data.detail?.message
            ? `${data.detail.error}: ${data.detail.message}`
            : typeof data.detail === "string"
              ? data.detail
              : `HTTP ${res.status}`;
        setError(msg);
        return;
      }
      setCompiled(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Compilation failed.");
    } finally {
      setBusy(false);
    }
  };

  const publishDraft = async () => {
    if (!compiled || !token) return;
    setError(null);
    setBusy(true);
    try {
      const res = await authFetch(
        `/v1/workflows/${compiled.workflow_id}/versions/${compiled.revision}/publish`,
        token,
        { method: "POST" },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(`HTTP ${res.status}: ${data.detail ?? "Publish failed."}`);
        return;
      }
      setCompiled({ ...compiled, state: data.state });
    } catch {
      setError("Failed to approve & publish revision.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="Compiler Studio"
      breadcrumb="Compiler Studio"
      actions={
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            setEventsJson(JSON.stringify(samples.sample_recording_events, null, 2));
            setConfirmed({});
            setPreview(null);
            setCompiled(null);
            setError(null);
          }}
        >
          Reset synthetic sample
        </button>
      }
    >
      <div className="banner banner-info" style={{ marginBottom: 18 }}>
        <FileCode2 style={{ width: 16, height: 16, marginTop: 2 }} />
        <div>
          <strong>Bounded reporting compiler:</strong> Compiles validated <span className="code-inline">RecordingEvent</span> JSON (e.g., <span className="code-inline">DOM_SELECT</span>, <span className="code-inline">DOM_FILL</span>) into the 7-node <span className="code-inline">wir.v3.1</span> reporting DAG using the real backend compiler. Output destinations are server-constrained to the configured output root.
        </div>
      </div>

      {!token && (
        <div className="banner banner-warning" style={{ marginBottom: 18, justifyContent: "space-between", flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <KeyRound style={{ width: 16, height: 16 }} />
            <span>Operator authorization required for backend preview, draft compilation, and revision approval.</span>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAuthModalOpen(true)}>
            Authorize session
          </button>
        </div>
      )}

      {error && (
        <div className="banner banner-failed" role="alert" style={{ marginBottom: 18 }}>
          <AlertTriangle style={{ width: 16, height: 16, marginTop: 2 }} />
          <span>{error}</span>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 18, alignItems: "start" }}>
        {/* Left: Input recording */}
        <section className="card card-pad" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>1. Recording Input</h2>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 84px", gap: 10 }}>
            <label className="field">
              <span className="field-label">Workflow ID</span>
              <input className="input mono" value={workflowId} onChange={(e) => setWorkflowId(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Slug</span>
              <input className="input mono" value={slug} onChange={(e) => setSlug(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Rev</span>
              <input
                type="number"
                min={1}
                className="input mono"
                value={revision}
                onChange={(e) => setRevision(Number(e.target.value) || 1)}
              />
            </label>
          </div>

          <label className="field">
            <span className="field-label">Recording events JSON (sensitive fields redacted on server)</span>
            <textarea
              className="textarea mono"
              rows={15}
              style={{ fontSize: 12 }}
              value={eventsJson}
              onChange={(e) => setEventsJson(e.target.value)}
              spellCheck={false}
            />
          </label>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || connection !== "online"}
              onClick={runPreview}
            >
              Preview &amp; Infer Parameters
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || connection !== "online"}
              onClick={runCompile}
            >
              Compile Draft WIR
            </button>
          </div>
          {connection !== "online" && (
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              Start the backend coordinator (<span className="code-inline">uvicorn workcompiler.api:app --port 8000</span>) to run live compilation.
            </p>
          )}
        </section>

        {/* Right: Normalization, Parameter Confirmation, Compiled Contract */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <section className="card card-pad">
            <h2 style={{ margin: "0 0 10px", fontSize: 16, fontWeight: 600 }}>2. Normalized Events &amp; Ambiguity Review</h2>
            {!preview ? (
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Click <strong>Preview &amp; Infer Parameters</strong> to normalize events, redact secrets, and inspect inferred single-trace parameters before compilation.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div>
                  <div className="field-label" style={{ marginBottom: 6 }}>
                    Inferred parameters (explicit human confirmation required)
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {Object.values(preview.inferred_parameters).map((param) => {
                      const isChecked = !!confirmed[param.name];
                      return (
                        <label
                          key={param.name}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                            padding: "10px 12px",
                            borderRadius: 8,
                            border: `1px solid ${isChecked ? "#bdd6c8" : "#e4cca2"}`,
                            background: isChecked ? "var(--verified-soft)" : "var(--warning-soft)",
                            cursor: "pointer",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) =>
                                setConfirmed((prev) => ({ ...prev, [param.name]: e.target.checked }))
                              }
                            />
                            <div>
                              <div className="mono" style={{ fontWeight: 600, fontSize: 12.5 }}>
                                {param.name} <span className="muted">({param.param_type})</span>
                              </div>
                              <div className="muted" style={{ fontSize: 11.5 }}>
                                Example: <span className="mono">{param.example_value ?? "—"}</span>
                              </div>
                            </div>
                          </div>
                          <span className={`pill ${isChecked ? "pill-verified" : "pill-warning"}`}>
                            {isChecked ? "Confirmed" : "Needs review"}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="field-label" style={{ marginBottom: 6 }}>
                    Normalized events ({preview.normalized_events.length})
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {preview.normalized_events.map((ev) => {
                      const redacted = Boolean(ev.payload?.is_redacted);
                      return (
                        <div
                          key={ev.seq}
                          style={{
                            padding: "8px 10px",
                            borderRadius: 6,
                            border: "1px solid var(--border)",
                            background: "var(--surface-muted)",
                            fontSize: 12,
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 8,
                          }}
                        >
                          <span>
                            <span className="mono muted">#{ev.seq}</span>{" "}
                            <strong className="mono">{ev.kind}</strong>{" "}
                            <span className="muted">{ev.locator?.primary_css}</span>
                          </span>
                          {redacted ? (
                            <span className="pill pill-accent">
                              <Lock style={{ width: 11, height: 11 }} />
                              Redacted
                            </span>
                          ) : (
                            <span className="mono">{String(ev.payload?.value ?? "")}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </section>

          <section className="card card-pad">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>3. Compiled WIR Contract</h2>
              {compiled && (
                <span className={`pill ${compiled.state === "PUBLISHED" ? "pill-verified" : "pill-warning"}`}>
                  <span className="pill-dot" />
                  {compiled.state}
                </span>
              )}
            </div>

            {!compiled ? (
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                No draft compiled yet. Attempting to compile with an unconfirmed parameter will return HTTP 422 <span className="code-inline">AMBIGUOUS_PARAMETER</span>.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="banner banner-verified" style={{ padding: "10px 12px" }}>
                  <CheckCircle2 style={{ width: 16, height: 16, marginTop: 1 }} />
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {compiled.workflow_id} v{compiled.revision} ({compiled.plan.nodes.length} nodes)
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, wordBreak: "break-all" }}>
                      plan_sha256: {compiled.plan_sha256}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {compiled.state === "DRAFT" && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={publishDraft}
                    >
                      <ShieldCheck style={{ width: 14, height: 14 }} />
                      Approve &amp; Publish Revision
                    </button>
                  )}
                  <Link
                    href={`/app/workflows/${compiled.workflow_id}?rev=${compiled.revision}`}
                    className="btn btn-secondary btn-sm"
                  >
                    Inspect DAG
                  </Link>
                </div>

                <pre className="code-box" style={{ maxHeight: 260 }}>
                  {JSON.stringify(
                    {
                      wir_schema_version: compiled.plan.wir_schema_version,
                      plan_sha256: compiled.plan_sha256,
                      declarative_permissions: compiled.plan.declarative_permissions,
                      verification_rules: compiled.plan.verification_rules,
                      nodes: compiled.plan.nodes.map((n) => ({
                        node_id: n.node_id,
                        op: n.op,
                        depends_on: n.depends_on,
                      })),
                    },
                    null,
                    2,
                  )}
                </pre>
              </div>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
