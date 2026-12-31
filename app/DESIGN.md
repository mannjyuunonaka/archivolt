---
name: Archivolt Design System
description: Extracted design system and UI specification for Archivolt (Media Manager Web App for Desktop & iPad Safari).
version: 1.0.0
---

# Archivolt DESIGN.md

## Overview

**Archivolt** is a local-first, privacy-focused media vault manager built for both **Desktop PC** and **iPad Safari (LAN / Tailscale)**, handling 40,000+ images, videos, and PDFs via virtualized scrolling and a distraction-free lightbox.

- **Visual Direction**: High-density, content-first **60-30-10 Dark Neutral UI** so photos, illustrations, and videos stand out without chrome glare.
- **Core Priorities**:
  1. **60fps Scroll & Touch Fluidity**: Virtualized grids and lightweight card borders instead of expensive per-card blurs.
  2. **Thumb-First iPad Ergonomics**: Responsive toolbars (`overflow-x-auto`, `shrink-0`), `100dvh` full-bleed viewport, safe focus outlines, and touch-friendly action targets.
  3. **Accessible Dark Contrast**: Semantic neutral surfaces paired with WCAG AA-compliant text hierarchy (`>= 4.5:1`).

---

## Colors

Defined centrally via Tailwind v4 `@theme` in `src/index.css`. Always prefer semantic CSS variables over raw hex literals in new components.

```yaml
colors:
  primitives:
    slate-975: "#0f1014"
    slate-950: "#14151a"
    slate-900: "#181920"
    slate-850: "#21222c"
    slate-800: "#232530"
    slate-750: "#2d303e"
    slate-700: "#333645"
    slate-600: "#434759"
    slate-500: "#626880"
    slate-400: "#9499aa"
    slate-300: "#b4b8c5"
    slate-100: "#f4f4f6"
  semantic:
    bg-canvas: "{colors.primitives.slate-975}"         # Main app backdrop (60%)
    bg-sunken: "{colors.primitives.slate-950}"         # Recessed inputs / filter wells
    bg-surface: "{colors.primitives.slate-900}"        # Header, sidebar, cards, modals (30%)
    bg-surface-hover: "{colors.primitives.slate-850}"
    bg-raised: "{colors.primitives.slate-800}"         # Dropdowns, elevated pills, progress tracks
    bg-raised-hover: "{colors.primitives.slate-750}"
    border-subtle: "#252732"
    border-default: "{colors.primitives.slate-700}"
    border-strong: "{colors.primitives.slate-600}"
    border-input: "{colors.primitives.slate-500}"
    text-primary: "{colors.primitives.slate-100}"
    text-secondary: "{colors.primitives.slate-300}"
    text-muted: "{colors.primitives.slate-400}"
    accent-solid: "#2563eb"                            # Primary CTA / active state (10%)
    accent-solid-hover: "#3b82f6"
    accent-subtle: "rgba(37, 99, 235, 0.16)"
    accent-border: "rgba(59, 130, 246, 0.48)"
    accent-text: "#93c5fd"
    focus-ring: "#60a5fa"
  feature-accents:
    tags-and-smart-lists: "purple-500 / purple-600"
    favorites-and-ratings: "amber-400 / amber-500"
    duplicates-and-healthy: "emerald-400 / emerald-500"
    ai-progress-gradient: "linear-gradient(90deg, #7c3aed, #ec4899)"
```

* **Legacy Consolidation Note**: Existing components still contain zinc/charcoal utility classes (`#18181b`, `#2e2e34`, `zinc-*`). When touching those files, migrate toward `--color-bg-surface` / `--color-border-default` / `slate-*` rather than introducing new raw hex shades.

---

## Typography

System-native font stack tuned for crisp Japanese + Latin rendering on Windows and iPadOS without web-font latency.

```yaml
typography:
  font-family-sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Hiragino Sans", "Noto Sans JP", sans-serif'
  base-line-height: 1.5
  numeric-utility: ".tabular-nums-ui (font-variant-numeric: tabular-nums)"
  scale:
    page-title: "text-base / text-lg font-bold tracking-tight"
    section-heading: "text-sm font-semibold"
    control-label: "text-xs font-semibold"
    badge-meta: "text-[11px] / text-xs font-medium tabular-nums-ui"
```

* Use `.tabular-nums-ui` for item counters, progress percentages, file sizes, durations, and timestamps so numbers do not jitter during live updates or playback.

---

## Layout

```yaml
layout:
  viewport: "width: 100%; height: 100dvh; overflow: hidden; overscroll-behavior: none"
  header-height: "3.5rem (--header-height)"
  responsive-toolbar:
    container: "w-full max-w-full overflow-hidden"
    right-actions: "overflow-x-auto whitespace-nowrap scrollbar-none min-w-0 shrink"
    button-items: "shrink-0 (icons always visible; labels collapse on narrow viewports)"
```

* **App Shell**: Fixed viewport (`100dvh`, `overflow: hidden`) with internal scrollable panes (`VirtualMediaGrid` & sidebar) and thin themed scrollbars (`scrollbar-width: thin`).
* **iPad / Narrow Viewports**: Header right action buttons must never clip off-screen; hide verbose button labels below `sm`/`md` while keeping touch scrolling smooth via `.scrollbar-none`.

---

## Elevation & Depth

```yaml
elevation:
  card-hairline: "0 0 0 1px oklch(1 0 0 / 0.08) (--shadow-card)"
  card-hairline-hover: "0 0 0 1px oklch(1 0 0 / 0.16) (--shadow-card-hover)"
  dialog-backdrop: "rgb(0 0 0 / 0.72) + blur(4px) (archivolt-dialog)"
  ai-dialog-backdrop: "rgb(0 0 0 / 0.82) + blur(6px)"
  lightbox-floating-controls: "bg-black/45..60 backdrop-blur-md border border-white/15"
```

* **Performance Rule**: Virtualized media cards rely on subtle hairline box-shadows and solid dark surfaces (`--color-bg-surface`)—never `backdrop-blur` inside repeating grid items. Reserve `backdrop-filter: blur(...)` for modal backdrops and Lightbox floating HUD controls.

---

## Shapes

```yaml
shapes:
  toolbar-buttons: "rounded-lg (8px)"
  media-cards: "rounded-lg / rounded-xl (8px-12px)"
  modals: "rounded-xl / rounded-2xl (12px-16px)"
  pills-and-progress: "rounded-full / 9999px"
```

---

## Motion & Micro-interaction

```yaml
motion:
  shorts-play-feedback: "shortsScaleFade 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards"
  progress-fill-transition: "inline-size 0.3s"
  ai-progress-indeterminate: "1.5s infinite linear"
  reduced-motion:
    media-query: "@media (prefers-reduced-motion: reduce)"
    animate-scale-fade: "0.01ms"
    ai-progress-duration: "10s"
```

* Interactive buttons use subtle `transition-all` / `active:scale-90` tactile feedback. All keyframe animations must honor `@media (prefers-reduced-motion: reduce)`.

---

## Voice & Content Strategy

- **Bilingual UI (`en` / `ja`)**: Full English and Japanese localization via `src/i18n/` (`useI18n()`, `t()`) on the frontend and `server/i18n.ts` (`resolveRequestLocale()`, `pickLocale()`, `lText()`) on the backend. English is the fallback default; browser locale is auto-detected on first load and persisted via `localStorage` + `archivolt_lang` cookie.
- **Locale-Aware Formatting**: Format counts, timestamps, and natural sort orders through `formatNumber()`, `formatDateTime()`, and `getIntlLocale()` so EN/JA switches update cleanly without reloading.
- **Tone & Tooltips**: Keep labels concise and natural in both languages, paired with keyboard shortcut hints in `title` tooltips (e.g., `Favorite (F)` / `お気に入り (F)`).
- **Feedback Messages**: State exact counts and actions clearly (e.g., skip counts in hierarchical tag toast notifications).
- **Non-Destructive Clarity**: Trash/delete vs permanent delete actions must be clearly distinguished in labels and confirmation UI.

---

## Components

1. **Header Toolbar (`src/App.tsx`)**:
   - Bounded by `w-full max-w-full overflow-hidden`, search bar (`min-w-[140px] max-w-md`), and horizontally scrollable right action strip with `shrink-0` icon+label buttons.
2. **Virtualized Media Cards (`src/components/VirtualMediaGrid.tsx`)**:
   - Must carry `data-media-card="true"` so HTML5 drag-and-drop and rubber-band marquee selection remain mutually exclusive.
   - Support crisp aspect-ratio containment, selection rings, favorite stars, and tag badges.
3. **Media Lightbox (`src/components/MediaLightbox.tsx`)**:
   - Full-bleed black stage (`bg-black`), iPad touch/swipe navigation, custom video controls (avoiding native Safari controls pause quirks), floating right-edge thumb actions, and single-page/spread PDF stage.
4. **Native Dialog Modals (`dialog.archivolt-dialog`)**:
   - Use native `<dialog>` with `overscroll-behavior: contain` and centralized backdrop styling from `src/index.css`.
5. **Focus Visibility**:
   - Global `:focus-visible` rule applies `2px solid var(--color-focus-ring)` with `outline-offset: 2px`—never suppress outlines without replacing them.

---

## Do's and Don'ts

### Do's
- **Do** use `@theme` semantic variables (`--color-bg-canvas`, `--color-bg-surface`, `--color-border-default`, `--color-accent-solid`, etc.) for all new UI work.
- **Do** use `.tabular-nums-ui` on counters, sizes, durations, and percentages.
- **Do** test narrow/iPad header widths so action buttons scroll cleanly without clipping.
- **Do** keep `:focus-visible` keyboard accessibility and `prefers-reduced-motion` support intact.

### Don'ts
- **Don't** put `backdrop-blur` or heavy shadows on individual cards inside the 40k-item `VirtualMediaGrid` (hurts iPad Safari scroll fps).
- **Don't** add `user-select: none` globally in a way that breaks `<input>`, `<textarea>`, or `<select>` text editing.
- **Don't** render custom UI toggles for internal DevTools privacy mode (`?__dt_privacy=1`); keep DevTools masking strictly invisible to users.
