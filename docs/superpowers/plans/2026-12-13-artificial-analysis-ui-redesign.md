# AtlasEval Artificial Analysis–Inspired UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign AtlasEval's app shell, shared visual primitives, charts, and Overview experience into an Artificial Analysis–inspired publication-grade AI benchmark interface while preserving all 8 routes and real data integrity.

**Architecture:** Introduce an editorial serif + sans design system (`Newsreader` + `Inter` + `JetBrains Mono`) with plum/violet/lavender brand tokens in `globals.css` and `layout.tsx`, a pure tested model-family & chart-data transformation module (`src/lib/ui/model-families.ts`), a floating top pill navbar + angled lavender footer in `app-shell.tsx`, custom SVG/Recharts AA-style vertical bar and frontier scatter charts (`src/components/charts/editorial-charts.tsx`), and a modular Overview showcase (`src/app/page.tsx` + `src/components/overview/`).

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript 5.8, Tailwind CSS v4, Recharts 2.15, Lucide React, Vitest 3.

**Spec:** `docs/superpowers/specs/2026-12-13-artificial-analysis-ui-redesign-design.md`

## Global Constraints

- Zero new runtime npm dependencies; use existing Next.js Google Fonts, Tailwind CSS v4, Recharts, and Lucide icons.
- Zero fabricated scores, latency, or cost data: every chart point derives strictly from `/api/published-benchmarks` or `/api/overview`.
- Full light and dark mode compatibility (`@custom-variant dark (&:where(.dark, .dark *))`).
- Responsive across mobile, tablet, and desktop (no horizontal overflow on viewports `>= 375px`).
- Never stage or modify unrelated dirty files (`README.md`, `src/app/api/published-benchmarks/route.ts`, `benchmarks/seoul-livability-v1*`, `scripts/*seoul*`, `src/app/api/v2/`, `src/lib/v2/`).

## Review Focus

- **Empty or single-run benchmark packs:** When `/api/overview` has 0 verified runs or a pack has 1–3 models, bars and scatter plots must render cleanly without NaN axes, overlapping labels, or broken layouts.
- **Duplicate model names across effort levels:** `rilah-live-prices-v2` has 16 rows with repeated model labels (`Gemini 4 Neon` at `high`/`medium`/`low`, `Claude Opus 5.5` at `high (r1)`/`high (r2)`/`medium`/`low`); `dedupeBestPerModel` must deterministically select the highest-accuracy (or lowest-error when inverted) run per `modelId` and produce unique keys in "All Effort Runs" mode.
- **Unparseable or missing secondary/slice metrics:** Values like `"—"` for Median APE or `"0/0"` for a slice must be safely skipped (`null`) instead of rendering `NaN` bars or crashing Pareto frontier computation.
- **Long model names on narrow screens:** Angled x-axis labels must truncate gracefully without clipping outside the SVG container or causing page-level horizontal scroll.
- **Navigation active states & mobile drawer accessibility:** Floating top pill nav and mobile drawer must highlight nested routes (`/reports/[id]`), close on `Escape` and route change, and keep the Run Evaluation CTA reachable on mobile.

---

### Task 1: Model-Family Visual Registry & Chart Data Helpers (TDD)

**Files:**
- Create: `src/lib/ui/model-families.ts`
- Test: `tests/ui-model-families.test.ts`

**Interfaces:**
- Consumes: `PublishedBenchmarkPack`, `PublishedModelRow` from `@/app/api/published-benchmarks/route`
- Produces:
  - `ModelFamilyInfo`: `{ id: string; lab: string; monogram: string; color: string; darkColor: string; textOnBar: string }`
  - `resolveModelFamily(modelIdOrLabel: string): ModelFamilyInfo`
  - `parseNumericMetric(formatted: string | null | undefined): number | null`
  - `parseSliceFraction(fraction: string): { correct: number; total: number; pct: number } | null`
  - `dedupeBestPerModel(rows: readonly PublishedModelRow[], mode?: "higher" | "lower", getValue?: (r: PublishedModelRow) => number | null): PublishedModelRow[]`
  - `computeParetoFrontier<T extends { x: number; y: number }>(points: readonly T[], xBetter?: "lower" | "higher", yBetter?: "higher" | "lower"): T[]`
  - `formatEffortShort(effort: string): string`
  - `buildPackCsv(pack: PublishedBenchmarkPack): string`

- [ ] **Step 1: Write failing unit tests in `tests/ui-model-families.test.ts`**
  Cover:
  - `resolveModelFamily` mapping Gemini (Google), Claude (Anthropic), Muse (Muse), DeepSeek (DeepSeek), GPT/o3 (OpenAI), Llama (Meta), Qwen (Alibaba), Grok (xAI), Mistral (Mistral), and unknown fallback.
  - `parseNumericMetric` parsing `"17.9%"`, `"0.0%"`, `"—"`, `null`, `""`.
  - `parseSliceFraction` parsing `"14/15"`, `"0/0"` -> `null`, invalid strings -> `null`.
  - `dedupeBestPerModel` collapsing repeated `gemini-4-neon` and `claude-opus-5-5` runs by best accuracy (`"higher"`) and lowest APE (`"lower"`), skipping `null` metrics safely.
  - `computeParetoFrontier` returning non-dominated frontier points sorted by ascending `x` for lower-x/higher-y (Accuracy vs. Median APE), plus empty and single-point edge cases.
  - `buildPackCsv` escaping commas/quotes and including all slice columns.
- [ ] **Step 2: Run `npx vitest run tests/ui-model-families.test.ts` and confirm FAIL**
- [ ] **Step 3: Implement `src/lib/ui/model-families.ts`**
  Use Artificial Analysis–inspired distinct high-contrast lab colors (Anthropic terracotta `#9e5a38`, Google azure `#0284c7`, Muse violet `#7c42fe`, DeepSeek cobalt `#2563eb`, OpenAI charcoal `#1f2937`, Meta indigo `#4f46e5`, Alibaba purple `#9333ea`, Mistral orange `#ea580c`, xAI slate `#334155`, fallback `#52525b`).
- [ ] **Step 4: Run `npx vitest run tests/ui-model-families.test.ts` and confirm PASS**
- [ ] **Step 5: Commit `src/lib/ui/model-families.ts` and `tests/ui-model-families.test.ts`**

---

### Task 2: Editorial Design Tokens, Fonts, Shared Primitives & Top-Nav AppShell

**Files:**
- Modify: `src/app/layout.tsx`
- Modify: `src/app/globals.css`
- Modify: `src/components/ui/primitives.tsx`
- Modify: `src/components/app-shell.tsx`

**Interfaces:**
- Consumes: `ThemeProvider` / `useTheme` from `@/components/theme-provider`
- Produces:
  - CSS variables & theme utilities (`font-serif`, `--brand-plum`, `--brand-purple`, `--brand-purple-dark`, `--brand-purple-light`, `--brand-blue`, `--brand-yellow`, `--brand-orange`, `--brand-green-dark`, `.aa-footer-clip`)
  - Updated `PageHeader`, `Card`, `MetricCard`, `Badge`, `Button` (adding `"brand"` variant) plus new `SectionHeading` and `PillTabs` in `src/components/ui/primitives.tsx`
  - Top-navigation + angled lavender footer `AppShell` in `src/components/app-shell.tsx`

- [ ] **Step 1: Update `src/app/layout.tsx` to load `Newsreader` (`--font-serif`), `Inter` (`--font-sans`), and `JetBrains_Mono` (`--font-mono`), and update light themeColor to `#ffffff`**
- [ ] **Step 2: Update `src/app/globals.css` with Tailwind v4 `@theme inline` `--font-serif` + Artificial Analysis–inspired CSS custom properties for light & dark mode, pure white canvas (`bg-white`), crisp hairline borders, and `.aa-footer-clip`**
- [ ] **Step 3: Refine `src/components/ui/primitives.tsx`**
  - Keep all existing exported component signatures 100% backward-compatible for all 8 pages.
  - Upgrade `PageHeader` `h1` to editorial `font-serif text-3xl sm:text-4xl font-normal tracking-tight`.
  - Refine `Card` to crisp `#ffffff` / `dark:bg-neutral-950` with `#e2e2e2` / `dark:border-neutral-800` borders and `rounded-xl`.
  - Add `"brand"` button variant (deep plum `#741a67`, hover `#5b1451`) and `"plum"` badge variant.
  - Add `SectionHeading` (colored/black square marker + bold title + optional `New` pill + description + optional right action link) and `PillTabs` (clean bordered/filled segmented tabs matching Artificial Analysis's chart card tabs).
- [ ] **Step 4: Rewrite `src/components/app-shell.tsx`**
  - Sticky top header (`h-16`) with:
    - Left: Dark pill brand mark (`AtlasEval` with geometric compass icon).
    - Center (desktop `lg+`): Floating pill container (`rounded-full border border-neutral-200/90 bg-white/95 px-1.5 py-1 shadow-xs`) containing `Overview`, `Leaderboard`, `Benchmarks`, `Compare`, `Quizzes`, `Reports`, `Methodology`. Active route highlighted with subtle plum-tinted/neutral pill.
    - Right: Deep plum `Run Evaluation` CTA pill (`href="/evaluate"`), circular `ThemeToggle`, and mobile menu button (`< lg`).
  - Mobile drawer preserving full nav, `Run Evaluation` CTA, theme toggle, and `Escape`/backdrop close.
  - Main container (`mx-auto w-full max-w-[1320px] px-4 sm:px-6 lg:px-8 pt-6 pb-16`).
  - Angled-top brand footer (`clip-path` polygon, light lavender `#d8b4fe`/soft purple surface in light mode and deep plum `#1f0b20` in dark mode) with large `AtlasEval` editorial serif mark, Explore / Benchmarks / Methodology columns, and open-data zero-fabricated-scores note.
- [ ] **Step 5: Run `npm run typecheck` and verify 0 errors, then commit**

---

### Task 3: Artificial Analysis–Style Editorial Chart Components

**Files:**
- Create: `src/components/charts/editorial-charts.tsx`

**Interfaces:**
- Consumes: `resolveModelFamily`, `computeParetoFrontier`, `formatEffortShort` from `@/lib/ui/model-families`; `useTheme` from `@/components/theme-provider`; `cn` from `@/components/ui/primitives`
- Produces:
  - `EditorialBarDatum`: `{ key: string; label: string; modelId: string; effort?: string; value: number; valueLabel?: string; subtext?: string; ci95?: { lower: number; upper: number }; correct?: number; total?: number }`
  - `MiniSummaryBarChart({ data, unit, lowerIsBetter, height })` — compact 3-up hero card bar chart (clean vertical colored bars, small value atop/inside each bar, rotated abbreviated labels, hover tooltip)
  - `EditorialBarChart({ data, unit, maxDomain, lowerIsBetter, height, showLegend, emptyMessage })` — full AA-style vertical bar chart with lab-colored bars, score value printed vertically/horizontally inside top of bar (or above short bars), crisp circular monogram provider icon right under the baseline, 45° angled model + effort labels, subtle horizontal gridlines, interactive provider filter legend, and rich floating tooltip showing exact score, `correct/total`, and 95% Wilson CI
  - `FrontierScatterDatum`: `{ key: string; label: string; modelId: string; effort?: string; x: number; y: number; correct?: number; total?: number; ci95?: { lower: number; upper: number } }`
  - `FrontierScatterChart({ data, xLabel, yLabel, xUnit, yUnit, xBetter, yBetter, height })` — AA-style scatter plot with soft quadrant highlight for the best corner ("Most accurate & lowest error"), dashed Pareto frontier line, lab-colored circles with halo on hover, direct compact model labels for top frontier models, and rich tooltip
  - `SmallMultipleSliceCard({ title, subtitle, packLabel, data, onSelect })` — compact vertical bar chart card for the 2-column Benchmarks small-multiples grid

- [ ] **Step 1: Implement `src/components/charts/editorial-charts.tsx`**
  Build responsive, theme-aware SVG/Recharts components with ResizeObserver width measurement (or clean `viewBox` / `ResponsiveContainer`) so bars scale cleanly from 3 models up to 16+ runs without label overlap or horizontal page overflow. Include interactive hover state with pointer-positioned tooltip and subtle `AtlasEval` watermark in the chart canvas top-right just like AA's `Artificial Analysis` chart watermark.
- [ ] **Step 2: Run `npm run typecheck` to verify clean types, then commit**

---

### Task 4: Rebuild Overview Page & Modular Editorial Sections

**Files:**
- Create: `src/components/overview/editorial-overview.tsx`
- Modify: `src/app/page.tsx`

**Interfaces:**
- Consumes:
  - `/api/published-benchmarks` (`PublishedBenchmarkPack`)
  - `/api/overview` (`OverviewResponse`)
  - `MiniSummaryBarChart`, `EditorialBarChart`, `FrontierScatterChart`, `SmallMultipleSliceCard` from `@/components/charts/editorial-charts`
  - `resolveModelFamily`, `parseNumericMetric`, `parseSliceFraction`, `dedupeBestPerModel`, `buildPackCsv` from `@/lib/ui/model-families`
  - `SectionHeading`, `PillTabs`, `Badge`, `Button`, `Card`, `CardContent`, `EmptyState` from `@/components/ui/primitives`
  - `PerformanceTrendChart` from `@/components/charts/benchmark-charts`
- Produces:
  - Complete Artificial Analysis–inspired `/` Overview experience

- [ ] **Step 1: Create `src/components/overview/editorial-overview.tsx`** containing:
  1. **Editorial Hero Row**: Large serif `<h1>` (`Independent analysis of city & travel AI`) + subtitle on left; 2 stacked compact update/callout cards on right (`NEW · Rilah Live Prices v2` & `Seoul Livability v1 & Korea Spatial v2`, plus verifiable open-data pill strip).
  2. **Suite Pill Bar + Mode Toggle**: Deep plum active suite selector pill (`All Suites` / `Rilah Live Prices` / `Seoul Livability` / `South Korea Spatial`) + right-side segmented `Best per Model` / `All Runs` toggle.
  3. **3-Up Overview Summary Strip**: Three side-by-side mini-chart cards with colored square markers (`#5c1cfe` **Accuracy**, `#facc15` **Hallucination Rate**, `#ff7734` **Pricing Error (Median APE)**) populated from real published packs.
  4. **4-Column Feature Cards + Recent Runs Changelog**:
     - Dark charcoal card (`Rilah Live Prices v2` — 47 Qs, 16 runs, 12,432 live stays)
     - Deep emerald card (`Seoul Livability v1` — 100 Qs, 25 gu & 30 dongs, DEM/Transit)
     - Rich plum-violet gradient card (`South Korea Spatial v2` — 200 Qs, WGS-84 Haversine)
     - Crisp white **Changelog & Recent Runs** card listing latest live DB runs + published pack versions with links to `/reports`.
  5. **2-Column Sticky Left Jump-Index + Main Analytical Sections**:
     - Sticky left index (`Rilah Pricing`, `Seoul Livability`, `Korea Spatial`, `Live Evaluations`, `Slice Benchmarks`, `Open-Data Suites`) with active section tracking.
     - **Rilah Live Pricing section** (`#rilah-pricing`): Pill tabs (`Accuracy`, `Median Pricing Error`, `Accuracy vs. Error`, `Table`), provider filter dropdown, `Download CSV` button, `EditorialBarChart` / `FrontierScatterChart` / table.
     - **Seoul Livability section** (`#seoul-livability`): Pill tabs (`Accuracy`, `Hallucination Rate`, `Table`), `EditorialBarChart` + CSV download.
     - **South Korea Spatial section** (`#korea-spatial`): Pill tabs (`Accuracy`, `Hallucination Rate`, `Table`), `EditorialBarChart` + CSV download.
     - **Live Open-Data Evaluations section** (`#live-evaluations`): Pill tabs (`Top Models`, `Performance Trends`, `Recent Runs`) backed by `/api/overview` (showing AA-style bar chart of live verified runs + `PerformanceTrendChart` + table, or clean empty-state CTA to `/evaluate`).
     - **Slice Benchmarks 2-Column Small-Multiples Grid** (`#slice-benchmarks`): Pack filter pills (`All`, `Rilah Pricing`, `Seoul Livability`, `Korea Spatial`) + 2-column grid of `SmallMultipleSliceCard` charts for every slice across all 3 packs.
     - **Open-Data Suite Coverage** (`#coverage`): 3-column grid of the 6 weighted AtlasEval suites with synced item count, weight, tier badge, and link to `/benchmarks`.
- [ ] **Step 2: Wire `src/app/page.tsx` to render `<EditorialOverview />` cleanly**
- [ ] **Step 3: Run `npm run typecheck`, then commit**

---

### Task 5: Upgrade Shared `PublishedBenchmarksSection` & Polish Chart Palette

**Files:**
- Modify: `src/components/published-benchmarks-section.tsx`
- Modify: `src/components/charts/benchmark-charts.tsx`

**Interfaces:**
- Consumes: `EditorialBarChart` from `@/components/charts/editorial-charts`, `PillTabs` from `@/components/ui/primitives`, `resolveModelFamily` and `dedupeBestPerModel` from `@/lib/ui/model-families`
- Produces: Upgraded `PublishedBenchmarksSection` (used on `/leaderboard`) with Chart / Table tabs, `Best per Model` / `All Runs` toggle, and lab color dots matching the Overview page

- [ ] **Step 1: Upgrade `src/components/published-benchmarks-section.tsx`**
  Add interactive `Chart` / `Table` view tabs (defaulting to Chart + Table toggle or concise Chart above Table) using `EditorialBarChart`, lab color dots next to each model row, and `Best per Model` / `All Runs` toggle so `/leaderboard` matches the new Artificial Analysis aesthetic.
- [ ] **Step 2: Align `src/components/charts/benchmark-charts.tsx`** palette and tooltip styling subtly with the crisp hairline borders and brand colors while keeping all existing props/exports identical.
- [ ] **Step 3: Run `npm run typecheck`, then commit**

---

### Task 6: Full Verification (Tests, Typecheck, Production Build & Visual Smoke Check)

**Files:**
- Verify only (fix any issues found)

- [ ] **Step 1: Run full test suite (`npm run test`) and verify all tests pass**
- [ ] **Step 2: Run TypeScript check (`npm run typecheck`) and production build (`npm run build`) and verify exit code 0**
- [ ] **Step 3: Start dev/prod server briefly and verify HTTP 200 and clean SSR HTML on `/`, `/leaderboard`, `/benchmarks`, `/compare`, `/quizzes`, `/reports`, `/evaluate`, `/methodology`, plus `/api/overview` and `/api/published-benchmarks`**
- [ ] **Step 4: Confirm `git status` shows only intended committed changes and no accidental edits to unrelated dirty files**
