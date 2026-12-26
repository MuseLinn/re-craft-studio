---
name: re-investigate
description: Deep read-only reverse engineering and mechanism forensics for native binaries (PE/ELF/Mach-O), Electron/ASAR/JS bundles, .NET, Android/iOS/HarmonyOS packages, protocols, or runtime behaviors using REA and complementary Craft Anything app-graph tools. Outputs an evidence-anchored specification to .agents/re-craft/<target-slug>/evidence.md.
license: Apache-2.0
compatibility: Uses REA MCP (rea-agents) and trimmed craft-bridge MCP. Optional native backends lazy-loaded on demand.
metadata:
  version: "1.0.0"
---

# RE Investigate — Deep Evidence-First Mechanism Forensics

Use this skill when the user wants to **understand how a shipped binary, app package, Electron bundle, mobile APK/IPA/HAP, protocol, or black-box feature works** without modifying business source code.

## First-Run Bootstrap Check

Before starting analysis, verify environment readiness if `~/.re-craft-studio/config.json` has not been checked this session (or call `re_craft_bootstrap_status` on `craft-bridge`). If core tools are missing, inform the user in one sentence, confirm running `node scripts/bootstrap-deps.mjs --auto`, and then resume this investigation seamlessly.

## Strict Read-Only & Isolation Rules

- **Read-only on target and repo source**: Do NOT edit application source code during investigation.
- **Artifact isolation**: Write ALL investigation notes, exports, and evidence bundles strictly under `.agents/re-craft/<target-slug>/`. Never dump raw disassembly, `.asm`, `.har`, or `evidence-bundle.json` inside `src/`, `app/`, `packages/`, or similar source directories.
- **Never delegate to external rebuild agents**: `rebuild_*` calls are prohibited.
- **Evidence discipline**: Tag every claim as **Observed** (direct bytes/symbol/capture + address/offset/Evidence ID), **Derived** (computed CFG/call graph/schema), or **Inferred** (naming/intent judgment). Absence of a string or caller is a bounded negative, never proof of non-existence.

## Target Routing Matrix

| Target Type | Primary Engine | First Entry Tools | Deep Manual |
|---|---|---|---|
| Native executable / DLL / SO / Mach-O | REA | `open_binary` -> `binary_overview` -> `analyze_function` / `xrefs` | [references/native-binary-algorithm.md](references/native-binary-algorithm.md) |
| Electron app / `.asar` / minified JS | REA | `inspect_electron_fuses`, `analyze_javascript_application` (`detail: "summary"`), `trace_application_feature` | — |
| .NET / managed PE/CLI | REA | `inspect_managed_artifact` | [references/native-binary-algorithm.md](references/native-binary-algorithm.md) |
| Android APK / AAB | REA + Craft Bridge | `inspect_android_package` + `android_app_graph_build` | [references/mobile-harmony-android-ios.md](references/mobile-harmony-android-ios.md) |
| HarmonyOS HAP / APP | Craft Bridge + REA | `harmony_app_graph_build` + archive inspection via `open_binary` | [references/mobile-harmony-android-ios.md](references/mobile-harmony-android-ios.md) |
| Apple IPA / macOS `.app` | Craft Bridge + REA | `apple_app_graph_build` + Mach-O `open_binary` | [references/mobile-harmony-android-ios.md](references/mobile-harmony-android-ios.md) |
| Web / Browser runtime / black-box Canvas/Shader | REA + Craft Bridge | `list_browser_targets`, `capture_browser_scenario`, `web_page_states_capture` | — |
| Recorded traffic / DB / WASM / Go / Rust | REA | `inspect_web_network_capture`, `inspect_sqlite_database`, `inspect_wasm_artifact`, `inspect_go_binary`, `inspect_rust_binary` | [references/native-binary-algorithm.md](references/native-binary-algorithm.md) |

Load only the reference manual matching the target type.

Craft deep-only tools (app graphs, stand-in, snapshots, ledger/coverage/claim checks) require Deep mode: open the target with `core_target_open` first; on `needs_deep_mode` ask the user, then `re_craft_set_mode`.

## Investigation Workflow

1. **Identify & Scope**: Resolve the exact target path/URL/binary and SHA-256 identity. Never guess with an example app. Create a concise target slug (lowercase kebab-case).
2. **Summary-First Recon**: Request compact summaries first (`detail: "summary"` on large JS/ELF analyses). Page through retained Evidence IDs instead of repeating expensive whole-binary passes.
3. **Trace Entry -> Mechanism -> Output**: Follow the requested feature from entry point (IPC handler, UI event, exported symbol, route, packet handler) through data transformations, state changes, and constants/formulas to observable outputs.
4. **Runtime Corroboration (Only When Needed & Consented)**: If static evidence leaves a runtime branch ambiguous (e.g., encrypted config, dynamic shader, obfuscated dispatch), ask explicit user consent before launching the target or attaching Frida/browser runtime probes.
5. **Write `.agents/re-craft/<target-slug>/evidence.md`**: Use the exact deliverable structure below.

## Deliverable Template: `.agents/re-craft/<target-slug>/evidence.md`

```markdown
# Evidence & Mechanism Specification — <Target Name>

- **Target Identity**: <path / URL / version / SHA-256>
- **Analysis Depth**: Clean-Room | Deep Static | Deep Static + Runtime
- **Tools / Engines Used**: <e.g., REA vX, craft-bridge, Ghidra/Rizin/JADX>
- **Search Boundary**: <what was analyzed and what was out of scope>

## 1. Architecture & Layering
<Component/process boundaries, IPC/RPC bridges, storage layers>

## 2. Call Graph & Data Flow
<Mermaid flowchart or structured call sequence with symbol/module anchors>

## 3. Input / Output Contracts
| Entry / Endpoint | Input Schema / Types | Validation / Transform | Output / Side Effect | Evidence Anchor |
|---|---|---|---|---|

## 4. Core Constants, Formulas & State Machine
<Exact magic constants, lookup tables, timing curves, protocol framing, state transitions>

## 5. Evidence Ledger
| ID | Claim | Type (Observed/Derived/Inferred) | Anchor (VA / Offset / File:Line / ev_id) | Confidence |
|---|---|---|---|---|

## 6. Unknowns & Limitations
- <Open questions, indirect call targets, stripped/obfuscated regions, unverified runtime paths>
```

Close any opened native binary session (`close_binary`) once evidence collection completes.
