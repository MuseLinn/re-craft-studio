#!/usr/bin/env node
/**
 * RE & Craft Studio — Cross-Platform Environment & Backend Readiness Doctor
 *
 * Zero third-party dependencies. Reports a complete matrix of:
 *   - Host OS / Arch / Runtime (Node.js / Bun / npx)
 *   - Studio persistent home (~/.re-craft-studio/config.json)
 *   - REA engine (npx rea-agents@latest / global rea)
 *   - Craft Anything CLI (env -> config -> studio bin -> PATH -> local source repo)
 *   - Optional heavy RE backends (Rizin, Ghidra, Frida, ADB, JADX, Java, Python, Wireshark/tshark)
 *   - Local Rust toolchain (only needed for source-build fallback)
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { arch, homedir, platform } from "node:os";
import { join, resolve } from "node:path";

function studioHome() {
	return process.env.RE_CRAFT_HOME ? resolve(process.env.RE_CRAFT_HOME) : join(homedir(), ".re-craft-studio");
}

function runQuick(cmd, args = [], timeout = 6000) {
	try {
		const isWin = platform() === "win32";
		const needsShell = isWin && (cmd === "npx" || cmd === "npm" || cmd.toLowerCase().endsWith(".cmd"));
		const res = needsShell
			? spawnSync([cmd, ...args].join(" "), {
					encoding: "utf8",
					timeout,
					shell: true,
					windowsHide: true,
				})
			: spawnSync(cmd, args, {
					encoding: "utf8",
					timeout,
					shell: false,
					windowsHide: true,
				});
		return {
			ok: res.status === 0,
			stdout: (res.stdout ?? "").trim(),
			stderr: (res.stderr ?? "").trim(),
		};
	} catch {
		return { ok: false, stdout: "", stderr: "" };
	}
}

function which(bin) {
	const r = runQuick(platform() === "win32" ? "where" : "which", [bin], 4000);
	if (!r.ok || !r.stdout) return null;
	return r.stdout.split(/\r?\n/).map((s) => s.trim()).find((s) => s && existsSync(s)) ?? null;
}

function probeBinary(name, candidates, versionArgs = ["--version"]) {
	for (const c of candidates) {
		const p = c.includes("/") || c.includes("\\") ? (existsSync(c) ? c : null) : which(c);
		if (!p) continue;
		const v = versionArgs ? runQuick(p, versionArgs, 5000) : { ok: true, stdout: "found" };
		const firstLine = (v.stdout || v.stderr || "").split(/\r?\n/)[0] || "detected";
		return { name, installed: true, path: p, version: firstLine.slice(0, 120) };
	}
	return { name, installed: false, path: null, version: null };
}

function readConfig(configPath) {
	if (!existsSync(configPath)) return null;
	try {
		return JSON.parse(readFileSync(configPath, "utf8"));
	} catch {
		return { parseError: true };
	}
}

const jsonMode = process.argv.includes("--json");
const home = studioHome();
const binDir = join(home, "bin");
const configPath = join(home, "config.json");
const config = readConfig(configPath);
const craftExe = platform() === "win32" ? "craft-anything-cli.exe" : "craft-anything-cli";

const craftCandidates = [
	process.env.CRAFT_ANYTHING_CLI,
	config?.craftAnythingCliPath,
	join(binDir, craftExe),
	"craft-anything-cli",
].filter(Boolean);

const craft = probeBinary("craft-anything-cli", craftCandidates, ["--version"]);
const reaGlobal = probeBinary("rea", ["rea"], ["--version"]);
const npx = probeBinary("npx", [platform() === "win32" ? "npx.cmd" : "npx", "npx"], ["--version"]);
const node = { name: "node", installed: true, path: process.execPath, version: process.version };
const bun = probeBinary("bun", ["bun"], ["--version"]);
const rustc = probeBinary("rustc", ["rustc"], ["--version"]);
const git = probeBinary("git", ["git"], ["--version"]);

const optionalBackends = [
	probeBinary("rizin", ["rizin", "rz-bin"], ["-v"]),
	probeBinary("ghidra", ["ghidraRun", "ghidra", "analyzeHeadless"], null),
	probeBinary("frida", ["frida", "frida-ps"], ["--version"]),
	probeBinary("adb", ["adb"], ["version"]),
	probeBinary("jadx", ["jadx"], ["--version"]),
	probeBinary("java", ["java"], ["-version"]),
	probeBinary("python3", ["python3", "py", "python"], ["--version"]),
	probeBinary("tshark", ["tshark"], ["--version"]),
];

const localSourceCandidates = [
	process.env.CRAFT_ANYTHING_SOURCE,
	platform() === "win32" ? "D:\\Projects\\Agents\\references\\craft-anything" : null,
	join(homedir(), "Projects", "craft-anything"),
].filter(Boolean);
const localSourceRepo = localSourceCandidates.find((d) => existsSync(join(d, "Cargo.toml")) && existsSync(join(d, "apps", "craft-anything-cli"))) ?? null;

const coreReady = (reaGlobal.installed || npx.installed) && craft.installed;
const report = {
	timestamp: new Date().toISOString(),
	os: { platform: platform(), arch: arch(), studioHome: home },
	config: { path: configPath, initialized: Boolean(config?.initialized), details: config },
	core: {
		ready: coreReady,
		node,
		bun,
		npx,
		rea: reaGlobal.installed
			? { ready: true, mode: "global-cli", ...reaGlobal }
			: { ready: npx.installed, mode: "npx", command: "npx -y rea-agents@latest mcp", note: npx.installed ? "Ready via npx on demand" : "npx missing" },
		craftAnything: {
			ready: craft.installed,
			...craft,
			localSourceRepo,
			rustc,
		},
		git,
	},
	optionalBackends,
	recommendations: [
		...(!craft.installed ? ["Run: node scripts/bootstrap-deps.mjs --auto  (SHA-256 verified prebuilt binary, no Rust needed)"] : []),
		...(!npx.installed && !reaGlobal.installed ? ["Install Node.js >= 20 LTS to enable REA (`npx -y rea-agents@latest mcp`)"] : []),
		...(!config?.initialized && coreReady ? ["Run: node scripts/bootstrap-deps.mjs --auto  (writes ~/.re-craft-studio/config.json)"] : []),
	],
};

if (jsonMode) {
	process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	process.exit(0);
}

const badge = (ok) => (ok ? "[OK]" : "[MISSING]");
const optBadge = (ok) => (ok ? "[OK]" : "[OPTIONAL]");

process.stdout.write(`\nRE & Craft Studio Doctor (${platform()}/${arch()})\n`);
process.stdout.write(`${"=".repeat(56)}\n`);
process.stdout.write(`Studio Home : ${home}\n`);
process.stdout.write(`Config      : ${config?.initialized ? `initialized (${configPath})` : "not initialized yet"}\n\n`);

process.stdout.write(`Core Toolchain:\n`);
process.stdout.write(`  ${badge(true).padEnd(10)} node               ${node.version} (${node.path})\n`);
process.stdout.write(`  ${badge(npx.installed).padEnd(10)} npx                ${npx.version ?? "not found"}\n`);
process.stdout.write(`  ${badge(reaGlobal.installed || npx.installed).padEnd(10)} rea-agents         ${reaGlobal.installed ? `${reaGlobal.version} (${reaGlobal.path})` : "via npx -y rea-agents@latest mcp"}\n`);
process.stdout.write(`  ${badge(craft.installed).padEnd(10)} craft-anything-cli ${craft.installed ? `${craft.version} (${craft.path})` : "not installed"}\n`);
process.stdout.write(`  ${optBadge(bun.installed).padEnd(10)} bun                ${bun.version ?? "not installed"}\n`);
process.stdout.write(`  ${optBadge(rustc.installed).padEnd(10)} rustc              ${rustc.version ?? "not installed (optional fallback only)"}\n`);
if (localSourceRepo) {
	process.stdout.write(`  [INFO]     local craft src    ${localSourceRepo}\n`);
}

process.stdout.write(`\nOptional Heavy RE Backends (lazy install on demand):\n`);
for (const b of optionalBackends) {
	process.stdout.write(`  ${optBadge(b.installed).padEnd(10)} ${b.name.padEnd(18)} ${b.installed ? b.version : "not installed"}\n`);
}

process.stdout.write(`\nVerdict: ${coreReady ? "CORE READY" : "NEEDS BOOTSTRAP"}\n`);
if (report.recommendations.length > 0) {
	process.stdout.write(`Next:\n`);
	for (const r of report.recommendations) process.stdout.write(`  - ${r}\n`);
}
process.stdout.write(`\n`);
