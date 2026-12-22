---
name: craft-verify
description: Independent three-track verification and acceptance audit for reproduced UI, interactions, and algorithms (Track A multi-viewport pixel/SSIM & DOM snapshot diff, Track B real interactive state walkthrough, Track C golden I/O unit test assertions). Writes .agents/re-craft/<target-slug>/verification-ledger.md.
license: Apache-2.0
compatibility: Uses craft-bridge MCP comparison tools, host browser/test runner, and local verification rubrics.
metadata:
  version: "1.0.0"
---

# Craft Verify — Three-Track Independent Acceptance Audit

Use this skill after building a reproduced feature/UI/algorithm (or whenever the user asks to compare a candidate build against a reference target). Read [references/verification-rubric.md](references/verification-rubric.md) for scoring thresholds and defect triage rules.

## Independence Mindset

Approach the build as a **skeptical auditor**, not the author who just wrote it. A static screenshot matching 99% does NOT pass if a button is dead, a modal traps focus improperly, or an edge-case algorithm input diverges.

## Three Verification Tracks

### Track A — Visual & Structural Parity (Multi-Viewport)
1. Capture reference and candidate across desktop (`1440px`), tablet (`1024px`), and mobile (`390px`) viewports using the same DPR and font-ready timing.
2. Run `web_pixels_compare` (pixel diff & SSIM metrics + diff heatmap) and `web_snapshots_compare` (DOM bounding boxes, spacing, computed typography/colors/radii/shadows).
3. Record exact numeric similarity and inspect every highlighted diff region visually before dismissing it as anti-aliasing noise.
4. Confirm intentional substitutions (brand-neutral text/logos) are marked `intentional-deviation`, not falsely counted as regressions or hidden.

### Track B — Real Interactive State Walkthrough
Run `web_walkthrough_check` (or live browser interactions when no recording exists) across **every** interactive control in `spec.md`:
- Hover, active, focus-visible, and disabled states
- Keyboard flows (`Tab` order, `Enter`/`Space` activation, `Escape` dismissal, arrow-key navigation in menus/tabs)
- Form boundary states: empty submit, invalid format, max-length/overflow, loading/submitting, server/validation error, and success reset
- Overlay/layout states: dropdowns, modals, drawers, accordions, mobile menu toggle, scroll lock
- Motion/transitions: enter/exit easing feels consistent and respects `prefers-reduced-motion`

### Track C — Algorithm / Protocol Golden Sample Assertions
For any non-trivial formula, parser, encoder/decoder, protocol frame, or state machine:
1. Build an automated unit test suite in the project's native test runner (Vitest/Jest/pytest/cargo test/node --test).
2. Assert **golden input/output vectors** captured from `evidence.md` — including nominal, boundary (0, empty, max, negative, unicode), and malformed/error cases.
3. Run the suite and attach exact pass/fail counts and command output to the ledger.

## Coverage Ledger & Claim Audit

When app-graph/ledger data exists, run:
- `app_ledger_build`
- `app_coverage_evaluate`
- `app_rebuild_claim_check`

Never mark a requirement `PASS` without citing a concrete measurement, screenshot/diff path, walkthrough log, or passing unit-test output.

## Deliverable: `.agents/re-craft/<target-slug>/verification-ledger.md`

```markdown
# Verification Ledger — <Target Name>

- **Reference**: <path / URL / capture dir>
- **Candidate**: <local build URL / module path / commit>
- **Overall Verdict**: PASS | NEEDS_REFINEMENT | FAIL

## Track A — Visual & Structural Parity
| Viewport | Pixel/SSIM Metric | Max Layout Drift (px) | Notable Diffs | Status |
|---|---|---|---|---|

## Track B — Interactive State Walkthrough
| Control / Flow | States Tested (hover/focus/empty/error/kb) | Observed Result | Status |
|---|---|---|---|

## Track C — Algorithm / Protocol Golden Tests
| Test Vector / Case | Expected | Actual | Command / Runner | Status |
|---|---|---|---|---|

## Defect Backlog (Ordered by Severity)
| ID | Severity (Blocker/Major/Minor) | Track | Root Cause | Concrete Fix | Status |
|---|---|---|---|---|---|

## Intentional Clean-Room Deviations
- <Brand/copy/asset substitutions>

## Residual Unknowns
- <Untested OS/device/backend paths>
```

Iterate fixes for every **Blocker** and **Major** item, then re-run only the affected verification tracks and update the ledger before concluding.
