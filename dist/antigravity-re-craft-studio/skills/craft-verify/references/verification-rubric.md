# Three-Track Reproduction Verification Rubric

Use this rubric during `craft-verify` to keep acceptance decisions objective, repeatable, and evidence-backed.

## Severity Classification

| Severity | Definition | Gate Rule |
|---|---|---|
| **Blocker** | Broken core flow, crash/runtime error, unreachable button/form, wrong algorithm output on golden sample, unreadable/overlapping layout at any breakpoint, or security/copyright leak | **Must fix** before reporting `PASS` |
| **Major** | Significant layout shift (> 8px on key anchors), wrong responsive collapse, missing interactive/error/empty state, mismatched hierarchy/contrast violating readability, missing edge-case test | **Must fix** before reporting `PASS` |
| **Minor** | Subtle spacing (2–6px), font-metric delta from substituted open font, minor animation curve difference, harmless anti-aliasing noise | Document in ledger; fix if low-risk |
| **Intentional Deviation** | Clean-room brand/copy/logo/image replacement or OS-native platform convention explicitly noted in `spec.md` | Accepted; must be listed explicitly |

## Track A — Visual & Structural Thresholds

Evaluate per viewport (`1440px`, `1024px`, `390px`) using `web_pixels_compare` and `web_snapshots_compare`:

| Metric | PASS | NEEDS_REFINEMENT | FAIL |
|---|---|---|---|
| **Layout Box Drift** (header, hero, sidebar, primary cards) | `<= 4px` | `5–12px` | `> 12px` or overlap/clip |
| **Structural Region SSIM** (excluding intentional brand/media swaps) | `>= 0.94` | `0.85–0.93` | `< 0.85` |
| **Typography Hierarchy Ratio** (h1:body, weight contrast) | Exact semantic match | Slight line-wrap delta | Wrong scale/truncation |
| **Color & Surface Contrast** (WCAG AA for body text) | `>= 4.5:1` (or matches intentional dark/light token) | `3.5–4.4:1` on large text | Unreadable / broken theme |
| **Horizontal Overflow** | `0px` at all 3 widths | — | Any unexpected scroll bar |

### Common False Positives (Inspect Visually Before Acting)
- Dynamic timestamps, live counters, blinking cursors, random avatars -> mask or re-run with `noise_pass: true`.
- Sub-pixel font hinting differences between macOS/Windows/Linux headless Chromium.
- Intentional brand-neutral text/image replacements logged in `spec.md`.

## Track B — Interactive State Coverage Checklist

Every interactive component in `spec.md` must be verified dynamically (via `web_walkthrough_check` or live browser interaction), never assumed from static CSS:

- [ ] Primary CTA & navigation links trigger the real route/state change (no dead `#` stubs)
- [ ] Hover, active, focus-visible ring, and disabled styling actually render
- [ ] Keyboard `Tab` order follows visual reading order; focus ring is never stripped with `outline: none` without a visible replacement
- [ ] Modals/popovers/dropdowns/drawers close on `Escape` and outside click, and restore focus to their trigger
- [ ] Forms exercise **all 4 boundary states**: empty submit, invalid format, loading/in-flight (double-submit disabled), and validation/API error feedback
- [ ] Lists/tables verify **empty**, **loading**, **populated**, and **filtered-no-results** states
- [ ] Mobile viewport drawer/menu opens, traps/scrolls cleanly, and closes on selection or resize
- [ ] Transitions run smoothly and respect `@media (prefers-reduced-motion: reduce)`

## Track C — Algorithm & Protocol Assertion Standards

- [ ] Every core calculation/parser/encoder has an automated unit test executed in the repo's real test runner
- [ ] At least 5 golden I/O vectors covering nominal, empty/zero, boundary/max, unicode/alignment, and malformed/error input
- [ ] Floating-point comparisons declare explicit epsilon tolerance (e.g., `1e-6`) justified by precision in `evidence.md`
- [ ] Determinism check: identical inputs produce byte-identical outputs across repeated runs (no leaked global state or clock dependency)
- [ ] Zero raw hardcoded test-case lookup hacks (no overfitting to sample inputs — implementation follows general contract)

## Overall Verdict Gate

- **`PASS`**: 0 Blockers, 0 Majors, Track A meets PASS thresholds at all tested viewports, Track B interactive checklist complete, Track C golden suite passes with exact command output attached, and `app_rebuild_claim_check` (when used) reports no unsupported claims.
- **`NEEDS_REFINEMENT`**: 0 Blockers, 1+ Major items remaining (list exact root cause and next patch).
- **`FAIL`**: 1+ Blockers (dead flow, failing golden vector, severe layout break, or unverified claim).
