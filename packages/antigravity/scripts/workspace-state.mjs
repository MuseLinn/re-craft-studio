#!/usr/bin/env node
/**
 * RE & Craft Studio — Shared Workspace State & Mode Persistence Helper
 *
 * Zero third-party dependencies (Node.js >= 18 built-ins only).
 * Used by both `craft-bridge-mcp.mjs` (Antigravity MCP Apps) and
 * MusePi Track A RPC handlers so both UIs render identical, real data.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { basename, extname, join, resolve } from "node:path";

const MAX_IMAGE_BYTES = 1_800_000;
const MAX_TEXT_BYTES = 200_000;

export function getStudioHome() {
	return process.env.RE_CRAFT_HOME ? resolve(process.env.RE_CRAFT_HOME) : join(homedir(), ".re-craft-studio");
}

export function getConfigPath() {
	return join(getStudioHome(), "config.json");
}

export function readStudioConfig() {
	const cfgPath = getConfigPath();
	if (!existsSync(cfgPath)) return {};
	try {
		return JSON.parse(readFileSync(cfgPath, "utf8")) ?? {};
	} catch {
		return {};
	}
}

export function writeStudioConfig(patch) {
	const home = getStudioHome();
	mkdirSync(home, { recursive: true });
	const next = {
		schemaVersion: 1,
		...readStudioConfig(),
		...patch,
		updatedAt: new Date().toISOString(),
	};
	writeFileSync(getConfigPath(), `${JSON.stringify(next, null, 2)}\n`, "utf8");
	return next;
}

export function getAnalysisMode() {
	const cfg = readStudioConfig();
	const raw = String(cfg.analysisMode ?? cfg.defaultDepth ?? "clean-room").toLowerCase();
	return raw.includes("deep") ? "deep" : "clean-room";
}

export function setAnalysisMode(mode) {
	const normalized = String(mode ?? "").toLowerCase().includes("deep") ? "deep" : "clean-room";
	writeStudioConfig({
		analysisMode: normalized,
		defaultDepth: normalized === "deep" ? "deep-first" : "auto-tiered",
	});
	return normalized;
}

function readJsonSafe(filePath) {
	try {
		return JSON.parse(readFileSync(filePath, "utf8"));
	} catch {
		return null;
	}
}

function readTextSafe(filePath, limit = MAX_TEXT_BYTES) {
	try {
		const raw = readFileSync(filePath, "utf8");
		return raw.length > limit ? raw.slice(0, limit) : raw;
	} catch {
		return null;
	}
}

function readImageAsDataUrl(filePath) {
	try {
		const st = statSync(filePath);
		if (!st.isFile() || st.size <= 0 || st.size > MAX_IMAGE_BYTES) return null;
		const ext = extname(filePath).toLowerCase();
		const mime =
			ext === ".png"
				? "image/png"
				: ext === ".jpg" || ext === ".jpeg"
					? "image/jpeg"
					: ext === ".webp"
						? "image/webp"
						: ext === ".svg"
							? "image/svg+xml"
							: null;
		if (!mime) return null;
		const b64 = readFileSync(filePath).toString("base64");
		return `data:${mime};base64,${b64}`;
	} catch {
		return null;
	}
}

function parseEvidenceMarkdown(md) {
	if (!md) return [];
	const rows = [];
	for (const line of md.split(/\r?\n/)) {
		if (!line.trim().startsWith("|")) continue;
		const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
		if (cells.length < 4) continue;
		const first = cells[0];
		if (/^(?:id|---|:?-+:?)$/i.test(first)) continue;
		if (/^ev[-_]/i.test(first) || /^E\d+/i.test(first) || cells.some((c) => /Observed|Derived|Inferred/i.test(c))) {
			rows.push({
				id: cells[0],
				claim: cells[1] ?? "",
				type: cells[2] ?? "Observed",
				anchor: cells[3] ?? "",
				confidence: cells[4] ?? "High",
			});
		}
	}
	return rows.slice(0, 40);
}

function toFiniteNumber(val) {
	if (typeof val === "number" && Number.isFinite(val)) return val;
	if (typeof val === "string") {
		const n = Number(val.replace(/%$/, "").trim());
		if (Number.isFinite(n)) return n;
	}
	return null;
}

function inferViewportFromText(text) {
	const s = String(text ?? "");
	if (/390|mobile|phone/i.test(s)) return "mobile";
	if (/1024|768|tablet|ipad/i.test(s)) return "tablet";
	if (/1440|desktop/i.test(s)) return "desktop";
	return null;
}

function parseVerificationLedger(md) {
	const tracks = {
		visual: { label: "Track A · 视觉与结构", status: "pending", items: [] },
		interactive: { label: "Track B · 真实交互走查", status: "pending", items: [] },
		algorithm: { label: "Track C · 算法黄金单测", status: "pending", items: [] },
	};
	const defects = [];
	if (!md) return { verdict: "PENDING", tracks, defects };

	const verdictMatch = /Overall Verdict\*?\*?:\s*`?([A-Z_]+)`?/i.exec(md);
	const verdict = verdictMatch ? verdictMatch[1].toUpperCase() : "PENDING";

	let section = "";
	for (const line of md.split(/\r?\n/)) {
		if (/^##\s+Track A/i.test(line)) { section = "visual"; continue; }
		if (/^##\s+Track B/i.test(line)) { section = "interactive"; continue; }
		if (/^##\s+Track C/i.test(line)) { section = "algorithm"; continue; }
		if (/^##\s+Defect/i.test(line)) { section = "defects"; continue; }
		if (/^##\s+/.test(line)) { section = ""; continue; }

		if (!line.trim().startsWith("|")) continue;
		const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
		if (cells.length < 3 || /^---|:?-+:?$/.test(cells[0])) continue;
		if (/^(viewport|control|test vector|id)$/i.test(cells[0])) continue;

		if (section === "visual" || section === "interactive" || section === "algorithm") {
			const statusCell = cells[cells.length - 1] ?? "";
			const passed = /pass|ok|✔|✅/i.test(statusCell);
			const failed = /fail|block|✗|❌/i.test(statusCell);
			const item = {
				name: cells[0],
				metric: cells[1] ?? "",
				detail: cells[2] ?? "",
				status: passed ? "pass" : failed ? "fail" : "warn",
			};
			if (section === "visual") {
				const combined = `${item.metric} ${item.detail}`;
				const pxMatch = /(\d+(?:\.\d+)?)\s*px/i.exec(combined);
				const ssimMatch = /(?:ssim\s*[:=]?\s*)?(0\.\d{2,}|1\.0+)/i.exec(combined);
				const pctMatch = /(\d+(?:\.\d+)?)\s*%/i.exec(combined);
				item.layoutDriftPx = pxMatch ? Number(pxMatch[1]) : null;
				item.ssim = ssimMatch ? Number(ssimMatch[1]) : null;
				item.diffPct = pctMatch ? Number(pctMatch[1]) : null;
			}
			tracks[section].items.push(item);
		} else if (section === "defects") {
			defects.push({
				id: cells[0],
				severity: cells[1] ?? "Minor",
				track: cells[2] ?? "",
				rootCause: cells[3] ?? "",
				fix: cells[4] ?? "",
				status: cells[5] ?? "open",
			});
		}
	}

	for (const key of Object.keys(tracks)) {
		const items = tracks[key].items;
		if (items.length === 0) tracks[key].status = "pending";
		else if (items.some((i) => i.status === "fail")) tracks[key].status = "fail";
		else if (items.every((i) => i.status === "pass")) tracks[key].status = "pass";
		else tracks[key].status = "warn";
	}

	return { verdict, tracks, defects: defects.slice(0, 30) };
}

function scanDiffReports(targetDir) {
	const metrics = {
		desktop: { layoutDriftPx: null, ssim: null, diffPct: null },
		tablet: { layoutDriftPx: null, ssim: null, diffPct: null },
		mobile: { layoutDriftPx: null, ssim: null, diffPct: null },
	};
	const diffsDir = join(targetDir, "diffs");
	if (!existsSync(diffsDir)) return metrics;
	let entries = [];
	try {
		entries = readdirSync(diffsDir).filter((name) => name.toLowerCase().endsWith(".json")).sort();
	} catch {
		return metrics;
	}
	for (const name of entries) {
		const data = readJsonSafe(join(diffsDir, name));
		if (!data || typeof data !== "object") continue;
		const vp = inferViewportFromText(name) ?? inferViewportFromText(data.viewport) ?? "desktop";
		const bucket = metrics[vp];
		const drift = toFiniteNumber(data.maxLayoutDriftPx ?? data.layoutDriftPx ?? data.driftPx);
		const ssim = toFiniteNumber(data.ssim ?? data.metrics?.ssim);
		const diffPct = toFiniteNumber(data.mismatchPercentage ?? data.diffPct ?? data.metrics?.mismatchPercentage);
		if (drift !== null) bucket.layoutDriftPx = drift;
		if (ssim !== null) bucket.ssim = ssim;
		if (diffPct !== null) bucket.diffPct = diffPct;
	}
	return metrics;
}

function findCaptures(targetDir) {
	const result = { desktop: {}, tablet: {}, mobile: {} };
	const dirs = [join(targetDir, "captures"), join(targetDir, "diffs"), targetDir];
	const files = [];
	for (const d of dirs) {
		if (!existsSync(d)) continue;
		try {
			for (const name of readdirSync(d)) {
				const full = join(d, name);
				if (/\.(png|jpe?g|webp)$/i.test(name)) files.push({ name: name.toLowerCase(), full });
			}
		} catch {
			// Skip unreadable dir.
		}
	}

	for (const f of files) {
		const vp =
			/390|mobile|phone/.test(f.name) ? "mobile"
			: /1024|768|tablet|ipad/.test(f.name) ? "tablet"
			: "desktop";
		const slot =
			/diff|heat|delta/.test(f.name) ? "diff"
			: /rebuilt|candidate|after|new|musepi/.test(f.name) ? "candidate"
			: /ref|reference|before|orig|source/.test(f.name) ? "reference"
			: null;
		if (slot && !result[vp][slot]) {
			const dataUrl = readImageAsDataUrl(f.full);
			if (dataUrl) result[vp][slot] = { name: basename(f.full), path: f.full, dataUrl };
		}
	}
	return result;
}

function scanTargetDir(slug, targetDir) {
	const evidencePath = join(targetDir, "evidence.md");
	const specPath = join(targetDir, "spec.md");
	const tokensPath = join(targetDir, "tokens.json");
	const ledgerPath = join(targetDir, "verification-ledger.md");

	const hasEvidence = existsSync(evidencePath);
	const hasSpec = existsSync(specPath);
	const hasTokens = existsSync(tokensPath);
	const hasLedger = existsSync(ledgerPath);

	const evidenceMd = hasEvidence ? readTextSafe(evidencePath) : null;
	const specMd = hasSpec ? readTextSafe(specPath) : null;
	const tokens = hasTokens ? readJsonSafe(tokensPath) : null;
	const ledgerMd = hasLedger ? readTextSafe(ledgerPath) : null;
	const ledger = parseVerificationLedger(ledgerMd);
	const evidenceRows = parseEvidenceMarkdown(evidenceMd);
	const captures = findCaptures(targetDir);
	const metrics = scanDiffReports(targetDir);
	for (const item of ledger.tracks.visual.items) {
		const vp = inferViewportFromText(item.name);
		if (!vp) continue;
		const bucket = metrics[vp];
		if (bucket.layoutDriftPx === null && item.layoutDriftPx !== null) bucket.layoutDriftPx = item.layoutDriftPx;
		if (bucket.ssim === null && item.ssim !== null) bucket.ssim = item.ssim;
		if (bucket.diffPct === null && item.diffPct !== null) bucket.diffPct = item.diffPct;
	}

	const stages = {
		study: hasEvidence ? "done" : "pending",
		spec: hasSpec || hasTokens ? "done" : hasEvidence ? "active" : "pending",
		build: hasLedger || Object.values(captures).some((v) => v.candidate) ? "done" : hasSpec ? "active" : "pending",
		verify: ledger.verdict === "PASS" ? "done" : hasLedger ? "active" : "pending",
	};

	return {
		slug,
		dir: targetDir,
		stages,
		hasEvidence,
		hasSpec,
		hasTokens,
		hasLedger,
		tokens,
		evidenceRows,
		ledger,
		metrics,
		captures,
		specPreview: specMd ? specMd.slice(0, 1200) : null,
	};
}

export function scanWorkspaceState(workspaceDir) {
	const root = workspaceDir ? resolve(workspaceDir) : process.cwd();
	const recraftRoot = join(root, ".agents", "re-craft");
	const targets = [];
	if (existsSync(recraftRoot)) {
		try {
			for (const entry of readdirSync(recraftRoot, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				targets.push(scanTargetDir(entry.name, join(recraftRoot, entry.name)));
			}
		} catch {
			// Skip unreadable dir.
		}
	}

	const cfg = readStudioConfig();
	return {
		workspaceRoot: root,
		hasActiveTasks: targets.length > 0,
		mode: getAnalysisMode(),
		studioHome: getStudioHome(),
		initialized: Boolean(cfg.initialized),
		craftAnythingCliPath: cfg.craftAnythingCliPath ?? null,
		targets,
		activeTarget: targets[0]?.slug ?? null,
		platform: platform(),
		scannedAt: new Date().toISOString(),
	};
}

export function readArtifactFile(filePath) {
	if (!filePath || typeof filePath !== "string") {
		throw new Error("filePath is required");
	}
	const resolved = resolve(filePath);
	if (!existsSync(resolved)) {
		throw new Error(`Artifact file not found: ${resolved}`);
	}
	const ext = extname(resolved).toLowerCase();
	if (ext === ".json" || resolved.toLowerCase().endsWith(".recraft.json")) {
		const data = readJsonSafe(resolved);
		return {
			kind: "recraft-json",
			path: resolved,
			name: basename(resolved),
			data,
			workspaceRoot: resolved.replace(/[\\/]\.agents[\\/].*$/, ""),
		};
	}
	const st = statSync(resolved);
	if (st.isDirectory()) {
		const entries = readdirSync(resolved).slice(0, 100);
		return {
			kind: "cany-bundle",
			path: resolved,
			name: basename(resolved),
			entries,
			target: scanTargetDir(basename(resolved), resolved),
		};
	}
	const preview = readTextSafe(resolved, 8000);
	return {
		kind: ext === ".cany" ? "cany-file" : "generic-artifact",
		path: resolved,
		name: basename(resolved),
		sizeBytes: st.size,
		preview,
	};
}
