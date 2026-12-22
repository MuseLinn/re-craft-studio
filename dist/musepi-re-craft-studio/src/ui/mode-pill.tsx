import type { ReactNode } from "react";
import "./re-craft.css";

declare const React: {
	createElement: (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]) => ReactNode;
	useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => void;
	useState: <T>(initial: T) => [T, (value: T | ((cur: T) => T)) => void];
};

interface PillProps {
	extensionCall?: (method: string, params?: unknown) => Promise<unknown>;
	cwd?: string;
}

export function ModePill({ extensionCall }: PillProps): ReactNode {
	const [mode, setMode] = React.useState<"clean-room" | "deep">("clean-room");
	const [visible, setVisible] = React.useState(true);

	React.useEffect(() => {
		if (!extensionCall) return;
		let alive = true;
		extensionCall("workspace")
			.then((res) => {
				if (!alive || !res || typeof res !== "object") return;
				const data = res as { mode?: string; hasActiveTasks?: boolean };
				if (data.mode === "deep" || data.mode === "clean-room") setMode(data.mode);
				// Keep visible when active or plugin explicitly loaded
				setVisible(true);
			})
			.catch(() => undefined);
		return () => {
			alive = false;
		};
	}, [extensionCall]);

	if (!visible) return null;

	const toggle = async () => {
		const next = mode === "deep" ? "clean-room" : "deep";
		setMode(next);
		if (extensionCall) {
			await extensionCall("setMode", { mode: next }).catch(() => undefined);
		}
	};

	return (
		<button
			type="button"
			className={mode === "deep" ? "rc-pill is-deep" : "rc-pill"}
			onClick={() => void toggle()}
			title="点击切换 RE & Craft 分析深度（Clean-Room / Deep）"
		>
			<span className="rc-pill-dot" />
			<span>{mode === "deep" ? "Deep" : "Clean"}</span>
		</button>
	);
}

export default ModePill;
