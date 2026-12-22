#!/usr/bin/env node
/**
 * RE & Craft Studio — Self-Contained Dual-Platform Package Synchronizer
 *
 * Copies shared `core/` assets (scripts, skills + references, logo.svg) cleanly
 * into BOTH independent platform packages (`packages/antigravity/`, `packages/musepi/`)
 * and produces clean, install-ready self-contained bundles under `dist/`:
 *   - dist/antigravity-re-craft-studio/
 *   - dist/musepi-re-craft-studio/
 *
 * Uses pure recursive file copies (zero fragile cross-drive symlinks!).
 */

import { cpSync, existsSync, mkdirSync, rmSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CORE_DIR = join(ROOT, "core");
const AGY_PKG = join(ROOT, "packages", "antigravity");
const MUSEPI_PKG = join(ROOT, "packages", "musepi");
const DIST_DIR = join(ROOT, "dist");
const DIST_AGY = join(DIST_DIR, "antigravity-re-craft-studio");
const DIST_MUSEPI = join(DIST_DIR, "musepi-re-craft-studio");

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

function syncCoreInto(pkgDir, label, includeHtmlUi = false) {
	const sharedDirs = includeHtmlUi ? ["assets", "scripts", "skills", "ui"] : ["assets", "scripts", "skills"];
	for (const sub of sharedDirs) {
		replaceDir(join(CORE_DIR, sub), join(pkgDir, sub));
	}
	process.stdout.write(`[SYNC] core/{${sharedDirs.join(",")}} -> ${label}\n`);
}

function main() {
	syncCoreInto(AGY_PKG, "packages/antigravity", true);
	syncCoreInto(MUSEPI_PKG, "packages/musepi", false);

	replaceDir(AGY_PKG, DIST_AGY);
	replaceDir(MUSEPI_PKG, DIST_MUSEPI);

	process.stdout.write(`[DIST] ${DIST_AGY} (${countFiles(DIST_AGY)} files)\n`);
	process.stdout.write(`[DIST] ${DIST_MUSEPI} (${countFiles(DIST_MUSEPI)} files)\n`);
	process.stdout.write(`[OK] Both self-contained plugin packages synchronized successfully.\n`);
}

main();
