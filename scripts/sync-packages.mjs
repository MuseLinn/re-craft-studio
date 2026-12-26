#!/usr/bin/env node
/**
 * RE & Craft Studio — Self-Contained Dual-Platform Package Synchronizer
 *
 * 1. Builds single-file `core/ui/workbench.html` from `core/ui/workbench.template.html`
 *    by wrapping `core/shared/workbench-core.mjs` as an inline IIFE (`WorkbenchCore`).
 * 2. Enforces size, offline CSP, and zero-fake-metric build assertions.
 * 3. Copies shared `core/` assets cleanly into BOTH independent platform packages
 *    and produces install-ready self-contained bundles under `dist/`.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CORE_DIR = join(ROOT, "core");
const CORE_SHARED = join(CORE_DIR, "shared", "workbench-core.mjs");
const WORKBENCH_TEMPLATE = join(CORE_DIR, "ui", "workbench.template.html");
const WORKBENCH_OUT = join(CORE_DIR, "ui", "workbench.html");
const DOCTOR_CARD = join(CORE_DIR, "ui", "doctor-card.html");
const AGY_PKG = join(ROOT, "packages", "antigravity");
const MUSEPI_PKG = join(ROOT, "packages", "musepi");
const DIST_DIR = join(ROOT, "dist");
const DIST_AGY = join(DIST_DIR, "antigravity-re-craft-studio");
const DIST_MUSEPI = join(DIST_DIR, "musepi-re-craft-studio");

const MAX_HTML_BYTES = 500_000;
const INJECT_MARKER = "/* __WORKBENCH_CORE_INJECT__ */";

function replaceDir(src, dest) {
	if (!existsSync(src)) {
		throw new Error(`Source directory missing: ${src}`);
	}
	if (existsSync(dest)) {
		rmSync(dest, { recursive: true, force: true });
	}
	mkdirSync(dirname(dest), { recursive: true });
	cpSync(src, dest, { recursive: true, dereference: true });
}

function countFiles(dir) {
	let count = 0;
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		const st = statSync(full);
		if (st.isDirectory()) count += countFiles(full);
		else count += 1;
	}
	return count;
}

function buildWorkbenchHtml() {
	if (!existsSync(WORKBENCH_TEMPLATE)) {
		throw new Error(`Missing template: ${WORKBENCH_TEMPLATE}`);
	}
	if (!existsSync(CORE_SHARED)) {
		throw new Error(`Missing shared core: ${CORE_SHARED}`);
	}
	const template = readFileSync(WORKBENCH_TEMPLATE, "utf8");
	if (!template.includes(INJECT_MARKER)) {
		throw new Error(`Template missing marker: ${INJECT_MARKER}`);
	}
	const sharedSrc = readFileSync(CORE_SHARED, "utf8");
	const stripped = sharedSrc
		.replace(/^export\s+(?=const\s+|let\s+|function\s+)/gm, "")
		.replace(/^export\s*\{[^}]*\};?\s*$/gm, "");
	const iife = [
		"const WorkbenchCore = (() => {",
		stripped,
		"return { DEFAULT_TOKENS, sanitizeCssColor, computeCanvasComparison, drawCalibrationFrame, extractDesignTokens, evaluateMotionAt, renderMotionCurveCanvas, extractViewportMetricsFromLedger, buildRefinementPrompt };",
		"})();",
	].join("\n");
	const html = template.replace(INJECT_MARKER, () => iife);
	writeFileSync(WORKBENCH_OUT, html, "utf8");
	process.stdout.write(`[BUILD] ${WORKBENCH_OUT} (${Buffer.byteLength(html, "utf8")} bytes)\n`);
}

function assertHtmlSafety(filePath, { forbidFakeMetrics = false } = {}) {
	const text = readFileSync(filePath, "utf8");
	const bytes = Buffer.byteLength(text, "utf8");
	if (bytes <= 0 || bytes >= MAX_HTML_BYTES) {
		throw new Error(`HTML size assertion failed for ${filePath}: ${bytes} bytes (limit < ${MAX_HTML_BYTES})`);
	}
	if (/<script[^>]+src=["']https?:\/\//i.test(text) || /<link[^>]+href=["']https?:\/\//i.test(text) || /@import\s+url\(["']?https?:\/\//i.test(text)) {
		throw new Error(`External HTTP reference forbidden in ${filePath}`);
	}
	if (forbidFakeMetrics) {
		for (const bad of ["0.977", ">2 px<", "3.61%"]) {
			if (text.includes(bad)) {
				throw new Error(`Hardcoded fake metric '${bad}' found in ${filePath}`);
			}
		}
	}
	process.stdout.write(`[CHECK] ${filePath} OK (${(bytes / 1024).toFixed(1)} KB, offline CSP clean)\n`);
}

function syncCoreInto(pkgDir, label, dirs) {
	for (const sub of dirs) {
		replaceDir(join(CORE_DIR, sub), join(pkgDir, sub));
	}
	process.stdout.write(`[SYNC] core/{${dirs.join(",")}} -> ${label}\n`);
}

function main() {
	buildWorkbenchHtml();
	assertHtmlSafety(WORKBENCH_OUT, { forbidFakeMetrics: true });
	assertHtmlSafety(DOCTOR_CARD);

	syncCoreInto(AGY_PKG, "packages/antigravity", ["assets", "scripts", "skills", "ui", "agents", "rules"]);
	const agyPkgTemplate = join(AGY_PKG, "ui", "workbench.template.html");
	if (existsSync(agyPkgTemplate)) rmSync(agyPkgTemplate, { force: true });
	syncCoreInto(MUSEPI_PKG, "packages/musepi", ["assets", "scripts", "skills", "shared", "agents", "rules"]);

	replaceDir(AGY_PKG, DIST_AGY);
	replaceDir(MUSEPI_PKG, DIST_MUSEPI);

	// Exclude authoring template from shipped Antigravity bundle
	const shippedTemplate = join(DIST_AGY, "ui", "workbench.template.html");
	if (existsSync(shippedTemplate)) rmSync(shippedTemplate, { force: true });

	process.stdout.write(`[DIST] ${DIST_AGY} (${countFiles(DIST_AGY)} files)\n`);
	process.stdout.write(`[DIST] ${DIST_MUSEPI} (${countFiles(DIST_MUSEPI)} files)\n`);
	process.stdout.write(`[OK] Both self-contained plugin packages synchronized successfully.\n`);
}

main();
