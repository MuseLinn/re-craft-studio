import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkPayload } from "../core/scripts/pre-tool-guard.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GUARD_SCRIPT = join(ROOT, "core", "scripts", "pre-tool-guard.mjs");

test("checkPayload blocks rebuild_*, craft-anything-cli rebuild, and raw RE dumps in source trees", () => {
	assert.equal(checkPayload({ toolName: "rebuild_start", input: {} }).decision, "deny");
	assert.equal(checkPayload({ toolCall: { name: "call_mcp_tool", args: { ToolName: "rebuild_run" } } }).decision, "deny");
	assert.equal(checkPayload({ toolName: "bash", input: { command: "craft-anything-cli rebuild ./app" } }).decision, "deny");
	assert.equal(checkPayload({ toolName: "write", input: { path: "packages/web/dump.asm" } }).decision, "deny");
	assert.equal(checkPayload({ toolName: "export_evidence_bundle", input: { path: "src/evidence-bundle.json" } }).decision, "deny");
});

test("checkPayload allows safe artifacts, normal source writes, and app_rebuild_claim_check", () => {
	assert.equal(checkPayload({ toolName: "app_rebuild_claim_check", input: {} }).decision, "allow");
	assert.equal(checkPayload({ toolName: "write", input: { path: ".agents/re-craft/demo/evidence-bundle.json" } }).decision, "allow");
	assert.equal(checkPayload({ toolName: "write", input: { path: "src/app.ts" } }).decision, "allow");
	assert.equal(checkPayload({ toolName: "bash", input: { command: "craft-anything-cli rebuild --help" } }).decision, "allow");
});

test("CLI stdin/stdout mode preserves Antigravity hooks.json contract", () => {
	const denyRun = spawnSync(process.execPath, [GUARD_SCRIPT], {
		input: JSON.stringify({ toolCall: { name: "write_file", args: { Path: "src/disasm.asm" } } }),
		encoding: "utf8",
	});
	assert.equal(denyRun.status, 0);
	const denyOut = JSON.parse(denyRun.stdout);
	assert.equal(denyOut.decision, "deny");
	assert.match(denyOut.reason, /RE & Craft Studio Guard/);

	const allowRun = spawnSync(process.execPath, [GUARD_SCRIPT], {
		input: JSON.stringify({ toolCall: { name: "write_file", args: { Path: ".agents/re-craft/demo/notes.md" } } }),
		encoding: "utf8",
	});
	assert.equal(allowRun.status, 0);
	assert.deepEqual(JSON.parse(allowRun.stdout), { decision: "allow" });
});
