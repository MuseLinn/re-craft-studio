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
	const rpcs: string[] = [];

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
			register(method: string) {
				rpcs.push(method);
			},
		},
	};
	return { ctx, settings, promptSections, tools, commands, slots, rpcs };
}

test("MusePi Track A entry registers settings under tools tab and reads full config keys", () => {
	expect(name).toBe("musepi-re-craft-studio");
	expect(inject).toEqual(["tools", "commands", "systemPrompt", "settings", "slots", "rpc"]);

	const stub = createStubCtx();
	apply(stub.ctx as never, { "reCraftStudio.defaultDepth": "deep-first" });

	expect(stub.settings.length).toBe(3);
	for (const s of stub.settings) {
		expect(s.ui?.tab).toBe("tools");
	}
	const panelSlot = stub.slots.find((s) => s.slot === "panel.tab.re-craft");
	expect(panelSlot?.availability).toBe("always");
	expect(stub.promptSections.length).toBe(1);
	const section = stub.promptSections[0]!;
	const rendered = typeof section.text === "function" ? section.text() : section.text;
	expect(rendered).toContain("deep-first");
	expect(rendered).toContain("needs_deep_mode");
	expect(rendered).toContain("re_craft_set_mode");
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
