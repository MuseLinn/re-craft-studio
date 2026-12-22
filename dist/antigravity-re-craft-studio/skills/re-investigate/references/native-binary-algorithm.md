# Native Binary, Electron, .NET & Protocol Deep-Analysis Manual

Use this playbook when investigating shipped executables (PE/ELF/Mach-O), libraries, Electron/ASAR apps, .NET assemblies, WASM modules, or proprietary algorithms/protocols via REA.

## 1. Zero-Engine Built-In Reconnaissance First

Before requesting heavy native decompilers (Ghidra/Rizin), run fast built-in inspections that require zero extra installs:
- **File & Archive identity**: `open_binary` (binds target SHA-256, format, arch, sections, imports/exports, member inventory for ZIP/MSIX/DMG/APK/IPA).
- **Go binaries**: `inspect_go_binary` (compiler version, module paths, dependencies, build flags).
- **Rust binaries**: `inspect_rust_binary` (cargo-auditable dependency tree and rustc commit inference).
- **PE resources**: `inspect_pe_resources` (version info, manifests, dialogs, embedded payloads/SHA-256).
- **Electron fuses**: `inspect_electron_fuses` (check `EnableNodeCliInspectArguments` and ASAR integrity before trying `--inspect`).
- **Managed .NET assemblies**: `inspect_managed_artifact` (types, methods, IL metadata).
- **SQLite snapshots**: `inspect_sqlite_database` (schema + bounded row sample; preserve sibling WAL identity).

## 2. Native Binary Triage -> Algorithm Extraction

1. **Locate the anchor**: Start with exported symbols, import cross-references (crypto, math, IPC, network, file I/O APIs), or string `xrefs`. Treat absent strings as bounded negatives (strings may be encrypted or stack-built).
2. **Isolate the target routine**: Call `analyze_function` to retrieve CFG, callers/callees, pseudocode, and referenced constants. Avoid decompiling the entire binary.
3. **Extract exact math & contracts**:
   - Integer width and signedness (`u8`, `i32`, `u64`, wrapping vs saturating arithmetic).
   - Endianness (`le`/`be`) and struct alignment/packing for binary protocols.
   - Lookup tables, S-boxes, polynomial constants (e.g., CRC32 vs CRC32C), magic headers, version bytes, and floating-point precision (`f32` vs `f64`, rounding modes).
   - Bitmasks, shift orders, and boundary clamping (`min`/`max`, off-by-one guards).
4. **Separate observation from inference**: Cite virtual address (VA) / file offset / Evidence ID (`ev_...`) for every constant and branch. Label reconstructed variable/function names as **Inferred**.

## 3. Electron & Minified JavaScript / Wakaru Workflow

1. Pass `detail: "summary"` to `analyze_javascript_application` on unknown or large ASAR/JS trees so the transport never truncates.
2. Page modules through `inspect_analysis_view` using the returned `parent_evidence_id` and select exact `node_id` values (a single path can have multiple graph roles).
3. Trace IPC channels across main <-> preload (`contextBridge.exposeInMainWorld`) <-> renderer using `trace_application_feature` with a specific seed channel/export (avoid broad unconstrained bidirectional traces).
4. Use Wakaru / source-map restoration when available to inspect clean module boundaries; record any unmapped or dynamic `eval`/`require` edges in `Unknowns`.

## 4. Protocol & State-Machine Recovery

Document every message frame as a strict table:

| Offset (bytes) | Size | Endian | Field Name | Allowed Values / Formula | Evidence Anchor |
|---|---|---|---|---|---|

Include:
- Framing & length prefix rules (inclusive vs exclusive header size, max frame limit)
- Handshake sequence diagram (`mermaid sequenceDiagram`)
- Checksum / MAC / compression layer order (e.g., compress-then-encrypt vs encrypt-then-MAC)
- Retry, timeout, keepalive, and malformed-packet error paths

## 5. Golden Vector Collection (For Track C Verification)

Before switching to clean-room implementation, record **at least 5 concrete input/output pairs** in `evidence.md` whenever feasible:
1. Nominal case
2. Empty / zero-length input
3. Boundary / max-value / rounding-threshold case
4. Multi-byte / Unicode / non-aligned case
5. Malformed / checksum-invalid / error path

Never fabricate expected outputs — derive them strictly from verified static math or consented runtime capture, and label which source produced each vector.

## 6. Clean-Room Engineering Handoff

When handing findings to `craft-reproduce`:
- Pass behavioral contracts, exact constants, state machines, and golden vectors via `spec.md` and `evidence.md`.
- Do **not** paste raw Ghidra/Rizin decompiled C files or extracted JS chunks into business source directories (`src/`).
- Close active native sessions with `close_binary` when done.
