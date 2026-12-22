---
name: re-setup
description: Diagnose and automatically bootstrap RE & Craft Studio dependencies on any Windows, macOS, or Linux machine (REA via npx, Craft Anything CLI via SHA-256 verified prebuilt binary or local Rust fallback, plus on-demand optional Rizin/Ghidra/Frida/ADB/JADX backends). Trigger for /re-setup, /re-doctor, or first-run initialization.
license: Apache-2.0
compatibility: Requires Node.js >= 18 (zero third-party npm dependencies). Works on Windows, macOS, and Linux.
metadata:
  version: "1.0.0"
  commands: "/re-setup, /re-doctor"
---

# RE & Craft Studio — Environment Doctor & Zero-Config Bootstrap

Use this skill for `/re-setup`, `/re-doctor`, or whenever a user initiates their first reverse-engineering / reproduction request and `~/.re-craft-studio/config.json` (or `$RE_CRAFT_HOME/config.json`) is not yet initialized.

## Workflow

### 1. Run Non-Destructive Diagnosis First

Resolve this plugin's root directory (where `scripts/doctor.mjs` and `scripts/bootstrap-deps.mjs` live) and run:

```bash
node scripts/doctor.mjs --json
node scripts/bootstrap-deps.mjs --check --json
```

Report a crisp readiness table showing:
- OS / CPU architecture and Studio Home (`~/.re-craft-studio/` or `RE_CRAFT_HOME`)
- Node.js / `npx` / `rea-agents` status
- `craft-anything-cli` status and resolution source (`env:CRAFT_ANYTHING_CLI` -> `config.json` -> `~/.re-craft-studio/bin/` -> `PATH`)
- Optional heavy RE backends (`rizin`, `ghidra`, `frida`, `adb`, `jadx`, `java`, `python3`, `tshark`)
- Whether a local `craft-anything` source repo and `rustc >= 1.97` were detected

### 2. First-Run One-Sentence Prompt & Auto-Bootstrap

If `config.json` is uninitialized or `craft-anything-cli` is missing:
1. Inform the user in **one sentence** which core component(s) are missing and that the installer will fetch the official GitHub Release portable binary with strict SHA-256 verification into `~/.re-craft-studio/bin/` (**no Rust required**).
2. Ask the user for confirmation before downloading or installing anything.
3. Once confirmed, run:
   - Default (fast, no Rust needed):
     ```bash
     node scripts/bootstrap-deps.mjs --auto --json
     ```
   - If the user explicitly wants to compile from a local `craft-anything` source checkout and `rustc >= 1.97` is installed:
     ```bash
     node scripts/bootstrap-deps.mjs --auto --prefer-source --source-dir "<path>" --json
     ```
4. Confirm `initialized: true`, `craftAnything.sha256Verified: true` (or `source-build`), and `~/.re-craft-studio/config.json` written cleanly.
5. **Seamlessly resume** the user's original investigation or reproduction task without making them repeat their prompt.

### 3. On-Demand Heavy Reverse-Engineering Backends (Lazy Load Only)

Do **not** pre-install Ghidra, Rizin, Frida, ADB, or JADX for pure Web UI or clean-room tasks.
Only when the current target genuinely requires a missing backend, print the minimal OS-specific command:

```bash
node scripts/bootstrap-deps.mjs --install-optional <rizin|ghidra|frida|adb|jadx> --json
```

Show the recommended command (`winget` / `scoop` / `brew` / `apt` / `pipx`) and obtain explicit user approval before running with `--yes`.

## Guardrails

- Never install or run `craft-anything-cli rebuild` — the active Antigravity/MusePi session is the sole Builder.
- Never write credentials, cookies, or API tokens into `~/.re-craft-studio/config.json`.
- If a download fails in an offline environment, report the exact HTTP/network error and check whether a local source checkout fallback exists (`--prefer-source`).
