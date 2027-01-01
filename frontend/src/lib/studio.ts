export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
export const GITHUB_URL = "https://github.com/NJ555/WorkCompiler";
export const MAX_LOCAL_HASH_BYTES = 25 * 1024 * 1024; // 25 MB safety bound

export const EVIDENCE_LEVELS = [
  {
    code: "E1_STAGED_FILE",
    short: "E1",
    label: "Staged-file evidence",
    description:
      "Validates structural and arithmetic invariants of the staged workbook against the raw CSV export alone. Does not prove the export matched the upstream portal.",
  },
  {
    code: "E2_EXPORT_FILE",
    short: "E2",
    label: "Staged file + portal summary evidence",
    description:
      "Reconciles staged workbook totals and row counts against independent summary metrics captured from the portal UI. Cannot catch offsetting row swaps with identical totals.",
  },
  {
    code: "E3_INDEPENDENT_PORTAL",
    short: "E3",
    label: "Independent per-record evidence",
    description:
      "Reconciles every record's order ID, period, region, team, and integer-paise amount against independently captured portal rows as well as the staged workbook.",
  },
] as const;

export function evidenceInfo(code?: string | null) {
  return EVIDENCE_LEVELS.find((e) => e.code === code) ?? null;
}

export interface StudioRunRecord {
  run_id: string;
  workflow_id?: string;
  revision?: number;
  state: string;
  inputs?: { month?: string; region?: string; portal_url?: string };
  evidence_level?: string | null;
  fault_attribution?: string | null;
  error_code?: string | null;
  message?: string | null;
  formula_state?: string | null;
  row_count?: number | null;
  total_paise?: number | null;
  sha256?: string | null;
  artifact_id?: string | null;
  artifact_filename?: string | null;
  download_url?: string | null;
  created_at?: string;
  updated_at?: string;
  is_sanitized_sample?: boolean;
}

export interface StudioWorkflowSummary {
  workflow_id: string;
  revision: number;
  slug: string;
  state: string;
  plan_sha256?: string | null;
  node_count: number;
  minimum_evidence_level?: string | null;
  publish_mode?: string | null;
  created_at?: string;
  published_at?: string | null;
}

export interface WirPlanNode {
  node_id: string;
  op: string;
  depends_on: string[];
  inputs: Record<string, unknown>;
  outputs: Record<string, string>;
  preconditions: string[];
  postconditions: string[];
  permissions_required: string[];
}

export interface WirPlan {
  wir_schema_version: string;
  workflow_id: string;
  slug: string;
  revision: number;
  portable_headless?: boolean;
  inputs: Record<string, {
    name: string;
    param_type: string;
    required: boolean;
    pattern?: string | null;
    allowed_values?: string[] | null;
    confirmed: boolean;
    requires_confirmation: boolean;
    example_value?: string | null;
  }>;
  outputs: Record<string, { artifact_id: string; media_type: string; description: string }>;
  declarative_permissions: Record<string, unknown>;
  nodes: WirPlanNode[];
  verification_rules: Record<string, string>;
  plan_sha256?: string | null;
}

export function formatPaise(paise?: number | null): string {
  if (paise === null || paise === undefined || Number.isNaN(paise)) return "—";
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatShortHash(hash?: string | null): string {
  if (!hash) return "—";
  return hash.length > 16 ? `${hash.slice(0, 12)}…${hash.slice(-6)}` : hash;
}

export async function sha256Hex(data: ArrayBuffer): Promise<string | null> {
  if (typeof window === "undefined" || !window.crypto?.subtle) return null;
  const digest = await window.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function authFetch(path: string, token: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (token.trim()) {
    headers.set("Authorization", `Bearer ${token.trim()}`);
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  return fetch(url, { ...init, headers, cache: "no-store" });
}

// Verified verbatim from benchmarks/RESULTS.md and benchmarks/run_benchmark.py
export const BENCHMARK_SUMMARY = {
  totalCases: 120,
  runtimeLlmCalls: 0,
  falseGreenRate: 0.0,
  falseBlockRate: 0.0,
  categories: [
    {
      id: "normal",
      name: "Valid Normal Executions",
      cases: 50,
      result: 50,
      outcomeLabel: "50 / 50 passed",
      rate: 100.0,
      p50: 174.3,
      p95: 255.71,
      detail: "Generated periods (2026-01..2026-09) and regions (North/West/South) verified at E3.",
      tone: "verified" as const,
    },
    {
      id: "drift",
      name: "Valid UI-Drift (Held-Out ML)",
      cases: 25,
      result: 25,
      outcomeLabel: "25 / 25 correct (15 matched, 10 abstained)",
      rate: 100.0,
      p50: 12.87,
      p95: 14.44,
      detail: "5 held-out synthetic templates × 5 cases. 0 false matches. Abstention is safe refusal, not element execution.",
      tone: "accent" as const,
    },
    {
      id: "hazardous",
      name: "Hazardous Cases (Must Block)",
      cases: 30,
      result: 30,
      outcomeLabel: "30 / 30 blocked",
      rate: 100.0,
      p50: 84.11,
      p95: 143.09,
      detail: "6 each: stale period, wrong region, duplicate order_id, missing order_id, path traversal.",
      tone: "failed" as const,
    },
    {
      id: "edge",
      name: "Suspicious-but-Legitimate",
      cases: 15,
      result: 15,
      outcomeLabel: "15 / 15 passed",
      rate: 100.0,
      p50: 148.3,
      p95: 186.06,
      detail: "5 each: confirmed empty report, '=SUM(...)' customer names sanitized safely, reordered CSV columns.",
      tone: "warning" as const,
    },
  ],
  mlBaselines: [
    { name: "Exact Locator", top1: 60.0, falseMatch: 0.0, abstention: 80.0, coverage: 20.0, brier: null as number | null, ece: null as number | null, p50: 0.0, p95: 0.0 },
    { name: "Fuzzy Text", top1: 60.0, falseMatch: 0.0, abstention: 80.0, coverage: 20.0, brier: null as number | null, ece: null as number | null, p50: 0.21, p95: 0.3 },
    { name: "TF-IDF Cosine", top1: 80.0, falseMatch: 0.0, abstention: 60.0, coverage: 40.0, brier: null as number | null, ece: null as number | null, p50: 7.52, p95: 8.89 },
    { name: "Multi-Anchor Heuristic", top1: 60.0, falseMatch: 40.0, abstention: 0.0, coverage: 100.0, brier: null as number | null, ece: null as number | null, p50: 0.95, p95: 1.64 },
    { name: "Calibrated Local ML (Ours)", top1: 100.0, falseMatch: 0.0, abstention: 40.0, coverage: 60.0, brier: 0.1293, ece: 0.2035, p50: 11.96, p95: 15.27 },
  ],
};
