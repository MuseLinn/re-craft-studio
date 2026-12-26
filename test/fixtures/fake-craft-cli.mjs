#!/usr/bin/env node
/**
 * Fake upstream `craft-anything-cli` MCP stdio server for tests.
 * - Parses `--deep` / `--clean-room`.
 * - Writes 256 KB of junk to stderr on startup to verify the bridge drains stderr.
 * - Tracks an in-memory open target set via `core_target_open`.
 * - Lists clean-room vs deep tool sets faithfully.
 */

import { createInterface } from "node:readline";

const mode = process.argv.includes("--deep") ? "deep" : "clean-room";

// Flood stderr with 256 KB on startup.
const chunk = "X".repeat(1024) + "\n";
for (let i = 0; i < 256; i++) {
	process.stderr.write(chunk);
}

const CORE_TOOLS = [
	"core_target_open",
	"core_target_close",
	"core_targets_list",
	"core_target_select",
	"core_session_show",
];

const CLEAN_TOOLS = [
	"web_site_capture",
	"web_page_states_capture",
	"native_window_capture",
	"web_pixels_compare",
	"web_walkthrough_check",
	"runtime_captures_compare",
];

const DEEP_ONLY_TOOLS = [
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
];

const GRAPH_TOOLS = new Set([
	"harmony_app_graph_build",
	"android_app_graph_build",
	"apple_app_graph_build",
]);

let openTarget = null;

function buildToolList() {
	const names = mode === "deep"
		? [...CORE_TOOLS, ...CLEAN_TOOLS, ...DEEP_ONLY_TOOLS]
		: [...CORE_TOOLS, ...CLEAN_TOOLS];
	return names.map((name) => {
		const schema = name === "web_pixels_compare"
			? {
					type: "object",
					properties: { before: {}, after: {} },
					required: ["before", "after"],
				}
			: name === "core_target_open"
				? {
						type: "object",
						properties: { path: { type: "string" } },
						required: ["path"],
					}
				: { type: "object", properties: {}, additionalProperties: true };
		return {
			name,
			description: `Fake upstream tool ${name} (${mode})`,
			inputSchema: schema,
		};
	});
}

function send(msg) {
	process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
	const trimmed = line.trim();
	if (!trimmed) return;
	let msg;
	try {
		msg = JSON.parse(trimmed);
	} catch {
		return;
	}
	if (msg.id === undefined || msg.id === null) return;

	if (msg.method === "initialize") {
		send({
			jsonrpc: "2.0",
			id: msg.id,
			result: {
				protocolVersion: "2025-03-26",
				capabilities: { tools: { listChanged: false } },
				serverInfo: { name: "fake-craft-cli", version: "0.0.0-test" },
			},
		});
		return;
	}

	if (msg.method === "tools/list") {
		send({ jsonrpc: "2.0", id: msg.id, result: { tools: buildToolList() } });
		return;
	}

	if (msg.method === "tools/call") {
		const name = msg.params?.name ?? "";
		const args = msg.params?.arguments ?? {};
		if (name === "core_target_open") {
			openTarget = args.path ?? "unknown";
		} else if (name === "core_target_close") {
			openTarget = null;
		} else if (GRAPH_TOOLS.has(name) && !openTarget) {
			send({
				jsonrpc: "2.0",
				id: msg.id,
				result: {
					isError: true,
					content: [
						{
							type: "text",
							text: JSON.stringify({ error: { code: "not_found", message: "No target is open." } }),
						},
					],
				},
			});
			return;
		}
		if (mode === "clean-room" && DEEP_ONLY_TOOLS.includes(name)) {
			send({
				jsonrpc: "2.0",
				id: msg.id,
				result: {
					isError: true,
					content: [
						{
							type: "text",
							text: JSON.stringify({ error: { details: { reason: "clean_room", tool: name } } }),
						},
					],
				},
			});
			return;
		}
		send({
			jsonrpc: "2.0",
			id: msg.id,
			result: {
				content: [
					{
						type: "text",
						text: JSON.stringify({ mode, name, args, pid: process.pid }),
					},
				],
			},
		});
		return;
	}

	send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Unknown method: ${msg.method}` } });
});

rl.on("close", () => process.exit(0));
