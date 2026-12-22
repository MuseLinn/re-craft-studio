import type { ReactNode } from "react";
import "./re-craft.css";

declare const React: {
	createElement: (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]) => ReactNode;
};

interface ToolResult {
	content: ReadonlyArray<{ type: string; text?: string }>;
	details?: unknown;
	isError?: boolean;
}

interface ToolRenderProps {
	args: Record<string, unknown>;
	result?: ToolResult;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
	return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

export function Summary({ args }: ToolRenderProps): ReactNode {
	const mode = typeof args.mode === "string" ? args.mode : "check";
	const engine = typeof args.optionalEngine === "string" ? ` · ${args.optionalEngine}` : "";
	return <span>{mode === "check" ? "逆向复现环境体检" : `逆向复现自举 (${mode}${engine})`}</span>;
}

export function Icon(): ReactNode {
	return (
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
			<polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" />
			<path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" strokeLinejoin="round" />
		</svg>
	);
}

function statusBadge(ok: boolean, opt = false): { cls: string; text: string } {
	if (ok) return { cls: "rc-badge rc-badge-ok", text: "READY" };
	if (opt) return { cls: "rc-badge rc-badge-cyan", text: "OPT" };
	return { cls: "rc-badge rc-badge-err", text: "MISSING" };
}

export function Body({ result }: ToolRenderProps): ReactNode {
	const details = asRecord(result?.details);
	const report = asRecord(details?.report) ?? asRecord(details?.result);
	const core = asRecord(report?.core);
	const rea = asRecord(core?.rea) ?? asRecord(report?.rea);
	const craft = asRecord(core?.craftAnything) ?? asRecord(report?.craftAnything);
	const optionals = Array.isArray(report?.optionalBackends) ? (report.optionalBackends as Array<Record<string, unknown>>) : [];

	if (!report) {
		const text = (result?.content ?? [])
			.filter((b) => b.type === "text" && typeof b.text === "string")
			.map((b) => b.text)
			.join("\n")
			.trim();
		return (
			<pre style={{ margin: 0, padding: "6px 10px 10px", fontSize: 11, whiteSpace: "pre-wrap", color: "#8fa0ba" }}>
				{text || "等待执行结果…"}
			</pre>
		);
	}

	const rows = [
		{ name: "REA", ok: Boolean(rea?.ready ?? rea?.reaReady), opt: false, meta: String(rea?.mode ?? rea?.source ?? "npx") },
		{ name: "Craft CLI", ok: Boolean(craft?.ready), opt: false, meta: String(craft?.version ?? (craft?.ready ? "ready" : "未安装")) },
		...optionals
			.filter((b) => ["ghidra", "rizin", "frida", "adb"].includes(String(b.name)))
			.map((b) => ({
				name: String(b.name),
				ok: Boolean(b.installed),
				opt: true,
				meta: b.installed ? String(b.version ?? "ready") : "按需安装",
			})),
	];

	return (
		<div
			style={{
				background: "#0b0f17",
				border: "1px solid rgba(148,163,184,0.18)",
				borderRadius: 10,
				padding: "10px 12px",
				margin: "4px 6px 8px",
				color: "#e6edf7",
				fontFamily: '"Inter", system-ui, sans-serif',
			}}
		>
			<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
				<span style={{ fontWeight: 600, fontSize: 12 }}>RE &amp; Craft Studio · 环境矩阵</span>
				<span className={craft?.ready ? "rc-badge rc-badge-ok" : "rc-badge rc-badge-warn"}>
					{craft?.ready ? "CORE READY" : "NEEDS BOOTSTRAP"}
				</span>
			</div>
			<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))", gap: 6 }}>
				{rows.map((r) => {
					const b = statusBadge(r.ok, r.opt);
					return (
						<div
							key={r.name}
							style={{
								background: "#121a2b",
								border: "1px solid rgba(148,163,184,0.14)",
								borderRadius: 8,
								padding: "6px 8px",
							}}
						>
							<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
								<span style={{ fontWeight: 600, fontSize: 11.5 }}>{r.name}</span>
								<span className={b.cls}>{b.text}</span>
							</div>
							<div className="rc-mono" style={{ fontSize: 10, color: "#8fa0ba", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
								{r.meta}
							</div>
						</div>
					);
				})}
			</div>
			{!craft?.ready ? (
				<div style={{ marginTop: 8, fontSize: 11, color: "#93c5fd" }}>
					提示：在右侧「逆向复现」面板点击「一键自举」或执行 <span className="rc-mono">/re-setup --auto</span>（免装 Rust，SHA-256 校验）。
				</div>
			) : null}
		</div>
	);
}

export default { label: "逆向复现工具", Icon, Summary, Body };
