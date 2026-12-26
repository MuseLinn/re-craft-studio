---
trigger: always_on
---

# Clean-Room Hygiene & Evidence Traceability Rules

## Evidence Discipline (Zero Guesswork)
Every factual technical claim about a target system MUST be tagged with one of:
- **Observed**: Read directly from bytes, disassembly, symbols, manifest, DOM snapshot, or consented runtime capture. Must carry an anchor (virtual address, file offset, symbol, `file:line`, or Evidence ID `ev_...`).
- **Derived**: Deterministically computed from observations (call graph, CFG, layout bounding-box delta, SSIM score).
- **Inferred**: Analytical judgment (naming an obfuscated function, inferring developer intent, heuristic protocol typing).

Additional mandates:
- **Bounded negatives**: "No string/caller found" only covers the exact search scope reported. Never claim non-existence globally without proof.
- **No static-as-runtime claims**: Never describe static analysis output as observed runtime execution.
- **Close native sessions**: Call `close_binary` once a native analysis session completes.

## Clean-Room IP & Asset Hygiene
- **Never copy decompiled pseudocode or raw minified bundles** into business source code. Translate verified specifications (`spec.md`, `evidence.md`, `tokens.json`) into clean, idiomatic, typed code native to the target workspace.
- **Never embed proprietary trademarks, logos, licensed photos, signing certs, API keys, or copyrighted body copy** extracted from a reference target. Substitute neutral placeholders or user-supplied assets and record every substitution under **Intentional Deviations**.
- **Never store secrets, cookies, auth tokens, or personal data** in `.agents/re-craft/` notes, findings, or `~/.re-craft-studio/config.json`.
- **Consent gate**: Running a target executable, attaching Frida to a live process, or installing heavy optional engines requires explicit user confirmation first.
