"""Calibrated local ML utilities for UI element matching (Repair Mode only)."""

from .element_matcher import (
    BaselineReport,
    CalibratedUIElementMatcher,
    ElementDescriptor,
    MatchDecision,
    benchmark_element_matchers,
    extract_pair_features,
    generate_synthetic_template_dataset,
)

__all__ = [
    "BaselineReport",
    "CalibratedUIElementMatcher",
    "ElementDescriptor",
    "MatchDecision",
    "benchmark_element_matchers",
    "extract_pair_features",
    "generate_synthetic_template_dataset",
]
