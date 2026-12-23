/**
 * RE & Craft Studio — Zero-Dependency Isomorphic Workbench Core
 *
 * Pure ES module shared verbatim across:
 *   - Antigravity MCP Apps single-file HTML (`core/ui/workbench.html` via IIFE injection)
 *   - MusePi native Cordis panel (`packages/musepi/src/ui/re-craft-panel.tsx`)
 *   - Node >= 18 unit tests (`test/workbench-core.test.mjs`)
 */

export const DEFAULT_TOKENS = {
	color: {
		bg: { canvas: "#0B0F17", surface: "#111827", elevated: "#19243A" },
		text: { primary: "#E6EDF7", muted: "#8FA0BA" },
		accent: { cobalt: "#3B82F6", cyan: "#38BDF8" },
		semantic: { ok: "#22C55E", warn: "#F59E0B", err: "#EF4444" },
	},
	material: {
		glassBackdrop: "blur(16px) saturate(140%)",
		specularBorder: "1px solid rgba(255,255,255,0.12)",
		elevationCard: "0 10px 28px rgba(0,0,0,0.35)",
	},
	typography: {
		scale: {
			display: { size: "28px", weight: "700", lineHeight: "1.2", font: "Inter" },
			title: { size: "18px", weight: "600", lineHeight: "1.35", font: "Inter" },
			body: { size: "13px", weight: "400", lineHeight: "1.5", font: "Inter" },
			mono: { size: "11.5px", weight: "500", lineHeight: "1.4", font: "JetBrains Mono" },
		},
	},
	motion: {
		mode: "bezier",
		durationMs: 360,
		easingEmphasized: "cubic-bezier(0.16, 1, 0.3, 1)",
		spring: { stiffness: 380, damping: 32, mass: 1 },
	},
};

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const FUNC_COLOR_RE = /^(?:rgba?|hsla?|oklch)\(\s*[0-9.%/,\s+-]+\)$/i;
const UNSAFE_CSS_RE = /[;{}<>'"\\]|url\s*\(|expression\s*\(|javascript:/i;

/**
 * Strictly validate a CSS color token before applying it to inline styles.
 * Returns trimmed color string when safe, or `null` otherwise.
 */
export function sanitizeCssColor(value) {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > 96) return null;
	if (UNSAFE_CSS_RE.test(trimmed)) return null;
	if (HEX_COLOR_RE.test(trimmed) || FUNC_COLOR_RE.test(trimmed)) return trimmed;
	return null;
}

function toGray(r, g, b) {
	return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Compute pixel diff, true 8x8 local-window grayscale SSIM, and highlight RGBA buffer.
 */
export function computeCanvasComparison(refImageData, candImageData, options = {}) {
	const threshold = Number.isFinite(options.threshold) ? Number(options.threshold) : 12;
	const themeKind = options.themeKind === "light" ? "light" : "dark";
	const rw = Number(refImageData?.width ?? 0);
	const rh = Number(refImageData?.height ?? 0);
	const cw = Number(candImageData?.width ?? 0);
	const ch = Number(candImageData?.height ?? 0);
	const w = Math.max(0, Math.min(rw, cw));
	const h = Math.max(0, Math.min(rh, ch));
	const totalPixels = w * h;

	if (totalPixels === 0) {
		return {
			width: 0,
			height: 0,
			diffPct: 0,
			ssim: 1,
			mismatchPixels: 0,
			totalPixels: 0,
			diffPixels: new Uint8ClampedArray(0),
		};
	}

	const rData = refImageData.data;
	const cData = candImageData.data;
	const diffPixels = new Uint8ClampedArray(totalPixels * 4);
	const refGray = new Float32Array(totalPixels);
	const candGray = new Float32Array(totalPixels);
	let mismatchPixels = 0;

	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const rIdx = (y * rw + x) * 4;
			const cIdx = (y * cw + x) * 4;
			const outIdx = (y * w + x) * 4;

			const rr = rData[rIdx];
			const rg = rData[rIdx + 1];
			const rb = rData[rIdx + 2];
			const cr = cData[cIdx];
			const cg = cData[cIdx + 1];
			const cb = cData[cIdx + 2];

			const gRef = toGray(rr, rg, rb);
			const gCand = toGray(cr, cg, cb);
			const pIdx = y * w + x;
			refGray[pIdx] = gRef;
			candGray[pIdx] = gCand;

			const delta = (Math.abs(rr - cr) + Math.abs(rg - cg) + Math.abs(rb - cb)) / 3;
			if (delta > threshold) {
				mismatchPixels++;
				diffPixels[outIdx] = 244;
				diffPixels[outIdx + 1] = 63;
				diffPixels[outIdx + 2] = 94;
				diffPixels[outIdx + 3] = 220;
			} else if (themeKind === "light") {
				const lum = Math.round(215 + (gRef / 255) * 27);
				diffPixels[outIdx] = lum;
				diffPixels[outIdx + 1] = lum;
				diffPixels[outIdx + 2] = Math.min(255, lum + 2);
				diffPixels[outIdx + 3] = 255;
			} else {
				const lum = Math.round(18 + (gRef / 255) * 30);
				diffPixels[outIdx] = lum;
				diffPixels[outIdx + 1] = lum;
				diffPixels[outIdx + 2] = Math.min(255, lum + 6);
				diffPixels[outIdx + 3] = 255;
			}
		}
	}

	// 8x8 local-window grayscale SSIM
	const C1 = (0.01 * 255) ** 2; // 6.5025
	const C2 = (0.03 * 255) ** 2; // 58.5225
	const win = 8;
	let ssimSum = 0;
	let winCount = 0;

	for (let by = 0; by < h; by += win) {
		const yEnd = Math.min(h, by + win);
		for (let bx = 0; bx < w; bx += win) {
			const xEnd = Math.min(w, bx + win);
			const n = (yEnd - by) * (xEnd - bx);
			if (n === 0) continue;

			let sumX = 0;
			let sumY = 0;
			for (let y = by; y < yEnd; y++) {
				const row = y * w;
				for (let x = bx; x < xEnd; x++) {
					sumX += refGray[row + x];
					sumY += candGray[row + x];
				}
			}
			const meanX = sumX / n;
			const meanY = sumY / n;

			let varX = 0;
			let varY = 0;
			let cov = 0;
			for (let y = by; y < yEnd; y++) {
				const row = y * w;
				for (let x = bx; x < xEnd; x++) {
					const dx = refGray[row + x] - meanX;
					const dy = candGray[row + x] - meanY;
					varX += dx * dx;
					varY += dy * dy;
					cov += dx * dy;
				}
			}
			varX /= n;
			varY /= n;
			cov /= n;

			const num = (2 * meanX * meanY + C1) * (2 * cov + C2);
			const den = (meanX * meanX + meanY * meanY + C1) * (varX + varY + C2);
			const local = den > 0 ? num / den : 1;
			ssimSum += Math.max(0, Math.min(1, local));
			winCount++;
		}
	}

	const diffPct = (mismatchPixels / totalPixels) * 100;
	const ssim = winCount > 0 ? Math.max(0, Math.min(1, ssimSum / winCount)) : 1;

	return {
		width: w,
		height: h,
		diffPct,
		ssim,
		mismatchPixels,
		totalPixels,
		diffPixels,
	};
}

/**
 * Draw a clearly watermarked calibration frame for opt-in DEMO previews.
 */
export function drawCalibrationFrame(canvas, { viewport = "desktop", isCandidate = false, themeKind = "dark" } = {}) {
	if (!canvas || typeof canvas.getContext !== "function") return;
	const dims = viewport === "mobile" ? [360, 640] : viewport === "tablet" ? [640, 480] : [800, 500];
	canvas.width = dims[0];
	canvas.height = dims[1];
	const ctx = canvas.getContext("2d");
	if (!ctx) return;

	const w = dims[0];
	const h = dims[1];
	const isLight = themeKind === "light";

	ctx.fillStyle = isLight
		? (isCandidate ? "#f1f5f9" : "#f8fafc")
		: (isCandidate ? "#0d1320" : "#0b0f17");
	ctx.fillRect(0, 0, w, h);

	// Header bar
	ctx.fillStyle = isLight ? "#e2e8f0" : "#151e30";
	ctx.fillRect(0, 0, w, 52);
	ctx.fillStyle = isLight ? "#0284c7" : "#38bdf8";
	ctx.fillRect(20, 18, 16, 16);
	ctx.fillStyle = isLight ? "#0f172a" : "#e6edf7";
	ctx.fillRect(46, 21, Math.min(130, w * 0.3), 10);

	// Content cards (intentional subtle vertical offset on card 1 for candidate)
	const cols = viewport === "mobile" ? 1 : viewport === "tablet" ? 2 : 3;
	const pad = 20;
	const gap = 14;
	const cw = (w - pad * 2 - gap * (cols - 1)) / cols;
	const ch = viewport === "mobile" ? 110 : 140;
	const count = viewport === "mobile" ? 3 : cols;

	for (let i = 0; i < count; i++) {
		const col = i % cols;
		const row = Math.floor(i / cols);
		const x = pad + col * (cw + gap);
		const y = 76 + row * (ch + gap) + (isCandidate && i === 1 ? 6 : 0);

		ctx.fillStyle = isLight ? "#ffffff" : "#141d2e";
		ctx.strokeStyle = isCandidate && i === 1 ? "#f59e0b" : isLight ? "rgba(15,23,42,0.16)" : "rgba(148,163,184,0.22)";
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, cw, ch, 12);
		else ctx.rect(x, y, cw, ch);
		ctx.fill();
		ctx.stroke();

		ctx.fillStyle = i === 0 ? "#3b82f6" : isLight ? "#0284c7" : "#38bdf8";
		ctx.beginPath();
		if (typeof ctx.roundRect === "function") ctx.roundRect(x + 14, y + 16, cw * 0.45, 10, 4);
		else ctx.rect(x + 14, y + 16, cw * 0.45, 10);
		ctx.fill();

		ctx.fillStyle = isLight ? "rgba(15,23,42,0.4)" : "rgba(230,237,247,0.52)";
		ctx.fillRect(x + 14, y + 40, cw * 0.72, 8);
		ctx.fillRect(x + 14, y + 58, cw * 0.56, 8);
	}

	// Bottom CTA bar
	const ctaY = h - 78;
	ctx.fillStyle = isCandidate ? "#2563eb" : "#3b82f6";
	ctx.beginPath();
	if (typeof ctx.roundRect === "function") ctx.roundRect(pad, ctaY, Math.min(180, w - pad * 2), 38, 9);
	else ctx.rect(pad, ctaY, Math.min(180, w - pad * 2), 38);
	ctx.fill();
	ctx.fillStyle = "#ffffff";
	ctx.fillRect(pad + 34, ctaY + 15, 76, 8);

	// Prominent semi-transparent diagonal watermark
	ctx.save();
	ctx.translate(w / 2, h / 2);
	ctx.rotate(-0.24);
	ctx.font = `700 ${viewport === "mobile" ? 15 : 22}px system-ui, -apple-system, sans-serif`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillStyle = isLight ? "rgba(180, 83, 9, 0.22)" : "rgba(245, 158, 11, 0.26)";
	ctx.fillText("CALIBRATION DEMO · 非实拍数据", 0, 0);
	ctx.restore();
}

function flattenSafeColors(obj, prefix = "", out = []) {
	if (!obj || typeof obj !== "object") return out;
	for (const [key, val] of Object.entries(obj)) {
		const name = prefix ? `${prefix}.${key}` : key;
		if (typeof val === "string") {
			const safe = sanitizeCssColor(val);
			if (safe) out.push({ name, value: safe });
		} else if (val && typeof val === "object" && !Array.isArray(val)) {
			flattenSafeColors(val, name, out);
		}
	}
	return out;
}

/**
 * Extract normalized, sanitized design tokens with safe defaults.
 */
export function extractDesignTokens(rawTokens) {
	const src = rawTokens && typeof rawTokens === "object" ? rawTokens : {};
	const colorSrc = src.color && typeof src.color === "object" ? src.color : DEFAULT_TOKENS.color;
	const swatches = flattenSafeColors(colorSrc);
	const fallbackSwatches = swatches.length > 0 ? swatches : flattenSafeColors(DEFAULT_TOKENS.color);

	const scaleSrc =
		src.typography?.scale && typeof src.typography.scale === "object"
			? src.typography.scale
			: DEFAULT_TOKENS.typography.scale;
	const typographyScale = Object.entries(scaleSrc).map(([name, item]) => ({
		name,
		size: typeof item?.size === "string" ? item.size : "13px",
		weight: typeof item?.weight === "string" || typeof item?.weight === "number" ? String(item.weight) : "400",
		lineHeight: typeof item?.lineHeight === "string" || typeof item?.lineHeight === "number" ? String(item.lineHeight) : "1.45",
		font: typeof item?.font === "string" ? item.font : "Inter",
	}));

	const matSrc = src.material && typeof src.material === "object" ? src.material : DEFAULT_TOKENS.material;
	const materialPills = Object.entries(matSrc)
		.filter(([, v]) => typeof v === "string" || typeof v === "number")
		.map(([name, value]) => ({ name, value: String(value) }));

	const rawMotion = src.motion && typeof src.motion === "object" ? src.motion : {};
	const spring = {
		stiffness: Number.isFinite(Number(rawMotion.spring?.stiffness)) ? Number(rawMotion.spring.stiffness) : DEFAULT_TOKENS.motion.spring.stiffness,
		damping: Number.isFinite(Number(rawMotion.spring?.damping)) ? Number(rawMotion.spring.damping) : DEFAULT_TOKENS.motion.spring.damping,
		mass: Number.isFinite(Number(rawMotion.spring?.mass)) && Number(rawMotion.spring.mass) > 0
			? Number(rawMotion.spring.mass)
			: DEFAULT_TOKENS.motion.spring.mass,
	};
	const easing =
		typeof rawMotion.easingEmphasized === "string" && rawMotion.easingEmphasized.trim()
			? rawMotion.easingEmphasized.trim()
			: DEFAULT_TOKENS.motion.easingEmphasized;
	const mode = rawMotion.mode === "spring" ? "spring" : "bezier";
	const durationMs = Number.isFinite(Number(rawMotion.durationMs)) && Number(rawMotion.durationMs) > 0
		? Number(rawMotion.durationMs)
		: DEFAULT_TOKENS.motion.durationMs;

	return {
		swatches: fallbackSwatches,
		typographyScale,
		materialPills,
		motionSpec: {
			mode,
			durationMs,
			easingEmphasized: easing,
			spring,
		},
	};
}

function parseCubicBezier(expr) {
	const m = /cubic-bezier\(\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*\)/i.exec(expr ?? "");
	if (!m) return null;
	return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
}

function cubicAt(p1, p2, u) {
	const inv = 1 - u;
	return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u;
}

function cubicDerivative(p1, p2, u) {
	const inv = 1 - u;
	return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2);
}

function solveCubicBezier(x1, y1, x2, y2, x) {
	if (x <= 0) return 0;
	if (x >= 1) return 1;
	let u = x;
	for (let i = 0; i < 8; i++) {
		const err = cubicAt(x1, x2, u) - x;
		if (Math.abs(err) < 1e-6) return cubicAt(y1, y2, u);
		const d = cubicDerivative(x1, x2, u);
		if (Math.abs(d) < 1e-6) break;
		u -= err / d;
		if (u < 0 || u > 1) break;
	}
	let lo = 0;
	let hi = 1;
	u = x;
	for (let i = 0; i < 12; i++) {
		const val = cubicAt(x1, x2, u);
		if (val < x) lo = u;
		else hi = u;
		u = (lo + hi) * 0.5;
	}
	return cubicAt(y1, y2, u);
}

function evalSpring(t, spring) {
	if (t <= 0) return 0;
	if (t >= 1) return 1;
	const k = Number(spring?.stiffness ?? 380);
	const c = Number(spring?.damping ?? 32);
	const m = Math.max(0.1, Number(spring?.mass ?? 1));
	const omega0 = Math.sqrt(k / m);
	const zeta = c / (2 * Math.sqrt(k * m));
	const s = t * 1.1; // map normalized [0,1] across ~1.1s settling window

	if (zeta < 1) {
		const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
		const env = Math.exp(-zeta * omega0 * s);
		const y = 1 - env * (Math.cos(omegaD * s) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * s));
		return y;
	}
	if (Math.abs(zeta - 1) < 1e-4) {
		return 1 - Math.exp(-omega0 * s) * (1 + omega0 * s);
	}
	const r = Math.sqrt(zeta * zeta - 1);
	const s1 = -omega0 * (zeta - r);
	const s2 = -omega0 * (zeta + r);
	return 1 - (s2 * Math.exp(s1 * s) - s1 * Math.exp(s2 * s)) / (s2 - s1);
}

/**
 * Evaluate normalized progress [0..1] -> eased position for cubic-bezier or damped spring.
 */
export function evaluateMotionAt(t, motionSpec) {
	const clamped = Math.max(0, Math.min(1, Number(t) || 0));
	if (clamped === 0) return 0;
	if (clamped === 1) return 1;
	const spec = motionSpec && typeof motionSpec === "object" ? motionSpec : DEFAULT_TOKENS.motion;
	if (spec.mode === "spring") {
		return evalSpring(clamped, spec.spring);
	}
	const bz = parseCubicBezier(spec.easingEmphasized);
	if (bz) return solveCubicBezier(bz[0], bz[1], bz[2], bz[3], clamped);
	return evalSpring(clamped, spec.spring);
}

/**
 * Render cubic-bezier or damped-spring curve onto a canvas with adaptive palette.
 */
export function renderMotionCurveCanvas(canvas, motionSpec, palette = {}) {
	if (!canvas || typeof canvas.getContext !== "function") return;
	const ctx = canvas.getContext("2d");
	if (!ctx) return;

	const w = canvas.width || 160;
	const h = canvas.height || 120;
	const pad = 16;
	const plotW = w - pad * 2;
	const plotH = h - pad * 2;

	const bg = palette.bg ?? "#0a0e16";
	const grid = palette.grid ?? "rgba(148,163,184,0.22)";
	const curve = palette.curve ?? "#38bdf8";
	const accent = palette.accent ?? "#3b82f6";
	const text = palette.text ?? "#94a3b8";

	ctx.clearRect(0, 0, w, h);
	ctx.fillStyle = bg;
	ctx.fillRect(0, 0, w, h);

	ctx.strokeStyle = grid;
	ctx.lineWidth = 1;
	ctx.strokeRect(pad, pad, plotW, plotH);
	ctx.beginPath();
	ctx.moveTo(pad, h - pad);
	ctx.lineTo(w - pad, pad);
	ctx.stroke();

	const spec = motionSpec && typeof motionSpec === "object" ? motionSpec : DEFAULT_TOKENS.motion;
	const bz = spec.mode === "spring" ? null : parseCubicBezier(spec.easingEmphasized);

	if (bz) {
		ctx.strokeStyle = accent;
		ctx.globalAlpha = 0.55;
		ctx.beginPath();
		ctx.moveTo(pad, h - pad);
		ctx.lineTo(pad + bz[0] * plotW, h - pad - bz[1] * plotH);
		ctx.moveTo(w - pad, pad);
		ctx.lineTo(pad + bz[2] * plotW, h - pad - bz[3] * plotH);
		ctx.stroke();
		ctx.globalAlpha = 1;
	}

	ctx.strokeStyle = curve;
	ctx.lineWidth = 2.2;
	ctx.beginPath();
	const steps = 48;
	for (let i = 0; i <= steps; i++) {
		const t = i / steps;
		const y = evaluateMotionAt(t, spec);
		const px = pad + t * plotW;
		const py = h - pad - Math.max(-0.2, Math.min(1.25, y)) * plotH;
		if (i === 0) ctx.moveTo(px, py);
		else ctx.lineTo(px, py);
	}
	ctx.stroke();

	ctx.fillStyle = text;
	ctx.font = "10px ui-monospace, Menlo, monospace";
	ctx.fillText(spec.mode === "spring" ? "spring" : "bezier", pad + 4, pad + 11);
}

const VIEWPORT_MATCHERS = {
	desktop: /1440|desktop/i,
	tablet: /1024|768|tablet/i,
	mobile: /390|mobile|phone/i,
};

function toFiniteNumber(val) {
	if (typeof val === "number" && Number.isFinite(val)) return val;
	if (typeof val === "string") {
		const n = Number(val.replace(/%$/, "").trim());
		if (Number.isFinite(n)) return n;
	}
	return null;
}

/**
 * Extract measured viewport metrics strictly from real diffs/ledger data.
 * Never fabricates fallback values; returns `null` for unmeasured fields.
 */
export function extractViewportMetricsFromLedger(target, viewport = "desktop") {
	const vp = viewport === "tablet" || viewport === "mobile" ? viewport : "desktop";
	const empty = { layoutDriftPx: null, ssim: null, diffPct: null };
	if (!target || typeof target !== "object") return empty;

	const direct = target.metrics?.[vp];
	const result = {
		layoutDriftPx: toFiniteNumber(direct?.layoutDriftPx),
		ssim: toFiniteNumber(direct?.ssim),
		diffPct: toFiniteNumber(direct?.diffPct),
	};

	const items = target.ledger?.tracks?.visual?.items;
	if (Array.isArray(items)) {
		const re = VIEWPORT_MATCHERS[vp];
		const match = items.find((item) => re.test(`${item?.name ?? ""} ${item?.detail ?? ""}`));
		if (match) {
			const combined = `${match.metric ?? ""} ${match.detail ?? ""}`;
			if (result.layoutDriftPx === null) {
				const px = toFiniteNumber(match.layoutDriftPx) ?? (() => {
					const m = /(\d+(?:\.\d+)?)\s*px/i.exec(combined);
					return m ? Number(m[1]) : null;
				})();
				result.layoutDriftPx = px;
			}
			if (result.ssim === null) {
				const s = toFiniteNumber(match.ssim) ?? (() => {
					const m = /(?:ssim\s*[:=]?\s*)?(0\.\d{2,}|1\.0+)/i.exec(combined);
					return m ? Number(m[1]) : null;
				})();
				result.ssim = s;
			}
			if (result.diffPct === null) {
				const p = toFiniteNumber(match.diffPct) ?? (() => {
					const m = /(\d+(?:\.\d+)?)\s*%/i.exec(combined);
					return m ? Number(m[1]) : null;
				})();
				result.diffPct = p;
			}
		}
	}

	return result;
}

/**
 * Build a concise, structured refinement prompt to send back to the coding agent.
 */
export function buildRefinementPrompt({ slug, viewport = "desktop", diffMode = "split", metrics = {}, openDefects = [] } = {}) {
	const targetName = slug || "current";
	const parts = [];
	if (Number.isFinite(metrics?.ssim)) parts.push(`SSIM ${Number(metrics.ssim).toFixed(3)}`);
	if (Number.isFinite(metrics?.diffPct)) parts.push(`像素差异率 ${Number(metrics.diffPct).toFixed(2)}%`);
	if (Number.isFinite(metrics?.layoutDriftPx)) parts.push(`最大布局漂移 ${metrics.layoutDriftPx} px`);
	const metricSummary = parts.length > 0 ? `（${parts.join("，")}，模式 ${diffMode}）` : `（模式 ${diffMode}）`;

	const defects = Array.isArray(openDefects) ? openDefects.slice(0, 5) : [];
	const defectLines = defects
		.map((d) => `- [${d.severity ?? "Minor"}] ${d.id ?? ""}: ${d.rootCause ?? d.name ?? d.detail ?? ""}`.trim())
		.filter(Boolean);

	const lines = [
		`请在目标 \`${targetName}\` 的 ${viewport} 视口继续精修视觉与布局对齐${metricSummary}，修复后重新运行 craft-verify 更新 verification-ledger.md。`,
	];
	if (defectLines.length > 0) {
		lines.push("待闭环问题：", ...defectLines);
	}
	return lines.join("\n");
}
