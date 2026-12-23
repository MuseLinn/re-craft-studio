#!/usr/bin/env node
/**
 * RE & Craft Studio — Zero-Dependency Craft Anything Trimmed Stdio MCP Bridge
 *
 * Exposes ONLY the 16 complementary Craft Anything tools (never rebuild_*!) plus
 * `re_craft_bootstrap_status` over standard MCP JSON-RPC 2.0 (newline-delimited stdio).
 *
 * Safe on brand-new machines:
 * - Starts cleanly with zero third-party npm dependencies and ZERO crash if
 *   `craft-anything-cli` is not yet installed.
 * - Resolves binary path from: CRAFT_ANYTHING_CLI -> ~/.re-craft-studio/config.json
 *   -> ~/.re-craft-studio/bin/craft-anything-cli(.exe) -> system PATH.
 * - When installed, lazily spawns `craft-anything-cli mcp --all-tools` on demand so
 *   stateful tools (web_standin_start / web_standin_stop, captures) work seamlessly
 *   while strictly enforcing the allowlist and hard-blocking any `rebuild_*` call.
 * - Falls back cleanly to structured bootstrap guidance if not yet installed.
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
const SERVER_VERSION = "1.2.0";
const SUPPORTED_PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const IS_MUSEPI_CLIENT = process.argv.includes("--client=musepi");
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const UI_DIR = resolve(SCRIPT_DIR, "..", "ui");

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
 * The 16 allowlisted complementary Craft Anything tools (plus `re_craft_bootstrap_status`).
 * Names match upstream Craft Anything MCP IDs; kebab-case aliases are also accepted on call.
 */
const ALLOWED_TOOL_DEFS = [
	// Clean-room multi-viewport & interactive capture + local stand-in (6)
	{
		name: "web_site_capture",
		description: "Clean-room multi-viewport capture of a target web URL (screenshots, computed styles, breakpoints, noise pass). Use before UI reproduction.",
		inputSchema: {
			type: "object",
			properties: {
				url: { type: "string", description: "Target HTTP/HTTPS URL to capture." },
				output_directory: { type: "string", description: "Directory to store captures (use .agents/re-craft/<slug>/captures/)." },
				widths: { type: "array", items: { type: "number" }, description: "Viewport widths, e.g. [1440, 1024, 390]." },
				noise_pass: { type: "boolean", description: "Run stability pass to filter animation/cursor noise." },
			},
			additionalProperties: true,
		},
	},
	{
		name: "web_page_states_capture",
		description: "Capture interactive page state trees (hover, focus, open menus/modals/tabs, form validation states) for clean-room UI & motion extraction.",
		inputSchema: {
			type: "object",
			properties: {
				output_directory: { type: "string", description: "Directory to save state captures (.agents/re-craft/<slug>/states/)." },
				width: { type: "number", description: "Viewport width for interactive state probing." },
			},
			additionalProperties: true,
		},
	},
	{
		name: "web_standin_build",
		description: "Build a deterministic offline replay stand-in from a recorded web walkthrough so verification never hits live production backends.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Path to the walkthrough recording." },
				output_dir: { type: "string", description: "Output directory for the stand-in server bundle." },
			},
			additionalProperties: true,
		},
	},
	{
		name: "web_standin_start",
		description: "Start a local offline stand-in replay server produced by web_standin_build.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Path to the stand-in directory." },
			},
			additionalProperties: true,
		},
	},
	{
		name: "web_standin_stop",
		description: "Stop the active local stand-in replay server.",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: true,
		},
	},
	{
		name: "native_window_capture",
		description: "Capture a native desktop window (title/pid/region) for clean-room desktop UI comparison and token extraction.",
		inputSchema: {
			type: "object",
			properties: {
				output_directory: { type: "string", description: "Output directory for window captures." },
				window_title: { type: "string", description: "Optional window title substring." },
			},
			additionalProperties: true,
		},
	},
	// Cross-platform application architecture graphs (3)
	{
		name: "harmony_app_graph_build",
		description: "Build a structured architecture & module graph for a HarmonyOS (.hap/.app) package.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Path to the HarmonyOS package or extracted tree." },
			},
			additionalProperties: true,
		},
	},
	{
		name: "android_app_graph_build",
		description: "Build a structured architecture & component graph for an Android (.apk/.aab) package.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Path to the Android package or extracted tree." },
			},
			additionalProperties: true,
		},
	},
	{
		name: "apple_app_graph_build",
		description: "Build a structured architecture & bundle graph for an Apple (.app/.ipa) package.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Path to the Apple bundle or extracted tree." },
			},
			additionalProperties: true,
		},
	},
	// Reproduction verification & coverage ledger (7)
	{
		name: "web_pixels_compare",
		description: "Compute pixel/SSIM diff metrics and diff heatmaps between reference and rebuilt screenshots.",
		inputSchema: {
			type: "object",
			properties: {
				reference: { type: "string", description: "Reference screenshot path or capture directory." },
				candidate: { type: "string", description: "Rebuilt screenshot path or capture directory." },
				output_directory: { type: "string", description: "Directory for diff images and JSON report." },
			},
			additionalProperties: true,
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "web_snapshots_compare",
		description: "Compare DOM/layout/computed-style snapshots between reference and rebuilt pages.",
		inputSchema: {
			type: "object",
			properties: {
				reference: { type: "string", description: "Reference snapshot path." },
				candidate: { type: "string", description: "Rebuilt snapshot path." },
			},
			additionalProperties: true,
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "web_walkthrough_check",
		description: "Replay a recorded interactive walkthrough against the rebuilt app to verify Track B interactive behavior parity.",
		inputSchema: {
			type: "object",
			properties: {
				recording: { type: "string", description: "Walkthrough recording file." },
				url: { type: "string", description: "Target URL of the rebuilt app." },
			},
			additionalProperties: true,
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "runtime_captures_compare",
		description: "Compare two runtime capture sets (traces, network outlines, state transitions) between reference and rebuild.",
		inputSchema: {
			type: "object",
			properties: {
				reference: { type: "string", description: "Reference capture directory or JSON." },
				candidate: { type: "string", description: "Candidate capture directory or JSON." },
			},
			additionalProperties: true,
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "app_ledger_build",
		description: "Build a structured feature/requirement parity ledger linking reference behaviors to rebuilt artifacts and evidence.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Project or target directory." },
			},
			additionalProperties: true,
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "app_coverage_evaluate",
		description: "Evaluate coverage percentage and remaining gaps against an app parity ledger.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Path to ledger or project." },
			},
			additionalProperties: true,
		},
		_meta: WORKBENCH_INLINE_META,
	},
	{
		name: "app_rebuild_claim_check",
		description: "Audit verification claims against real recorded evidence (never spawns external agents).",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "Path to verification ledger or claim document." },
			},
			additionalProperties: true,
		},
		_meta: WORKBENCH_INLINE_META,
	},
	// Bridge-native status & MCP Apps tools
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
const DEEP_MODE_TOOLS = new Set(["harmony_app_graph_build", "android_app_graph_build", "apple_app_graph_build"]);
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

/**
 * Lazy child-process proxy for `craft-anything-cli mcp --all-tools`.
 * Ensures stateful stand-in & browser sessions remain alive across calls while
 * exposing strictly the allowlisted tools.
 */
class CraftChildProxy {
	constructor() {
		this.proc = null;
		this.cliPath = null;
		this.deep = false;
		this.nextId = 1;
		this.pending = new Map();
		this.readyPromise = null;
		this.upstreamTools = null;
	}

	async ensureStarted(cliPath, needDeep = false) {
		if (this.proc && !this.proc.killed && this.cliPath === cliPath && (!needDeep || this.deep)) {
			return this.readyPromise;
		}
		this.dispose();
		this.cliPath = cliPath;
		this.deep = needDeep;
		this.readyPromise = this._spawnAndHandshake(cliPath, needDeep);
		return this.readyPromise;
	}

	_spawnAndHandshake(cliPath, needDeep) {
		return new Promise((res, rej) => {
			const args = [needDeep ? "--deep" : "--clean-room", "mcp", "--all-tools"];
			const proc = spawn(cliPath, args, {
				stdio: ["pipe", "pipe", "pipe"],
				windowsHide: true,
			});
			this.proc = proc;

			const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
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
					if (msg.error) entry.reject(Object.assign(new Error(msg.error.message || "Upstream MCP error"), { rpcError: msg.error }));
					else entry.resolve(msg.result);
				}
			});

			proc.on("exit", (code) => {
				for (const [, entry] of this.pending) {
					clearTimeout(entry.timer);
					entry.reject(new Error(`craft-anything-cli exited unexpectedly (code ${code})`));
				}
				this.pending.clear();
				if (this.proc === proc) this.proc = null;
			});

			proc.on("error", (err) => {
				rej(err);
			});

			this.request("initialize", {
				protocolVersion: "2025-03-26",
				capabilities: {},
				clientInfo: { name: SERVER_NAME, version: SERVER_VERSION },
			}, 15000)
				.then(async () => {
					this._notify("notifications/initialized", {});
					try {
						const list = await this.request("tools/list", {}, 10000);
						if (Array.isArray(list?.tools)) {
							this.upstreamTools = new Map(list.tools.map((t) => [t.name, t]));
						}
					} catch {
						// Non-fatal: built-in tool schemas remain available.
					}
					res();
				})
				.catch((err) => {
					this.dispose();
					rej(err);
				});
		});
	}

	_notify(method, params) {
		if (!this.proc?.stdin?.writable) return;
		this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
	}

	request(method, params, timeoutMs = 120000) {
		return new Promise((res, rej) => {
			if (!this.proc?.stdin?.writable) {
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

	dispose() {
		if (this.proc) {
			try {
				this.proc.kill();
			} catch {
				// Ignore cleanup errors.
			}
			this.proc = null;
		}
		this.upstreamTools = null;
		this.readyPromise = null;
	}
}

const proxy = new CraftChildProxy();

function getMergedToolsList() {
	const stripUiMeta = (def) => {
		if (!IS_MUSEPI_CLIENT) return def;
		// MusePi already mounts native Cordis UI (panel.tab.re-craft, tool-view.tsx, mode-pill.tsx).
		// Strip MCP Apps _meta.ui so ContextPanel.tsx doesn't auto-project 8+ duplicate right-panel tabs.
		if (def.name === "re_craft_file_viewer" || def.name.startsWith("re_craft_ui_") || def.name === "re_craft_open_workbench") {
			return null;
		}
		const { _meta, ...rest } = def;
		return rest;
	};
	const base = ALLOWED_TOOL_DEFS.map(stripUiMeta).filter(Boolean);
	if (!proxy.upstreamTools) return base;
	return base.map((def) => {
		if (def.name.startsWith("re_craft_")) return def;
		const up = proxy.upstreamTools.get(def.name);
		if (!up) return def;
		return {
			name: def.name,
			description: up.description || def.description,
			inputSchema: up.inputSchema || def.inputSchema,
			...(def._meta ? { _meta: def._meta } : {}),
		};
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

	if (name === "re_craft_ui_set_mode") {
		const mode = setAnalysisMode(args.mode);
		reply(id, {
			content: [{ type: "text", text: `Analysis mode set to ${mode}` }],
			structuredContent: { mode },
		});
		return;
	}

	if (name === "re_craft_ui_run_bootstrap") {
		const runMode = args.mode === "auto" ? "--auto" : "--check";
		const script = resolve(SCRIPT_DIR, "bootstrap-deps.mjs");
		const res = spawnSync(process.execPath, [script, runMode, "--json", "--skip-rea-probe"], {
			encoding: "utf8",
			timeout: 180000,
			windowsHide: true,
		});
		const out = (res.stdout || res.stderr || "").trim();
		const status = bootstrapStatusPayload();
		reply(id, {
			isError: res.status !== 0,
			content: [{ type: "text", text: out || JSON.stringify(status, null, 2) }],
			structuredContent: status,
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

	const needDeep = DEEP_MODE_TOOLS.has(name);
	try {
		await proxy.ensureStarted(craft.path, needDeep);
		const result = await proxy.request("tools/call", { name, arguments: args }, 180000);
		reply(id, result);
	} catch (err) {
		reply(id, {
			isError: true,
			content: [
				{
					type: "text",
					text: JSON.stringify(
						{
							status: "bridge_error",
							tool: name,
							craftAnythingCliPath: craft.path,
							error: err?.message ?? String(err),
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
				"Trimmed Craft Anything bridge + MCP Apps UI for RE & Craft Studio. Exposes clean-room capture/stand-in, app-graph, verification ledger tools, doctor card, and Workbench UI (never rebuild_*). Pair with REA for deep reverse engineering.",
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
			replyError(id, -32002, `UI resources disabled for MusePi client (native Cordis UI active).`);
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
	proxy.dispose();
	process.exit(0);
});
process.on("SIGTERM", () => {
	proxy.dispose();
	process.exit(0);
});
rl.on("close", () => {
	proxy.dispose();
	process.exit(0);
});
