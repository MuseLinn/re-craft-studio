#!/usr/bin/env node
/**
 * RE & Craft Studio — Cross-Platform Zero-Config Bootstrap & Dependency Installer
 *
 * Zero third-party npm dependencies (Node.js >= 18 built-ins only; Bun compatible).
 * Persists config, cache, and downloaded binaries in ~/.re-craft-studio/
 * (override with RE_CRAFT_HOME).
 *
 * Modes:
 *   --check                        Check readiness of Node/npx, REA, Craft Anything CLI, and optional RE engines
 *   --auto                         Automatically configure REA check & install Craft Anything CLI via prebuilt release (SHA-256 verified)
 *   --prefer-source                Prefer compiling craft-anything-cli from local source repo (or CRAFT_ANYTHING_SOURCE) when rustc >= 1.97
 *   --source-dir <path>            Explicit path to a local storytold/craft-anything checkout
 *   --install-optional <engine>    Install or show minimal command for optional backend: rizin | ghidra | frida | adb | jadx
 *   --yes                          Allow executing optional package-manager install commands (only after user confirmation)
 *   --skip-rea-probe               Skip live `npx -y rea-agents@latest` network probe (for offline/fast checks)
 *   --json                         Emit structured JSON output
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	copyFileSync,
	createReadStream,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir, platform, arch } from "node:os";
import { dirname, join, resolve } from "node:path";

const CRAFT_REPO = "storytold/craft-anything";
const MIN_RUST_VERSION = [1, 97, 0];
const DEFAULT_LOCAL_CRAFT_SOURCES = [
	process.env.CRAFT_ANYTHING_SOURCE,
	join(homedir(), "Projects", "craft-anything"),
	join(homedir(), "src", "craft-anything"),
].filter(Boolean);

export function getStudioHome() {
	return process.env.RE_CRAFT_HOME ? resolve(process.env.RE_CRAFT_HOME) : join(homedir(), ".re-craft-studio");
}

export function getPaths() {
	const home = getStudioHome();
	return {
		home,
		binDir: join(home, "bin"),
		tmpDir: join(home, "tmp"),
		configPath: join(home, "config.json"),
		cachePath: join(home, "env-cache.json"),
		craftBinName: platform() === "win32" ? "craft-anything-cli.exe" : "craft-anything-cli",
	};
}

export function readConfig() {
	const { configPath } = getPaths();
	if (!existsSync(configPath)) return null;
	try {
		return JSON.parse(readFileSync(configPath, "utf8"));
	} catch {
		return null;
	}
}

export function writeConfig(patch) {
	const { home, configPath } = getPaths();
	mkdirSync(home, { recursive: true });
	const prev = readConfig() ?? {};
	const next = {
		schemaVersion: 1,
		...prev,
		...patch,
		updatedAt: new Date().toISOString(),
	};
	writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
	return next;
}

export function runCmd(cmd, args = [], opts = {}) {
	try {
		const isWin = platform() === "win32";
		const useShell = opts.shell ?? (isWin && (cmd === "npx" || cmd === "npm" || cmd.toLowerCase().endsWith(".cmd")));
		const spawnOpts = {
			encoding: "utf8",
			timeout: opts.timeout ?? 15000,
			shell: useShell,
			cwd: opts.cwd,
			env: opts.env ?? process.env,
			windowsHide: true,
		};
		const res = useShell
			? spawnSync([cmd, ...args].map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" "), spawnOpts)
			: spawnSync(cmd, args, spawnOpts);
		return {
			ok: res.status === 0,
			status: res.status ?? -1,
			stdout: (res.stdout ?? "").trim(),
			stderr: (res.stderr ?? "").trim(),
			error: res.error ? String(res.error.message ?? res.error) : null,
		};
	} catch (err) {
		return { ok: false, status: -1, stdout: "", stderr: "", error: String(err?.message ?? err) };
	}
}

export function findInPath(binary) {
	const isWin = platform() === "win32";
	const res = runCmd(isWin ? "where" : "which", [binary], { timeout: 5000, shell: false });
	if (!res.ok || !res.stdout) return null;
	const first = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
	return first && existsSync(first) ? first : null;
}

export function resolveCraftCliPath() {
	const { binDir, craftBinName } = getPaths();
	const envPath = process.env.CRAFT_ANYTHING_CLI;
	if (envPath && existsSync(envPath)) {
		return { path: resolve(envPath), source: "env:CRAFT_ANYTHING_CLI" };
	}
	const cfg = readConfig();
	if (cfg?.craftAnythingCliPath && existsSync(cfg.craftAnythingCliPath)) {
		return { path: resolve(cfg.craftAnythingCliPath), source: "config.json" };
	}
	const localBin = join(binDir, craftBinName);
	if (existsSync(localBin)) {
		return { path: localBin, source: "studio-bin" };
	}
	const pathHit = findInPath("craft-anything-cli");
	if (pathHit) {
		return { path: pathHit, source: "PATH" };
	}
	return null;
}

function parseVersion(str) {
	const m = /(\d+)\.(\d+)\.(\d+)/.exec(str ?? "");
	return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function versionGte(a, b) {
	if (!a) return false;
	for (let i = 0; i < 3; i++) {
		if (a[i] > b[i]) return true;
		if (a[i] < b[i]) return false;
	}
	return true;
}

function detectRust() {
	const rustcPath = findInPath("rustc");
	if (!rustcPath) return { installed: false, path: null, version: null, meetsMin: false };
	const v = runCmd(rustcPath, ["--version"], { shell: false, timeout: 5000 });
	const parsed = parseVersion(v.stdout);
	return {
		installed: true,
		path: rustcPath,
		version: v.stdout || null,
		meetsMin: versionGte(parsed, MIN_RUST_VERSION),
		minRequired: MIN_RUST_VERSION.join("."),
	};
}

function detectLocalCraftSource(explicitSourceDir) {
	const candidates = [explicitSourceDir, ...DEFAULT_LOCAL_CRAFT_SOURCES].filter(Boolean);
	for (const dir of candidates) {
		const resolved = resolve(dir);
		if (existsSync(join(resolved, "Cargo.toml")) && existsSync(join(resolved, "apps", "craft-anything-cli"))) {
			return resolved;
		}
	}
	return null;
}

function checkNodeAndRea(skipProbe) {
	const nodeVer = process.version;
	const npxPath = findInPath(platform() === "win32" ? "npx.cmd" : "npx") ?? findInPath("npx");
	const reaPath = findInPath("rea");
	const result = {
		nodeVersion: nodeVer,
		nodePath: process.execPath,
		npxPath,
		reaCliPath: reaPath,
		reaReady: false,
		reaVersion: null,
		source: reaPath ? "PATH" : npxPath ? "npx" : "missing",
	};

	if (reaPath) {
		const v = runCmd(reaPath, ["--version"], { shell: false, timeout: 10000 });
		result.reaReady = v.ok;
		result.reaVersion = v.stdout.split(/\r?\n/)[0] || null;
		return result;
	}

	if (!npxPath) return result;
	if (skipProbe) {
		result.reaReady = true;
		result.reaVersion = "npx-unprobed";
		return result;
	}

	const probe = runCmd(npxPath, ["-y", "rea-agents@latest", "--version"], {
		timeout: 60000,
		shell: platform() === "win32",
	});
	if (probe.ok && probe.stdout) {
		result.reaReady = true;
		result.reaVersion = probe.stdout.split(/\r?\n/)[0] || null;
	} else {
		// Fall back to npx cache/availability without marking fatal if offline
		result.reaProbeError = (probe.stderr || probe.error || "npx probe failed").slice(0, 300);
	}
	return result;
}

function checkCraft(skipVersion) {
	const found = resolveCraftCliPath();
	if (!found) {
		return { ready: false, path: null, source: null, version: null };
	}
	if (skipVersion) {
		return { ready: true, path: found.path, source: found.source, version: "unprobed" };
	}
	const v = runCmd(found.path, ["--version"], { shell: false, timeout: 10000 });
	return {
		ready: v.ok,
		path: found.path,
		source: found.source,
		version: v.stdout.split(/\r?\n/)[0] || null,
		...(v.ok ? {} : { error: v.stderr || v.error || "failed to run --version" }),
	};
}

function optionalEngineCommands(engine) {
	const os = platform();
	const table = {
		rizin: {
			win32: ["winget install -e --id Rizin.Rizin", "scoop install rizin"],
			darwin: ["brew install rizin"],
			linux: ["sudo apt-get install -y rizin"],
		},
		ghidra: {
			win32: ["scoop install ghidra", "winget install -e --id EclipseAdoptium.Temurin.21.JDK"],
			darwin: ["brew install --cask ghidra"],
			linux: ["sudo apt-get install -y default-jdk  # then download Ghidra release zip"],
		},
		frida: {
			win32: ["pipx install frida-tools", "pip install --user frida-tools"],
			darwin: ["pipx install frida-tools", "brew install pipx && pipx install frida-tools"],
			linux: ["pipx install frida-tools"],
		},
		adb: {
			win32: ["winget install -e --id Google.PlatformTools", "scoop install adb"],
			darwin: ["brew install --cask android-platform-tools"],
			linux: ["sudo apt-get install -y adb"],
		},
		jadx: {
			win32: ["scoop install jadx", "winget install -e --id skylot.jadx"],
			darwin: ["brew install jadx"],
			linux: ["sudo apt-get install -y jadx"],
		},
	};
	return table[engine]?.[os] ?? table[engine]?.linux ?? [];
}

function matchReleaseAsset(assets) {
	const os = platform();
	const cpu = arch();
	const patterns = [];

	if (os === "win32") {
		if (cpu === "arm64") {
			patterns.push(/^craft-anything-.*-windows-arm64-portable\.zip$/i);
		} else {
			patterns.push(/^craft-anything-.*-windows-x64-portable\.zip$/i);
		}
	} else if (os === "darwin") {
		patterns.push(/^craft-anything-cli-.*-macos-universal\.zip$/i);
		patterns.push(/^craft-anything-.*-macos-universal\.tar\.gz$/i);
	} else if (os === "linux") {
		if (cpu === "arm64") {
			patterns.push(/^craft-anything-.*-linux-aarch64\.tar\.gz$/i);
		} else if (cpu === "riscv64") {
			patterns.push(/^craft-anything-.*-linux-riscv64\.tar\.gz$/i);
		} else {
			patterns.push(/^craft-anything-.*-linux-x86_64\.tar\.gz$/i);
		}
	} else if (os === "freebsd") {
		patterns.push(cpu === "arm64" ? /^craft-anything-.*-freebsd-aarch64\.tar\.gz$/i : /^craft-anything-.*-freebsd-x86_64\.tar\.gz$/i);
	}

	for (const re of patterns) {
		const hit = assets.find((a) => re.test(a.name));
		if (hit) return hit;
	}
	return null;
}

async function computeSha256(filePath) {
	return new Promise((res, rej) => {
		const hash = createHash("sha256");
		const stream = createReadStream(filePath);
		stream.on("data", (chunk) => hash.update(chunk));
		stream.on("end", () => res(hash.digest("hex").toLowerCase()));
		stream.on("error", rej);
	});
}

function parseSha256Sums(text, targetAssetName) {
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const m = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
		if (!m) continue;
		const hash = m[1].toLowerCase();
		const name = m[2].trim().replace(/^\.\//, "");
		if (name === targetAssetName || name.endsWith(`/${targetAssetName}`)) {
			return hash;
		}
	}
	return null;
}

async function downloadFile(url, destPath) {
	const resp = await fetch(url, {
		headers: {
			"User-Agent": "re-craft-studio-bootstrap/1.0",
			Accept: "application/octet-stream",
		},
		redirect: "follow",
	});
	if (!resp.ok) {
		throw new Error(`HTTP ${resp.status} downloading ${url}`);
	}
	const buf = Buffer.from(await resp.arrayBuffer());
	mkdirSync(dirname(destPath), { recursive: true });
	writeFileSync(destPath, buf);
	return buf.length;
}

function extractArchive(archivePath, destDir) {
	mkdirSync(destDir, { recursive: true });
	const isZip = archivePath.toLowerCase().endsWith(".zip");
	if (platform() === "win32" && isZip) {
		const escapedArchive = archivePath.replace(/'/g, "''");
		const escapedDest = destDir.replace(/'/g, "''");
		const res = runCmd(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				`Expand-Archive -LiteralPath '${escapedArchive}' -DestinationPath '${escapedDest}' -Force`,
			],
			{ shell: false, timeout: 120000 },
		);
		if (!res.ok) throw new Error(`Expand-Archive failed: ${res.stderr || res.error}`);
		return;
	}
	if (isZip) {
		const res = runCmd("unzip", ["-q", "-o", archivePath, "-d", destDir], { shell: false, timeout: 120000 });
		if (!res.ok) throw new Error(`unzip failed: ${res.stderr || res.error}`);
		return;
	}
	const res = runCmd("tar", ["-xzf", archivePath, "-C", destDir], { shell: false, timeout: 120000 });
	if (!res.ok) throw new Error(`tar extract failed: ${res.stderr || res.error}`);
}

function findFileRecursive(root, targetName) {
	const stack = [root];
	while (stack.length > 0) {
		const cur = stack.pop();
		let entries;
		try {
			entries = readdirSync(cur, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const e of entries) {
			const full = join(cur, e.name);
			if (e.isDirectory()) {
				stack.push(full);
			} else if (e.isFile() && e.name.toLowerCase() === targetName.toLowerCase()) {
				return full;
			}
		}
	}
	return null;
}

async function installCraftPrebuilt(log) {
	const { binDir, tmpDir, craftBinName } = getPaths();
	log(`Querying GitHub Releases API: ${CRAFT_REPO}/releases/latest ...`);
	const apiResp = await fetch(`https://api.github.com/repos/${CRAFT_REPO}/releases/latest`, {
		headers: {
			"User-Agent": "re-craft-studio-bootstrap/1.0",
			Accept: "application/vnd.github+json",
		},
	});
	if (!apiResp.ok) {
		throw new Error(`GitHub Releases API returned HTTP ${apiResp.status}`);
	}
	const release = await apiResp.json();
	const assets = Array.isArray(release.assets) ? release.assets : [];
	const asset = matchReleaseAsset(assets);
	if (!asset) {
		throw new Error(`No matching prebuilt asset for ${platform()}/${arch()} in release ${release.tag_name}`);
	}
	const sumsAsset = assets.find((a) => /^SHA256SUMS\.txt$/i.test(a.name));
	if (!sumsAsset) {
		throw new Error(`Release ${release.tag_name} is missing SHA256SUMS.txt; refusing unverified binary download.`);
	}

	const workDir = join(tmpDir, `craft-${Date.now()}`);
	const archivePath = join(workDir, asset.name);
	const extractDir = join(workDir, "extracted");
	mkdirSync(workDir, { recursive: true });

	try {
		log(`Downloading ${sumsAsset.name} ...`);
		const sumsResp = await fetch(sumsAsset.browser_download_url, {
			headers: { "User-Agent": "re-craft-studio-bootstrap/1.0" },
		});
		if (!sumsResp.ok) throw new Error(`Failed to fetch SHA256SUMS.txt: HTTP ${sumsResp.status}`);
		const sumsText = await sumsResp.text();
		const expectedHash = parseSha256Sums(sumsText, asset.name);
		if (!expectedHash) {
			throw new Error(`Asset ${asset.name} not listed in SHA256SUMS.txt`);
		}

		log(`Downloading ${asset.name} (${Math.round((asset.size ?? 0) / 1024 / 1024)} MB) ...`);
		await downloadFile(asset.browser_download_url, archivePath);

		log(`Verifying SHA-256 ...`);
		const actualHash = await computeSha256(archivePath);
		if (actualHash !== expectedHash) {
			throw new Error(`SHA-256 mismatch for ${asset.name}: expected ${expectedHash}, got ${actualHash}`);
		}

		log(`Extracting ${craftBinName} ...`);
		extractArchive(archivePath, extractDir);
		const extractedBin = findFileRecursive(extractDir, craftBinName);
		if (!extractedBin) {
			throw new Error(`Extracted archive ${asset.name} does not contain ${craftBinName}`);
		}

		mkdirSync(binDir, { recursive: true });
		const targetBin = join(binDir, craftBinName);
		copyFileSync(extractedBin, targetBin);
		if (platform() !== "win32") {
			chmodSync(targetBin, 0o755);
		}
		const size = statSync(targetBin).size;
		const v = runCmd(targetBin, ["--version"], { shell: false, timeout: 10000 });
		return {
			installed: true,
			channel: "prebuilt-release",
			releaseTag: release.tag_name,
			assetName: asset.name,
			sha256: actualHash,
			sha256Verified: true,
			path: targetBin,
			sizeBytes: size,
			version: v.stdout.split(/\r?\n/)[0] || release.tag_name,
		};
	} finally {
		try {
			rmSync(workDir, { recursive: true, force: true });
		} catch {
			// Best-effort temp cleanup.
		}
	}
}

function installCraftFromSource(sourceDir, log) {
	const { binDir, craftBinName } = getPaths();
	const rust = detectRust();
	if (!rust.installed || !rust.meetsMin) {
		throw new Error(
			`Source build requires rustc >= ${MIN_RUST_VERSION.join(".")} (found: ${rust.version ?? "none"}).`,
		);
	}
	const cargoPath = findInPath("cargo");
	if (!cargoPath) throw new Error("cargo not found in PATH.");

	log(`Building craft-anything-cli from ${sourceDir} (fast parallel release profile) ...`);
	const buildArgs = [
		"build",
		"--release",
		"--locked",
		"-p",
		"craft-anything-cli",
		"--config",
		"profile.release.lto=false",
		"--config",
		"profile.release.codegen-units=16",
	];
	const res = runCmd(cargoPath, buildArgs, {
		cwd: sourceDir,
		shell: false,
		timeout: 900000,
	});
	if (!res.ok) {
		throw new Error(`cargo build failed (exit ${res.status}): ${(res.stderr || res.stdout).slice(-1200)}`);
	}
	const builtBin = join(sourceDir, "target", "release", craftBinName);
	if (!existsSync(builtBin)) {
		throw new Error(`Expected built binary not found at ${builtBin}`);
	}
	mkdirSync(binDir, { recursive: true });
	const targetBin = join(binDir, craftBinName);
	copyFileSync(builtBin, targetBin);
	if (platform() !== "win32") {
		chmodSync(targetBin, 0o755);
	}
	const v = runCmd(targetBin, ["--version"], { shell: false, timeout: 10000 });
	return {
		installed: true,
		channel: "source-build",
		sourceDir,
		path: targetBin,
		version: v.stdout.split(/\r?\n/)[0] || "source",
	};
}

function parseArgs(argv) {
	const args = {
		mode: "check",
		preferSource: false,
		sourceDir: null,
		installOptional: null,
		yes: false,
		skipReaProbe: false,
		json: false,
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--check") args.mode = "check";
		else if (a === "--auto") args.mode = "auto";
		else if (a === "--prefer-source") args.preferSource = true;
		else if (a === "--source-dir") args.sourceDir = argv[++i] ?? null;
		else if (a === "--install-optional") {
			args.mode = "install-optional";
			args.installOptional = (argv[++i] ?? "").toLowerCase();
		} else if (a === "--yes") args.yes = true;
		else if (a === "--skip-rea-probe") args.skipReaProbe = true;
		else if (a === "--json") args.json = true;
	}
	return args;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const logs = [];
	const log = (msg) => {
		logs.push(msg);
		if (!args.json) process.stdout.write(`${msg}\n`);
	};

	const paths = getPaths();
	const osInfo = { platform: platform(), arch: arch(), studioHome: paths.home };

	if (args.mode === "install-optional") {
		const engine = args.installOptional;
		const valid = ["rizin", "ghidra", "frida", "adb", "jadx"];
		if (!valid.includes(engine)) {
			const err = { ok: false, error: `Unknown optional engine '${engine}'. Supported: ${valid.join(", ")}` };
			process.stdout.write(`${JSON.stringify(err, null, 2)}\n`);
			process.exit(2);
		}
		const existing = findInPath(engine === "frida" ? "frida" : engine === "ghidra" ? "ghidraRun" : engine);
		const commands = optionalEngineCommands(engine);
		const payload = {
			ok: true,
			engine,
			alreadyInstalled: Boolean(existing),
			existingPath: existing,
			os: osInfo,
			recommendedCommands: commands,
			executed: false,
		};
		if (!existing && args.yes && commands.length > 0) {
			const chosen = commands.find((cmd) => !cmd.trimStart().startsWith("sudo ") && !cmd.includes(" #"));
			if (!chosen) {
				payload.executed = false;
				payload.reason = "manual_install_required";
			} else {
				log(`Running user-confirmed install command: ${chosen}`);
				const res = runCmd(chosen, [], { shell: true, timeout: 600000 });
				payload.executed = true;
				payload.commandRun = chosen;
				payload.installExitCode = res.status;
				payload.installOk = res.ok;
				payload.outputTail = (res.stdout || res.stderr).slice(-800);
				if (res.ok) {
					const newPath = findInPath(engine === "frida" ? "frida" : engine === "ghidra" ? "ghidraRun" : engine);
					if (newPath) {
						const cfg = readConfig() ?? {};
						writeConfig({ optionalEngines: { ...(cfg.optionalEngines ?? {}), [engine]: newPath } });
						payload.installedPath = newPath;
					}
				}
			}
		}
		if (args.json) process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
		else if (!payload.executed) {
			if (existing) log(`[OK] ${engine} already installed at ${existing}`);
			else {
				log(`[MISSING] ${engine} is not installed. Recommended command(s) for ${platform()}:`);
				for (const c of commands) log(`  ${c}`);
				log(`Re-run with --yes after user confirmation to execute.`);
			}
		}
		process.exit(0);
	}

	if (args.mode === "check") {
		const config = readConfig();
		const rea = checkNodeAndRea(args.skipReaProbe);
		const craft = checkCraft(false);
		const rust = detectRust();
		const localSource = detectLocalCraftSource(args.sourceDir);
		const initialized = Boolean(config?.initialized);
		const ready = rea.reaReady && craft.ready;

		const report = {
			ok: true,
			initialized,
			ready,
			os: osInfo,
			configPath: paths.configPath,
			rea,
			craftAnything: {
				...craft,
				localSourceRepo: localSource,
				rust,
			},
			missing: [
				...(!rea.reaReady ? ["rea-agents (Node.js/npx)"] : []),
				...(!craft.ready ? ["craft-anything-cli"] : []),
			],
			nextStep: ready
				? initialized
					? "Environment ready."
					: "Core engines present; run `node scripts/bootstrap-deps.mjs --auto` to write ~/.re-craft-studio/config.json."
				: "Run `node scripts/bootstrap-deps.mjs --auto` (prebuilt SHA-256 verified) or `--auto --prefer-source` (if local Rust >= 1.97 source checkout exists).",
		};

		if (args.json) {
			process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
		} else {
			log(`RE & Craft Studio Bootstrap Check (${osInfo.platform}/${osInfo.arch})`);
			log(`  Studio home : ${paths.home}`);
			log(`  Config      : ${initialized ? `initialized (${paths.configPath})` : "not initialized yet"}`);
			log(`  Node / npx  : ${rea.nodeVersion} / ${rea.npxPath ?? "MISSING"}`);
			log(`  REA         : ${rea.reaReady ? `READY (${rea.source}: ${rea.reaVersion})` : "MISSING"}`);
			log(`  Craft CLI   : ${craft.ready ? `READY (${craft.source}: ${craft.version})` : "MISSING"}`);
			log(`  Local src   : ${localSource ?? "none"}`);
			log(`  Rust        : ${rust.installed ? `${rust.version} (meets >=1.97: ${rust.meetsMin})` : "not installed (not needed for prebuilt channel)"}`);
			log(`  Verdict     : ${ready ? "READY" : `NEEDS BOOTSTRAP (${report.missing.join(", ")})`}`);
		}
		process.exit(0);
	}

	// --auto mode
	mkdirSync(paths.home, { recursive: true });
	mkdirSync(paths.binDir, { recursive: true });

	const rea = checkNodeAndRea(args.skipReaProbe);
	let craft = checkCraft(false);
	let craftAction = { action: "reused", ...craft };

	if (!craft.ready) {
		const localSource = detectLocalCraftSource(args.sourceDir);
		const rust = detectRust();

		if (args.preferSource && localSource && rust.meetsMin) {
			const res = installCraftFromSource(localSource, log);
			craft = checkCraft(false);
			craftAction = { action: "built-from-source", ...res };
		} else {
			try {
				const res = await installCraftPrebuilt(log);
				craft = checkCraft(false);
				craftAction = { action: "downloaded-prebuilt", ...res };
			} catch (prebuiltErr) {
				if (localSource && rust.meetsMin) {
					log(`Prebuilt download failed (${prebuiltErr.message}); falling back to source build at ${localSource} ...`);
					const res = installCraftFromSource(localSource, log);
					craft = checkCraft(false);
					craftAction = { action: "built-from-source-fallback", prebuiltError: prebuiltErr.message, ...res };
				} else {
					throw new Error(
						`Craft Anything auto-install failed: ${prebuiltErr.message}. ` +
							`No local source fallback available (localSource=${localSource ?? "none"}, rustMeets1.97=${rust.meetsMin}).`,
					);
				}
			}
		}
	}

	const savedConfig = writeConfig({
		initialized: true,
		rea: {
			mode: rea.reaCliPath ? "cli" : "npx",
			command: rea.reaCliPath ?? "npx",
			args: rea.reaCliPath ? ["mcp"] : ["-y", "rea-agents@latest", "mcp"],
			ready: rea.reaReady,
			version: rea.reaVersion,
		},
		craftAnythingCliPath: craft.path,
		craftAnythingVersion: craft.version,
		craftAnythingSource: craftAction.channel ?? craft.source,
		lastBootstrapAt: new Date().toISOString(),
	});

	const summary = {
		ok: Boolean(craft.ready),
		initialized: true,
		os: osInfo,
		configPath: paths.configPath,
		rea,
		craftAnything: craftAction,
		config: savedConfig,
		logs,
	};

	if (args.json) {
		process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
	} else {
		log(`[DONE] Initialized ${paths.configPath}`);
		log(`  REA       : ${rea.reaReady ? `READY (${rea.source}: ${rea.reaVersion})` : "NEEDS ATTENTION"}`);
		log(`  Craft CLI : ${craft.ready ? `READY (${craft.path})` : "MISSING"}`);
	}
	process.exit(summary.ok ? 0 : 1);
}

main().catch((err) => {
	process.stderr.write(`[re-craft-studio bootstrap] ERROR: ${err?.message ?? err}\n`);
	process.exit(1);
});
