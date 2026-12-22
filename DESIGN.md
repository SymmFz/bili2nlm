# Gemini Notebook Clipper — Design System

Single Source of Truth for the **Gemini Notebook Clipper (`bili2nlm`)** Firefox MV3 extension UI and Google Stitch canvas. Every CSS custom property (`--gnc-*`), radius, font size, elevation shadow, and SVG stroke width below maps 1:1 to the production codebase.

## Design Principles

- **Tonal Surface Hierarchy**: Clean Google / Gemini Notebook aesthetic using calm neutral-cool tonal layers (`bg` → `surface` → `surface-2` → `surface-3`) and hairline `1px` borders rather than heavy shadows.
- **Compact & Utility-First**: Fixed `392px` popup (`options_ui` responsive) and `376px` in-page popover panel; primary clip action is scannable at a glance without scrolling.
- **Original Brand Identity**: Always preserve the original extension icon (`bili2nlm/icons/icon-48.png`, `24×24px`, `6px` radius). Never replace it with generated gradient vector marks.
- **Unified Vector Craft**: All UI icons use inline `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">` — never raw emojis or Unicode symbols (`↻`, `✕`, `▾`, `✓`, `↗`). Only the circular progress ring uses `stroke-width="2.5"`.
- **Direct Actionable Feedback**: Every status banner (`info`, `success`, `warn`, `error`) pairs a semantic icon and concise Chinese message with direct action buttons (`打开笔记本`, `授权`, `登录 Gemini Notebook`, `前往设置`, `重试`).

## Color Tokens (`--gnc-*`)

### Light Theme (`:root` / `:host`)
| Token | Value | Usage |
| :--- | :--- | :--- |
| `--gnc-bg` | `#f8fafd` | Popup canvas background |
| `--gnc-surface` | `#ffffff` | Card, popover, input & toast surface |
| `--gnc-surface-2` | `#f0f4f9` | Segmented tracks, chips, hover fills, secondary badges |
| `--gnc-surface-3` | `#e4ebf4` | Selected list item / pressed tonal fill |
| `--gnc-border` | `#e1e6ee` | Card, dropdown, and toast borders |
| `--gnc-border-subtle` | `#edf1f7` | Section dividers inside cards/headers |
| `--gnc-border-strong` | `#cdd5e0` | Inputs, selects, comboboxes, switch off track |
| `--gnc-text` | `#1b1c1d` | Primary text |
| `--gnc-text-2` | `#444746` | Secondary labels & body copy |
| `--gnc-text-muted` | `#686d76` | Helper text, URLs, inactive icons |
| `--gnc-accent` | `#1a73e8` | Links, active borders, selected chips, badges |
| `--gnc-accent-hover` | `#1557b0` | Link hover state |
| `--gnc-accent-tint` | `#e8f0fe` | Accent badge, active chip & highlight fill |
| `--gnc-accent-ring` | `rgba(26, 115, 232, 0.18)` | Focus-visible & input focus ring |
| `--gnc-cta-bg` | `#1a73e8` | Primary CTA & active toggle track (hover `#1557b0`) |
| `--gnc-cta-text` | `#ffffff` | Text on solid CTA & toggle thumb |
| `--gnc-bili` | `#fb7299` | Bilibili in-page trigger icon (`tint` 10%, `border` 50%) |
| `--gnc-info-*` | bg `#eef4ff` / border `#c6dafc` / text `#1967d2` / solid `#1a73e8` | In-progress / info banner & toast |
| `--gnc-success-*` | bg `#e8f5ec` / border `#bce2c7` / text `#137333` / solid `#188038` | Success banner, open-notebook button, saved status |
| `--gnc-warn-*` | bg `#fef7e0` / border `#f6dc8d` / text `#8a5300` / solid `#b06000` | Permission warning & fallback notice |
| `--gnc-error-*` | bg `#fce8e6` / border `#f4c7c3` / text `#b3261e` / solid `#c5221f` | Error & auth-expired banner |

### Dark Theme (`@media (prefers-color-scheme: dark)` / `:host(.bili2nlm-dark)`)
| Token | Value | Usage |
| :--- | :--- | :--- |
| `--gnc-bg` | `#13151a` | Popup canvas background |
| `--gnc-surface` | `#1c1f26` | Card, popover, input & toast surface |
| `--gnc-surface-2` | `#252932` | Segmented tracks, chips, hover fills |
| `--gnc-surface-3` | `#2f3542` | Selected list item / pressed tonal fill |
| `--gnc-border` | `#2d323c` | Card, dropdown, and toast borders |
| `--gnc-border-subtle` | `#252a33` | Section dividers |
| `--gnc-border-strong` | `#3e4554` | Inputs, comboboxes, switch off track |
| `--gnc-text` | `#e8eaed` | Primary text |
| `--gnc-text-2` | `#c4c7c5` | Secondary labels |
| `--gnc-text-muted` | `#9aa0a6` | Helper text, URLs, inactive icons |
| `--gnc-accent` | `#8ab4f8` | Links, active borders, badges (hover `#aecbfa`) |
| `--gnc-accent-tint` | `rgba(138, 180, 248, 0.14)` | Accent badge, active chip & highlight fill |
| `--gnc-accent-ring` | `rgba(138, 180, 248, 0.24)` | Focus ring |
| `--gnc-cta-bg` | `#1a73e8` | Solid CTA & active switch (hover `#2b7de9`, text `#ffffff`) |
| `--gnc-bili` | `#ff8fb1` | Dark-mode Bilibili trigger icon (`tint` 16%, `border` 50%) |
| `--gnc-info-*` | bg `rgba(138,180,248,0.12)` / border `0.28` / text `#8ab4f8` / solid `#1a73e8` | Info banner & toast |
| `--gnc-success-*` | bg `rgba(129,201,149,0.12)` / border `0.28` / text `#81c995` / solid `#188038` | Success banner & saved status |
| `--gnc-warn-*` | bg `rgba(253,214,99,0.12)` / border `0.28` / text `#fdd663` / solid `#e37400` | Warning banner |
| `--gnc-error-*` | bg `rgba(242,139,130,0.12)` / border `0.28` / text `#f28b82` / solid `#c5221f` | Error banner (CTAs use `--gnc-cta-bg` + outlined `--gnc-border-strong` secondary button, never harsh bright-red solid blocks) |

### Progress & Overlay Helpers
- Light: `--gnc-prog-fill: linear-gradient(90deg, rgba(24,128,56,0.14), rgba(24,128,56,0.30))`, `--gnc-prog-track: rgba(24,128,56,0.18)`, `--gnc-prog-err-fill: rgba(197,34,31,0.16)`, `--gnc-backdrop: rgba(15,23,42,0.18)`.
- Dark: `--gnc-prog-fill: linear-gradient(90deg, rgba(129,201,149,0.16), rgba(129,201,149,0.32))`, `--gnc-prog-track: rgba(129,201,149,0.22)`, `--gnc-prog-err-fill: rgba(242,139,130,0.20)`, `--gnc-backdrop: rgba(0,0,0,0.42)`.

## Typography (4 Integer Steps)

- **UI Font Stack**: `-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`
- **Monospace Stack**: `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`
- `--gnc-fs-md: 14px` — Brand title & popover header (`font-weight: 600`, `letter-spacing: -0.01em`)
- `--gnc-fs-base: 13px` — Page title, section headings, primary CTAs, form controls
- `--gnc-fs-sm: 12px` — Tabs, secondary buttons, combobox items, status banners, toast, option chips
- `--gnc-fs-xs: 11px` — Helper descriptions, URLs, badges/pills, meta counts, monospace URIs & steps

## Border Radii, Elevation & Heights

- **Radii (6 strict steps)**: `--gnc-r-xl: 14px` (popup frame / popover panel) · `--gnc-r-lg: 12px` (cards, drawers, toast) · `--gnc-r-md: 10px` (status & permission banners, dropdown) · `--gnc-r-sm: 8px` (segmented tracks, inputs, buttons, Bilibili trigger) · `--gnc-r-xs: 6px` (active segment pill, icon buttons, list items, chips, mini buttons, brand icon) · `--gnc-r-pill: 999px` (badges, toggle switches, YouTube/floating triggers, option chips)
- **Shadows (3 steps)**:
  - Light: `sm` `0 1px 2px rgba(15,23,42,0.08)` · `md` `0 6px 18px rgba(15,23,42,0.10)` · `lg` `0 14px 36px rgba(15,23,42,0.14)`
  - Dark: `sm` `0 1px 2px rgba(0,0,0,0.36)` · `md` `0 8px 24px rgba(0,0,0,0.45)` · `lg` `0 18px 44px rgba(0,0,0,0.54)`
- **Control Heights**: Primary CTA / YouTube trigger `36px` · Inputs / Selects / Combobox / Secondary buttons `34px` · Bilibili trigger / Mini buttons `30px` · Icon buttons `26px`

## Icon Conventions

- **Brand Logo**: Original `bili2nlm/icons/icon-48.png` (`24×24px`, `border-radius: 6px`).
- **UI Icons**: Inline SVG (`viewBox="0 0 24 24"`, `stroke-width="1.8"`, `round` caps/joins). Standard sizes: `16px` trigger document glyph (`rect x="4" y="3" width="16" height="18" rx="3"` + `M8 8h8M8 12h8M8 16h5`), `14px` actions/search/status, `12px` chevrons/check/external-link.
- **Progress Ring**: Compact circular trigger ring uses `stroke-width="2.5"` (`viewBox="0 0 36 36"`, `r="15.5"`).

## Shared Components & Code Mapping

| Component | Production Files |
| :--- | :--- |
| Popup tokens, segmented tabs, `34×20px` pill switch (`.checkbox[role="switch"]`), cards, drawers, status banners | `bili2nlm/popup/popup.html`, `bili2nlm/popup/popup.css`, `bili2nlm/popup/popup.js`, `bili2nlm/ui/extension-ui.js` |
| Shadow DOM tokens (Light & Dark), triggers, progress fill/ring, popover panel, checkable option chips, toast | `bili2nlm/ui/overlay-styles.js`, `bili2nlm/ui/clipper-ui.js` |
| Searchable notebook combobox with `最近` pill, highlighted matches, and sticky `新建` footer | `bili2nlm/ui/notebook-combobox.js` |