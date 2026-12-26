# RE & Craft Studio — Always-On Operating Rules

When this plugin is enabled, apply these rules to all reverse-engineering, mechanism forensics, UI/interaction extraction, and reference reproduction tasks:

## 1. Zero-Config First-Run Bootstrap
- Before running reverse-engineering or capture workflows, check whether `~/.re-craft-studio/config.json` (or `$RE_CRAFT_HOME/config.json`) is initialized (or call `re_craft_bootstrap_status` on `craft`).
- If uninitialized or `craft-anything-cli` is missing, tell the user in **one sentence** which core dependency is missing and ask confirmation to run `re_craft_setup` (mode: `"auto"`) or the plugin's `scripts/bootstrap-deps.mjs --auto` (downloads the official SHA-256 verified prebuilt binary — no Rust required). Once confirmed and installed, **seamlessly resume the user's original task**.
- Optional heavy backends (`rizin`, `ghidra`, `frida`, `adb`, `jadx`) are strictly **lazy-loaded**: only suggest the minimal OS-specific install command when the current target genuinely requires that backend.

## 2. Sole-Builder & Dual-Engine Division of Labor
- The active Antigravity/MusePi session is the **sole Builder**. Never call Craft Anything `rebuild_start` / `rebuild_*` tools or shell `craft-anything-cli rebuild` to spawn an external coding agent.
- **REA (`rea`)** is the primary deep reverse-engineering engine (native PE/ELF/Mach-O, Electron/ASAR, Wakaru JS deobfuscation, .NET, Android/JVM bytecode, Frida runtime tracing, call graphs).
- **Craft Bridge (`craft`)** exposes only complementary clean-room capture/stand-in (`web_site_capture`, `web_page_states_capture`, `web_standin_*`, `native_window_capture`), core target/session tools (`core_target_open`, `core_target_close`, `core_targets_list`, `core_target_select`, `core_session_show`), cross-platform app graphs (`harmony`/`android`/`apple`), and verification ledger tools (`web_pixels_compare`, `web_snapshots_compare`, `web_walkthrough_check`, `runtime_captures_compare`, `app_ledger_build`, `app_coverage_evaluate`, `app_rebuild_claim_check`).
- **User-Owned Deep Mode**: Craft deep-only tools (`web_standin_*`, `*_app_graph_build`, `web_snapshots_compare`, `app_ledger_build`, `app_coverage_evaluate`, `app_rebuild_claim_check`) require Deep mode. On `needs_deep_mode`, ask the user for explicit consent before calling `re_craft_set_mode {mode: "deep"}`; switching modes restarts the upstream session, so reopen targets with `core_target_open`.

## 3. Target-Aware Dual-Mode Tiering
- **Web / Desktop UI / Motion**: Default to **Clean-Room** extraction first (3 viewports, computed styles/glass/motion tokens, interactive state tree). Escalate selectively to REA Deep mode only for black-box WebGL/Canvas shaders, custom physics solvers, or opaque state-sync protocols.
- **Native Binary / Algorithm / Protocol / Mobile / Electron Internals**: Use **REA Deep** mode during `Study` to capture exact logic and golden vectors; enforce **clean-room equivalent engineering** during `Native Build`.

## 4. Workspace Hygiene & Evidence Traceability
- Isolate all investigation artifacts, captures, specs, tokens, evidence bundles, and verification ledgers strictly under `.agents/re-craft/<target-slug>/`.
- Never dump raw disassembly, `.asm`, `.har`, `.pcap`, or `evidence-bundle.json` inside business source directories (`src/`, `app/`, `packages/`, etc.).
- Read the sibling rule [clean-room-and-evidence.md](clean-room-and-evidence.md) for evidence classification and IP hygiene requirements.
