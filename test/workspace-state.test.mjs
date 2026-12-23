import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanWorkspaceState } from "../core/scripts/workspace-state.mjs";

test("scanWorkspaceState: returns null metrics when no ledger or diff JSON exist", () => {
	const root = mkdtempSync(join(tmpdir(), "recraft-ws-empty-"));
	try {
		const targetDir = join(root, ".agents", "re-craft", "sample-empty");
		mkdirSync(targetDir, { recursive: true });
		writeFileSync(join(targetDir, "spec.md"), "# Spec\n", "utf8");

		const state = scanWorkspaceState(root);
		assert.equal(state.targets.length, 1);
		assert.deepEqual(state.targets[0].metrics.desktop, { layoutDriftPx: null, ssim: null, diffPct: null });
		assert.deepEqual(state.targets[0].metrics.tablet, { layoutDriftPx: null, ssim: null, diffPct: null });
		assert.deepEqual(state.targets[0].metrics.mobile, { layoutDriftPx: null, ssim: null, diffPct: null });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("scanWorkspaceState: extracts real metrics from diffs/*.json and Track A ledger rows", () => {
	const root = mkdtempSync(join(tmpdir(), "recraft-ws-metrics-"));
	try {
		const targetDir = join(root, ".agents", "re-craft", "landing");
		mkdirSync(join(targetDir, "diffs"), { recursive: true });
		writeFileSync(
			join(targetDir, "diffs", "desktop-1440.json"),
			JSON.stringify({ viewport: "desktop", maxLayoutDriftPx: 1.5, ssim: 0.981, mismatchPercentage: 0.82 }),
			"utf8",
		);
		writeFileSync(
			join(targetDir, "verification-ledger.md"),
			[
				"# Verification Ledger — Landing",
				"- **Overall Verdict**: NEEDS_REFINEMENT",
				"",
				"## Track A — Visual & Structural Parity",
				"| Viewport | Pixel/SSIM Metric | Max Layout Drift (px) | Status |",
				"|---|---|---|---|",
				"| Mobile 390 | SSIM 0.934 · 2.1% | 4 px | PASS |",
				"",
			].join("\n"),
			"utf8",
		);

		const state = scanWorkspaceState(root);
		assert.equal(state.targets.length, 1);
		const target = state.targets[0];
		assert.deepEqual(target.metrics.desktop, { layoutDriftPx: 1.5, ssim: 0.981, diffPct: 0.82 });
		assert.deepEqual(target.metrics.mobile, { layoutDriftPx: 4, ssim: 0.934, diffPct: 2.1 });
		assert.deepEqual(target.metrics.tablet, { layoutDriftPx: null, ssim: null, diffPct: null });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
