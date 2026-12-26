import type { ReactNode } from "react";
import {
	buildRefinementPrompt,
	computeCanvasComparison,
	drawCalibrationFrame,
	evaluateMotionAt,
	extractDesignTokens,
	extractViewportMetricsFromLedger,
	renderMotionCurveCanvas,
	sanitizeCssColor,
} from "../../shared/workbench-core.mjs";
import "./re-craft.css";

declare const React: {
	createElement: (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]) => ReactNode;
	useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => void;
	useState: <T>(initial: T) => [T, (value: T | ((cur: T) => T)) => void];
	useRef: <T>(initial: T) => { current: T };
	useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]) => T;
	useMemo: <T>(fn: () => T, deps: readonly unknown[]) => T;
};

interface CaptureSlot {
	dataUrl?: string;
	file?: string;
	name?: string;
}

interface TargetInfo {
	slug: string;
	stages: Record<string, string>;
	tokens?: Record<string, unknown> | null;
	metrics?: Record<string, { layoutDriftPx: number | null; ssim: number | null; diffPct: number | null }>;
	evidenceRows?: Array<{ id: string; claim: string; type: string; anchor: string; confidence: string }>;
	ledger?: {
		verdict?: string;
		defects?: Array<{ id?: string; severity?: string; rootCause?: string; name?: string }>;
		tracks?: Record<string, { label: string; status: string; items: Array<{ name: string; metric: string; status: string; layoutDriftPx?: number | null }> }>;
	};
	captures?: Record<string, { reference?: CaptureSlot; candidate?: CaptureSlot; diff?: CaptureSlot }>;
}

interface LocalImg {
	name: string;
	dataUrl: string;
	w: number;
	h: number;
}

interface DoctorTile {
	name: string;
	ok: boolean;
	opt: boolean;
	meta: string;
}

interface ArtifactPreview {
	kind?: string;
	path?: string;
	name?: string;
	sizeBytes?: number;
	entries?: string[];
	data?: unknown;
	preview?: string | null;
	target?: TargetInfo;
}

interface PanelProps {
	extensionCall?: (method: string, params?: unknown) => Promise<unknown>;
	sessionId?: string | null;
	cwd?: string;
	panelTab?: { target: string | null };
}

function detectHostTheme(): "light" | "dark" {
	if (typeof document === "undefined") return "dark";
	const root = document.documentElement;
	if (root.dataset.theme === "light" || root.dataset.colorScheme === "light") return "light";
	return "dark";
}

function loadImageOnCanvas(canvas: HTMLCanvasElement, dataUrl: string): Promise<{ ok: boolean; w: number; h: number }> {
	return new Promise((resolve) => {
		const img = new Image();
		img.onload = () => {
			canvas.width = img.naturalWidth;
			canvas.height = img.naturalHeight;
			canvas.getContext("2d")?.drawImage(img, 0, 0);
			resolve({ ok: true, w: img.naturalWidth, h: img.naturalHeight });
		};
		img.onerror = () => resolve({ ok: false, w: 0, h: 0 });
		img.src = dataUrl;
	});
}

function readImageFile(file: File): Promise<LocalImg | null> {
	return new Promise((resolve) => {
		if (!file || !file.type.startsWith("image/")) {
			resolve(null);
			return;
		}
		const reader = new FileReader();
		reader.onload = () => {
			const dataUrl = String(reader.result ?? "");
			const img = new Image();
			img.onload = () => resolve({ name: file.name, dataUrl, w: img.naturalWidth, h: img.naturalHeight });
			img.onerror = () => resolve(null);
			img.src = dataUrl;
		};
		reader.onerror = () => resolve(null);
		reader.readAsDataURL(file);
	});
}

export function ReCraftPanel({ extensionCall, panelTab }: PanelProps): ReactNode {
	const [tab, setTab] = React.useState<"visual" | "tokens" | "ledger">("visual");
	const [vp, setVp] = React.useState<"desktop" | "tablet" | "mobile">("desktop");
	const [diffMode, setDiffMode] = React.useState<"split" | "onion" | "pixel">("split");
	const [splitPct, setSplitPct] = React.useState(50);
	const [onion, setOnion] = React.useState(50);
	const [mode, setMode] = React.useState<"clean-room" | "deep">("clean-room");
	const [targets, setTargets] = React.useState<TargetInfo[]>([]);
	const [selectedSlug, setSelectedSlug] = React.useState("");
	const [craftReady, setCraftReady] = React.useState(false);
	const [engineTiles, setEngineTiles] = React.useState<DoctorTile[]>([]);
	const [artifactPath, setArtifactPath] = React.useState("");
	const [artifactPreview, setArtifactPreview] = React.useState<ArtifactPreview | null>(null);
	const [artifactBusy, setArtifactBusy] = React.useState(false);
	const [busy, setBusy] = React.useState(false);
	const [notice, setNotice] = React.useState("");
	const [demoEnabled, setDemoEnabled] = React.useState(false);
	const [dragOver, setDragOver] = React.useState(false);
	const [localRef, setLocalRef] = React.useState<LocalImg | null>(null);
	const [localCand, setLocalCand] = React.useState<LocalImg | null>(null);
	const [sourceState, setSourceState] = React.useState<"workspace-capture" | "local-adhoc" | "empty" | "calibration-demo">("empty");
	const [legend, setLegend] = React.useState<{ refLabel: string; refSize: string; candLabel: string; candSize: string }>({
		refLabel: "",
		refSize: "",
		candLabel: "",
		candSize: "",
	});
	const [metrics, setMetrics] = React.useState<{ ssim: number | null; diffPct: number | null; layoutDriftPx: number | null }>({
		ssim: null,
		diffPct: null,
		layoutDriftPx: null,
	});
	const [motionTick, setMotionTick] = React.useState(0);

	const stageRef = React.useRef<HTMLDivElement | null>(null);
	const refCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
	const candCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
	const diffCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
	const curveCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
	const puckRef = React.useRef<HTMLDivElement | null>(null);
	const trackRef = React.useRef<HTMLDivElement | null>(null);
	const inputRefEl = React.useRef<HTMLInputElement | null>(null);
	const inputCandEl = React.useRef<HTMLInputElement | null>(null);
	const inputPairEl = React.useRef<HTMLInputElement | null>(null);
	const draggingRef = React.useRef(false);

	const refresh = React.useCallback(async () => {
		if (!extensionCall) return;
		try {
			const res = (await extensionCall("status")) as {
				doctor?: {
					core?: {
						rea?: { ready?: boolean; reaReady?: boolean; mode?: string; source?: string };
						craftAnything?: { ready?: boolean; version?: string; source?: string };
					};
					optionalBackends?: Array<{ name?: string; installed?: boolean; version?: string }>;
				};
				workspace?: { mode?: string; targets?: TargetInfo[] };
				bootstrap?: { analysisMode?: string };
			};
			const rea = res.doctor?.core?.rea;
			const craft = res.doctor?.core?.craftAnything;
			const ready = Boolean(craft?.ready);
			setCraftReady(ready);
			const optionals = Array.isArray(res.doctor?.optionalBackends) ? res.doctor.optionalBackends : [];
			setEngineTiles([
				{
					name: "REA",
					ok: Boolean(rea?.ready ?? rea?.reaReady ?? true),
					opt: false,
					meta: String(rea?.mode ?? rea?.source ?? "npx rea-agents"),
				},
				{
					name: "Craft CLI",
					ok: ready,
					opt: false,
					meta: String(craft?.version ?? craft?.source ?? (ready ? "ready" : "未安装")),
				},
				...["ghidra", "rizin", "frida", "adb"].map((k) => {
					const hit = optionals.find((b) => String(b.name).toLowerCase() === k);
					return {
						name: k.charAt(0).toUpperCase() + k.slice(1),
						ok: Boolean(hit?.installed),
						opt: true,
						meta: hit?.installed ? String(hit.version ?? "ready") : "按需安装",
					};
				}),
			]);
			const list = Array.isArray(res.workspace?.targets) ? res.workspace.targets : [];
			setTargets(list);
			setSelectedSlug((cur) => {
				if (list.length === 0) return "";
				return list.some((t) => t.slug === cur) ? cur : list[0]!.slug;
			});
			const m = res.workspace?.mode ?? res.bootstrap?.analysisMode;
			if (m === "deep" || m === "clean-room") setMode(m);
		} catch (err) {
			setNotice(err instanceof Error ? err.message : String(err));
		}
	}, [extensionCall]);

	const openArtifact = React.useCallback(async (overridePath?: string) => {
		const trimmed = (overridePath ?? artifactPath).trim();
		if (!extensionCall || !trimmed) {
			setNotice("请输入 .recraft.json 或 .cany 文件/目录路径。");
			return;
		}
		if (overridePath !== undefined) setArtifactPath(trimmed);
		setArtifactBusy(true);
		try {
			const res = (await extensionCall("readArtifact", { path: trimmed })) as ArtifactPreview;
			setArtifactPreview(res);
			setNotice(`已读取 ${res.name ?? trimmed}`);
		} catch (err) {
			setArtifactPreview(null);
			setNotice(err instanceof Error ? err.message : String(err));
		} finally {
			setArtifactBusy(false);
		}
	}, [extensionCall, artifactPath]);

	React.useEffect(() => {
		const target = panelTab?.target?.trim();
		if (!target || !extensionCall) return;
		setTab("ledger");
		void openArtifact(target);
	}, [extensionCall, panelTab?.target]);

	React.useEffect(() => {
		void refresh();
	}, [refresh]);

	const active = React.useMemo(
		() => targets.find((t) => t.slug === selectedSlug) ?? targets[0] ?? null,
		[targets, selectedSlug],
	);

	const extractedTokens = React.useMemo(() => extractDesignTokens(active?.tokens), [active?.tokens]);

	const runDiff = React.useCallback(
		(nextSource: "workspace-capture" | "local-adhoc" | "calibration-demo") => {
			const rc = refCanvasRef.current;
			const cc = candCanvasRef.current;
			const dc = diffCanvasRef.current;
			if (!rc || !cc || !dc || !rc.width || !rc.height || !cc.width || !cc.height) return;
			const rCtx = rc.getContext("2d");
			const cCtx = cc.getContext("2d");
			const dCtx = dc.getContext("2d");
			if (!rCtx || !cCtx || !dCtx) return;

			const cmp = computeCanvasComparison(
				rCtx.getImageData(0, 0, rc.width, rc.height),
				cCtx.getImageData(0, 0, cc.width, cc.height),
				{ threshold: 12, themeKind: detectHostTheme() },
			);
			dc.width = cmp.width;
			dc.height = cmp.height;
			const out = dCtx.createImageData(cmp.width, cmp.height);
			out.data.set(cmp.diffPixels);
			dCtx.putImageData(out, 0, 0);

			const ledgerM =
				nextSource === "workspace-capture"
					? extractViewportMetricsFromLedger(active, vp)
					: { layoutDriftPx: null, ssim: null, diffPct: null };
			setMetrics({
				ssim: cmp.ssim,
				diffPct: cmp.diffPct,
				layoutDriftPx: nextSource === "workspace-capture" ? ledgerM.layoutDriftPx : null,
			});
		},
		[active, vp],
	);

	React.useEffect(() => {
		if (tab !== "visual") return;
		const rc = refCanvasRef.current;
		const cc = candCanvasRef.current;
		if (!rc || !cc) return;
		let alive = true;

		const paint = async () => {
			const cap = active?.captures?.[vp] ?? {};
			if (localRef && localCand) {
				const rOk = await loadImageOnCanvas(rc, localRef.dataUrl);
				const cOk = await loadImageOnCanvas(cc, localCand.dataUrl);
				if (!alive) return;
				if (rOk.ok && cOk.ok) {
					setSourceState("local-adhoc");
					setLegend({ refLabel: localRef.name, refSize: `${rOk.w}×${rOk.h}`, candLabel: localCand.name, candSize: `${cOk.w}×${cOk.h}` });
					runDiff("local-adhoc");
					return;
				}
			}

			if (cap.reference?.dataUrl && cap.candidate?.dataUrl) {
				const rOk = await loadImageOnCanvas(rc, cap.reference.dataUrl);
				const cOk = await loadImageOnCanvas(cc, cap.candidate.dataUrl);
				if (!alive) return;
				if (rOk.ok && cOk.ok) {
					setSourceState("workspace-capture");
					setLegend({
						refLabel: cap.reference.file ?? "reference.png",
						refSize: `${rOk.w}×${rOk.h}`,
						candLabel: cap.candidate.file ?? "rebuilt.png",
						candSize: `${cOk.w}×${cOk.h}`,
					});
					runDiff("workspace-capture");
					return;
				}
			}

			if (demoEnabled) {
				const themeKind = detectHostTheme();
				drawCalibrationFrame(rc, { viewport: vp, isCandidate: false, themeKind });
				drawCalibrationFrame(cc, { viewport: vp, isCandidate: true, themeKind });
				if (!alive) return;
				setSourceState("calibration-demo");
				setLegend({
					refLabel: "calibration-ref",
					refSize: `${rc.width}×${rc.height}`,
					candLabel: "calibration-rebuilt",
					candSize: `${cc.width}×${cc.height}`,
				});
				runDiff("calibration-demo");
				return;
			}

			if (!alive) return;
			setSourceState("empty");
			setMetrics({ ssim: null, diffPct: null, layoutDriftPx: null });
			setLegend({
				refLabel: localRef?.name ?? "",
				refSize: localRef ? `${localRef.w}×${localRef.h}` : "",
				candLabel: localCand?.name ?? "",
				candSize: localCand ? `${localCand.w}×${localCand.h}` : "",
			});
		};
		void paint();
		return () => {
			alive = false;
		};
	}, [tab, vp, active, localRef, localCand, demoEnabled, runDiff]);

	React.useEffect(() => {
		if (tab !== "tokens") return;
		const cv = curveCanvasRef.current;
		if (!cv) return;
		const isLight = detectHostTheme() === "light";
		renderMotionCurveCanvas(cv, extractedTokens.motionSpec, {
			bg: isLight ? "#f1f5f9" : "#1a1a1f",
			grid: isLight ? "rgba(15,23,42,0.16)" : "rgba(255,255,255,0.14)",
			curve: isLight ? "#b45309" : "#d9a441",
			accent: isLight ? "#0284c7" : "#5ad8e6",
			text: isLight ? "#475569" : "#a1a1aa",
		});

		let raf = 0;
		const start = performance.now();
		const tick = (now: number) => {
			const puck = puckRef.current;
			const track = trackRef.current;
			if (puck && track) {
				const cycle = ((now - start) % 1800) / 1800;
				const u = cycle < 0.65 ? cycle / 0.65 : 1;
				const e = evaluateMotionAt(u, extractedTokens.motionSpec);
				const maxX = Math.max(0, track.clientWidth - 38);
				puck.style.transform = `translateX(${(8 + e * maxX).toFixed(1)}px)`;
			}
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	}, [tab, extractedTokens.motionSpec, motionTick]);

	const assignLocalSlot = async (slot: "ref" | "cand", file: File | undefined) => {
		if (!file) return;
		const loaded = await readImageFile(file);
		if (!loaded) {
			setNotice("仅支持 PNG / JPG / WebP 图片文件");
			return;
		}
		if (slot === "ref") setLocalRef(loaded);
		else setLocalCand(loaded);
		setDemoEnabled(false);
		setNotice(`已载入${slot === "ref" ? "原版" : "复现"}图：${loaded.name}`);
	};

	const assignPair = async (files: FileList | null) => {
		if (!files) return;
		const imgs = Array.from(files).filter((f) => f.type.startsWith("image/"));
		if (imgs.length === 0) {
			setNotice("请选择 PNG / JPG / WebP 图片");
			return;
		}
		if (imgs.length === 1) {
			await assignLocalSlot(!localRef ? "ref" : "cand", imgs[0]);
			return;
		}
		const [r, c] = await Promise.all([readImageFile(imgs[0]!), readImageFile(imgs[1]!)]);
		if (r && c) {
			setLocalRef(r);
			setLocalCand(c);
			setDemoEnabled(false);
			setNotice(`已载入双图：${r.name} vs ${c.name}`);
		}
	};

	const updateSplitFromClientX = (clientX: number) => {
		const el = stageRef.current;
		if (!el) return;
		const rect = el.getBoundingClientRect();
		if (!rect.width) return;
		setSplitPct(Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)));
	};

	const runBootstrap = async () => {
		if (!extensionCall) return;
		setBusy(true);
		setNotice("正在下载并校验 craft-anything-cli 预编译包…");
		try {
			const res = (await extensionCall("bootstrap", { mode: "auto" })) as { ok?: boolean };
			setNotice(res.ok ? "自举完成，环境已就绪。" : "自举未完成，请运行 /re-doctor 查看详情。");
			await refresh();
		} catch (err) {
			setNotice(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const toggleMode = async () => {
		const next = mode === "deep" ? "clean-room" : "deep";
		setMode(next);
		if (extensionCall) await extensionCall("setMode", { mode: next }).catch(() => undefined);
	};

	const sendRefinement = () => {
		if (sourceState === "calibration-demo") {
			setNotice("校准示例数据禁止发送给 Agent，请导入实拍图");
			return;
		}
		if (sourceState === "empty") {
			setNotice("暂无实拍对比数据");
			return;
		}
		const prompt = buildRefinementPrompt({
			slug: active?.slug ?? "current",
			viewport: vp,
			diffMode,
			metrics,
			openDefects: active?.ledger?.defects ?? [],
		});
		try {
			window.dispatchEvent(new CustomEvent("musepi-gui-insert-text", { detail: { text: prompt } }));
		} catch {
			// Fallback to clipboard below.
		}
		void navigator.clipboard?.writeText(prompt).catch(() => undefined);
		setNotice("已填入精修指令至会话输入框（并已复制剪贴板）。");
	};

	const stages = active?.stages ?? { study: "pending", spec: "pending", build: "pending", verify: "pending" };
	const stageList = [
		{ key: "study", idx: "01", label: "Study" },
		{ key: "spec", idx: "02", label: "Spec" },
		{ key: "build", idx: "03", label: "Build" },
		{ key: "verify", idx: "04", label: "Verify" },
	];
	const sourceLabel =
		sourceState === "workspace-capture"
			? "实拍截图"
			: sourceState === "local-adhoc"
				? "本地双图"
				: sourceState === "calibration-demo"
					? "DEMO 示例"
					: "待导入";
	const dimMismatch = Boolean(legend.refSize && legend.candSize && legend.refSize !== legend.candSize);

	const renderEngineMatrix = () => {
		if (engineTiles.length === 0) return null;
		return (
			<div className="rc-card" style={{ display: "grid", gap: 6 }}>
				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
					<span style={{ fontWeight: 600 }}>引擎环境矩阵</span>
					<span className={craftReady ? "rc-badge rc-badge-ok" : "rc-badge rc-badge-warn"}>
						{craftReady ? "CORE READY" : "NEEDS BOOTSTRAP"}
					</span>
				</div>
				<div className="rc-engine-grid">
					{engineTiles.map((e) => {
						const cls = e.ok ? "rc-badge rc-badge-ok" : e.opt ? "rc-badge rc-badge-cyan" : "rc-badge rc-badge-err";
						const label = e.ok ? "READY" : e.opt ? "OPT" : "MISSING";
						return (
							<div key={e.name} className="rc-tool-tile">
								<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
									<span style={{ fontWeight: 600, fontSize: 11 }}>{e.name}</span>
									<span className={cls}>{label}</span>
								</div>
								<div className="rc-mono rc-muted" title={e.meta} style={{ fontSize: 10, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
									{e.meta}
								</div>
							</div>
						);
					})}
				</div>
				{!craftReady ? (
					<div className="rc-muted" style={{ fontSize: 11 }}>
						缺失 Craft Anything CLI：免装 Rust，点击右上角「一键自举」自动校验 SHA-256。
					</div>
				) : null}
			</div>
		);
	};

	return (
		<div className="rc-panel">
			<div className="rc-header">
				<div className="rc-title-row">
					<span className="rc-accent-dot" />
					<span className="rc-title">逆向复现工作台</span>
					<span className={craftReady ? "rc-badge rc-badge-ok" : "rc-badge rc-badge-warn"}>
						{craftReady ? "READY" : "待自举"}
					</span>
				</div>
				<div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
					<select
						className="rc-select"
						aria-label="选择目标"
						value={selectedSlug}
						disabled={targets.length === 0}
						onChange={(e) => setSelectedSlug((e.target as HTMLSelectElement).value)}
					>
						{targets.length === 0 ? (
							<option value="">无活跃目标</option>
						) : (
							targets.map((t) => (
								<option key={t.slug} value={t.slug}>
									{t.slug}
								</option>
							))
						)}
					</select>
					<button type="button" className="rc-btn" onClick={() => void toggleMode()}>
						{mode === "deep" ? "Deep" : "Clean"}
					</button>
					{!craftReady ? (
						<button type="button" className="rc-btn rc-btn-primary" disabled={busy} onClick={() => void runBootstrap()}>
							{busy ? "安装中…" : "一键自举"}
						</button>
					) : (
						<button type="button" className="rc-btn" onClick={() => void refresh()}>
							刷新
						</button>
					)}
				</div>
			</div>

			<div className="rc-tabs" role="tablist">
				<button type="button" className={tab === "visual" ? "rc-tab is-active" : "rc-tab"} onClick={() => setTab("visual")}>
					视觉对比
				</button>
				<button type="button" className={tab === "tokens" ? "rc-tab is-active" : "rc-tab"} onClick={() => setTab("tokens")}>
					规格 Token
				</button>
				<button type="button" className={tab === "ledger" ? "rc-tab is-active" : "rc-tab"} onClick={() => setTab("ledger")}>
					证据账本
				</button>
			</div>

			<div className="rc-body">
				{notice ? <div className="rc-card rc-notice">{notice}</div> : null}
				{!craftReady ? renderEngineMatrix() : null}

				{tab === "visual" ? (
					<div className="rc-card" style={{ display: "grid", gap: 8 }}>
						<div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
							<div className="rc-seg">
								{(["desktop", "tablet", "mobile"] as const).map((v) => (
									<button key={v} type="button" className={vp === v ? "is-active" : ""} onClick={() => setVp(v)}>
										{v === "desktop" ? "1440" : v === "tablet" ? "1024" : "390"}
									</button>
								))}
							</div>
							<div className="rc-seg">
								{(["split", "onion", "pixel"] as const).map((d) => (
									<button key={d} type="button" className={diffMode === d ? "is-active" : ""} onClick={() => setDiffMode(d)}>
										{d === "split" ? "卷帘" : d === "onion" ? "洋葱皮" : "像素"}
									</button>
								))}
							</div>
							<button
								type="button"
								className="rc-btn rc-btn-primary"
								disabled={sourceState === "calibration-demo" || sourceState === "empty"}
								onClick={sendRefinement}
							>
								发送未对齐项给 Agent
							</button>
						</div>

						{sourceState === "calibration-demo" ? (
							<div className="rc-demo-banner">
								<span>DEMO · 校准示例（非实拍结果）</span>
								<button type="button" className="rc-btn rc-btn-xs" onClick={() => setDemoEnabled(false)}>
									退出示例
								</button>
							</div>
						) : null}

						<div className="rc-metrics">
							<div className="rc-metric">
								<div className="rc-metric-k">SSIM 相似度</div>
								<div className={metrics.ssim === null ? "rc-metric-v rc-mono is-muted" : "rc-metric-v rc-mono"}>
									{metrics.ssim === null ? "—" : metrics.ssim.toFixed(3)}
								</div>
							</div>
							<div className="rc-metric">
								<div className="rc-metric-k">布局最大漂移</div>
								<div className={sourceState === "local-adhoc" || metrics.layoutDriftPx === null ? "rc-metric-v rc-mono is-muted" : "rc-metric-v rc-mono"}>
									{sourceState === "local-adhoc" ? "N/A (仅截图)" : metrics.layoutDriftPx === null ? "—" : `${metrics.layoutDriftPx} px`}
								</div>
							</div>
							<div className="rc-metric">
								<div className="rc-metric-k">像素差异率</div>
								<div className={metrics.diffPct === null ? "rc-metric-v rc-mono is-muted" : "rc-metric-v rc-mono"}>
									{metrics.diffPct === null ? "—" : `${metrics.diffPct.toFixed(2)}%`}
								</div>
							</div>
							<div className="rc-metric">
								<div className="rc-metric-k">数据源</div>
								<div className={sourceState === "empty" ? "rc-metric-v is-muted" : "rc-metric-v"} style={{ fontSize: 11.5 }}>
									{sourceLabel}
								</div>
							</div>
						</div>

						<div className="rc-legend-bar">
							<button type="button" className="rc-legend-btn" onClick={() => inputRefEl.current?.click()}>
								<strong>Reference 原版</strong>
								<span className="rc-legend-sub rc-mono">
									{legend.refLabel ? (legend.refSize ? `${legend.refLabel} · ${legend.refSize}` : legend.refLabel) : "未加载"}
								</span>
							</button>
							<div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", justifyContent: "center" }}>
								<span className="rc-badge rc-badge-cyan">
									{sourceState === "empty" ? "待导入" : diffMode === "split" ? `${Math.round(splitPct)}%` : diffMode === "onion" ? `${onion}%` : "Diff"}
								</span>
								{dimMismatch ? <span className="rc-badge rc-badge-warn">尺寸不一致</span> : null}
								<button type="button" className="rc-btn rc-btn-xs" onClick={() => inputPairEl.current?.click()}>
									导入双图
								</button>
								{sourceState === "local-adhoc" ? (
									<button
										type="button"
										className="rc-btn rc-btn-xs"
										onClick={() => {
											setLocalRef(null);
											setLocalCand(null);
										}}
									>
										清除
									</button>
								) : null}
							</div>
							<button type="button" className="rc-legend-btn is-right" onClick={() => inputCandEl.current?.click()}>
								<strong>Rebuilt 复现</strong>
								<span className="rc-legend-sub rc-mono">
									{legend.candLabel ? (legend.candSize ? `${legend.candLabel} · ${legend.candSize}` : legend.candLabel) : "未加载"}
								</span>
							</button>
						</div>

						<div
							ref={stageRef}
							className={`rc-stage${vp === "tablet" ? " vp-tablet" : vp === "mobile" ? " vp-mobile" : ""}${dragOver ? " is-drag-over" : ""}`}
							onDragOver={(e) => {
								e.preventDefault();
								setDragOver(true);
							}}
							onDragLeave={() => setDragOver(false)}
							onDrop={(e) => {
								e.preventDefault();
								setDragOver(false);
								void assignPair(e.dataTransfer?.files ?? null);
							}}
							onPointerDown={(e) => {
								if (diffMode !== "split" || sourceState === "empty") return;
								if ((e.target as HTMLElement).closest("button")) return;
								draggingRef.current = true;
								try {
									(e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
								} catch {
									// Ignore pointer capture issues in synthetic tests.
								}
								updateSplitFromClientX(e.clientX);
							}}
							onPointerMove={(e) => {
								if (draggingRef.current) updateSplitFromClientX(e.clientX);
							}}
							onPointerUp={(e) => {
								if (!draggingRef.current) return;
								draggingRef.current = false;
								try {
									(e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
								} catch {
									// Ignore.
								}
							}}
							onPointerCancel={() => {
								draggingRef.current = false;
							}}
							onDoubleClick={() => {
								if (diffMode === "split" && sourceState !== "empty") setSplitPct(50);
							}}
						>
							<canvas ref={refCanvasRef} className="rc-stage-layer" style={{ display: sourceState === "empty" ? "none" : "block" }} />
							<canvas
								ref={candCanvasRef}
								className="rc-stage-layer"
								style={{
									display: sourceState === "empty" || diffMode === "pixel" ? "none" : "block",
									opacity: diffMode === "onion" ? onion / 100 : 1,
									clipPath: diffMode === "split" ? `inset(0 0 0 ${splitPct}%)` : "none",
								}}
							/>
							<canvas ref={diffCanvasRef} className="rc-stage-layer" style={{ display: sourceState !== "empty" && diffMode === "pixel" ? "block" : "none" }} />

							{sourceState !== "empty" && diffMode === "split" ? (
								<div
									className="rc-split-line"
									style={{ left: `${splitPct}%` }}
									role="slider"
									tabIndex={0}
									aria-valuemin={0}
									aria-valuemax={100}
									aria-valuenow={Math.round(splitPct)}
									aria-label="对比分割线位置"
									onKeyDown={(e) => {
										const step = e.shiftKey ? 5 : 1;
										if (e.key === "ArrowLeft") {
											e.preventDefault();
											setSplitPct((v) => Math.max(0, v - step));
										} else if (e.key === "ArrowRight") {
											e.preventDefault();
											setSplitPct((v) => Math.min(100, v + step));
										} else if (e.key === "Home") {
											e.preventDefault();
											setSplitPct(0);
										} else if (e.key === "End") {
											e.preventDefault();
											setSplitPct(100);
										}
									}}
								>
									<div className="rc-split-knob">⇆</div>
								</div>
							) : null}

							{sourceState === "empty" ? (
								<div className="rc-empty-stage">
									<div style={{ fontWeight: 600, fontSize: 12.5 }}>暂无实拍对比图</div>
									<div className="rc-muted" style={{ fontSize: 11 }}>
										拖入 2 张 PNG/JPG/WebP 截图，或点击选择槽位
									</div>
									<div className="rc-drop-grid">
										<button type="button" className="rc-drop-slot" onClick={() => inputRefEl.current?.click()}>
											<strong>原版 Reference</strong>
											<span className="rc-mono rc-muted">{localRef ? localRef.name : "点击选择"}</span>
										</button>
										<button type="button" className="rc-drop-slot" onClick={() => inputCandEl.current?.click()}>
											<strong>复现 Rebuilt</strong>
											<span className="rc-mono rc-muted">{localCand ? localCand.name : "点击选择"}</span>
										</button>
									</div>
									<button type="button" className="rc-btn rc-btn-xs" onClick={() => setDemoEnabled(true)}>
										加载校准示例体验交互 (DEMO)
									</button>
								</div>
							) : null}
						</div>

						<input ref={inputRefEl} type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }} onChange={(e) => { void assignLocalSlot("ref", e.target.files?.[0]); e.target.value = ""; }} />
						<input ref={inputCandEl} type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }} onChange={(e) => { void assignLocalSlot("cand", e.target.files?.[0]); e.target.value = ""; }} />
						<input ref={inputPairEl} type="file" accept="image/png,image/jpeg,image/webp" multiple style={{ display: "none" }} onChange={(e) => { void assignPair(e.target.files); e.target.value = ""; }} />

						{diffMode === "onion" && sourceState !== "empty" ? (
							<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
								<span className="rc-mono rc-muted" style={{ fontSize: 11 }}>透明度 {onion}%</span>
								<input type="range" min={0} max={100} value={onion} onChange={(e) => setOnion(Number((e.target as HTMLInputElement).value))} style={{ flex: 1 }} />
							</div>
						) : null}
					</div>
				) : null}

				{tab === "tokens" ? (
					<>
						<div className="rc-card" style={{ display: "grid", gap: 8 }}>
							<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
								<span style={{ fontWeight: 600 }}>设计色板 Tokens</span>
								<span className="rc-mono rc-muted" style={{ fontSize: 10.5 }}>点击复制色值</span>
							</div>
							<div className="rc-swatches">
								{extractedTokens.swatches.map((s) => {
									const safe = sanitizeCssColor(s.value);
									if (!safe) return null;
									return (
										<button
											key={s.name}
											type="button"
											className="rc-swatch"
											onClick={() => {
												void navigator.clipboard?.writeText(safe).catch(() => undefined);
												setNotice(`已复制 ${s.name}: ${safe}`);
											}}
										>
											<div className="rc-swatch-bar" style={{ backgroundColor: safe }} />
											<div className="rc-swatch-meta">
												<div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name}</div>
												<div className="rc-mono rc-muted">{safe}</div>
											</div>
										</button>
									);
								})}
							</div>
						</div>

						<div className="rc-card" style={{ display: "grid", gap: 6 }}>
							<span style={{ fontWeight: 600 }}>字体阶梯与材质参数</span>
							<div>
								{extractedTokens.typographyScale.map((t) => (
									<div key={t.name} className="rc-type-row">
										<span style={{ fontSize: t.size, fontWeight: t.weight, fontFamily: t.font === "JetBrains Mono" ? "var(--font-mono)" : "var(--font-ui)" }}>
											{t.name} · Aa 0x7FF4
										</span>
										<span className="rc-mono rc-muted" style={{ fontSize: 10 }}>
											{t.size} / w{t.weight}
										</span>
									</div>
								))}
							</div>
							<div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
								{extractedTokens.materialPills.map((m) => (
									<span key={m.name} className="rc-badge rc-badge-cyan">
										{m.name}: {m.value}
									</span>
								))}
							</div>
						</div>

						<div className="rc-card" style={{ display: "grid", gap: 8 }}>
							<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
								<span style={{ fontWeight: 600 }}>动效曲线实时预览</span>
								<span className="rc-mono rc-muted" style={{ fontSize: 10 }}>
									{extractedTokens.motionSpec.mode === "spring" ? "spring" : extractedTokens.motionSpec.easingEmphasized}
								</span>
							</div>
							<div className="rc-motion-grid">
								<canvas ref={curveCanvasRef} width={136} height={96} className="rc-curve-canvas" />
								<div style={{ display: "grid", gap: 6 }}>
									<div ref={trackRef} className="rc-motion-track">
										<div ref={puckRef} className="rc-motion-puck" />
									</div>
									<div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
										<button type="button" className="rc-btn rc-btn-xs" onClick={() => setMotionTick((n) => n + 1)}>
											重播曲线
										</button>
										<span className="rc-mono rc-muted" style={{ fontSize: 10 }}>
											k={extractedTokens.motionSpec.spring.stiffness} d={extractedTokens.motionSpec.spring.damping}
										</span>
									</div>
								</div>
							</div>
						</div>
					</>
				) : null}

				{tab === "ledger" ? (
					<>
						<div className="rc-stepper">
							{stageList.map((st) => {
								const status = stages[st.key] ?? "pending";
								return (
									<div
										key={st.key}
										className={status === "done" ? "rc-step is-done" : status === "active" ? "rc-step is-active" : "rc-step"}
									>
										<div className="rc-mono rc-muted" style={{ fontSize: 10 }}>{st.idx}</div>
										<div style={{ fontWeight: 600, fontSize: 12 }}>{st.label}</div>
									</div>
								);
							})}
						</div>
						<div className="rc-card">
							<div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
								<span style={{ fontWeight: 600 }}>三轨验收状态</span>
								<span className="rc-badge rc-badge-cyan">{active?.ledger?.verdict ?? "PENDING"}</span>
							</div>
							{active?.ledger?.tracks
								? Object.values(active.ledger.tracks).map((tr) => (
										<div key={tr.label} className="rc-type-row">
											<span>{tr.label}</span>
											<span className={tr.status === "pass" ? "rc-badge rc-badge-ok" : tr.status === "fail" ? "rc-badge rc-badge-err" : "rc-badge rc-badge-warn"}>
												{tr.status.toUpperCase()}
											</span>
										</div>
									))
								: (
										<div className="rc-mono rc-muted" style={{ fontSize: 11 }}>
											尚未生成 verification-ledger.md，完成 craft-verify 后自动展示三轨详情。
										</div>
									)}
						</div>
						{(active?.evidenceRows ?? []).length > 0 ? (
							<div className="rc-card">
								<div style={{ fontWeight: 600, marginBottom: 6 }}>逆向证据锚点</div>
								{(active?.evidenceRows ?? []).slice(0, 12).map((row) => (
									<div key={row.id} style={{ padding: "5px 0", borderBottom: "1px solid var(--color-border, var(--border))", fontSize: 11.5 }}>
										<div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
											<span className="rc-mono">{row.id}</span>
											<span className="rc-badge rc-badge-ok">{row.type}</span>
										</div>
										<div style={{ marginTop: 2 }}>{row.claim}</div>
										<div className="rc-mono rc-muted" style={{ fontSize: 10 }}>{row.anchor}</div>
									</div>
								))}
							</div>
						) : null}

						{craftReady ? renderEngineMatrix() : null}

						<div className="rc-card" style={{ display: "grid", gap: 6 }}>
							<div style={{ fontWeight: 600 }}>Artifact 查看器（.recraft.json / .cany）</div>
							<div className="rc-artifact-row">
								<input
									type="text"
									className="rc-input rc-mono"
									aria-label="Artifact 文件路径"
									placeholder=".agents/re-craft/<slug>/tokens.json 或 *.cany"
									value={artifactPath}
									onChange={(e) => setArtifactPath((e.target as HTMLInputElement).value)}
									onKeyDown={(e) => {
										if (e.key === "Enter") void openArtifact();
									}}
								/>
								<button type="button" className="rc-btn" disabled={artifactBusy} onClick={() => void openArtifact()}>
									{artifactBusy ? "读取中…" : "打开"}
								</button>
							</div>
							{artifactPreview ? (
								<div style={{ display: "grid", gap: 4 }}>
									<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
										<span className="rc-mono" style={{ fontSize: 11 }}>{artifactPreview.name ?? artifactPreview.path}</span>
										<span className="rc-badge rc-badge-cyan">{artifactPreview.kind ?? "artifact"}</span>
									</div>
									{Array.isArray(artifactPreview.entries) ? (
										<div className="rc-mono rc-muted" style={{ fontSize: 10.5 }}>
											目录条目：{artifactPreview.entries.slice(0, 12).join(", ")}
											{artifactPreview.entries.length > 12 ? ` …(+${artifactPreview.entries.length - 12})` : ""}
										</div>
									) : null}
									<pre className="rc-artifact-pre rc-mono">
										{artifactPreview.data !== undefined
											? JSON.stringify(artifactPreview.data, null, 2)
											: artifactPreview.preview ?? (artifactPreview.target ? JSON.stringify({ slug: artifactPreview.target.slug, stages: artifactPreview.target.stages, verdict: artifactPreview.target.ledger?.verdict }, null, 2) : "无可预览内容")}
									</pre>
								</div>
							) : null}
						</div>
					</>
				) : null}
			</div>
		</div>
	);
}

export default ReCraftPanel;
