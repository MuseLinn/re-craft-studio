#!/usr/bin/env node
/**
 * RE & Craft Studio — Zero-Dependency Craft Anything Trimmed Stdio MCP Bridge
 *
 * Exposes ONLY the 21 allowlisted Craft Anything tools (16 complementary tools +
 * 5 core target/session tools; never rebuild_*!) plus RE & Craft Studio status,
 * mode-switching, and MCP Apps UI helper tools over standard MCP JSON-RPC 2.0
 * (newline-delimited stdio).
 *
 * Mode semantics (user-owned):
 * - Reads persisted analysis mode (`"clean-room"` | `"deep"`) via `getAnalysisMode()`
 *   on every tool call (`~/.re-craft-studio/config.json`).
 * - Deep-only tools (`web_standin_*`, `*_app_graph_build`, `web_snapshots_compare`,
 *   `app_ledger_build`, `app_coverage_evaluate`, `app_rebuild_claim_check`) are
 *   never executed silently in clean-room mode; they return `needs_deep_mode`
 *   without spawning or restarting the upstream CLI.
 * - Switching mode via `re_craft_set_mode` (or the UI toggle) disposes the old
 *   upstream session cleanly and starts a fresh one on the next call. Each
 *   `UpstreamSession` owns its own `pending` map and stderr ring buffer so
 *   disposing an old session never fails a new session's handshake.
 *
 * Safe on brand-new machines:
 * - Zero third-party npm dependencies; starts cleanly even if `craft-anything-cli`
 *   is not yet installed.
 * - Resolves CLI path from: CRAFT_ANYTHING_CLI -> ~/.re-craft-studio/config.json
 *   -> ~/.re-craft-studio/bin/craft-anything-cli(.exe) -> system PATH.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
	getAnalysisMode,
	readArtifactFile,
	scanWorkspaceState,
	setAnalysisMode,
} from "./workspace-state.mjs";

const SERVER_NAME = "re-craft-bridge";
const SERVER_VERSION = "1.2.3";
const SUPPORTED_PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const IS_MUSEPI_CLIENT = process.argv.includes("--client=musepi");
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const UI_DIR = resolve(SCRIPT_DIR, "..", "ui");
const MAX_STDERR_BYTES = 8192;
const ERROR_STDERR_TAIL_CHARS = 2000;
const DEEP_ONLY_SUFFIX = " Requires Deep mode.";

const DOCTOR_CARD_URI = "ui://re-craft-studio/doctor-card.html";
const WORKBENCH_URI = "ui://re-craft-studio/workbench.html";
const MCP_APP_MIME = "text/html;profile=mcp-app";

const UI_RESOURCES = [
	{
		uri: DOCTOR_CARD_URI,
		name: "RE & Craft Doctor Card",
		title: "RE & Craft 环境与模式卡片",
		description: "Inline environment readiness, Clean-Room/Deep mode toggle, and one-click bootstrap card.",
		mimeType: MCP_APP_MIME,
		file: "doctor-card.html",
		_meta: {
			ui: { prefersBorder: false },
			"com.google.antigravity/ui": { scrollable: false },
		},
	},
	{
		uri: WORKBENCH_URI,
		name: "RE & Craft Workbench",
		title: "RE & Craft Workbench",
		description: "Visual diff (Split Slider / Onion Skin / Pixel Diff), Spec & Tokens, and 4-step Evidence & Ledger workbench.",
		mimeType: MCP_APP_MIME,
		file: "workbench.html",
		_meta: {
			ui: { prefersBorder: false },
		},
	},
];

const INLINE_DOCTOR_META = {
	ui: { resourceUri: DOCTOR_CARD_URI },
};

const WORKBENCH_INLINE_META = {
	ui: { resourceUri: WORKBENCH_URI },
};

const WORKBENCH_PANE_META = {
	ui: { resourceUri: WORKBENCH_URI },
	"com.google.antigravity/ui": {
		entrypoints: [
			{ type: "aux_pane", title: "RE & Craft Workbench", hideFloatingComposer: true },
			{ type: "global", title: "RE & Craft Workbench" },
		],
	},
};

const FILE_VIEWER_META = {
	ui: { resourceUri: WORKBENCH_URI, visibility: ["app"] },
	"com.google.antigravity/ui": {
		entrypoints: [
			{ type: "file", title: "RE & Craft Workbench", extensions: [".recraft.json", ".cany"] },
		],
	},
};

const APP_ONLY_META = {
	ui: { visibility: ["app"] },
};

/**
 * The 10 Craft Anything tools that upstream 0.7.0 refuses or hides in Clean-Room mode.
 */
const DEEP_ONLY_TOOLS = new Set([
	"web_standin_build",
	"web_standin_start",
	"web_standin_stop",
	"harmony_app_graph_build",
	"android_app_graph_build",
	"apple_app_graph_build",
	"web_snapshots_compare",
	"app_ledger_build",
	"app_coverage_evaluate",
	"app_rebuild_claim_check",
]);

function withDeepSuffix(description, toolName) {
	if (!DEEP_ONLY_TOOLS.has(toolName)) return description;
	const base = String(description ?? "").trim();
	if (base.endsWith(DEEP_ONLY_SUFFIX.trim())) return base;
	return `${base}${DEEP_ONLY_SUFFIX}`;
}

/**
 * The 21 allowlisted Craft Anything tools (5 core target/session + 16 complementary)
 * plus RE & Craft Studio native status, mode-switch, and MCP Apps tools.
 * Input schemas mirror upstream craft-anything-cli 0.7.0 verbatim.
 */
const ALLOWED_TOOL_DEFS = [
	// Core target / session management (5)
	{
		name: "core_target_open",
		description: "Open a file, app bundle or folder as the active target. Detects what it is from its contents. For raw machine code pass format=raw-binary with architecture and entry_point.",
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				architecture: {
					default: null,
					description: "Required with raw-binary: x86, x86_64, arm, arm64.",
					type: ["string", "null"],
				},
				entry_point: {
					default: null,
					description: "Required with raw-binary: load/entry address (0x-hex).",
					type: ["string", "null"],
				},
				format: {
					default: null,
					description: "Force a format: `raw-binary` or `dos-com`.",
					type: ["string", "null"],
				},
				language_id: {
					default: null,
					description: "Optional Deep-mode processor pin: a Ghidra language id such as `RISCV:LE:64:RV64GC`,\n`PowerPC:BE:32:default`, `6502:LE:16:default`, `MIPS:BE:32:default` or `ARM:LE:32:v7`.\nTakes effect only in Deep mode (Ghidra); it lets Deep target processors the built-in\nclean-room engine doesn't cover, and overrides the `ghidra.language_id` setting for this\ntarget. Ignored in Clean room.",
					type: ["string", "null"],
				},
				path: {
					description: "Absolute path to a file, app bundle or folder.",
					type: "string",
				},
			},
			required: ["path"],
			title: "OpenParams",
			type: "object",
		},
	},
	{
		name: "core_target_close",
		description: "Close the active target (or the one named). Evidence stays in the project.",
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				target_id: {
					default: null,
					description: "Target to close; the active one when omitted.",
					type: ["string", "null"],
				},
			},
			title: "CloseParams",
			type: "object",
		},
	},
	{
		name: "core_session_show",
		description: "What's open, which target is active, Clean room or Deep mode, evidence and unknown counts, version.",
		inputSchema: {
			additionalProperties: false,
			properties: {},
			type: "object",
		},
	},
	{
		name: "core_targets_list",
		description: "Every open target with its id, kind and sha256.",
		inputSchema: {
			additionalProperties: false,
			properties: {},
			type: "object",
		},
	},
	{
		name: "core_target_select",
		description: "Make another open target the active one.",
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				target_id: {
					type: "string",
				},
			},
			required: ["target_id"],
			title: "SelectParams",
			type: "object",
		},
	},
	// Clean-room multi-viewport & interactive capture + local stand-in (6)
	{
		name: "web_site_capture",
		description: "Clean-room multi-viewport capture of the open target website (screenshots, computed styles, breakpoints, noise pass). Open the target first with core_target_open.",
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				include_html: {
					default: true,
					description: "Keep the rendered HTML (default true).",
					type: "boolean",
				},
				max_height: {
					default: 12000,
					description: "Tallest screenshot in CSS pixels; longer pages are cut here (600..=20000, default 12000).",
					format: "uint32",
					minimum: 0,
					type: "integer",
				},
				noise_pass: {
					default: false,
					description: "Photograph each width a second time a moment later and save the parts that changed by\nthemselves (carousels, videos, animations) as noise-<width>.png, white where it changed,\nso comparisons can leave them out (default false).",
					type: "boolean",
				},
				output_directory: {
					description: "Absolute path of a folder that does not exist yet; the capture is written there.",
					type: "string",
				},
				timeout_secs: {
					default: 90,
					format: "uint64",
					minimum: 0,
					type: "integer",
				},
				widths: {
					default: [1440, 390],
					description: "Page widths to screenshot, in CSS pixels (1..=4 widths, each 320..=3840). Default: desktop and phone.",
					items: {
						format: "uint32",
						minimum: 0,
						type: "integer",
					},
					type: "array",
				},
			},
			required: ["output_directory"],
			title: "CaptureParams",
			type: "object",
		},
	},
	{
		name: "web_page_states_capture",
		description: "Capture interactive page state trees (menus, pop-ups, tabs, collapsed sections) on the open target website for clean-room UI & motion extraction.",
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				max_states: {
					default: 4,
					description: "Most controls to open (1..=8, default 4).",
					format: "uint",
					minimum: 0,
					type: "integer",
				},
				output_directory: {
					description: "Absolute path of a folder that does not exist yet; the states are written there.",
					type: "string",
				},
				timeout_secs: {
					default: 90,
					format: "uint64",
					minimum: 0,
					type: "integer",
				},
				width: {
					default: 1440,
					description: "Page width in CSS pixels (320..=3840, default 1440).",
					format: "uint32",
					minimum: 0,
					type: "integer",
				},
			},
			required: ["output_directory"],
			title: "StatesParams",
			type: "object",
		},
	},
	{
		name: "web_standin_build",
		description: withDeepSuffix("Build a deterministic offline replay stand-in from a recorded HAR file so verification never hits live production backends.", "web_standin_build"),
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				hidden_values: {
					default: [],
					description: "Values to drop wherever they appear, in every encoding (emails, ids, tokens). Only their count is recorded.",
					items: { type: "string" },
					type: "array",
				},
				include_static: {
					default: false,
					description: "Also keep pages, scripts, styles, pictures, fonts and media.",
					type: "boolean",
				},
				limit: {
					default: 50,
					description: "Routes per page (1–1000).",
					format: "uint",
					minimum: 0,
					type: "integer",
				},
				offset: {
					default: 0,
					format: "uint",
					minimum: 0,
					type: "integer",
				},
				only_hosts: {
					default: [],
					description: "Only these hosts, e.g. api.example.com (or with a port). Default: every host.",
					items: { type: "string" },
					type: "array",
				},
				output_dir: {
					description: "Absolute path of the folder to write standin.json in (made if missing). An earlier stand-in there is replaced.",
					type: "string",
				},
				path: {
					description: "Absolute path of the recording (.har).",
					type: "string",
				},
			},
			required: ["path", "output_dir"],
			title: "BuildParams",
			type: "object",
		},
	},
	{
		name: "web_standin_start",
		description: withDeepSuffix("Start a local offline stand-in replay server produced by web_standin_build.", "web_standin_start"),
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				path: {
					description: "Absolute path of a file written by web_standin_build, or the folder holding it.",
					type: "string",
				},
				port: {
					default: 0,
					description: "The port to listen on. 0 (the default) picks a free one.",
					format: "uint16",
					maximum: 65535,
					minimum: 0,
					type: "integer",
				},
				wait: {
					default: false,
					description: "Keep this call going until it's cancelled, then stop and say what was answered. For a one-off\ncommand line, whose session would otherwise end and take the stand-in with it. No other tool\ncan run in this session meanwhile.",
					type: "boolean",
				},
			},
			required: ["path"],
			title: "StartParams",
			type: "object",
		},
	},
	{
		name: "web_standin_stop",
		description: withDeepSuffix("Stop a stand-in started by web_standin_start and free its port.", "web_standin_stop"),
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				all: {
					default: false,
					description: "Stop every stand-in in this session.",
					type: "boolean",
				},
				id: {
					default: null,
					description: "The id web_standin_start returned.",
					type: ["string", "null"],
				},
			},
			title: "StopParams",
			type: "object",
		},
	},
	{
		name: "native_window_capture",
		description: "Start a native desktop program, wait for its window, capture a PNG (and optional UI tree), and close it. Runs the program, so it needs user consent.",
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				args: {
					default: [],
					description: "Arguments for it.",
					items: { type: "string" },
					type: "array",
				},
				output: {
					default: null,
					description: "Save the picture here as a PNG (an absolute path; its folder must exist).",
					type: ["string", "null"],
				},
				program: {
					description: "The program to start (an absolute path).",
					type: "string",
				},
				ui_tree: {
					default: null,
					description: "Also save the UI tree of its windows here as JSON, read just before it's closed (an\nabsolute path; its folder must exist). Windows and macOS.",
					type: ["string", "null"],
				},
				wait_secs: {
					default: null,
					description: "Seconds to let it start and draw before the picture (default 8, at most 120).",
					format: "uint64",
					minimum: 0,
					type: ["integer", "null"],
				},
				working_directory: {
					default: null,
					description: "Working folder for the program (an absolute directory). Defaults to its executable's folder.",
					type: ["string", "null"],
				},
			},
			required: ["program"],
			title: "CaptureParams",
			type: "object",
		},
	},
	// Cross-platform application architecture graphs (3)
	{
		name: "harmony_app_graph_build",
		description: withDeepSuffix("Build a structured architecture & module graph for a HarmonyOS (.hap/.app) package.", "harmony_app_graph_build"),
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				inventory: {
					default: null,
					description: "core_archive_show evidence (inline or retained). Its recorded path is re-read for the full inventory.",
				},
				path: {
					default: null,
					description: "Or an absolute path to inventory now. Defaults to the active target when neither is given.",
					type: ["string", "null"],
				},
			},
			title: "ProjectionParams",
			type: "object",
		},
	},
	{
		name: "android_app_graph_build",
		description: withDeepSuffix("Build a structured architecture & component graph for an Android (.apk/.aab) package.", "android_app_graph_build"),
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				inventory: {
					default: null,
					description: "core_archive_show evidence (inline or retained). Its recorded path is re-read for the full inventory.",
				},
				path: {
					default: null,
					description: "Or an absolute path to inventory now. Defaults to the active target when neither is given.",
					type: ["string", "null"],
				},
			},
			title: "ProjectionParams",
			type: "object",
		},
	},
	{
		name: "apple_app_graph_build",
		description: withDeepSuffix("Build a structured architecture & bundle graph for an Apple (.app/.ipa) package.", "apple_app_graph_build"),
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				inventory: {
					default: null,
					description: "core_archive_show evidence (inline or retained). Its recorded path is re-read for the full inventory.",
				},
				path: {
					default: null,
					description: "Or an absolute path to inventory now. Defaults to the active target when neither is given.",
					type: ["string", "null"],
				},
			},
			title: "ProjectionParams",
			type: "object",
		},
	},
	// Reproduction verification & coverage ledger (7)
	{
		name: "web_pixels_compare",
		description: "Compare two PNG screenshots pixel by pixel with optional common-area SSIM and noise mask.",
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				after: {
					description: "Later PNG.",
				},
				before: {
					description: "Earlier PNG: a web_page_screenshot_take evidence (inline/retained), or inline {base64} / {path}.",
				},
				common_area: {
					default: false,
					description: "Compare the area both images share (top-left) when their sizes differ, and add a coarse\n`layout_similarity` (0..1, share of 16 px tiles with matching mean colour) and a\n`perceptual_similarity` (0..1, mean SSIM of brightness: edges, text, texture). Use it to\ncompare a rebuild with the original page, whose heights rarely match exactly.",
					type: "boolean",
				},
				ignore: {
					default: null,
					description: "With common_area: a noise-<width>.png mask from web_site_capture ({path} or {base64});\nits white squares (parts that change by themselves) are left out of the layout and detail.",
				},
				tolerance: {
					default: 0,
					description: "Per-channel difference a pixel must exceed to count as changed (0..=255).",
					format: "uint8",
					maximum: 255,
					minimum: 0,
					type: "integer",
				},
			},
			required: ["before", "after"],
			title: "CompareScreenshotsParams",
			type: "object",
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "web_snapshots_compare",
		description: withDeepSuffix("Compare two web_page_show captures or two web_walkthrough_record runs.", "web_snapshots_compare"),
		inputSchema: {
			$defs: {
				NormalizationRule: {
					additionalProperties: false,
					properties: {
						match: {
							description: "The exact text to replace (no patterns).",
							type: "string",
						},
						replacement: { type: "string" },
						rule_id: { type: "string" },
					},
					required: ["rule_id", "match", "replacement"],
					type: "object",
				},
			},
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				after: {
					description: "The later capture.",
				},
				before: {
					description: "The earlier capture: web_page_show / web_page_watch evidence (inline or retained).",
				},
				normalization: {
					default: [],
					description: "Exact-literal replacements applied to every text value of both sides before comparing, in\nrule_id order (at most 100), so volatile values such as build ids don't count as changes.",
					items: { $ref: "#/$defs/NormalizationRule" },
					type: "array",
				},
			},
			required: ["before", "after"],
			title: "CompareCapturesParams",
			type: "object",
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "web_walkthrough_check",
		description: "Validate a web_walkthrough_record script without launching a browser.",
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				script: {
					description: "What you'd pass to web_walkthrough_record, or only its list of actions.",
				},
			},
			required: ["script"],
			title: "WalkthroughCheckParams",
			type: "object",
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "runtime_captures_compare",
		description: "Compare two runtime_walkthrough_record evidence records dimension by dimension.",
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				left: {
					anyOf: [{ type: "string" }, { type: "object" }],
					description: "The first run: runtime_walkthrough_record evidence (inline, {\"kind\":\"saved\",…} or a bare id).",
				},
				right: {
					anyOf: [{ type: "string" }, { type: "object" }],
					description: "The second run, in the same forms.",
				},
			},
			required: ["left", "right"],
			title: "CompareParams",
			type: "object",
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "app_ledger_build",
		description: withDeepSuffix("Derive a structured feature/requirement parity ledger from an application graph and manifest bindings.", "app_ledger_build"),
		inputSchema: {
			$defs: {
				BindingParam: {
					additionalProperties: false,
					properties: {
						cases: {
							items: { $ref: "#/$defs/CaseParam" },
							type: "array",
						},
						expectation_id: { type: "string" },
						owner: { $ref: "#/$defs/OwnerParam" },
						parser_type: {
							default: null,
							type: ["string", "null"],
						},
						verifier: {
							anyOf: [{ $ref: "#/$defs/VerifierParam" }, { type: "null" }],
						},
					},
					required: ["expectation_id", "owner"],
					type: "object",
				},
				CaseParam: {
					additionalProperties: false,
					properties: {
						evidence_id: {
							description: "Evidence id proving this case.",
							type: "string",
						},
						kind: {
							description: "works, refuses, bad-input, cancel or shutdown.",
							type: "string",
						},
						strength: {
							description: "unit-test, module-test, network-test, page-test, built-app, native-call, live-run or outside-check.",
							type: "string",
						},
					},
					required: ["kind", "evidence_id", "strength"],
					type: "object",
				},
				ManifestParam: {
					additionalProperties: false,
					properties: {
						bindings: {
							items: { $ref: "#/$defs/BindingParam" },
							type: "array",
						},
					},
					type: "object",
				},
				OwnerParam: {
					additionalProperties: false,
					properties: {
						impl_sha256: {
							default: null,
							type: ["string", "null"],
						},
						module_path: { type: "string" },
						symbol: { type: "string" },
					},
					required: ["module_path", "symbol"],
					type: "object",
				},
				ReviewParam: {
					additionalProperties: false,
					properties: {
						decision: {
							description: "required, skipped or waiting.",
							type: "string",
						},
						expectation_id: { type: "string" },
						reason: {
							default: null,
							type: ["string", "null"],
						},
					},
					required: ["expectation_id", "decision"],
					type: "object",
				},
				VerifierParam: {
					additionalProperties: false,
					properties: {
						command: { type: "string" },
						expectation_ids: {
							description: "Expectations this verifier checks.",
							items: { type: "string" },
							type: "array",
						},
						nondeterminism: {
							default: null,
							type: ["string", "null"],
						},
						result_evidence: { type: "string" },
						status: {
							description: "pass or fail.",
							type: "string",
						},
						strength: { type: "string" },
					},
					required: ["command", "strength", "status", "result_evidence", "expectation_ids"],
					type: "object",
				},
			},
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				application: {
					description: "js_app_map evidence or an absolute path to analyse.",
				},
				manifest: {
					$ref: "#/$defs/ManifestParam",
					description: "How the rebuild binds expectations to owners, cases and verifiers.",
				},
				reviewed_expectations: {
					description: "Expectations reviewed as out of scope or blocked.",
					items: { $ref: "#/$defs/ReviewParam" },
					type: "array",
				},
			},
			required: ["application"],
			title: "LedgerParams",
			type: "object",
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "app_coverage_evaluate",
		description: withDeepSuffix("Evaluate coverage percentage and remaining gaps against an app_ledger_build ledger.", "app_coverage_evaluate"),
		inputSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				ledger: {
					description: "app_ledger_build evidence (inline or retained).",
				},
			},
			required: ["ledger"],
			title: "CoverageParams",
			type: "object",
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "app_rebuild_claim_check",
		description: withDeepSuffix("Audit reconstruction claims against real recorded evidence (never spawns external agents).", "app_rebuild_claim_check"),
		inputSchema: {
			$defs: {
				Expectation: {
					additionalProperties: false,
					properties: {
						description: { type: "string" },
						evidence_ids: {
							default: [],
							items: { type: "string" },
							type: "array",
						},
					},
					required: ["description"],
					type: "object",
				},
				Specification: {
					additionalProperties: false,
					properties: {
						expectations: {
							description: "Each expectation must be backed by evidence that exists and is intact.",
							items: { $ref: "#/$defs/Expectation" },
							type: "array",
						},
						goal: {
							description: "What is claimed to have been reconstructed.",
							type: "string",
						},
					},
					required: ["goal", "expectations"],
					type: "object",
				},
			},
			$schema: "https://json-schema.org/draft/2020-12/schema",
			additionalProperties: false,
			properties: {
				specification: {
					$ref: "#/$defs/Specification",
				},
			},
			required: ["specification"],
			title: "VerifyParams",
			type: "object",
		},
		_meta: WORKBENCH_INLINE_META,
	},
	// Bridge-native status, mode switch & MCP Apps tools
	{
		name: "re_craft_bootstrap_status",
		description: "Check RE & Craft Studio initialization status, resolved craft-anything-cli path, optional RE backends, and Clean-Room/Deep mode.",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
		_meta: INLINE_DOCTOR_META,
	},
	{
		name: "re_craft_set_mode",
		description: "Switch Craft Anything analysis mode. Only call after the user explicitly agreed to Deep mode.",
		inputSchema: {
			type: "object",
			properties: {
				mode: { type: "string", enum: ["clean-room", "deep"] },
			},
			required: ["mode"],
			additionalProperties: false,
		},
	},
	{
		name: "re_craft_open_workbench",
		description: "Open the RE & Craft Workbench (Visual Diff, Spec & Tokens, Evidence & Ledger) in the side pane or global view.",
		inputSchema: {
			type: "object",
			properties: {
				workspaceDir: { type: "string", description: "Optional workspace directory containing .agents/re-craft/." },
				target: { type: "string", description: "Optional target slug to focus." },
			},
			additionalProperties: false,
		},
		_meta: WORKBENCH_PANE_META,
	},
	// Hidden file viewer claiming .recraft.json & .cany
	{
		name: "re_craft_file_viewer",
		description: "Custom MCP App file viewer for .recraft.json and .cany artifacts.",
		inputSchema: {
			type: "object",
			properties: {
				uri: { type: "string", description: "file:// URI or path of the opened artifact." },
				path: { type: "string", description: "Filesystem path of the opened artifact." },
			},
			additionalProperties: true,
		},
		_meta: FILE_VIEWER_META,
	},
	// App-only helper tools (hidden from model, callable by ui:// frames)
	{
		name: "re_craft_ui_get_workspace_state",
		description: "Read .agents/re-craft/ targets, tokens.json, evidence.md, verification-ledger.md, and screenshots for Workbench UI.",
		inputSchema: {
			type: "object",
			properties: { workspaceDir: { type: "string" } },
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "re_craft_ui_set_mode",
		description: "Persist Clean-Room or Deep analysis mode in ~/.re-craft-studio/config.json.",
		inputSchema: {
			type: "object",
			properties: { mode: { type: "string", enum: ["clean-room", "deep"] } },
			required: ["mode"],
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "re_craft_ui_run_bootstrap",
		description: "Run bootstrap-deps.mjs --check or --auto from the doctor UI card.",
		inputSchema: {
			type: "object",
			properties: { mode: { type: "string", enum: ["check", "auto"] } },
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
	{
		name: "re_craft_ui_read_artifact_file",
		description: "Read a .recraft.json or .cany artifact file for the custom file viewer.",
		inputSchema: {
			type: "object",
			properties: { path: { type: "string" } },
			required: ["path"],
			additionalProperties: false,
		},
		_meta: APP_ONLY_META,
	},
];

const ALLOWLIST_SET = new Set(ALLOWED_TOOL_DEFS.map((t) => t.name));
const FORBIDDEN_REBUILD_RE = /^rebuild[_-]/i;

function getStudioHome() {
	return process.env.RE_CRAFT_HOME ? resolve(process.env.RE_CRAFT_HOME) : join(homedir(), ".re-craft-studio");
}

function readStudioConfig() {
	const configPath = join(getStudioHome(), "config.json");
	if (!existsSync(configPath)) return null;
	try {
		return JSON.parse(readFileSync(configPath, "utf8"));
	} catch {
		return null;
	}
}

function findInPath(binary) {
	try {
		const res = spawnSync(platform() === "win32" ? "where" : "which", [binary], {
			encoding: "utf8",
			timeout: 4000,
			windowsHide: true,
		});
		if (res.status !== 0 || !res.stdout) return null;
		const hit = res.stdout.split(/\r?\n/).map((s) => s.trim()).find((s) => s && existsSync(s));
		return hit ?? null;
	} catch {
		return null;
	}
}

function resolveCraftCli() {
	const envCli = process.env.CRAFT_ANYTHING_CLI;
	if (envCli && existsSync(envCli)) return { path: resolve(envCli), source: "env:CRAFT_ANYTHING_CLI" };
	const cfg = readStudioConfig();
	if (cfg?.craftAnythingCliPath && existsSync(cfg.craftAnythingCliPath)) {
		return { path: resolve(cfg.craftAnythingCliPath), source: "config.json" };
	}
	const exe = platform() === "win32" ? "craft-anything-cli.exe" : "craft-anything-cli";
	const localBin = join(getStudioHome(), "bin", exe);
	if (existsSync(localBin)) return { path: localBin, source: "studio-bin" };
	const pathHit = findInPath("craft-anything-cli");
	if (pathHit) return { path: pathHit, source: "PATH" };
	return null;
}

function normalizeToolName(rawName) {
	return String(rawName ?? "").trim().replace(/-/g, "_");
}

function probeOptionalBackends() {
	const list = ["ghidra", "rizin", "frida", "adb", "jadx"];
	return list.map((name) => {
		const bins = name === "ghidra" ? ["ghidraRun", "analyzeHeadless"] : [name];
		for (const b of bins) {
			const hit = findInPath(b);
			if (hit) {
				const v = spawnSync(hit, [name === "adb" ? "version" : name === "rizin" ? "-v" : "--version"], {
					encoding: "utf8",
					timeout: 3000,
					windowsHide: true,
				});
				const firstLine = (v.stdout || v.stderr || "").split(/\r?\n/)[0]?.trim() || "installed";
				return { name, installed: true, path: hit, version: firstLine.slice(0, 64) };
			}
		}
		return { name, installed: false, path: null, version: null };
	});
}

function bootstrapStatusPayload() {
	const home = getStudioHome();
	const cfg = readStudioConfig();
	const craft = resolveCraftCli();
	const bootstrapScript = resolve(SCRIPT_DIR, "bootstrap-deps.mjs");
	const craftToolsCount = ALLOWED_TOOL_DEFS.filter((t) => !t.name.startsWith("re_craft_")).length;
	return {
		initialized: Boolean(cfg?.initialized),
		mode: getAnalysisMode(),
		studioHome: home,
		configPath: join(home, "config.json"),
		craftAnythingReady: Boolean(craft),
		craftAnything: craft,
		backends: probeOptionalBackends(),
		exposedToolsCount: ALLOWED_TOOL_DEFS.length,
		craftToolsCount,
		bootstrapScript,
		bootstrapCommand: `node "${bootstrapScript}" --auto`,
		doctorCommand: `node "${resolve(SCRIPT_DIR, "doctor.mjs")}"`,
	};
}

function readUiResource(uri) {
	const meta = UI_RESOURCES.find((r) => r.uri === uri);
	if (!meta) return null;
	const htmlPath = join(UI_DIR, meta.file);
	if (!existsSync(htmlPath)) {
		throw new Error(`UI resource file missing: ${htmlPath}`);
	}
	const text = readFileSync(htmlPath, "utf8");
	return {
		contents: [
			{
				uri: meta.uri,
				mimeType: meta.mimeType,
				text,
				_meta: meta._meta,
			},
		],
	};
}

function writeMessage(msg) {
	process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function reply(id, result) {
	writeMessage({ jsonrpc: "2.0", id, result });
}

function replyError(id, code, message, data) {
	const err = { code, message };
	if (data !== undefined) err.data = data;
	writeMessage({ jsonrpc: "2.0", id, error: err });
}

function appendStderrTail(current, chunk) {
	const combined = current + String(chunk ?? "");
	if (combined.length <= MAX_STDERR_BYTES) return combined;
	return combined.slice(combined.length - MAX_STDERR_BYTES);
}

/**
 * Isolated upstream `craft-anything-cli` stdio MCP session.
 * Every session owns its own child process, `pending` map, readline interface,
 * and stderr ring buffer so disposing a stale session can never reject a new one.
 */
class UpstreamSession {
	constructor(cliPath, mode) {
		this.cliPath = cliPath;
		this.mode = mode === "deep" ? "deep" : "clean-room";
		this.proc = null;
		this.rl = null;
		this.pending = new Map();
		this.nextId = 1;
		this.ready = null;
		this.upstreamTools = null;
		this.stderrTail = "";
		this.disposed = false;
	}

	isAlive() {
		return !this.disposed && this.proc !== null && this.proc.exitCode === null && !this.proc.killed;
	}

	start() {
		if (this.ready) return this.ready;
		this.ready = new Promise((res, rej) => {
			let settled = false;
			const settleOk = () => {
				if (settled) return;
				settled = true;
				res(this);
			};
			const settleErr = (err) => {
				if (settled) return;
				settled = true;
				rej(err);
			};

			const cliArgs = [this.mode === "deep" ? "--deep" : "--clean-room", "mcp", "--all-tools"];
			const isJsFixture = /\.(mjs|js)$/i.test(this.cliPath);
			const cmd = isJsFixture ? process.execPath : this.cliPath;
			const args = isJsFixture ? [this.cliPath, ...cliArgs] : cliArgs;

			const proc = spawn(cmd, args, {
				stdio: ["pipe", "pipe", "pipe"],
				windowsHide: true,
			});
			this.proc = proc;

			proc.stderr?.on("data", (chunk) => {
				this.stderrTail = appendStderrTail(this.stderrTail, chunk);
			});

			const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
			this.rl = rl;
			rl.on("line", (line) => {
				const trimmed = line.trim();
				if (!trimmed) return;
				let msg;
				try {
					msg = JSON.parse(trimmed);
				} catch {
					return;
				}
				if (msg.id !== undefined && this.pending.has(msg.id)) {
					const entry = this.pending.get(msg.id);
					this.pending.delete(msg.id);
					clearTimeout(entry.timer);
					if (msg.error) {
						entry.reject(Object.assign(new Error(msg.error.message || "Upstream MCP error"), { rpcError: msg.error }));
					} else {
						entry.resolve(msg.result);
					}
				}
			});

			proc.on("exit", (code, signal) => {
				const reason = this.disposed
					? `craft-anything-cli session disposed (${this.mode})`
					: `craft-anything-cli exited unexpectedly (code ${code}${signal ? `, signal ${signal}` : ""})`;
				const err = new Error(reason);
				for (const [, entry] of this.pending) {
					clearTimeout(entry.timer);
					entry.reject(err);
				}
				this.pending.clear();
				if (this.proc === proc) this.proc = null;
				settleErr(err);
			});

			proc.on("error", (err) => {
				this.dispose();
				settleErr(err);
			});

			this.request(
				"initialize",
				{
					protocolVersion: "2025-03-26",
					capabilities: {},
					clientInfo: { name: SERVER_NAME, version: SERVER_VERSION },
				},
				15000,
			)
				.then(async () => {
					this._notify("notifications/initialized", {});
					try {
						const list = await this.request("tools/list", {}, 10000);
						if (Array.isArray(list?.tools)) {
							this.upstreamTools = new Map(list.tools.map((t) => [t.name, t]));
						}
					} catch {
						// Non-fatal: built-in upstream 0.7.0 schemas remain available.
					}
					settleOk();
				})
				.catch((err) => {
					this.dispose();
					settleErr(err);
				});
		});
		return this.ready;
	}

	_notify(method, params) {
		if (this.disposed || !this.proc?.stdin?.writable) return;
		this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
	}

	request(method, params, timeoutMs = 120000) {
		return new Promise((res, rej) => {
			if (this.disposed || !this.proc?.stdin?.writable) {
				rej(new Error("Upstream craft-anything-cli stdio is not open."));
				return;
			}
			const id = this.nextId++;
			const timer = setTimeout(() => {
				this.pending.delete(id);
				rej(new Error(`Upstream craft-anything-cli request '${method}' timed out after ${timeoutMs}ms`));
			}, timeoutMs);
			this.pending.set(id, { resolve: res, reject: rej, timer });
			this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
		});
	}

	getStderrTail(limit = ERROR_STDERR_TAIL_CHARS) {
		if (this.stderrTail.length <= limit) return this.stderrTail;
		return this.stderrTail.slice(this.stderrTail.length - limit);
	}

	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		const proc = this.proc;
		const rl = this.rl;
		this.proc = null;
		this.rl = null;
		const err = new Error(`craft-anything-cli session disposed (${this.mode})`);
		for (const [, entry] of this.pending) {
			clearTimeout(entry.timer);
			entry.reject(err);
		}
		this.pending.clear();
		if (rl) {
			try {
				rl.close();
			} catch {
				// Ignore cleanup errors.
			}
		}
		if (proc) {
			try {
				proc.kill();
			} catch {
				// Ignore cleanup errors.
			}
		}
		this.upstreamTools = null;
	}
}

/**
 * Owns at most one live `UpstreamSession`, switching cleanly on mode/CLI changes.
 */
class ProxyManager {
	constructor() {
		this.current = null;
		this.lastStartedMode = null;
	}

	async get(cliPath, mode) {
		const normalizedMode = mode === "deep" ? "deep" : "clean-room";
		if (this.current && this.current.isAlive() && this.current.cliPath === cliPath && this.current.mode === normalizedMode) {
			await this.current.ready;
			return { session: this.current, restarted: false };
		}
		const prev = this.current;
		const restarted = Boolean((prev && prev.mode !== normalizedMode) || (this.lastStartedMode && this.lastStartedMode !== normalizedMode));
		if (prev) {
			this.current = null;
			prev.dispose();
		}
		const session = new UpstreamSession(cliPath, normalizedMode);
		this.current = session;
		try {
			await session.start();
			this.lastStartedMode = normalizedMode;
			return { session, restarted };
		} catch (err) {
			if (this.current === session) this.current = null;
			session.dispose();
			throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
				stderrTail: session.getStderrTail(),
				mode: normalizedMode,
			});
		}
	}

	disposeIfModeDiffers(nextMode) {
		const normalized = nextMode === "deep" ? "deep" : "clean-room";
		if (this.current && this.current.mode !== normalized) {
			const prev = this.current;
			this.current = null;
			prev.dispose();
		}
	}

	getUpstreamTools() {
		return this.current?.isAlive() ? this.current.upstreamTools : null;
	}

	dispose() {
		if (!this.current) return;
		const prev = this.current;
		this.current = null;
		prev.dispose();
	}
}

const proxyManager = new ProxyManager();

function getMergedToolsList() {
	const stripUiMeta = (def) => {
		if (!IS_MUSEPI_CLIENT) return def;
		// MusePi already mounts native Cordis UI (panel.tab.re-craft, tool-view.tsx, mode-pill.tsx).
		// Strip MCP Apps _meta.ui so ContextPanel.tsx doesn't auto-project duplicate right-panel tabs.
		// Keep `re_craft_set_mode` visible so the model can switch modes after user consent.
		if (def.name === "re_craft_file_viewer" || def.name.startsWith("re_craft_ui_") || def.name === "re_craft_open_workbench") {
			return null;
		}
		const { _meta, ...rest } = def;
		return rest;
	};
	const upstreamTools = proxyManager.getUpstreamTools();
	const base = ALLOWED_TOOL_DEFS.map(stripUiMeta).filter(Boolean);
	if (!upstreamTools) return base;
	return base.map((def) => {
		if (def.name.startsWith("re_craft_")) return def;
		const up = upstreamTools.get(def.name);
		if (!up) return def;
		return {
			name: def.name,
			description: withDeepSuffix(up.description || def.description, def.name),
			inputSchema: up.inputSchema || def.inputSchema,
			...(def._meta ? { _meta: def._meta } : {}),
		};
	});
}

function runBootstrapAsync(mode) {
	return new Promise((res) => {
		const runMode = mode === "auto" ? "--auto" : "--check";
		const script = resolve(SCRIPT_DIR, "bootstrap-deps.mjs");
		const proc = spawn(process.execPath, [script, runMode, "--json", "--skip-rea-probe"], {
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		});
		let stdout = "";
		let stderr = "";
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				proc.kill();
			} catch {
				// Ignore kill failures.
			}
		}, 180000);

		proc.stdout?.on("data", (chunk) => {
			stdout += String(chunk);
		});
		proc.stderr?.on("data", (chunk) => {
			stderr += String(chunk);
		});
		proc.on("error", (err) => {
			clearTimeout(timer);
			res({ status: -1, stdout: stdout.trim(), stderr: `${stderr}\n${err?.message ?? err}`.trim() });
		});
		proc.on("close", (code) => {
			clearTimeout(timer);
			if (timedOut) {
				res({ status: -1, stdout: stdout.trim(), stderr: `${stderr}\nbootstrap-deps.mjs timed out after 180000ms`.trim() });
				return;
			}
			res({ status: code ?? -1, stdout: stdout.trim(), stderr: stderr.trim() });
		});
	});
}

function handleSetMode(id, args) {
	const mode = setAnalysisMode(args.mode);
	proxyManager.disposeIfModeDiffers(mode);
	reply(id, {
		content: [{ type: "text", text: `Analysis mode set to ${mode}` }],
		structuredContent: { mode },
	});
}

async function handleToolsCall(id, params) {
	const rawName = params?.name ?? "";
	const name = normalizeToolName(rawName);
	const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};

	if (FORBIDDEN_REBUILD_RE.test(name)) {
		replyError(
			id,
			-32602,
			`Blocked '${rawName}': external Agent rebuild_* delegation is forbidden in RE & Craft Studio. The active host session is the sole Builder.`,
		);
		return;
	}

	if (!ALLOWLIST_SET.has(name)) {
		replyError(
			id,
			-32602,
			`Tool '${rawName}' is not in the RE & Craft Studio complementary allowlist. Use REA for deep static/dynamic reverse engineering, or inspect tools/list for allowed Craft Anything tools.`,
		);
		return;
	}

	if (name === "re_craft_bootstrap_status") {
		const status = bootstrapStatusPayload();
		reply(id, {
			content: [{ type: "text", text: JSON.stringify(status, null, 2) }],
			structuredContent: status,
		});
		return;
	}

	if (name === "re_craft_open_workbench" || name === "re_craft_ui_get_workspace_state") {
		const state = scanWorkspaceState(args.workspaceDir);
		if (args.target) state.activeTarget = String(args.target);
		reply(id, {
			content: [{
				type: "text",
				text: state.hasActiveTasks
					? `RE & Craft Workbench (${state.targets.length} target(s): ${state.targets.map((t) => t.slug).join(", ")}, mode: ${state.mode})`
					: `RE & Craft Workbench ready (no .agents/re-craft/ targets yet in ${state.workspaceRoot}, mode: ${state.mode}).`,
			}],
			structuredContent: state,
		});
		return;
	}

	if (name === "re_craft_file_viewer" || name === "re_craft_ui_read_artifact_file") {
		const rawPath = String(args.path ?? args.uri ?? "").replace(/^file:\/{2,3}/i, (m) => (platform() === "win32" && m.length === 10 ? "" : "/"));
		try {
			const data = readArtifactFile(decodeURIComponent(rawPath));
			reply(id, {
				content: [{ type: "text", text: JSON.stringify({ kind: data.kind, name: data.name, path: data.path }, null, 2) }],
				structuredContent: data,
			});
		} catch (err) {
			reply(id, {
				isError: true,
				content: [{ type: "text", text: String(err?.message ?? err) }],
			});
		}
		return;
	}

	if (name === "re_craft_set_mode" || name === "re_craft_ui_set_mode") {
		handleSetMode(id, args);
		return;
	}

	if (name === "re_craft_ui_run_bootstrap") {
		const res = await runBootstrapAsync(args.mode);
		const out = (res.stdout || res.stderr || "").trim();
		const status = bootstrapStatusPayload();
		reply(id, {
			isError: res.status !== 0,
			content: [{ type: "text", text: out || JSON.stringify(status, null, 2) }],
			structuredContent: status,
		});
		return;
	}

	const currentMode = getAnalysisMode();
	if (currentMode === "clean-room" && DEEP_ONLY_TOOLS.has(name)) {
		const payload = {
			status: "needs_deep_mode",
			tool: name,
			currentMode: "clean-room",
			message: `${name} reads inside the target and needs Deep mode. Ask the user for consent, then call re_craft_set_mode {mode:"deep"} (or the user toggles the Clean/Deep pill in MusePi or the doctor card in Antigravity), then retry. Switching restarts the upstream session; reopen targets with core_target_open.`,
		};
		reply(id, {
			isError: true,
			content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
		});
		return;
	}

	const craft = resolveCraftCli();
	if (!craft) {
		const status = bootstrapStatusPayload();
		const msg = {
			status: "needs_bootstrap",
			message:
				"craft-anything-cli is not installed yet on this machine. Ask the user for permission to run the zero-config bootstrap script (downloads the official SHA-256 verified prebuilt binary — no Rust required), then retry this tool.",
			recommendedCommand: status.bootstrapCommand,
			studioHome: status.studioHome,
			requestedTool: name,
		};
		reply(id, {
			isError: true,
			content: [{ type: "text", text: JSON.stringify(msg, null, 2) }],
		});
		return;
	}

	let activeSession = null;
	try {
		const { session, restarted } = await proxyManager.get(craft.path, currentMode);
		activeSession = session;
		const result = await session.request("tools/call", { name, arguments: args }, 180000);
		if (restarted) {
			const note = {
				type: "text",
				text: `[re-craft] Upstream Craft Anything session restarted in ${currentMode} mode; previously opened targets must be reopened with core_target_open.`,
			};
			if (result && typeof result === "object") {
				const content = Array.isArray(result.content) ? [...result.content, note] : [note];
				reply(id, { ...result, content });
			} else {
				reply(id, { content: [note] });
			}
			return;
		}
		reply(id, result);
	} catch (err) {
		const stderrTail = activeSession ? activeSession.getStderrTail() : (err?.stderrTail ?? "");
		reply(id, {
			isError: true,
			content: [
				{
					type: "text",
					text: JSON.stringify(
						{
							status: "bridge_error",
							tool: name,
							mode: currentMode,
							craftAnythingCliPath: craft.path,
							error: err?.message ?? String(err),
							stderrTail,
						},
						null,
						2,
					),
				},
			],
		});
	}
}

async function handleRequest(msg) {
	if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
	const { id, method, params } = msg;

	// Notifications have no id and expect no response.
	if (id === undefined || id === null) return;

	if (method === "initialize") {
		const clientVer = params?.protocolVersion;
		const protocolVersion = SUPPORTED_PROTOCOLS.includes(clientVer) ? clientVer : "2025-03-26";
		reply(id, {
			protocolVersion,
			capabilities: {
				tools: { listChanged: false },
				resources: { listChanged: false },
			},
			serverInfo: {
				name: SERVER_NAME,
				version: SERVER_VERSION,
			},
			instructions:
				"Trimmed Craft Anything bridge + MCP Apps UI for RE & Craft Studio. Exposes core target tools, clean-room capture/stand-in, app-graph, verification ledger tools, mode switching (`re_craft_set_mode`), doctor card, and Workbench UI (never rebuild_*). Pair with REA for deep reverse engineering.",
		});
		return;
	}

	if (method === "ping") {
		reply(id, {});
		return;
	}

	if (method === "tools/list") {
		reply(id, { tools: getMergedToolsList() });
		return;
	}

	if (method === "tools/call") {
		await handleToolsCall(id, params);
		return;
	}

	if (method === "resources/list") {
		reply(id, {
			resources: IS_MUSEPI_CLIENT ? [] : UI_RESOURCES.map(({ file, ...rest }) => rest),
		});
		return;
	}

	if (method === "resources/read") {
		if (IS_MUSEPI_CLIENT) {
			replyError(id, -32002, "UI resources disabled for MusePi client (native Cordis UI active).");
			return;
		}
		const uri = params?.uri;
		const content = readUiResource(uri);
		if (!content) {
			replyError(id, -32002, `Resource not found: ${uri}`);
			return;
		}
		reply(id, content);
		return;
	}

	if (method === "prompts/list") {
		reply(id, { prompts: [] });
		return;
	}

	replyError(id, -32601, `Method not found: ${method}`);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
	const trimmed = line.trim();
	if (!trimmed) return;
	let parsed;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		writeMessage({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
		return;
	}
	handleRequest(parsed).catch((err) => {
		if (parsed?.id !== undefined) {
			replyError(parsed.id, -32603, err?.message ?? String(err));
		}
	});
});

process.on("SIGINT", () => {
	proxyManager.dispose();
	process.exit(0);
});
process.on("SIGTERM", () => {
	proxyManager.dispose();
	process.exit(0);
});
rl.on("close", () => {
	proxyManager.dispose();
	process.exit(0);
});
