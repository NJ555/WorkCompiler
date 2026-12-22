export interface WIRNodeDef {
  node_id: string;
  shortLabel: string;
  op: string;
  inputs: string[];
  outputs: string[];
  preconditions: string[];
  postconditions: string[];
  permissions: string[];
  stageColor: string;
}

export const PLAN_SHA256_DISPLAY = "wir.v3.1 · canonical SHA-256 verified";

export const WIR_NODES: WIRNodeDef[] = [
  {
    node_id: "n01_apply_filters",
    shortLabel: "Apply Filters",
    op: "browser.apply_filters",
    inputs: ["$inputs.month", "$inputs.region"],
    outputs: ["$artifacts.portal_view_01"],
    preconditions: ["origin_in_grants", "session_authenticated"],
    postconditions: ["view_filters_match_inputs"],
    permissions: ["origin:portal"],
    stageColor: "from-sky-500/20 to-cyan-500/10",
  },
  {
    node_id: "n02_capture_evidence",
    shortLabel: "Capture E3 Evidence",
    op: "browser.capture_portal_evidence",
    inputs: ["$artifacts.portal_view_01", "$inputs.month", "$inputs.region"],
    outputs: ["$artifacts.portal_evidence_01"],
    preconditions: ["view_filters_match_inputs"],
    postconditions: ["portal_evidence_has_count_and_total"],
    permissions: ["origin:portal"],
    stageColor: "from-cyan-500/20 to-teal-500/10",
  },
  {
    node_id: "n03_export_and_stage_csv",
    shortLabel: "Export & Stage CSV",
    op: "browser.download_and_stage",
    inputs: ["$artifacts.portal_view_01"],
    outputs: ["$artifacts.raw_export_csv"],
    preconditions: ["download_id_tracked"],
    postconditions: ["staged_file_exists_non_empty"],
    permissions: ["origin:portal", "fs_write:${RUN_STAGING}"],
    stageColor: "from-teal-500/20 to-emerald-500/10",
  },
  {
    node_id: "n04_validate_source_export",
    shortLabel: "Validate Source CSV",
    op: "verify.validate_source_artifact",
    inputs: ["$artifacts.raw_export_csv", "$artifacts.portal_evidence_01"],
    outputs: ["$artifacts.validated_source_01"],
    preconditions: ["staged_file_exists_non_empty"],
    postconditions: ["source_integrity_verified"],
    permissions: ["fs_read:${RUN_STAGING}"],
    stageColor: "from-amber-500/20 to-orange-500/10",
  },
  {
    node_id: "n05_transform_excel_tier_a",
    shortLabel: "Build Tier-A XLSX",
    op: "excel.tier_a.aggregate_and_build",
    inputs: ["$artifacts.validated_source_01"],
    outputs: ["$artifacts.staged_workbook_01"],
    preconditions: ["source_integrity_verified"],
    postconditions: ["staged_workbook_written"],
    permissions: ["fs_read:${RUN_STAGING}", "fs_write:${RUN_STAGING}"],
    stageColor: "from-indigo-500/20 to-violet-500/10",
  },
  {
    node_id: "n06_independent_verify_output",
    shortLabel: "Independent Verify",
    op: "verify.reconcile_workbook",
    inputs: ["$artifacts.staged_workbook_01", "$artifacts.portal_evidence_01"],
    outputs: ["$artifacts.verify_receipt_01"],
    preconditions: ["staged_workbook_written"],
    postconditions: ["all_invariants_passed"],
    permissions: ["fs_read:${RUN_STAGING}"],
    stageColor: "from-violet-500/20 to-purple-500/10",
  },
  {
    node_id: "n07_atomic_publish",
    shortLabel: "Atomic Commit",
    op: "publish.atomic_no_overwrite",
    inputs: ["$artifacts.staged_workbook_01", "$artifacts.verify_receipt_01"],
    outputs: ["$artifacts.published_xlsx"],
    preconditions: ["all_invariants_passed", "valid_worker_fence"],
    postconditions: ["target_committed_no_overwrite"],
    permissions: ["fs_write:output_dir"],
    stageColor: "from-emerald-500/20 to-green-500/10",
  },
];

export const BENCHMARK_CATEGORIES = [
  {
    label: "Valid Normal Executions",
    score: "50 / 50",
    rate: "100.0%",
    detail: "p50 174.30 ms · p95 255.71 ms",
    tone: "emerald",
  },
  {
    label: "Valid UI-Drift (Held-Out ML)",
    score: "25 / 25",
    rate: "100.0%",
    detail: "0 false-match · 10 abstained",
    tone: "sky",
  },
  {
    label: "Hazardous Cases (Must Block)",
    score: "30 / 30",
    rate: "0.0% false-green",
    detail: "Stale period, wrong region, dups, traversal",
    tone: "rose",
  },
  {
    label: "Suspicious-but-Legitimate",
    score: "15 / 15",
    rate: "0.0% false-block",
    detail: "Empty report, =SUM names, reordered CSV",
    tone: "amber",
  },
] as const;

export const ML_BASELINES = [
  { name: "Exact Locator", top1: 60.0, falseMatch: 0.0, abstention: 80.0, brier: null as number | null },
  { name: "Fuzzy Text", top1: 60.0, falseMatch: 0.0, abstention: 80.0, brier: null as number | null },
  { name: "TF-IDF Cosine", top1: 80.0, falseMatch: 0.0, abstention: 60.0, brier: null as number | null },
  { name: "Multi-Anchor Heuristic", top1: 60.0, falseMatch: 40.0, abstention: 0.0, brier: null as number | null },
  { name: "Calibrated Local ML (Ours)", top1: 100.0, falseMatch: 0.0, abstention: 40.0, brier: 0.1293 },
];
