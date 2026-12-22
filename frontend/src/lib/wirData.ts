export type NodeExecutionStatus = "idle" | "active" | "verified" | "failed" | "blocked";

export interface WIRNodeDef {
  node_id: string;
  shortLabel: string;
  op: string;
  depends_on: string[];
  inputs: string[];
  outputs: string[];
  preconditions: string[];
  postconditions: string[];
  permissions: string[];
  x: number; // Logical graph x coordinate (0..1000)
  y: number; // Logical graph y coordinate (0..380)
  layer: number; // Z-depth layer
}

export interface TimelineEvent {
  id: string;
  timestamp: string;
  node_id: string;
  status: "info" | "active" | "verified" | "failed" | "blocked";
  message: string;
  durationMs?: number;
}

export const WORKFLOW_META = {
  workflow_id: "wf_sales_west",
  slug: "sales-west",
  revision: 1,
  schema_version: "wir.v3.1",
  publish_mode: "ATOMIC_NO_OVERWRITE",
  minimum_evidence_level: "E3_INDEPENDENT_PORTAL",
};

export const WIR_NODES: WIRNodeDef[] = [
  {
    node_id: "n01_apply_filters",
    shortLabel: "Apply Filters",
    op: "browser.apply_filters",
    depends_on: [],
    inputs: ["$inputs.month", "$inputs.region"],
    outputs: ["$artifacts.portal_view_01"],
    preconditions: ["origin_in_grants", "session_authenticated"],
    postconditions: ["view_filters_match_inputs"],
    permissions: ["origin:portal"],
    x: 90,
    y: 190,
    layer: 0,
  },
  {
    node_id: "n02_capture_evidence",
    shortLabel: "Capture Evidence",
    op: "browser.capture_portal_evidence",
    depends_on: ["n01_apply_filters"],
    inputs: ["$artifacts.portal_view_01", "$inputs.month", "$inputs.region"],
    outputs: ["$artifacts.portal_evidence_01"],
    preconditions: ["view_filters_match_inputs"],
    postconditions: ["portal_evidence_has_count_and_total"],
    permissions: ["origin:portal"],
    x: 245,
    y: 110,
    layer: 1,
  },
  {
    node_id: "n03_export_and_stage_csv",
    shortLabel: "Export & Stage CSV",
    op: "browser.download_and_stage",
    depends_on: ["n02_capture_evidence"],
    inputs: ["$artifacts.portal_view_01"],
    outputs: ["$artifacts.raw_export_csv"],
    preconditions: ["download_id_tracked"],
    postconditions: ["staged_file_exists_non_empty"],
    permissions: ["origin:portal", "fs_write:${RUN_STAGING}"],
    x: 245,
    y: 270,
    layer: 1,
  },
  {
    node_id: "n04_validate_source_export",
    shortLabel: "Validate Source",
    op: "verify.validate_source_artifact",
    depends_on: ["n02_capture_evidence", "n03_export_and_stage_csv"],
    inputs: ["$artifacts.raw_export_csv", "$artifacts.portal_evidence_01"],
    outputs: ["$artifacts.validated_source_01"],
    preconditions: ["staged_file_exists_non_empty"],
    postconditions: ["source_integrity_verified"],
    permissions: ["fs_read:${RUN_STAGING}"],
    x: 445,
    y: 190,
    layer: 2,
  },
  {
    node_id: "n05_transform_excel_tier_a",
    shortLabel: "Build Tier-A XLSX",
    op: "excel.tier_a.aggregate_and_build",
    depends_on: ["n04_validate_source_export"],
    inputs: ["$artifacts.validated_source_01"],
    outputs: ["$artifacts.staged_workbook_01"],
    preconditions: ["source_integrity_verified"],
    postconditions: ["staged_workbook_written"],
    permissions: ["fs_read:${RUN_STAGING}", "fs_write:${RUN_STAGING}"],
    x: 625,
    y: 115,
    layer: 2,
  },
  {
    node_id: "n06_independent_verify_output",
    shortLabel: "Independent Verify",
    op: "verify.reconcile_workbook",
    depends_on: ["n02_capture_evidence", "n04_validate_source_export", "n05_transform_excel_tier_a"],
    inputs: ["$artifacts.staged_workbook_01", "$artifacts.portal_evidence_01"],
    outputs: ["$artifacts.verify_receipt_01"],
    preconditions: ["staged_workbook_written"],
    postconditions: ["all_invariants_passed"],
    permissions: ["fs_read:${RUN_STAGING}"],
    x: 625,
    y: 265,
    layer: 3,
  },
  {
    node_id: "n07_atomic_publish",
    shortLabel: "Atomic Commit",
    op: "publish.atomic_no_overwrite",
    depends_on: ["n06_independent_verify_output"],
    inputs: ["$artifacts.staged_workbook_01", "$artifacts.verify_receipt_01"],
    outputs: ["$artifacts.published_xlsx"],
    preconditions: ["all_invariants_passed", "valid_worker_fence"],
    postconditions: ["target_committed_no_overwrite"],
    permissions: ["fs_write:output_dir"],
    x: 830,
    y: 190,
    layer: 3,
  },
];

export const WIR_EDGES: Array<{ from: string; to: string }> = WIR_NODES.flatMap((node) =>
  node.depends_on.map((dep) => ({ from: dep, to: node.node_id }))
);

export const BENCHMARK_CATEGORIES = [
  {
    label: "Valid Normal Executions",
    score: "50 / 50",
    rate: "100.0%",
    p50: 174.3,
    p95: 255.71,
    detail: "New periods/regions reconciled at E3",
    tone: "verified" as const,
  },
  {
    label: "Valid UI-Drift (Held-Out ML)",
    score: "25 / 25",
    rate: "100.0%",
    p50: 12.87,
    p95: 14.44,
    detail: "0 false-match · 10 abstained safely",
    tone: "primary" as const,
  },
  {
    label: "Hazardous Cases (Must Block)",
    score: "30 / 30",
    rate: "0.0% false-green",
    p50: 84.11,
    p95: 143.09,
    detail: "Stale period, wrong region, dups, traversal",
    tone: "blocked" as const,
  },
  {
    label: "Suspicious-but-Legitimate",
    score: "15 / 15",
    rate: "0.0% false-block",
    p50: 148.3,
    p95: 186.06,
    detail: "Confirmed empty, =SUM names, reordered CSV",
    tone: "warning" as const,
  },
];

export const ML_BASELINES = [
  { name: "Exact Locator", top1: 60.0, falseMatch: 0.0, abstention: 80.0, brier: null as number | null, ece: null as number | null, p50: 0.0 },
  { name: "Fuzzy Text", top1: 60.0, falseMatch: 0.0, abstention: 80.0, brier: null as number | null, ece: null as number | null, p50: 0.21 },
  { name: "TF-IDF Cosine", top1: 80.0, falseMatch: 0.0, abstention: 60.0, brier: null as number | null, ece: null as number | null, p50: 7.52 },
  { name: "Multi-Anchor Heuristic", top1: 60.0, falseMatch: 40.0, abstention: 0.0, brier: null as number | null, ece: null as number | null, p50: 0.95 },
  { name: "Calibrated Local ML (Ours)", top1: 100.0, falseMatch: 0.0, abstention: 40.0, brier: 0.1293, ece: 0.2035, p50: 11.96 },
];
