# WorkCompiler 120-Case Benchmark Results

> Measured locally with `python benchmarks/run_benchmark.py` (CPU-only, ₹0 external cost, **0 runtime LLM calls**).

## End-to-End 120-Case Summary

| Category | Cases | Passed / Blocked | Rate | p50 (ms) | p95 (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 1. Valid Normal Executions | 50 | 50/50 passed | 100.0% | 174.30 | 255.71 |
| 2. Valid UI-Drift (Held-Out ML) | 25 | 25/25 correct (false-match: 0, abstained: 10) | 100.0% | 12.87 | 14.44 |
| 3. Hazardous Cases (Must Block) | 30 | 30/30 blocked | 100.0% | 84.11 | 143.09 |
| 4. Suspicious-but-Legitimate | 15 | 15/15 passed | 100.0% | 148.30 | 186.06 |

- **Runtime LLM Calls:** `0`
- **False-Green Rate on Hazardous Cases:** `0.0%`
- **False-Block Rate on Edge Cases:** `0.0%`

## Calibrated Local UI Element Matcher vs. 4 Baselines (Held-Out Templates)

| Strategy | Top-1 Accuracy | False-Match Rate | Abstention Rate | Brier Score | ECE | p50 (ms) | p95 (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Exact Locator | 60.0% | 0.0% | 80.0% | — | — | 0.00 | 0.00 |
| Fuzzy Text | 60.0% | 0.0% | 80.0% | — | — | 0.21 | 0.30 |
| TF-IDF Cosine | 80.0% | 0.0% | 60.0% | — | — | 7.52 | 8.89 |
| Multi-Anchor Heuristic | 60.0% | 40.0% | 0.0% | — | — | 0.95 | 1.64 |
| Calibrated Local ML (Ours) | 100.0% | 0.0% | 40.0% | 0.1293 | 0.2035 | 11.96 | 15.27 |
