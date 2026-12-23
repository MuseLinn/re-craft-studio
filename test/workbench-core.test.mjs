import assert from "node:assert/strict";
import test from "node:test";
import {
	buildRefinementPrompt,
	computeCanvasComparison,
	DEFAULT_TOKENS,
	evaluateMotionAt,
	extractDesignTokens,
	extractViewportMetricsFromLedger,
	sanitizeCssColor,
} from "../core/shared/workbench-core.mjs";

function makeImageData(w, h, fillFn) {
	const data = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const idx = (y * w + x) * 4;
			const [r, g, b, a = 255] = fillFn(x, y);
			data[idx] = r;
			data[idx + 1] = g;
			data[idx + 2] = b;
			data[idx + 3] = a;
		}
	}
	return { width: w, height: h, data };
}

test("computeCanvasComparison: identical frames yield 0% diff and SSIM > 0.999", () => {
	const img = makeImageData(32, 32, (x, y) => [x * 7, y * 7, 120, 255]);
	const res = computeCanvasComparison(img, img, { threshold: 12, themeKind: "dark" });
	assert.equal(res.diffPct, 0);
	assert.ok(res.ssim > 0.999, `Expected SSIM > 0.999, got ${res.ssim}`);
	assert.equal(res.mismatchPixels, 0);
	assert.equal(res.diffPixels.length, 32 * 32 * 4);
});

test("computeCanvasComparison: shifted block produces magenta highlights and theme-aware matched background", () => {
	const ref = makeImageData(32, 32, (x, y) => (x >= 4 && x < 16 && y >= 4 && y < 16 ? [59, 130, 246] : [15, 23, 42]));
	const cand = makeImageData(32, 32, (x, y) => (x >= 8 && x < 20 && y >= 4 && y < 16 ? [59, 130, 246] : [15, 23, 42]));

	const darkRes = computeCanvasComparison(ref, cand, { threshold: 12, themeKind: "dark" });
	const lightRes = computeCanvasComparison(ref, cand, { threshold: 12, themeKind: "light" });

	assert.ok(darkRes.diffPct > 5);
	assert.ok(darkRes.ssim < 0.98);
	// Pixel (4,4) differs -> magenta [244, 63, 94, 220]
	const diffIdx = (4 * 32 + 4) * 4;
	assert.equal(darkRes.diffPixels[diffIdx], 244);
	assert.equal(darkRes.diffPixels[diffIdx + 1], 63);
	assert.equal(darkRes.diffPixels[diffIdx + 2], 94);
	// Pixel (0,0) matches -> light background brighter than dark background
	assert.ok(lightRes.diffPixels[0] > 200);
	assert.ok(darkRes.diffPixels[0] < 60);
});

test("sanitizeCssColor: accepts safe color formats and blocks CSS/XSS injection", () => {
	assert.equal(sanitizeCssColor("#0b0f17"), "#0b0f17");
	assert.equal(sanitizeCssColor("#fff"), "#fff");
	assert.equal(sanitizeCssColor("rgb(12, 34, 56)"), "rgb(12, 34, 56)");
	assert.equal(sanitizeCssColor("rgba(12, 34, 56, 0.5)"), "rgba(12, 34, 56, 0.5)");
	assert.equal(sanitizeCssColor("hsl(210, 50%, 50%)"), "hsl(210, 50%, 50%)");
	assert.equal(sanitizeCssColor("oklch(0.75 0.12 200)"), "oklch(0.75 0.12 200)");

	assert.equal(sanitizeCssColor("red; background:url(javascript:alert(1))"), null);
	assert.equal(sanitizeCssColor("expression(alert(1))"), null);
	assert.equal(sanitizeCssColor("url(https://evil.example/x.png)"), null);
	assert.equal(sanitizeCssColor(""), null);
	assert.equal(sanitizeCssColor(null), null);
});

test("extractDesignTokens: filters malicious colors and preserves defaults", () => {
	const extracted = extractDesignTokens({
		color: {
			safe: "#38bdf8",
			evil: "#000; background:url(javascript:alert(1))",
		},
	});
	assert.equal(extracted.swatches.length, 1);
	assert.equal(extracted.swatches[0].value, "#38bdf8");
	assert.ok(extracted.typographyScale.length >= 4);
	assert.ok(extracted.materialPills.length >= 1);
	assert.equal(extracted.motionSpec.easingEmphasized, DEFAULT_TOKENS.motion.easingEmphasized);
});

test("evaluateMotionAt: handles cubic-bezier and spring boundaries smoothly", () => {
	const bezier = { mode: "bezier", easingEmphasized: "cubic-bezier(0.16, 1, 0.3, 1)" };
	assert.equal(evaluateMotionAt(0, bezier), 0);
	assert.equal(evaluateMotionAt(1, bezier), 1);
	const midB = evaluateMotionAt(0.25, bezier);
	assert.ok(midB > 0.5 && midB <= 1, `Expected fast ease-out at t=0.25, got ${midB}`);

	const spring = { mode: "spring", spring: { stiffness: 380, damping: 32, mass: 1 } };
	assert.equal(evaluateMotionAt(0, spring), 0);
	assert.equal(evaluateMotionAt(1, spring), 1);
	const midS = evaluateMotionAt(0.5, spring);
	assert.ok(midS > 0.7 && midS < 1.2, `Expected settled spring mid value, got ${midS}`);
});

test("extractViewportMetricsFromLedger: returns null when unmeasured and parses real Track A rows", () => {
	const empty = extractViewportMetricsFromLedger({}, "desktop");
	assert.deepEqual(empty, { layoutDriftPx: null, ssim: null, diffPct: null });

	const target = {
		ledger: {
			tracks: {
				visual: {
					items: [
						{ name: "Desktop 1440", metric: "SSIM 0.962 · diff 1.45%", detail: "max drift 3.5 px", status: "pass" },
					],
				},
			},
		},
	};
	const parsed = extractViewportMetricsFromLedger(target, "desktop");
	assert.equal(parsed.ssim, 0.962);
	assert.equal(parsed.diffPct, 1.45);
	assert.equal(parsed.layoutDriftPx, 3.5);
	assert.deepEqual(extractViewportMetricsFromLedger(target, "mobile"), { layoutDriftPx: null, ssim: null, diffPct: null });
});

test("buildRefinementPrompt: omits null metrics and includes open defects", () => {
	const prompt = buildRefinementPrompt({
		slug: "hero-card",
		viewport: "desktop",
		diffMode: "split",
		metrics: { ssim: 0.912, diffPct: 2.34, layoutDriftPx: null },
		openDefects: [{ id: "D1", severity: "Major", rootCause: "CTA misaligned" }],
	});
	assert.ok(prompt.includes("hero-card"));
	assert.ok(prompt.includes("SSIM 0.912"));
	assert.ok(prompt.includes("2.34%"));
	assert.ok(!prompt.includes("布局漂移"));
	assert.ok(prompt.includes("CTA misaligned"));
});
