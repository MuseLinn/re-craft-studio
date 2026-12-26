---
name: craft-reproduce
description: End-to-end high-fidelity reference reproduction workflow (Study -> Spec & Stack Mapping -> Native Build -> Verify & Refine). Applies target-aware dual-mode tiering: Clean-Room visual/state extraction first for Web/UI, escalating to REA Deep analysis for binaries, protocols, mobile packages, or black-box shaders/physics.
license: Apache-2.0
compatibility: Pairs REA MCP and trimmed craft-bridge MCP. Builds directly in the active repository using host-native coding tools.
metadata:
  version: "1.0.0"
---

# Craft Reproduce — High-Fidelity Clean-Room & Deep-Evidence Rebuild

Use this skill when the user wants to **reproduce a reference UI, interaction flow, desktop app feature, algorithm, protocol, or mobile experience** cleanly inside the current workspace.

## First-Run Bootstrap Check

Before invoking capture or analysis tools, check `~/.re-craft-studio/config.json` (or `re_craft_bootstrap_status`). If uninitialized or missing `craft-anything-cli`, tell the user in one sentence what is missing, ask permission to run `node scripts/bootstrap-deps.mjs --auto`, install it, and seamlessly continue this workflow.

## Target-Aware Dual-Mode Tiering (Default Policy)

Choose the lightest tier that yields complete, verifiable fidelity:

- **Web / Desktop UI / Motion & Interaction**:
  - **Default**: Start in **Clean-Room** mode — capture 3 viewport breakpoints (`[1440, 1024, 390]`), computed styles, color/glass/elevation tokens, interactive state trees (hover/focus/open/empty/error/loading), and timing curves. Read [references/ui-motion-cleanroom.md](references/ui-motion-cleanroom.md).
  - **Selective Escalation**: Drill down into **REA Deep** mode *only* for black-box WebGL/Canvas shaders, custom physics spring solvers, obfuscated state-sync protocols, or proprietary layout math that cannot be observed cleanly from outside.
- **Native Binary / Algorithm / Protocol / Mobile (Android/iOS/HarmonyOS) / Electron Internals**:
  - **Study phase**: Start directly in **REA Deep** mode (plus `android_app_graph_build` / `harmony_app_graph_build` / `apple_app_graph_build` where applicable) to lock down exact formulas, framing, constants, and edge cases.
  - Craft deep-only tools (app graphs, stand-in, snapshots, ledger/coverage/claim checks) require Deep mode: open the target with `core_target_open` first; on `needs_deep_mode` ask the user, then `re_craft_set_mode`.
  - **Build phase**: Enforce **clean-room equivalent engineering** — re-implement the verified behavior in idiomatic, typed code native to the target workspace. Never copy decompiled pseudocode, minified bundles, or copyrighted logos/images/brand copy.

## The 4-Step Closed Loop

### Step 1 — `Study` (Evidence Collection)
1. Create `.agents/re-craft/<target-slug>/`.
2. Run clean-room captures (`web_site_capture`, `web_page_states_capture`, `native_window_capture`) and/or invoke the `re-investigate` workflow for Deep evidence.
3. Optional offline replay: for interactive web apps, record a walkthrough and run `web_standin_build` so verification stays deterministic and offline.
4. Persist findings to `.agents/re-craft/<target-slug>/evidence.md`.

### Step 2 — `Spec & Stack Mapping`
1. **Scan the active workspace first**: inspect `package.json`, framework (Next.js/React/Vue/Svelte/ArkUI/Flutter/SwiftUI/etc.), component library, CSS/token convention (Tailwind/CSS vars/styled-components), lint/typecheck config, and existing layout conventions.
2. Produce:
   - `.agents/re-craft/<target-slug>/spec.md`: feature inventory, responsive breakpoint rules, interactive state transitions, accessibility/keyboard contracts, algorithmic golden I/O test vectors, and explicit **substitutions** (brand-neutral copy, icons, stock/vector placeholders where original assets are copyrighted).
   - `.agents/re-craft/<target-slug>/tokens.json`: design tokens (color, surface/blur/glass, typography scale, spacing grid, radii, shadows, z-index, motion durations & cubic-bezier/spring parameters).

### Step 3 — `Native Build` (Current Host Session = Sole Builder)
- **Never** call `rebuild_start` / `rebuild_*` or spawn an external builder agent.
- Implement directly inside the workspace using its native stack, naming, and modular structure.
- Enforce clean-room hygiene:
  - Replace proprietary brand marks, photos, and copyrighted copy with neutral placeholders or user-supplied assets.
  - Write clean, readable, well-typed implementations derived from `spec.md` and `tokens.json` — zero pasted decompiled dumps or obfuscated code.
  - Wire **real interactive state** (clicks, hovers, keyboard navigation, Escape/Enter, form empty/valid/error states, responsive drawer/collapse behavior), not static mockups.
- Run workspace typecheck/lint/build and fix issues before verification.

### Step 4 — `Verify & Refine`
1. Immediately hand off to the `craft-verify` 3-track verification loop:
   - **Track A**: Multi-viewport pixel/SSIM & DOM/style snapshot comparison (`web_pixels_compare`, `web_snapshots_compare`)
   - **Track B**: Real interactive state walkthrough (`web_walkthrough_check` or live browser interaction probes)
   - **Track C**: Automated unit tests asserting golden input/output vectors for algorithms/protocols
2. Record every defect in `.agents/re-craft/<target-slug>/verification-ledger.md` and iterate until all critical/major gaps pass (or residual items are explicitly documented as intentional deviations).
