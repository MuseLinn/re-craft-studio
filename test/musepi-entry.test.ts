import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, inject, name } from "../packages/musepi/src/index";
import { runNodeScript } from "../packages/musepi/src/runtime-service";

function createStubCtx() {
	const settings: Array<{ key: string; ui?: { tab?: string } }> = [];
	const promptSections: Array<{ name: string; order: number; text: string | (() => string) }> = [];
	const tools: string[] = [];
	const commands: string[] = [];
	const slots: Array<{ slot: string; availability?: string }> = [];
	const rpcs = new Map<string, (value: unknown, rpcCtx: { cwd?: string }) => unknown | Promise<unknown>>();
	const subagents: Array<{ name: string; description: string; systemPrompt: string }> = [];
	const listeners = new Map<string, Array<(event: unknown) => unknown | Promise<unknown>>>();

	const ctx = {
		settings: {
			register(s: { key: string; ui?: { tab?: string } }) {
				settings.push(s);
			},
		},
		tools: {
			register(t: { name: string }) {
				tools.push(t.name);
			},
			registerView() {},
		},
		commands: {
			register(cmd: string) {
				commands.push(cmd);
			},
		},
		systemPrompt: {
			section(sec: { name: string; order: number; text: string | (() => string) }) {
				promptSections.push(sec);
			},
		},
		slots: {
			register(slot: { slot: string; availability?: string }) {
				slots.push(slot);
			},
		},
		rpc: {
			register(method: string, handler: (value: unknown, rpcCtx: { cwd?: string }) => unknown | Promise<unknown>) {
				rpcs.set(method, handler);
			},
		},
		subagents: {
			register(def: { name: string; description: string; systemPrompt: string }) {
				subagents.push(def);
				return { name: def.name, dispose() {} };
			},
		},
		on(event: string, listener: (event: unknown) => unknown | Promise<unknown>) {
			const bucket = listeners.get(event) ?? [];
			bucket.push(listener);
			listeners.set(event, bucket);
			return () => {};
		},
	};
	return { ctx, settings, promptSections, tools, commands, slots, rpcs, subagents, listeners };
}

test("MusePi Track A entry registers settings, subagents, tool_call guard, artifact RPC, and full clean-room rules", async () => {
	expect(name).toBe("musepi-re-craft-studio");
	expect(inject).toEqual(["tools", "commands", "systemPrompt", "settings", "slots", "rpc", "subagents"]);

	const stub = createStubCtx();
	apply(stub.ctx as never, { "reCraftStudio.defaultDepth": "deep-first" });

	expect(stub.settings.length).toBe(3);
	for (const s of stub.settings) {
		expect(s.ui?.tab).toBe("tools");
	}
	const panelSlot = stub.slots.find((s) => s.slot === "panel.tab.re-craft");
	expect(panelSlot?.availability).toBe("always");
	expect(stub.slots.some((s) => s.slot === "conversation.input.right")).toBe(false);

	expect(stub.subagents.map((a) => a.name).sort()).toEqual([
		"fidelity-auditor",
		"reverse-investigator",
		"ui-interaction-extractor",
	]);
	for (const agent of stub.subagents) {
		expect(agent.description.length).toBeGreaterThan(20);
		expect(agent.systemPrompt.length).toBeGreaterThan(100);
	}

	expect(stub.promptSections.length).toBe(1);
	const section = stub.promptSections[0]!;
	const rendered = typeof section.text === "function" ? section.text() : section.text;
	expect(rendered).toContain("deep-first");
	expect(rendered).toContain("needs_deep_mode");
	expect(rendered).toContain("re_craft_set_mode");
	expect(rendered).toContain("Bounded negatives");
	expect(rendered).toContain("close_binary");
	expect(rendered).toContain("Consent gate");

	const toolCallListeners = stub.listeners.get("tool_call") ?? [];
	expect(toolCallListeners.length).toBe(1);
	const guard = toolCallListeners[0]!;

	const blockedRebuild = (await guard({ toolName: "mcp__craft__rebuild_start", input: {} })) as { block?: boolean; reason?: string } | undefined;
	expect(blockedRebuild?.block).toBe(true);
	expect(blockedRebuild?.reason).toContain("rebuild_start");

	const blockedBash = (await guard({ toolName: "bash", input: { command: "craft-anything-cli rebuild ./target" } })) as { block?: boolean } | undefined;
	expect(blockedBash?.block).toBe(true);

	const blockedDump = (await guard({ toolName: "write", input: { path: "src/foo/bar.asm", content: "mov eax, 1" } })) as { block?: boolean } | undefined;
	expect(blockedDump?.block).toBe(true);

	expect(await guard({ toolName: "write", input: { path: ".agents/re-craft/demo/evidence.md", content: "# ok" } })).toBeUndefined();
	expect(await guard({ toolName: "write", input: { path: "src/index.ts", content: "export const ok = true;" } })).toBeUndefined();
	expect(await guard({ toolName: "app_rebuild_claim_check", input: {} })).toBeUndefined();

	const readArtifact = stub.rpcs.get("readArtifact");
	expect(typeof readArtifact).toBe("function");
	const dir = mkdtempSync(join(tmpdir(), "recraft-artifact-test-"));
	const artifactPath = join(dir, "sample.recraft.json");
	writeFileSync(artifactPath, JSON.stringify({ target: "demo", mode: "clean-room" }), "utf8");
	try {
		const preview = (await readArtifact!({ path: artifactPath }, {})) as { kind?: string; data?: { target?: string } };
		expect(preview.kind).toBe("recraft-json");
		expect(preview.data?.target).toBe("demo");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("runNodeScript returns a Promise and cancels promptly via AbortSignal", async () => {
	const dir = mkdtempSync(join(tmpdir(), "recraft-abort-test-"));
	const script = join(dir, "sleep.mjs");
	writeFileSync(script, "setTimeout(() => console.log('done'), 10000);\n", "utf8");
	try {
		const controller = new AbortController();
		const startedAt = Date.now();
		const promise = runNodeScript(script, [], undefined, 15000, controller.signal);
		expect(promise).toBeInstanceOf(Promise);
		setTimeout(() => controller.abort(), 80);
		const res = await promise;
		const elapsed = Date.now() - startedAt;
		expect(res.ok).toBe(false);
		expect(elapsed).toBeLessThan(3000);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
