/**
 * RE & Craft Studio — MusePi Native Track A (Cordis) Plugin Entry
 *
 * Strictly adheres to MusePi Track A conformance:
 * - Named exports only (name, inject, apply) — NO default export.
 * - Registers through Cordis services (settings, tools, commands, systemPrompt, slots, rpc).
 * - Never touches Track B compat seam, legacy state bags, or flat register aliases.
 * - Zero third-party runtime dependencies: Node/Bun built-ins only.
 */

import {
	type AnalysisDepth,
	BOOTSTRAP_SCRIPT,
	DOCTOR_SCRIPT,
	evaluatePreToolGuard,
	formatPromptSection,
	loadAgentDefinitions,
	loadWorkspaceState,
	persistAnalysisMode,
	readBootstrapState,
	readWorkspaceArtifact,
	runNodeScript,
	safeParseJson,
	type SubagentDef,
	VALID_DEPTHS,
} from "./runtime-service";

export const name = "musepi-re-craft-studio";
export const inject = ["tools", "commands", "systemPrompt", "settings", "slots", "rpc", "subagents"] as const;

interface ReCraftConfig {
	"reCraftStudio.defaultDepth"?: string;
	"reCraftStudio.craftAnythingCliPath"?: string;
	"reCraftStudio.autoBootstrapOnFirstUse"?: boolean;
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

interface RpcContext {
	cwd?: string;
}

interface PluginAPI {
	settings: {
		register: (setting: SettingDescriptor) => void;
	};
	tools: {
		register: (tool: ToolDefinition) => void;
		registerView: (tool: string, options: { moduleUrl: string; label?: string }) => void;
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
	slots: {
		register: (component: {
			slot: string;
			moduleUrl: string;
			label?: string;
			order?: number;
			availability?: "always" | "on-demand";
		}) => void;
	};
	rpc: {
		register: (method: string, handler: (value: unknown, rpcCtx: RpcContext) => unknown | Promise<unknown>) => void;
	};
	subagents: {
		register: (def: SubagentDef) => { name: string; dispose: () => void };
	};
	on: (
		event: "tool_call",
		listener: (event: {
			toolName: string;
			input?: Record<string, unknown>;
			toolCallId?: string;
		}) => Promise<{ block: true; reason?: string } | undefined> | { block: true; reason?: string } | undefined,
	) => unknown;
}

export function apply(ctx: PluginAPI, config: ReCraftConfig = {}): void {
	const rawDepth = config["reCraftStudio.defaultDepth"];
	const defaultDepth: AnalysisDepth =
		typeof rawDepth === "string" && (VALID_DEPTHS as readonly string[]).includes(rawDepth)
			? (rawDepth as AnalysisDepth)
			: "auto-tiered";
	const defaultCliPath =
		typeof config["reCraftStudio.craftAnythingCliPath"] === "string" ? config["reCraftStudio.craftAnythingCliPath"] : "";
	const defaultAutoBootstrap = config["reCraftStudio.autoBootstrapOnFirstUse"] !== false;
	const cliEnv = (): Record<string, string> => (defaultCliPath ? { CRAFT_ANYTHING_CLI: defaultCliPath } : {});

	// 1. Register plugin settings
	ctx.settings.register({
		key: "reCraftStudio.defaultDepth",
		type: "enum",
		default: defaultDepth,
		ui: {
			tab: "tools",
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
			tab: "tools",
			group: "RE & Craft Studio",
			label: "Custom craft-anything-cli Path",
			description: "Optional override path to craft-anything-cli executable. Leave empty to auto-resolve.",
		},
	});

	ctx.settings.register({
		key: "reCraftStudio.autoBootstrapOnFirstUse",
		type: "boolean",
		default: defaultAutoBootstrap,
		ui: {
			tab: "tools",
			group: "RE & Craft Studio",
			label: "Prompt Auto-Bootstrap on First Use",
			description: "Detect missing core dependencies on first request and offer one-click SHA-256 verified setup.",
		},
	});

	// 2. Register plugin-scoped RPC methods for right panel & composer pill
	ctx.rpc.register("status", async (_value, rpcCtx) => {
		const doc = await runNodeScript(DOCTOR_SCRIPT, ["--json"], cliEnv(), 20000);
		const ws = await loadWorkspaceState(rpcCtx?.cwd);
		return {
			doctor: safeParseJson(doc.stdout),
			workspace: ws,
			bootstrap: readBootstrapState(),
		};
	});

	ctx.rpc.register("workspace", async (_value, rpcCtx) => loadWorkspaceState(rpcCtx?.cwd));

	ctx.rpc.register("readArtifact", async (value) => {
		const rawPath = value && typeof value === "object" ? (value as { path?: unknown }).path : "";
		return readWorkspaceArtifact(String(rawPath ?? ""));
	});

	ctx.rpc.register("setMode", async (value) => {
		const raw = value && typeof value === "object" ? (value as { mode?: unknown }).mode : "clean-room";
		const mode = await persistAnalysisMode(String(raw ?? "clean-room"));
		return { mode };
	});

	ctx.rpc.register("bootstrap", async (value) => {
		const mode = value && typeof value === "object" && (value as { mode?: unknown }).mode === "auto" ? "--auto" : "--check";
		const res = await runNodeScript(BOOTSTRAP_SCRIPT, [mode, "--json", "--skip-rea-probe"], cliEnv(), 180000);
		return {
			ok: res.ok,
			status: res.status,
			result: safeParseJson(res.stdout || res.stderr),
		};
	});

	// 3. Register native host tools + inline chat tool cards
	ctx.tools.register({
		name: "re_craft_doctor",
		label: "RE & Craft Doctor",
		description: "Diagnose readiness of Node/npx, REA, craft-anything-cli, local source checkouts, and optional RE backends.",
		loadMode: "discoverable",
		approval: "read",
		parameters: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
		execute: async (_toolCallId, _params, signal) => {
			const res = await runNodeScript(DOCTOR_SCRIPT, ["--json"], cliEnv(), 30000, signal);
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
		description: "Check or automatically install RE & Craft Studio core dependencies (SHA-256 verified prebuilt binary, no Rust required).",
		loadMode: "discoverable",
		approval: "exec",
		parameters: {
			type: "object",
			properties: {
				mode: {
					type: "string",
					enum: ["check", "auto", "install-optional"],
					description: "check (read-only), auto (install craft-anything-cli), or install-optional (heavy RE backend).",
				},
				preferSource: { type: "boolean" },
				sourceDir: { type: "string" },
				optionalEngine: { type: "string", enum: ["rizin", "ghidra", "frida", "adb", "jadx"] },
				confirmInstall: { type: "boolean" },
			},
			additionalProperties: false,
		},
		execute: async (_toolCallId, params, signal) => {
			const mode = String(params?.mode ?? "check");
			const args: string[] = ["--json"];
			if (mode === "auto") {
				args.push("--auto");
				if (params?.preferSource === true) args.push("--prefer-source");
				if (typeof params?.sourceDir === "string" && params.sourceDir.trim()) {
					args.push("--source-dir", params.sourceDir.trim());
				}
			} else if (mode === "install-optional") {
				args.push("--install-optional", String(params?.optionalEngine ?? "").trim());
				if (params?.confirmInstall === true) args.push("--yes");
			} else {
				args.push("--check");
			}
			const timeoutMs = mode === "auto" && params?.preferSource === true ? 900000 : 300000;
			const res = await runNodeScript(BOOTSTRAP_SCRIPT, args, cliEnv(), timeoutMs, signal);
			const text = res.stdout || res.stderr || "Bootstrap script produced no output.";
			return {
				content: [{ type: "text", text }],
				details: { ok: res.ok, status: res.status, mode, result: safeParseJson(text) },
			};
		},
	});

	ctx.tools.registerView("re_craft_doctor", {
		moduleUrl: "./ui/tool-view.tsx",
		label: "逆向复现体检",
	});

	ctx.tools.registerView("re_craft_setup", {
		moduleUrl: "./ui/tool-view.tsx",
		label: "逆向复现自举",
	});

	// 4. Register native Cordis UI slots (verified against extension-slots.ts)
	ctx.slots.register({
		slot: "panel.tab.re-craft",
		moduleUrl: "./ui/re-craft-panel.tsx",
		label: "逆向复现",
		order: 35,
		availability: "always",
	});

	// 5. Register slash commands
	ctx.commands.register("re-doctor", {
		description: "Diagnose RE & Craft Studio engines (REA, craft-anything-cli, optional RE backends).",
		handler: async (_args, cmdCtx) => {
			const res = await runNodeScript(DOCTOR_SCRIPT, [], cliEnv(), 30000);
			cmdCtx?.ui?.notify?.(res.stdout || res.stderr || "RE & Craft doctor completed.", res.ok ? "info" : "warning");
		},
	});

	ctx.commands.register("re-setup", {
		description: "Check or auto-bootstrap RE & Craft Studio dependencies. Pass '--auto' to install verified prebuilt CLI.",
		handler: async (rawArgs, cmdCtx) => {
			const trimmed = (rawArgs ?? "").trim();
			const argv = trimmed.includes("--auto")
				? ["--auto", ...(trimmed.includes("--prefer-source") ? ["--prefer-source"] : [])]
				: ["--check"];
			const res = await runNodeScript(BOOTSTRAP_SCRIPT, argv, cliEnv(), 300000);
			cmdCtx?.ui?.notify?.(res.stdout || res.stderr || "RE & Craft setup finished.", res.ok ? "info" : "error");
		},
	});

	// 6. Specialized subagents synced from core/agents/
	for (const agent of loadAgentDefinitions()) {
		ctx.subagents.register(agent);
	}

	// 7. Runtime tool_call safety guard (same logic as Antigravity hooks.json PreToolUse)
	ctx.on("tool_call", async (event) => {
		const verdict = await evaluatePreToolGuard(event.toolName, event.input);
		if (verdict.decision === "deny") {
			return { block: true, reason: verdict.reason };
		}
		return undefined;
	});

	// 8. System prompt contract (includes core/rules/clean-room-and-evidence.md)
	ctx.systemPrompt.section({
		name: "re-craft-studio-contract",
		order: 85,
		text: () => formatPromptSection(defaultDepth, defaultAutoBootstrap),
	});
}
