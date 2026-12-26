import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..");
const BRIDGE_SCRIPT = join(REPO_ROOT, "core", "scripts", "craft-bridge-mcp.mjs");
const FAKE_CLI = join(TEST_DIR, "fixtures", "fake-craft-cli.mjs");

function startBridge({ homeDir, clientArg } = {}) {
	const args = [BRIDGE_SCRIPT, ...(clientArg ? [clientArg] : [])];
	const proc = spawn(process.execPath, args, {
		stdio: ["pipe", "pipe", "pipe"],
		env: {
			...process.env,
			RE_CRAFT_HOME: homeDir,
			CRAFT_ANYTHING_CLI: FAKE_CLI,
		},
		windowsHide: true,
	});
	const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
	const pending = new Map();
	let stderr = "";
	proc.stderr?.on("data", (c) => {
		stderr += String(c);
	});
	rl.on("line", (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;
		const msg = JSON.parse(trimmed);
		if (msg.id !== undefined && pending.has(msg.id)) {
			const entry = pending.get(msg.id);
			pending.delete(msg.id);
			clearTimeout(entry.timer);
			entry.resolve(msg);
		}
	});
	let nextId = 1;
	const request = (method, params = {}, timeoutMs = 5000) =>
		new Promise((res, rej) => {
			const id = nextId++;
			const timer = setTimeout(() => {
				pending.delete(id);
				rej(new Error(`Request '${method}' timed out after ${timeoutMs}ms (stderr=${stderr.slice(0, 300)})`));
			}, timeoutMs);
			pending.set(id, { resolve: res, reject: rej, timer });
			proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
		});
	const close = () =>
		new Promise((res) => {
			rl.close();
			proc.once("exit", () => res());
			proc.stdin.end();
			setTimeout(() => {
				try {
					proc.kill();
				} catch {}
				res();
			}, 1000).unref();
		});
	return { request, close };
}

test("craft-bridge: clean-room gating, deep mode switching, restart notes, stderr drain", async () => {
	const home = mkdtempSync(join(tmpdir(), "recraft-bridge-test-"));
	const bridge = startBridge({ homeDir: home });
	try {
		const init = await bridge.request("initialize", {
			protocolVersion: "2025-03-26",
			capabilities: {},
			clientInfo: { name: "test", version: "1.0" },
		});
		assert.equal(init.result.serverInfo.version, "1.2.3");

		// (e) tools/list includes re_craft_set_mode and core target tools with upstream schemas
		const list = await bridge.request("tools/list");
		const toolsByName = new Map(list.result.tools.map((t) => [t.name, t]));
		assert.ok(toolsByName.has("re_craft_set_mode"));
		for (const coreName of ["core_target_open", "core_target_close", "core_targets_list", "core_target_select", "core_session_show"]) {
			assert.ok(toolsByName.has(coreName), `Missing ${coreName}`);
		}
		assert.deepEqual(toolsByName.get("web_pixels_compare").inputSchema.required, ["before", "after"]);
		assert.match(toolsByName.get("android_app_graph_build").description, /Requires Deep mode\.$/);

		// (a) Default clean mode routes web_pixels_compare with clean-room (also tests (f) stderr flood doesn't hang)
		const c1 = await bridge.request("tools/call", {
			name: "web_pixels_compare",
			arguments: { before: "a.png", after: "b.png" },
		});
		assert.ok(!c1.result.isError);
		const c1Data = JSON.parse(c1.result.content[0].text);
		assert.equal(c1Data.mode, "clean-room");
		assert.equal(c1.result.content.length, 1);

		// (b) Deep-only tool in clean mode returns needs_deep_mode without restarting upstream
		const blocked = await bridge.request("tools/call", {
			name: "android_app_graph_build",
			arguments: {},
		});
		assert.equal(blocked.result.isError, true);
		const blockedPayload = JSON.parse(blocked.result.content[0].text);
		assert.equal(blockedPayload.status, "needs_deep_mode");
		assert.equal(blockedPayload.currentMode, "clean-room");

		const c2 = await bridge.request("tools/call", {
			name: "web_pixels_compare",
			arguments: { before: "a.png", after: "b.png" },
		});
		const c2Data = JSON.parse(c2.result.content[0].text);
		assert.equal(c2Data.pid, c1Data.pid, "clean-room session must not have been restarted");

		// (c) Switch to deep -> core_target_open -> android_app_graph_build share same deep pid
		const swDeep = await bridge.request("tools/call", {
			name: "re_craft_set_mode",
			arguments: { mode: "deep" },
		});
		assert.equal(swDeep.result.structuredContent.mode, "deep");

		const openRes = await bridge.request("tools/call", {
			name: "core_target_open",
			arguments: { path: "C:/fake/app.apk" },
		});
		assert.ok(!openRes.result.isError);
		const openData = JSON.parse(openRes.result.content[0].text);
		assert.equal(openData.mode, "deep");
		assert.notEqual(openData.pid, c1Data.pid);
		assert.ok(openRes.result.content.some((item) => /restarted in deep mode/.test(item.text)));

		const graphRes = await bridge.request("tools/call", {
			name: "android_app_graph_build",
			arguments: {},
		});
		assert.ok(!graphRes.result.isError);
		const graphData = JSON.parse(graphRes.result.content[0].text);
		assert.equal(graphData.mode, "deep");
		assert.equal(graphData.pid, openData.pid);

		// (d) 3 alternating switches (clean, deep, clean, deep) — every call succeeds with restart note
		const sequence = [
			{ mode: "clean-room", tool: "web_pixels_compare", args: { before: "a.png", after: "b.png" } },
			{ mode: "deep", tool: "core_target_open", args: { path: "C:/fake/app2.apk" } },
			{ mode: "clean-room", tool: "web_pixels_compare", args: { before: "c.png", after: "d.png" } },
			{ mode: "deep", tool: "core_session_show", args: {} },
		];
		for (const step of sequence) {
			const sw = await bridge.request("tools/call", {
				name: "re_craft_set_mode",
				arguments: { mode: step.mode },
			});
			assert.equal(sw.result.structuredContent.mode, step.mode);
			const call = await bridge.request("tools/call", {
				name: step.tool,
				arguments: step.args,
			});
			assert.ok(!call.result.isError, `Call ${step.tool} in ${step.mode} failed: ${JSON.stringify(call.result)}`);
			assert.ok(!call.result.content[0].text.includes("bridge_error"));
			const parsed = JSON.parse(call.result.content[0].text);
			assert.equal(parsed.mode, step.mode);
			assert.ok(
				call.result.content.some((item) => item.text.includes(`restarted in ${step.mode} mode`)),
				`Missing restart note after switching to ${step.mode}`,
			);
		}
	} finally {
		await bridge.close();
		rmSync(home, { recursive: true, force: true });
	}
});

test("craft-bridge --client=musepi strips _meta and keeps re_craft_set_mode", async () => {
	const home = mkdtempSync(join(tmpdir(), "recraft-bridge-musepi-"));
	const bridge = startBridge({ homeDir: home, clientArg: "--client=musepi" });
	try {
		await bridge.request("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } });
		const list = await bridge.request("tools/list");
		const names = list.result.tools.map((t) => t.name);
		assert.ok(names.includes("re_craft_set_mode"));
		assert.ok(!names.includes("re_craft_open_workbench"));
		assert.ok(!names.includes("re_craft_file_viewer"));
		assert.ok(!names.some((n) => n.startsWith("re_craft_ui_")));
		for (const tool of list.result.tools) {
			assert.equal(tool._meta, undefined, `Tool ${tool.name} must not have _meta under --client=musepi`);
		}
	} finally {
		await bridge.close();
		rmSync(home, { recursive: true, force: true });
	}
});
