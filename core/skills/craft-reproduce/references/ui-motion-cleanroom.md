# UI, Visual Token & Motion Clean-Room Extraction Manual

High-fidelity UI reproduction fails most often when agents guess colors, collapse spacing rhythms, miss glass/elevation layering, or build static screenshots whose buttons do nothing. Use this clean-room playbook before writing UI code.

## 1. Three-Viewport Capture Protocol

Always capture under deterministic conditions (same DPR, fonts loaded, animations settled or sampled mid-flight):

| Breakpoint | Width | Height | What to Verify |
|---|---|---|---|
| Desktop | `1440px` | `900px` | Max-width container, multi-column grid, sticky headers, sidebar width, hover affordances |
| Tablet | `1024px` | `768px` | Grid column collapse threshold, nav truncation vs drawer switch, card aspect ratios |
| Mobile | `390px` | `844px` | Single-column stacking, safe-area insets, bottom sheets/drawers, touch target >= 44px |

Capture procedure with `craft-bridge`:
1. `web_site_capture` with `widths: [1440, 1024, 390]`, `noise_pass: true`, outputting to `.agents/re-craft/<target-slug>/captures/`.
2. `web_page_states_capture` at desktop (`1440px`) and mobile (`390px`), outputting to `.agents/re-craft/<target-slug>/states/`.
3. For desktop native apps, use `native_window_capture` across default, resized, and dialog/menu-open states.

## 2. Design Token Schema (`tokens.json`)

Extract **computed** values rather than raw stylesheet guesses:

```json
{
  "color": {
    "bg": { "canvas": "", "surface": "", "elevated": "", "overlay": "" },
    "text": { "primary": "", "secondary": "", "muted": "", "inverse": "" },
    "border": { "subtle": "", "default": "", "strong": "", "focus": "" },
    "accent": { "primary": "", "hover": "", "pressed": "", "soft": "" },
    "semantic": { "success": "", "warning": "", "danger": "", "info": "" }
  },
  "material": {
    "glassBackdrop": "blur(16px) saturate(140%)",
    "glassFill": "rgba(255, 255, 255, 0.72)",
    "specularBorder": "1px solid rgba(255, 255, 255, 0.35)",
    "noiseOpacity": 0.03
  },
  "typography": {
    "fontDisplay": "",
    "fontBody": "",
    "fontMono": "",
    "scale": {
      "display": { "size": "", "lineHeight": "", "weight": "", "tracking": "" },
      "h1": { "size": "", "lineHeight": "", "weight": "", "tracking": "" },
      "body": { "size": "", "lineHeight": "", "weight": "", "tracking": "" },
      "caption": { "size": "", "lineHeight": "", "weight": "", "tracking": "" }
    }
  },
  "spacing": { "baseUnit": 4, "sectionY": "", "containerMax": "", "gutter": "" },
  "radius": { "sm": "", "md": "", "lg": "", "pill": "" },
  "elevation": { "flat": "none", "card": "", "popover": "", "modal": "" },
  "motion": {
    "durationFastMs": 140,
    "durationBaseMs": 220,
    "durationSlowMs": 360,
    "easingStandard": "cubic-bezier(0.2, 0, 0, 1)",
    "easingEmphasized": "cubic-bezier(0.16, 1, 0.3, 1)",
    "spring": { "stiffness": 380, "damping": 32, "mass": 1 }
  }
}
```

### Optical & Glass Layer Checklist
- Measure layered transparency (`background-color` alpha + `backdrop-filter` blur & saturation) independently in light and dark mode.
- Inspect inner highlight rings (`inset 0 1px 0 rgba(...)`) and stacked ambient + key shadows — single flat box-shadows rarely replicate modern depth.
- Measure sub-pixel hairlines (`0.5px` / `rgba` alpha borders) and exact corner nesting rule: `innerRadius = max(0, outerRadius - padding)`.

## 3. Interactive State Tree

Document every control as a finite state machine before coding:
- **Buttons**: `idle` -> `hover` -> `active` -> `focus-visible` -> `loading` -> `disabled`
- **Inputs / Forms**: `empty` -> `focused` -> `filled` -> `invalid (inline error)` -> `submitting` -> `submitted`
- **Overlays (Modal / Popover / Dropdown / Drawer)**: `closed` -> `entering` -> `open` -> `exiting`; record trigger element, anchor alignment, outside-click behavior, `Escape` dismissal, and focus return target.
- **Data Views**: `loading (skeleton)` -> `empty state` -> `populated` -> `filtered-empty` -> `error + retry`.

## 4. Motion Timing & When to Escalate to REA Deep Mode

Measure:
- Trigger -> peak velocity -> settle duration (ms)
- Transform properties animated (prefer GPU-composited `transform` and `opacity`; note any `clip-path`, `layout`, or `filter` transitions)
- Choreography / stagger delay between sibling elements (`30–60ms` typical)
- Scroll-linked progress (`scroll-timeline` / parallax ratio) and `prefers-reduced-motion` fallback

**Escalate selectively to REA Deep mode ONLY when**:
- An effect runs inside a `<canvas>` / WebGL / WebGPU shader whose uniforms/GLSL cannot be measured from DOM styles.
- A gesture or spring solver computes non-standard physics curves or custom inertia clamping.
- A live UI depends on a binary/WebSocket/CRDT state-sync protocol opaque to clean-room network outlines.

## 5. Clean-Room Hygiene During UI Reproduction

- **Copy**: Replace trademarked brand names, slogans, and copyrighted paragraphs with neutral domain copy of matching character length/line-wrap metrics.
- **Imagery & Icons**: Never hotlink or copy proprietary SVG wordmarks, avatars, or licensed photography. Use neutral icon libraries (`lucide`, workspace icons) or custom geometric SVGs matching visual weight and stroke width.
- **Fonts**: Map commercial licensed fonts to metric-compatible open alternatives when the workspace lacks a license, noting the substitution in `spec.md`.
