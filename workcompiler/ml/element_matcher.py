"""Deterministic, CPU-only calibrated UI element matcher (PRD v3.1 Section 8).

Used strictly during compile-time alignment and explicit AI Repair Mode (never during
normal deterministic runs and never authorized to bypass grants or verification gates).
"""

from __future__ import annotations

import math
import re
import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from typing import Any

import numpy as np
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss
from sklearn.metrics.pairwise import cosine_similarity

_TOKEN_RE = re.compile(r"[a-z0-9]+")


def _tokenize(text: str) -> set[str]:
    return set(_TOKEN_RE.findall(text.lower()))


def _fuzzy_ratio(a: str, b: str) -> float:
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    return SequenceMatcher(None, a.lower().strip(), b.lower().strip()).ratio()


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


@dataclass(frozen=True)
class ElementDescriptor:
    """Normalized DOM element description for pairwise matching."""

    element_id: str
    tag: str
    role: str = ""
    accessible_name: str = ""
    label_text: str = ""
    css_id: str = ""
    name_attr: str = ""
    data_testid: str = ""
    input_type: str = ""
    parent_tag: str = ""
    parent_role: str = ""
    neighbor_texts: tuple[str, ...] = field(default_factory=tuple)
    historical_prior: float = 0.0

    def combined_text(self) -> str:
        parts = [
            self.accessible_name,
            self.label_text,
            self.css_id.replace("-", " ").replace("_", " "),
            self.name_attr.replace("-", " ").replace("_", " "),
            self.data_testid.replace("-", " ").replace("_", " "),
            " ".join(self.neighbor_texts),
        ]
        return " ".join(p for p in parts if p).strip()

    def attr_tokens(self) -> set[str]:
        tokens: set[str] = set()
        for val in (self.css_id, self.name_attr, self.data_testid, self.input_type):
            if val:
                tokens.update(_tokenize(val))
        return tokens


@dataclass(frozen=True)
class MatchDecision:
    """Calibrated matcher outcome with explicit abstention support."""

    matched_element_id: str | None
    confidence: float
    abstained: bool
    reason: str
    scores: dict[str, float]


@dataclass(frozen=True)
class BaselineReport:
    """Held-out evaluation metrics for a single element matching strategy."""

    name: str
    top1_accuracy: float
    false_match_rate: float
    abstention_rate: float
    brier_score: float | None
    ece: float | None
    p50_ms: float
    p95_ms: float
    cases: int


FEATURE_NAMES: tuple[str, ...] = (
    "role_match",
    "tag_match",
    "accessible_name_fuzzy",
    "label_fuzzy",
    "attr_jaccard",
    "neighbor_jaccard",
    "parent_struct_match",
    "text_token_jaccard",
    "historical_prior",
)


def extract_pair_features(target: ElementDescriptor, candidate: ElementDescriptor) -> np.ndarray:
    """Extract deterministic pairwise DOM matching features."""
    role_match = 1.0 if (target.role and target.role.lower() == candidate.role.lower()) else 0.0
    tag_match = 1.0 if target.tag.lower() == candidate.tag.lower() else 0.0
    name_fuzzy = _fuzzy_ratio(target.accessible_name, candidate.accessible_name)
    label_fuzzy = _fuzzy_ratio(target.label_text, candidate.label_text)
    attr_jaccard = _jaccard(target.attr_tokens(), candidate.attr_tokens())

    t_neighbors = _tokenize(" ".join(target.neighbor_texts))
    c_neighbors = _tokenize(" ".join(candidate.neighbor_texts))
    neighbor_jaccard = _jaccard(t_neighbors, c_neighbors)

    parent_match = (
        1.0
        if (
            target.parent_tag.lower() == candidate.parent_tag.lower()
            and target.parent_role.lower() == candidate.parent_role.lower()
        )
        else (0.5 if target.parent_tag.lower() == candidate.parent_tag.lower() else 0.0)
    )
    text_jaccard = _jaccard(_tokenize(target.combined_text()), _tokenize(candidate.combined_text()))
    prior = float(max(0.0, min(1.0, candidate.historical_prior)))

    return np.array(
        [
            role_match,
            tag_match,
            name_fuzzy,
            label_fuzzy,
            attr_jaccard,
            neighbor_jaccard,
            parent_match,
            text_jaccard,
            prior,
        ],
        dtype=np.float64,
    )


def _compute_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    """Expected Calibration Error (ECE) across uniform probability bins."""
    if len(y_true) == 0:
        return 0.0
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = float(len(y_true))
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        mask = (y_prob >= lo) & (y_prob <= hi if i == n_bins - 1 else y_prob < hi)
        if np.any(mask):
            acc = float(np.mean(y_true[mask]))
            conf = float(np.mean(y_prob[mask]))
            ece += (float(np.sum(mask)) / n) * abs(acc - conf)
    return ece


class CalibratedUIElementMatcher:
    """Logistic Regression + Platt (sigmoid) calibration with explicit abstention."""

    def __init__(self, *, tau_abstain: float = 0.65, tie_margin: float = 0.08) -> None:
        self.tau_abstain = tau_abstain
        self.tie_margin = tie_margin
        base = LogisticRegression(C=2.0, max_iter=500, random_state=42)
        self._model = CalibratedClassifierCV(estimator=base, method="sigmoid", cv=3)
        self._fitted = False

    def fit(self, X: np.ndarray, y: np.ndarray) -> CalibratedUIElementMatcher:
        self._model.fit(X, y)
        self._fitted = True
        return self

    def predict_proba_pairs(self, X: np.ndarray) -> np.ndarray:
        if not self._fitted:
            raise RuntimeError("CalibratedUIElementMatcher must be fitted before prediction.")
        return np.asarray(self._model.predict_proba(X)[:, 1], dtype=np.float64)

    def match(
        self,
        target: ElementDescriptor,
        candidates: Sequence[ElementDescriptor],
    ) -> MatchDecision:
        if not candidates:
            return MatchDecision(
                matched_element_id=None,
                confidence=0.0,
                abstained=True,
                reason="ABSTAIN_TARGET_ABSENT",
                scores={},
            )

        X = np.vstack([extract_pair_features(target, c) for c in candidates])
        probs = self.predict_proba_pairs(X)
        scores = {c.element_id: float(p) for c, p in zip(candidates, probs, strict=True)}
        ranked = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
        best_id, best_score = ranked[0]

        if best_score < self.tau_abstain:
            return MatchDecision(
                matched_element_id=None,
                confidence=best_score,
                abstained=True,
                reason="ABSTAIN_BELOW_THRESHOLD",
                scores=scores,
            )

        if len(ranked) >= 2 and (best_score - ranked[1][1]) < self.tie_margin:
            return MatchDecision(
                matched_element_id=None,
                confidence=best_score,
                abstained=True,
                reason="ABSTAIN_AMBIGUOUS_TIE",
                scores=scores,
            )

        return MatchDecision(
            matched_element_id=best_id,
            confidence=best_score,
            abstained=False,
            reason="MATCH_CONFIRMED",
            scores=scores,
        )


def _baseline_exact(target: ElementDescriptor, candidates: Sequence[ElementDescriptor]) -> str | None:
    for c in candidates:
        if target.css_id and c.css_id == target.css_id:
            return c.element_id
        if target.data_testid and c.data_testid == target.data_testid:
            return c.element_id
    return None


def _baseline_fuzzy(target: ElementDescriptor, candidates: Sequence[ElementDescriptor]) -> str | None:
    if not candidates:
        return None
    scored = [
        (c.element_id, _fuzzy_ratio(target.accessible_name or target.label_text, c.accessible_name or c.label_text))
        for c in candidates
    ]
    scored.sort(key=lambda kv: kv[1], reverse=True)
    return scored[0][0] if scored[0][1] >= 0.72 else None


def _baseline_tfidf(target: ElementDescriptor, candidates: Sequence[ElementDescriptor]) -> str | None:
    if not candidates:
        return None
    corpus = [target.combined_text()] + [c.combined_text() for c in candidates]
    vec = TfidfVectorizer()
    mat = vec.fit_transform(corpus)
    sims = cosine_similarity(mat[0:1], mat[1:]).ravel()
    best_idx = int(np.argmax(sims))
    return candidates[best_idx].element_id if float(sims[best_idx]) >= 0.45 else None


def _baseline_heuristic(target: ElementDescriptor, candidates: Sequence[ElementDescriptor]) -> str | None:
    if not candidates:
        return None
    best_id: str | None = None
    best_score = -1.0
    for c in candidates:
        f = extract_pair_features(target, c)
        score = float(
            0.20 * f[0]
            + 0.10 * f[1]
            + 0.25 * f[2]
            + 0.15 * f[3]
            + 0.15 * f[4]
            + 0.10 * f[5]
            + 0.05 * f[6]
        )
        if score > best_score:
            best_score = score
            best_id = c.element_id
    return best_id if best_score >= 0.55 else None


def generate_synthetic_template_dataset(
    *,
    templates: Sequence[str],
    seed: int = 42,
) -> list[tuple[ElementDescriptor, list[ElementDescriptor], str | None]]:
    """Generate deterministic (target, candidates, expected_id_or_None) cases per template."""
    rng = np.random.default_rng(seed)
    cases: list[tuple[ElementDescriptor, list[ElementDescriptor], str | None]] = []

    for tmpl in templates:
        # Case 1: Positive drift (mutated CSS id / testid / paraphrased label)
        target = ElementDescriptor(
            element_id="target_export",
            tag="button",
            role="button",
            accessible_name="Export CSV",
            label_text="Export Sales CSV",
            css_id=f"export-csv-{tmpl}",
            name_attr="export_csv",
            data_testid=f"export-{tmpl}",
            parent_tag="div",
            parent_role="toolbar",
            neighbor_texts=("Apply Filters", "Reporting Period"),
            historical_prior=0.85,
        )
        drifted_pos = ElementDescriptor(
            element_id="cand_pos_drifted",
            tag="button",
            role="button",
            accessible_name="Download Report CSV",
            label_text="Export Report CSV",
            css_id=f"dl-report-v{int(rng.integers(2, 9))}",
            name_attr="download_csv",
            data_testid="download-report-mutated",
            parent_tag="div",
            parent_role="toolbar",
            neighbor_texts=("Apply Filters", "Reporting Period"),
            historical_prior=0.8,
        )
        hard_neg_audit = ElementDescriptor(
            element_id="cand_neg_audit",
            tag="button",
            role="button",
            accessible_name="Export Raw Audit Log",
            label_text="Audit Log",
            css_id=f"audit-log-{tmpl}",
            name_attr="audit_export",
            data_testid="audit-csv",
            parent_tag="section",
            parent_role="region",
            neighbor_texts=("Security", "Compliance"),
            historical_prior=0.05,
        )
        hard_neg_reset = ElementDescriptor(
            element_id="cand_neg_reset",
            tag="button",
            role="button",
            accessible_name="Reset Filters",
            label_text="Clear Form",
            css_id="reset-btn",
            name_attr="reset",
            data_testid="reset-filters",
            parent_tag="div",
            parent_role="toolbar",
            neighbor_texts=("Cancel", "Help"),
            historical_prior=0.02,
        )
        cases.append((target, [drifted_pos, hard_neg_audit, hard_neg_reset], "cand_pos_drifted"))

        # Case 2: Exact positive match
        exact_pos = ElementDescriptor(
            element_id="cand_exact",
            tag="button",
            role="button",
            accessible_name="Export CSV",
            label_text="Export Sales CSV",
            css_id=f"export-csv-{tmpl}",
            name_attr="export_csv",
            data_testid=f"export-{tmpl}",
            parent_tag="div",
            parent_role="toolbar",
            neighbor_texts=("Apply Filters", "Reporting Period"),
            historical_prior=0.95,
        )
        cases.append((target, [exact_pos, hard_neg_audit, hard_neg_reset], "cand_exact"))

        # Case 3: Filter select drift
        sel_target = ElementDescriptor(
            element_id="target_region",
            tag="select",
            role="combobox",
            accessible_name="Sales Region",
            label_text="Sales Region",
            css_id=f"region-select-{tmpl}",
            name_attr="region",
            data_testid="region-dropdown",
            parent_tag="div",
            parent_role="form",
            neighbor_texts=("Reporting Period", "Apply Filters"),
            historical_prior=0.9,
        )
        sel_drifted = ElementDescriptor(
            element_id="cand_region_drifted",
            tag="select",
            role="combobox",
            accessible_name="Region Filter",
            label_text="Sales Region",
            css_id="sales-geo-picker",
            name_attr="region_code",
            data_testid="geo-select",
            parent_tag="div",
            parent_role="form",
            neighbor_texts=("Reporting Period", "Month"),
            historical_prior=0.82,
        )
        sel_month = ElementDescriptor(
            element_id="cand_month_neg",
            tag="select",
            role="combobox",
            accessible_name="Reporting Period",
            label_text="Month",
            css_id="period-select",
            name_attr="month",
            data_testid="month-select",
            parent_tag="div",
            parent_role="form",
            neighbor_texts=("Year", "Quarter"),
            historical_prior=0.1,
        )
        cases.append((sel_target, [sel_drifted, sel_month], "cand_region_drifted"))

        # Case 4: Absent target (must abstain)
        cases.append((target, [hard_neg_audit, hard_neg_reset], None))

        # Case 5: Ambiguous duplicate buttons (must abstain)
        dup_a = ElementDescriptor(
            element_id="dup_row_1",
            tag="button",
            role="button",
            accessible_name="Download Report CSV",
            label_text="Export Report CSV",
            css_id="dl-btn-row-1",
            name_attr="download_csv",
            data_testid="download-row",
            parent_tag="div",
            parent_role="toolbar",
            neighbor_texts=("Apply Filters", "Reporting Period"),
            historical_prior=0.75,
        )
        dup_b = ElementDescriptor(
            element_id="dup_row_2",
            tag="button",
            role="button",
            accessible_name="Download Report CSV",
            label_text="Export Report CSV",
            css_id="dl-btn-row-2",
            name_attr="download_csv",
            data_testid="download-row",
            parent_tag="div",
            parent_role="toolbar",
            neighbor_texts=("Apply Filters", "Reporting Period"),
            historical_prior=0.75,
        )
        cases.append((target, [dup_a, dup_b], None))

    return cases


def _evaluate_strategy(
    name: str,
    cases: Sequence[tuple[ElementDescriptor, list[ElementDescriptor], str | None]],
    predict_fn: Any,
    *,
    y_true_pairs: np.ndarray | None = None,
    y_prob_pairs: np.ndarray | None = None,
) -> BaselineReport:
    correct = 0
    false_matches = 0
    abstentions = 0
    latencies_ms: list[float] = []

    for target, cands, expected_id in cases:
        t0 = time.perf_counter()
        pred_id = predict_fn(target, cands)
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
        if pred_id is None:
            abstentions += 1
            if expected_id is None:
                correct += 1
        else:
            if pred_id == expected_id:
                correct += 1
            else:
                false_matches += 1

    n = float(max(1, len(cases)))
    arr = np.sort(np.array(latencies_ms, dtype=np.float64))
    p50 = float(np.percentile(arr, 50)) if len(arr) else 0.0
    p95 = float(np.percentile(arr, 95)) if len(arr) else 0.0

    brier: float | None = None
    ece: float | None = None
    if y_true_pairs is not None and y_prob_pairs is not None and len(y_true_pairs) > 0:
        brier = float(brier_score_loss(y_true_pairs, y_prob_pairs))
        ece = _compute_ece(y_true_pairs, y_prob_pairs)

    return BaselineReport(
        name=name,
        top1_accuracy=correct / n,
        false_match_rate=false_matches / n,
        abstention_rate=abstentions / n,
        brier_score=brier,
        ece=ece,
        p50_ms=p50,
        p95_ms=p95,
        cases=len(cases),
    )


def benchmark_element_matchers() -> tuple[CalibratedUIElementMatcher, list[BaselineReport]]:
    """Train on disjoint templates and evaluate calibrated matcher vs. 4 required baselines."""
    train_templates = [f"train_t{i}" for i in range(1, 7)]
    test_templates = [f"heldout_t{i}" for i in range(1, 6)]

    train_cases = generate_synthetic_template_dataset(templates=train_templates, seed=42)
    test_cases = generate_synthetic_template_dataset(templates=test_templates, seed=101)

    X_train_list: list[np.ndarray] = []
    y_train_list: list[int] = []
    for target, cands, expected_id in train_cases:
        if expected_id is None:
            continue
        for c in cands:
            X_train_list.append(extract_pair_features(target, c))
            y_train_list.append(1 if c.element_id == expected_id else 0)

    X_train = np.vstack(X_train_list)
    y_train = np.array(y_train_list, dtype=np.int64)

    matcher = CalibratedUIElementMatcher(tau_abstain=0.55, tie_margin=0.08).fit(X_train, y_train)

    # Collect held-out calibration pair scores
    X_test_list: list[np.ndarray] = []
    y_test_list: list[int] = []
    for target, cands, expected_id in test_cases:
        for c in cands:
            X_test_list.append(extract_pair_features(target, c))
            y_test_list.append(1 if (expected_id is not None and c.element_id == expected_id) else 0)
    X_test = np.vstack(X_test_list)
    y_test = np.array(y_test_list, dtype=np.int64)
    y_prob = matcher.predict_proba_pairs(X_test)

    # Ensure finite metrics even on tiny synthetic splits
    if not math.isfinite(float(np.mean(y_prob))):
        y_prob = np.zeros_like(y_prob)

    reports = [
        _evaluate_strategy("Exact Locator", test_cases, _baseline_exact),
        _evaluate_strategy("Fuzzy Text", test_cases, _baseline_fuzzy),
        _evaluate_strategy("TF-IDF Cosine", test_cases, _baseline_tfidf),
        _evaluate_strategy("Multi-Anchor Heuristic", test_cases, _baseline_heuristic),
        _evaluate_strategy(
            "Calibrated Local ML (Ours)",
            test_cases,
            lambda t, c: matcher.match(t, c).matched_element_id,
            y_true_pairs=y_test,
            y_prob_pairs=y_prob,
        ),
    ]
    return matcher, reports
