/**
 * RE & Craft Studio — MusePi Native Track A (Cordis) Plugin Entry
 *
 * Strictly adheres to MusePi Track A conformance:
 * - Named exports only (`name`, `inject`, `apply`) — NO `export default`.
 * - Registers through Cordis services (`ctx.settings`, `ctx.tools`, `ctx.commands`, `ctx.systemPrompt`).
 * - Never touches Track B `compat` seam, `ctx.state`, or flat `pi.register*` aliases.
 * - Zero third-party runtime dependencies: Node/Bun built-ins only.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const name = "musepi-re-craft-studio";
export const inject = ["tools", "commands", "systemPrompt", "settings"] as const;

type AnalysisDepth = "auto-tiered" | "clean-room-only" | "deep-first";

interface ReCraftConfig {
	defaultDepth?: AnalysisDepth;
	craftAnythingCliPath?: string;
	autoBootstrapOnFirstUse?: boolean;
}

interface SettingDescriptor {
	key: string;
	type: "boolean" | "enum" | "string" | "number";
	default: unknown;
	ui: {
		tab: string;
		group: string;
		label: string;
		description?: string;
		options?: readonly { value: string; label: string; description?: string }[];
	};
}

interface ToolResult {
	content: Array<{ type: "text"; text: string }>;
	details: Record<string, unknown>;
}

interface ToolDefinition {
	name: string;
	label: string;
	description: string;
	parameters: Record<string, unknown>;
	loadMode?: "essential" | "discoverable";
	approval?: "read" | "write" | "exec";
	execute: (
		toolCallId: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
	) => Promise<ToolResult>;
}

interface CommandContext {
	ui?: {
		notify?: (message: string, level?: "info" | "warning" | "error") => void;
	};
}

interface PluginAPI {
	settings: {
		register: (setting: SettingDescriptor) => void;
	};
	tools: {
		register: (tool: ToolDefinition) => void;
	};
	commands: {
		register: (
			cmdName: string,
			options: {
				description?: string;
				handler: (args: string, cmdCtx?: CommandContext) => Promise<void>;
			},
		) => void;
	};
	systemPrompt: {
		section: (section: { name: string; order: number; text: string | (() => string) }) => void;
	};
}

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOCTOR_SCRIPT = join(PLUGIN_ROOT, "scripts", "doctor.mjs");
const BOOTSTRAP_SCRIPT = join(PLUGIN_ROOT, "scripts", "bootstrap-deps.mjs");

function getStudioHome(): string {
	return process.env.RE_CRAFT_HOME ? resolve(process.env.RE_CRAFT_HOME) : join(homedir(), ".re-craft-studio");
}

function readBootstrapState(): { initialized: boolean; craftAnythingCliPath?: string } {
	const cfgPath = join(getStudioHome(), "config.json");
	if (!existsSync(cfgPath)) return { initialized: false };
	try {
		const parsed = JSON.parse(readFileSync(cfgPath, "utf8")) as {
			initialized?: boolean;
			craftAnythingCliPath?: string;
		};
		return {
			initialized: Boolean(parsed.initialized),
			craftAnythingCliPath: parsed.craftAnythingCliPath,
		};
	} catch {
		return { initialized: false };
	}
}

function runNodeScript(
	scriptPath: string,
	args: string[],
	extraEnv?: Record<string, string>,
	timeoutMs = 180000,
): { ok: boolean; status: number; stdout: string; stderr: string } {
	if (!existsSync(scriptPath)) {
		return {
			ok: false,
			status: 1,
			stdout: "",
			stderr: `Missing bundled script: ${scriptPath}`,
		};
	}
	const res = spawnSync("node", [scriptPath, ...args], {
		encoding: "utf8",
		timeout: timeoutMs,
		cwd: PLUGIN_ROOT,
		env: { ...process.env, ...extraEnv },
		windowsHide: true,
	});
	return {
		ok: res.status === 0,
		status: res.status ?? -1,
		stdout: (res.stdout ?? "").trim(),
		stderr: (res.stderr ?? "").trim(),
	};
}

function safeParseJson(text: string): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(text);
		return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : { raw: text };
	} catch {
		return { raw: text };
	}
}

function formatPromptSection(depth: AnalysisDepth, autoBootstrap: boolean): string {
	const state = readBootstrapState();
	const bootstrapNote = state.initialized
		? `Persistent environment config detected at ${join(getStudioHome(), "config.json")}.`
		: `First-run notice: ${join(getStudioHome(), "config.json")} is NOT initialized yet. Before running reverse-engineering or capture tasks, inform the user in ONE sentence what is missing, ask confirmation, and invoke \`re_craft_setup\` (mode: "auto") to download the SHA-256 verified prebuilt craft-anything-cli binary (no Rust required), then resume the user's task seamlessly.`;

	return [
		"## RE & Craft Studio Operating Contract",
		bootstrapNote,
		`- Default analysis depth policy: \`${depth}\` (auto-bootstrap prompt: \`${autoBootstrap ? "on" : "off"}\`).`,
		"- Sole Builder rule: The active MusePi session is the ONLY builder. NEVER call Craft Anything `rebuild_start` / `rebuild_*` commands or delegate coding to an external agent.",
		"- Dual-engine split: Use **REA** (`rea`) for deep static/dynamic reverse engineering (native PE/ELF/Mach-O, Electron/ASAR, Wakaru JS, .NET, Android/JVM, Frida). Use **Craft Bridge** (`craft`) only for clean-room capture/stand-in (`web_site_capture`, `web_page_states_capture`, `web_standin_*`, `native_window_capture`), app graphs (`harmony`/`android`/`apple`), and verification (`web_pixels_compare`, `web_snapshots_compare`, `web_walkthrough_check`, `runtime_captures_compare`, `app_ledger_build`, `app_coverage_evaluate`, `app_rebuild_claim_check`).",
		"- Target-aware tiering: Default to Clean-Room 3-viewport & token extraction for Web/UI/motion (escalate to REA Deep only for opaque shaders/physics/protocols). Use REA Deep for native binaries, protocols, mobile packages, and Electron internals, then rebuild cleanly in the workspace's native stack.",
		"- Isolation & evidence: Store all evidence specs (`evidence.md`), specs (`spec.md`, `tokens.json`), captures, and ledgers (`verification-ledger.md`) strictly under `.agents/re-craft/<target-slug>/`. Never dump raw disassembly into `src/`. Tag every claim as Observed (anchored), Derived, or Inferred. Replace copyrighted branding/copy/media with clean-room substitutions.",
	].join("\n");
}

export function apply(ctx: PluginAPI, config: ReCraftConfig = {}): void {
	const defaultDepth: AnalysisDepth = config.defaultDepth ?? "auto-tiered";
	const defaultCliPath = config.craftAnythingCliPath ?? "";
	const defaultAutoBootstrap = config.autoBootstrapOnFirstUse !== false;

	// 1. Register plugin settings in MusePi Settings UI
	ctx.settings.register({
		key: "reCraftStudio.defaultDepth",
		type: "enum",
		default: defaultDepth,
		ui: {
			tab: "plugins",
			group: "RE & Craft Studio",
			label: "Default Analysis Depth",
			description: "Select how RE & Craft Studio chooses between clean-room extraction and REA deep analysis.",
			options: [
				{
					value: "auto-tiered",
					label: "Auto-Tiered (Recommended)",
					description: "Clean-room first for Web/UI; REA Deep first for binaries, protocols, and mobile packages.",
				},
				{
					value: "clean-room-only",
					label: "Clean-Room Only",
					description: "Restrict study phase to external captures, tokens, and interactive state trees.",
				},
				{
					value: "deep-first",
					label: "Deep-First",
					description: "Prefer REA deep static/bytecode analysis alongside clean-room verification.",
				},
			],
		},
	});

	ctx.settings.register({
		key: "reCraftStudio.craftAnythingCliPath",
		type: "string",
		default: defaultCliPath,
		ui: {
			tab: "plugins",
			group: "RE & Craft Studio",
			label: "Custom craft-anything-cli Path",
			description: "Optional override path to craft-anything-cli(.exe). Leave empty to auto-resolve from ~/.re-craft-studio/bin/ or PATH.",
		},
	});

	ctx.settings.register({
		key: "reCraftStudio.autoBootstrapOnFirstUse",
		type: "boolean",
		default: defaultAutoBootstrap,
		ui: {
			tab: "plugins",
			group: "RE & Craft Studio",
			label: "Prompt Auto-Bootstrap on First Use",
			description: "Automatically detect missing core dependencies on first reverse-engineering request and offer one-click SHA-256 verified setup.",
		},
	});

	const cliEnv = (): Record<string, string> =>
		defaultCliPath ? { CRAFT_ANYTHING_CLI: defaultCliPath } : {};

	// 2. Register native host tools: re_craft_doctor & re_craft_setup
	ctx.tools.register({
		name: "re_craft_doctor",
		label: "RE & Craft Doctor",
		description: "Diagnose readiness of Node/npx, REA, craft-anything-cli, local source checkouts, and optional RE backends (Rizin, Ghidra, Frida, ADB, JADX).",
		loadMode: "discoverable",
		approval: "read",
		parameters: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
		execute: async () => {
			const res = runNodeScript(DOCTOR_SCRIPT, ["--json"], cliEnv(), 30000);
			const text = res.stdout || res.stderr || "Doctor produced no output.";
			return {
				content: [{ type: "text", text }],
				details: { ok: res.ok, status: res.status, report: safeParseJson(text) },
			};
		},
	});

	ctx.tools.register({
		name: "re_craft_setup",
		label: "RE & Craft Setup",
		description: "Check or automatically install RE & Craft Studio core dependencies (downloads SHA-256 verified prebuilt craft-anything-cli into ~/.re-craft-studio/bin/ with no Rust required, or builds from a local source checkout with preferSource=true). Ask user confirmation before auto/install modes.",
		loadMode: "discoverable",
		approval: "exec",
		parameters: {
			type: "object",
			properties: {
				mode: {
					type: "string",
					enum: ["check", "auto", "install-optional"],
					description: "check (read-only), auto (install core craft-anything-cli & write config.json), or install-optional (show/install heavy RE backend).",
				},
				preferSource: {
					type: "boolean",
					description: "When mode='auto', prefer compiling from local craft-anything source repo if rustc >= 1.97.",
				},
				sourceDir: {
					type: "string",
					description: "Optional path to local storytold/craft-anything repository.",
				},
				optionalEngine: {
					type: "string",
					enum: ["rizin", "ghidra", "frida", "adb", "jadx"],
					description: "Target optional engine when mode='install-optional'.",
				},
				confirmInstall: {
					type: "boolean",
					description: "Pass true ONLY after explicit user confirmation to execute package-manager install for optional engines.",
				},
			},
			additionalProperties: false,
		},
		execute: async (_toolCallId, params) => {
			const mode = String(params?.mode ?? "check");
			const args: string[] = ["--json"];
			if (mode === "auto") {
				args.push("--auto");
				if (params?.preferSource === true) args.push("--prefer-source");
				if (typeof params?.sourceDir === "string" && params.sourceDir.trim()) {
					args.push("--source-dir", params.sourceDir.trim());
				}
			} else if (mode === "install-optional") {
				const engine = String(params?.optionalEngine ?? "").trim();
				args.push("--install-optional", engine);
				if (params?.confirmInstall === true) args.push("--yes");
			} else {
				args.push("--check");
			}

			const timeoutMs = mode === "auto" && params?.preferSource === true ? 900000 : 300000;
			const res = runNodeScript(BOOTSTRAP_SCRIPT, args, cliEnv(), timeoutMs);
			const text = res.stdout || res.stderr || "Bootstrap script produced no output.";
			return {
				content: [{ type: "text", text }],
				details: { ok: res.ok, status: res.status, mode, result: safeParseJson(text) },
			};
		},
	});

	// 3. Register slash commands: /re-doctor & /re-setup
	ctx.commands.register("re-doctor", {
		description: "Diagnose RE & Craft Studio engines (REA, craft-anything-cli, optional RE backends).",
		handler: async (_args, cmdCtx) => {
			const res = runNodeScript(DOCTOR_SCRIPT, [], cliEnv(), 30000);
			const message = res.stdout || res.stderr || "RE & Craft doctor completed with no output.";
			cmdCtx?.ui?.notify?.(message, res.ok ? "info" : "warning");
		},
	});

	ctx.commands.register("re-setup", {
		description: "Check or auto-bootstrap RE & Craft Studio dependencies. Pass '--auto' to download SHA-256 verified prebuilt CLI.",
		handler: async (rawArgs, cmdCtx) => {
			const trimmed = (rawArgs ?? "").trim();
			const argv = trimmed.includes("--auto")
				? ["--auto", ...(trimmed.includes("--prefer-source") ? ["--prefer-source"] : [])]
				: ["--check"];
			const res = runNodeScript(BOOTSTRAP_SCRIPT, argv, cliEnv(), 300000);
			const message = res.stdout || res.stderr || "RE & Craft setup finished.";
			cmdCtx?.ui?.notify?.(message, res.ok ? "info" : "error");
		},
	});

	// 4. Contribute concise operating contract to MusePi system prompt
	ctx.systemPrompt.section({
		name: "re-craft-studio-contract",
		order: 85,
		text: () => formatPromptSection(defaultDepth, defaultAutoBootstrap),
	});
}
