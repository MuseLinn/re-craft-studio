import type { ReactNode } from "react";
import "./re-craft.css";

declare const React: {
	createElement: (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]) => ReactNode;
	useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => void;
	useState: <T>(initial: T) => [T, (value: T | ((cur: T) => T)) => void];
};

interface CaptureSlot {
	dataUrl?: string;
	name?: string;
}

interface TargetInfo {
	slug: string;
	stages: Record<string, string>;
	tokens?: Record<string, unknown> | null;
	evidenceRows?: Array<{ id: string; claim: string; type: string; anchor: string; confidence: string }>;
	ledger?: {
		verdict?: string;
		tracks?: Record<string, { label: string; status: string; items: Array<{ name: string; metric: string; status: string }> }>;
	};
	captures?: Record<string, { reference?: CaptureSlot; candidate?: CaptureSlot; diff?: CaptureSlot }>;
}

interface PanelProps {
	extensionCall?: (method: string, params?: unknown) => Promise<unknown>;
	sessionId?: string | null;
	cwd?: string;
}

const DEFAULT_SWATCHES = [
	{ name: "bg.canvas", value: "#0B0F17" },
	{ name: "bg.surface", value: "#111827" },
	{ name: "accent.cobalt", value: "#3B82F6" },
	{ name: "accent.cyan", value: "#38BDF8" },
	{ name: "text.primary", value: "#E6EDF7" },
	{ name: "semantic.ok", value: "#22C55E" },
];

function flattenSwatches(obj: unknown, prefix = "", out: Array<{ name: string; value: string }> = []): Array<{ name: string; value: string }> {
	if (!obj || typeof obj !== "object") return out;
	for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
		const name = prefix ? `${prefix}.${k}` : k;
		if (typeof v === "string" && /^#|^rgb|^hsl|^oklch/i.test(v.trim())) out.push({ name, value: v.trim() });
		else if (v && typeof v === "object") flattenSwatches(v, name, out);
	}
	return out;
}

export function ReCraftPanel({ extensionCall }: PanelProps): ReactNode {
	const [tab, setTab] = React.useState<"visual" | "tokens" | "ledger">("visual");
	const [vp, setVp] = React.useState<"desktop" | "tablet" | "mobile">("desktop");
	const [diffMode, setDiffMode] = React.useState<"split" | "onion" | "pixel">("split");
	const [splitPct, setSplitPct] = React.useState(50);
	const [onion, setOnion] = React.useState(50);
	const [mode, setMode] = React.useState<"clean-room" | "deep">("clean-room");
	const [targets, setTargets] = React.useState<TargetInfo[]>([]);
	const [selectedSlug, setSelectedSlug] = React.useState("");
	const [craftReady, setCraftReady] = React.useState(false);
	const [busy, setBusy] = React.useState(false);
	const [notice, setNotice] = React.useState("");

	const refresh = async () => {
		if (!extensionCall) return;
		try {
			const res = (await extensionCall("status")) as {
				doctor?: { core?: { craftAnything?: { ready?: boolean } } };
				workspace?: { mode?: string; targets?: TargetInfo[] };
				bootstrap?: { analysisMode?: string };
			};
			setCraftReady(Boolean(res.doctor?.core?.craftAnything?.ready));
			const list = Array.isArray(res.workspace?.targets) ? res.workspace.targets : [];
			setTargets(list);
			if (list.length > 0 && !list.some((t) => t.slug === selectedSlug)) {
				setSelectedSlug(list[0]!.slug);
			}
			const m = res.workspace?.mode ?? res.bootstrap?.analysisMode;
			if (m === "deep" || m === "clean-room") setMode(m);
		} catch (err) {
			setNotice(err instanceof Error ? err.message : String(err));
		}
	};

	React.useEffect(() => {
		void refresh();
	}, [extensionCall]);

	const active = targets.find((t) => t.slug === selectedSlug) ?? targets[0] ?? null;
	const cap = active?.captures?.[vp] ?? {};
	const swatches = active?.tokens
		? flattenSwatches((active.tokens as { color?: unknown }).color ?? active.tokens)
		: DEFAULT_SWATCHES;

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
		if (extensionCall) {
			await extensionCall("setMode", { mode: next }).catch(() => undefined);
		}
	};

	const stages = active?.stages ?? { study: "pending", spec: "pending", build: "pending", verify: "pending" };
	const stageList = [
		{ key: "study", idx: "01", label: "Study" },
		{ key: "spec", idx: "02", label: "Spec" },
		{ key: "build", idx: "03", label: "Build" },
		{ key: "verify", idx: "04", label: "Verify" },
	];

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
				<div style={{ display: "flex", gap: 6 }}>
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
				{notice ? (
					<div className="rc-card" style={{ borderColor: "rgba(56,189,248,0.4)", fontSize: 11.5, color: "#bae6fd" }}>
						{notice}
					</div>
				) : null}

				{tab === "visual" ? (
					<div className="rc-card" style={{ display: "grid", gap: 10 }}>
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
						</div>

						<div className="rc-stage">
							{cap.reference?.dataUrl && cap.candidate?.dataUrl ? (
								<>
									<img src={cap.reference.dataUrl} alt="reference" className="rc-stage-layer" />
									{diffMode === "pixel" && cap.diff?.dataUrl ? (
										<img src={cap.diff.dataUrl} alt="diff" className="rc-stage-layer" />
									) : (
										<img
											src={cap.candidate.dataUrl}
											alt="candidate"
											className="rc-stage-layer"
											style={
												diffMode === "split"
													? { clipPath: `inset(0 0 0 ${splitPct}%)` }
													: { opacity: onion / 100 }
											}
										/>
									)}
									{diffMode === "split" ? (
										<div className="rc-split-line" style={{ left: `${splitPct}%` }}>
											<div className="rc-split-knob">⇆</div>
										</div>
									) : null}
								</>
							) : (
								<div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 18, textAlign: "center", color: "#8fa0ba" }}>
									<div>
										<div style={{ color: "#e6edf7", fontWeight: 600, marginBottom: 4 }}>尚未采集 {vp} 实拍对比图</div>
										<div className="rc-mono" style={{ fontSize: 10.5 }}>
											放置至 .agents/re-craft/&lt;slug&gt;/captures/ 后点击刷新即可实时卷帘/洋葱皮对比
										</div>
									</div>
								</div>
							)}
						</div>

						{diffMode === "split" ? (
							<input
								type="range"
								min={0}
								max={100}
								value={splitPct}
								onChange={(e) => setSplitPct(Number((e.target as HTMLInputElement).value))}
								style={{ width: "100%", accentColor: "#38bdf8" }}
							/>
						) : null}
						{diffMode === "onion" ? (
							<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
								<span className="rc-mono" style={{ fontSize: 11, color: "#8fa0ba" }}>透明度 {onion}%</span>
								<input
									type="range"
									min={0}
									max={100}
									value={onion}
									onChange={(e) => setOnion(Number((e.target as HTMLInputElement).value))}
									style={{ flex: 1, accentColor: "#38bdf8" }}
								/>
							</div>
						) : null}
					</div>
				) : null}

				{tab === "tokens" ? (
					<div className="rc-card" style={{ display: "grid", gap: 10 }}>
						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
							<span style={{ fontWeight: 600 }}>设计色板 Tokens</span>
							<span className="rc-mono" style={{ fontSize: 10.5, color: "#8fa0ba" }}>点击复制色值</span>
						</div>
						<div className="rc-swatches">
							{swatches.map((s) => (
								<button
									key={s.name}
									type="button"
									className="rc-swatch"
									onClick={() => {
										void navigator.clipboard?.writeText(s.value).catch(() => undefined);
										setNotice(`已复制 ${s.name}: ${s.value}`);
									}}
								>
									<div className="rc-swatch-bar" style={{ background: s.value }} />
									<div className="rc-swatch-meta">
										<div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name}</div>
										<div className="rc-mono" style={{ color: "#8fa0ba" }}>{s.value}</div>
									</div>
								</button>
							))}
						</div>
					</div>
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
										<div className="rc-mono" style={{ fontSize: 10, color: "#8fa0ba" }}>{st.idx}</div>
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
										<div key={tr.label} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: "1px solid rgba(148,163,184,0.1)" }}>
											<span>{tr.label}</span>
											<span className={tr.status === "pass" ? "rc-badge rc-badge-ok" : tr.status === "fail" ? "rc-badge rc-badge-err" : "rc-badge rc-badge-warn"}>
												{tr.status.toUpperCase()}
											</span>
										</div>
									))
								: (
										<div className="rc-mono" style={{ fontSize: 11, color: "#8fa0ba" }}>
											尚未生成 verification-ledger.md，完成 craft-verify 后自动展示三轨详情。
										</div>
									)}
						</div>
						{(active?.evidenceRows ?? []).length > 0 ? (
							<div className="rc-card">
								<div style={{ fontWeight: 600, marginBottom: 6 }}>逆向证据锚点</div>
								{(active?.evidenceRows ?? []).slice(0, 12).map((row) => (
									<div key={row.id} style={{ padding: "5px 0", borderBottom: "1px solid rgba(148,163,184,0.1)", fontSize: 11.5 }}>
										<div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
											<span className="rc-mono" style={{ color: "#38bdf8" }}>{row.id}</span>
											<span className="rc-badge rc-badge-ok">{row.type}</span>
										</div>
										<div style={{ marginTop: 2 }}>{row.claim}</div>
										<div className="rc-mono" style={{ fontSize: 10, color: "#8fa0ba" }}>{row.anchor}</div>
									</div>
								))}
							</div>
						) : null}
					</>
				) : null}
			</div>
		</div>
	);
}

export default ReCraftPanel;
