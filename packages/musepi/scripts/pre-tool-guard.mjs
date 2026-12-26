#!/usr/bin/env node
/**
 * RE & Craft Studio — Zero-Dependency PreToolUse Safety Guard
 *
 * Designed for synchronous millisecond-level execution under Antigravity hooks.json
 * (strict protojson stdout contract: { "decision": "allow" | "deny", "reason"?: string }).
 *
 * Blocks:
 * 1. Recursive external Agent spawning via Craft Anything rebuild_* tools.
 * 2. Dumping raw reverse-engineering / disassembly artifacts directly into business source trees
 *    (must be written under .agents/re-craft/<target-slug>/).
 */

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FORBIDDEN_REBUILD_TOOL_RE = /(?:^|[:/_.-])rebuild[_-](?:start|run|resume|stop|cancel|dispatch|spawn|agent|worker|queue|retry|execute)(?:$|[^a-zA-Z0-9])/i;
const FORBIDDEN_REBUILD_CLI_RE = /\bcraft-anything(?:-cli)?(?:\.exe)?\b[^\n]*\brebuild\b(?!\s+--help|\s+-h)/i;
const FORBIDDEN_GENERIC_REBUILD_NAME_RE = /(?:^|__)rebuild[_-][a-z0-9_-]+$/i;

// Raw RE dump files should stay under .agents/re-craft/, never under source dirs.
const RAW_DUMP_EXT_RE = /\.(?:asm|disasm|decompiled|il|dex\.txt|smali|ghidra|i64|idb|bndb|r2|cany|rawdump|pcap|pcapng|har|saz|heapprofile|heapsnapshot)$/i;
const RAW_DUMP_NAME_RE = /(?:^|[/\\])(?:decompiled|disassembly|strings[_-]dump|raw[_-]evidence|rea[_-]bundle|evidence[_-]bundle)(?:[_.-][^/\\]*)?\.(?:json|txt|md|c|js|bin|xml|log)$/i;
const SOURCE_TREE_RE = /(?:^|[/\\])(?:src|app|apps|lib|packages|components|pages|routes|server|client|services|core|modules|include|cmd|internal|android|ios|harmony|entry)(?:[/\\]|$)/i;
const ALLOWED_ARTIFACT_DIR_RE = /(?:^|[/\\])\.agents[/\\]re-craft(?:[/\\]|$)|(?:^|[/\\])\.re-craft-studio(?:[/\\]|$)|(?:^|[/\\])(?:tmp|temp|scratch)(?:[/\\]|$)/i;

function respond(decision, reason) {
	const out = reason ? { decision, reason } : { decision };
	process.stdout.write(`${JSON.stringify(out)}\n`);
	process.exit(0);
}

function readStdin() {
	try {
		return readFileSync(0, "utf8").trim();
	} catch {
		return "";
	}
}

function collectStrings(value, bucket = []) {
	if (typeof value === "string") {
		bucket.push(value);
	} else if (Array.isArray(value)) {
		for (const item of value) collectStrings(item, bucket);
	} else if (value && typeof value === "object") {
		for (const v of Object.values(value)) collectStrings(v, bucket);
	}
	return bucket;
}

function extractTargetPaths(toolName, args) {
	if (!args || typeof args !== "object") return [];
	const lower = toolName.toLowerCase();
	const isWriteTool =
		lower.includes("write") ||
		lower.includes("edit") ||
		lower.includes("create") ||
		lower.includes("replace") ||
		lower.includes("patch") ||
		lower.includes("save") ||
		lower.includes("export");
	if (!isWriteTool) return [];

	const candidateKeys = ["Path", "path", "filePath", "file_path", "targetPath", "output_path", "outputPath", "out", "destination", "dest", "TargetFile"];
	const found = [];
	for (const key of candidateKeys) {
		if (typeof args[key] === "string" && args[key].length > 0) {
			found.push(args[key]);
		}
	}
	return found;
}

export function checkPayload(payload) {
	const toolCall = payload?.toolCall ?? payload?.tool_call ?? payload;
	const toolName = String(toolCall?.name ?? toolCall?.toolName ?? toolCall?.tool_name ?? payload?.toolName ?? payload?.tool_name ?? "");
	const args = toolCall?.args ?? toolCall?.input ?? toolCall?.arguments ?? payload?.tool_input ?? {};

	// 1. Block rebuild_* MCP tool invocations (including lazy call_mcp_tool wrappers).
	const nestedTool =
		typeof args?.ToolName === "string"
			? args.ToolName
			: typeof args?.toolName === "string"
				? args.toolName
				: typeof args?.tool === "string"
					? args.tool
					: "";

	for (const candidateName of [toolName, nestedTool]) {
		if (!candidateName) continue;
		if (FORBIDDEN_REBUILD_TOOL_RE.test(candidateName) || FORBIDDEN_GENERIC_REBUILD_NAME_RE.test(candidateName)) {
			// Allow explicitly benign non-Craft-Anything read-only status checks? No: rebuild_* is forbidden outright.
			if (!/app_rebuild_claim_check|app-rebuild-claim-check/i.test(candidateName)) {
				return {
					decision: "deny",
					reason:
						`[RE & Craft Studio Guard] Blocked '${candidateName}': spawning an external rebuild Agent is strictly forbidden. ` +
						"The current Antigravity/MusePi session is the sole Builder. Use clean-room capture/comparison tools and write native code directly.",
				};
			}
		}
	}

	// 2. Block shell invocations of `craft-anything-cli rebuild`.
	const lowerTool = toolName.toLowerCase();
	if (lowerTool === "run_command" || lowerTool === "bash" || lowerTool === "shell" || lowerTool === "exec" || lowerTool === "terminal") {
		const cmd = String(args?.CommandLine ?? args?.command ?? args?.cmd ?? "");
		if (FORBIDDEN_REBUILD_CLI_RE.test(cmd)) {
			return {
				decision: "deny",
				reason:
					"[RE & Craft Studio Guard] Blocked `craft-anything-cli rebuild`: external Agent delegation is disabled. " +
					"Run only allowlisted capture/graph/compare subcommands or use craft-bridge MCP tools directly.",
			};
		}

		// Also block shell redirection writing raw RE dumps directly into source trees.
		const redirectRe = /(?:>>?|\bOut-File\s+|\bSet-Content\s+|\btee\s+)["']?([^\s"'|;&]+)["']?/gi;
		let m;
		while ((m = redirectRe.exec(cmd)) !== null) {
			const dest = m[1];
			if (!ALLOWED_ARTIFACT_DIR_RE.test(dest) && SOURCE_TREE_RE.test(dest) && (RAW_DUMP_EXT_RE.test(dest) || RAW_DUMP_NAME_RE.test(dest))) {
				return {
					decision: "deny",
					reason:
						`[RE & Craft Studio Guard] Blocked writing raw reverse-engineering dump '${dest}' into a source directory. ` +
						"Store all RE dumps and evidence files under `.agents/re-craft/<target-slug>/`.",
				};
			}
		}
	}

	// 3. Block file-write tools dumping raw RE artifacts into business source trees.
	const targetPaths = extractTargetPaths(toolName, args);
	for (const p of targetPaths) {
		if (!ALLOWED_ARTIFACT_DIR_RE.test(p) && SOURCE_TREE_RE.test(p) && (RAW_DUMP_EXT_RE.test(p) || RAW_DUMP_NAME_RE.test(p))) {
			return {
				decision: "deny",
				reason:
					`[RE & Craft Studio Guard] Blocked writing raw reverse-engineering artifact '${p}' inside a source tree. ` +
					"Isolate evidence, captures, and raw dumps under `.agents/re-craft/<target-slug>/` to keep the repository clean.",
			};
		}
	}

	// 4. Extra check for REA `export_evidence_bundle` writing outside `.agents/re-craft/`.
	if (/export[_-]evidence[_-]bundle/i.test(toolName) || /export[_-]evidence[_-]bundle/i.test(nestedTool)) {
		const targetArgs = typeof args?.Arguments === "object" && args.Arguments ? args.Arguments : args;
		const allStrings = collectStrings(targetArgs?.path ?? targetArgs?.output_path ?? targetArgs?.outputPath ?? targetArgs?.destination);
		for (const p of allStrings) {
			if (!ALLOWED_ARTIFACT_DIR_RE.test(p) && SOURCE_TREE_RE.test(p)) {
				return {
					decision: "deny",
					reason:
						`[RE & Craft Studio Guard] Blocked exporting REA evidence bundle to source directory '${p}'. ` +
						"Export bundles to `.agents/re-craft/<target-slug>/evidence-bundle.json` instead.",
				};
			}
		}
	}

	return { decision: "allow" };
}

const isMainModule = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
	const raw = readStdin();
	if (!raw) {
		respond("allow");
	}

	try {
		const payload = JSON.parse(raw);
		const result = checkPayload(payload);
		respond(result.decision, result.reason);
	} catch {
		// Never wedge the agent loop on unexpected stdin payloads.
		respond("allow");
	}
}
