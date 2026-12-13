# AtlasEval Artificial Analysis–Inspired Interface Redesign

**Date:** 2026-12-13
**Status:** Approved

## Intent & Why

AtlasEval currently presents itself as an internal left-sidebar dashboard. The goal of this redesign is to elevate it into a crisp, publication-grade public AI benchmark site inspired by the layout architecture, editorial typography, and chart craft of Artificial Analysis — while preserving 100% of AtlasEval's real data, existing routes, and reproducible open-data integrity.

## Goals, Non-Goals & Anti-Goals

- **Goals:**
  - Replace the left dashboard sidebar with a floating top pill navbar and angled lavender/plum editorial footer across the entire app.
  - Introduce editorial serif display typography (`Newsreader`) paired with clean sans-serif UI text (`Inter`) and tabular numerals (`JetBrains Mono` / `tabular-nums`), plus crisp hairline borders and a deep plum / violet / lavender brand palette with full light and dark mode support.
  - Build reusable Artificial Analysis–style analytical charts: provider-colored vertical bar charts (with score values embedded inside/atop bars, provider monogram badges below the axis, 45° angled model labels, and Wilson CI hover tooltips) plus a frontier scatter plot (`Accuracy vs. Error`).
  - Rebuild the Overview page (`/`) as an editorial benchmark showcase featuring a serif hero + update cards, suite switcher & `Best per Model` / `All Runs` toggle, 3-up mini-chart summary strip, 4-column feature cards + recent runs changelog, sticky left jump-index, tabbed benchmark analytical sections, and a 2-column small-multiples slice grid.
  - Keep all 8 existing routes (`/`, `/leaderboard`, `/benchmarks`, `/quizzes`, `/compare`, `/reports`, `/evaluate`, `/methodology`) working seamlessly with the new shell and upgraded primitives.
- **Non-Goals:**
  - Changing backend database schemas, benchmark grading logic, or API contracts.
  - Copying Artificial Analysis's proprietary brand marks, proprietary font files (`suisseIntl` / `victorSerifBasic`), or copy.
- **Anti-Goals:**
  - Never invent, interpolate, or hardcode fake model scores, latency, or cost numbers. Every chart bar and point must come strictly from `/api/published-benchmarks` or `/api/overview`.
  - Never break dark mode or mobile responsiveness.

## Constraints

- Next.js 15 App Router, React 19, Tailwind CSS v4, Recharts, Lucide React — zero new heavy runtime dependencies.
- All 162 existing Vitest tests, TypeScript (`npm run typecheck`), and production build (`npm run build`) must pass.
- Leave unrelated untracked/modified files in the repo untouched when committing.

## Approaches Considered

1. **Full-site reskin with shared editorial design system (Selected):** Replace `AppShell` with the floating top pill navbar + angled footer, upgrade `globals.css`, `layout.tsx`, and `primitives.tsx` so all 8 pages inherit the publication aesthetic, add dedicated AA-style chart components (`editorial-charts.tsx`), and rebuild `/` into the full editorial analytical showcase.
   - *Trade-off:* Slightly broader surface than a landing-only change, but avoids jarring visual discontinuity when navigating between Overview, Leaderboard, Compare, and Methodology.
2. **Landing-page showcase only:** Redesign `/` while keeping the existing sidebar and neutral dashboard styling on inner pages.
   - *Trade-off:* Faster, but leaves the app feeling split between two unrelated designs.
3. **Static dashboard HTML replica:** Build an isolated standalone HTML view outside the Next.js routes.
   - *Trade-off:* Disconnects from live `/api/overview`, `/api/published-benchmarks`, and interactive evaluation workflows.

## Architecture & Component Calls

- **Typography (`src/app/layout.tsx`, `src/app/globals.css`):** Load Google Fonts `Newsreader` (`--font-serif`), `Inter` (`--font-sans`), and `JetBrains_Mono` (`--font-mono`). Define brand tokens (`--brand-plum`, `--brand-purple`, `--brand-purple-dark`, `--brand-purple-light`, `--brand-emerald`, `--brand-blue`, `--brand-yellow`, `--brand-orange`) for light and dark themes.
- **Model Family Visual Registry (`src/lib/ui/model-families.ts`):** Pure, unit-tested helper mapping any model label/ID (`gemini`, `claude`, `muse`, `deepseek`, `gpt`/`openai`, `llama`/`meta`, `qwen`, `grok`, `mistral`, fallback) to a consistent lab name, distinct bar fill color, short monogram badge (`G`, `A`, `M`, `D`, `O`, etc.), and best-per-model / slice-parsing helpers.
- **App Shell (`src/components/app-shell.tsx`):** Sticky top header with dark AtlasEval pill logo, centered floating pill navigation (`Overview`, `Leaderboard`, `Benchmarks`, `Compare`, `Quizzes`, `Reports`, `Methodology`), right-side plum `Run Evaluation` pill CTA + theme toggle + mobile menu drawer, and angled-top lavender/plum footer.
- **Shared UI Primitives (`src/components/ui/primitives.tsx`):** Refine `PageHeader` (editorial serif `h1`), `Card` (crisp hairline border, subtle hover), `MetricCard`, `Badge`, `Button` (including plum accent primary option), and add `SectionHeading` (square accent marker + title + right action) and `PillTabs`.
- **Editorial Analytical Charts (`src/components/charts/editorial-charts.tsx`):**
  - `MiniSummaryBarChart`: Compact AA-style vertical bar chart for the 3-up hero summary cards.
  - `EditorialBarChart`: Full-width vertical bar chart with embedded bar value labels, lab-colored bars, bottom monogram badges, angled model + effort tick labels, provider legend pills, and interactive hover tooltips showing score, raw counts, and 95% Wilson CI.
  - `FrontierScatterChart`: Interactive 2D scatter plot (e.g., Accuracy vs. Median Pricing Error) with lab-colored markers, Pareto-frontier dashed step line, and hover tooltips.
  - `SmallMultipleSliceCard`: Compact vertical bar chart card for individual benchmark slices in the 2-column Benchmarks grid.
- **Overview Showcase (`src/app/page.tsx` + `src/components/overview/`):**
  - Editorial hero + update callout cards.
  - Domain/suite filter pill + `Best per Model` / `All Effort Runs` segmented toggle.
  - 3-up mini-bar summary strip (`Accuracy`, `Hallucination Rate`, `Pricing Error`).
  - 4-column feature cards (Rilah Live Prices v2, Seoul Livability v1, South Korea Spatial v2) + Recent Runs Changelog card.
  - Sticky left jump-index + analytical sections for Rilah Live Pricing, Seoul Livability, South Korea Spatial, Live Open-Data Evaluations, 2-column Small-Multiples Slice Benchmarks, and 6-suite Dataset Coverage.
- **Published Benchmarks Section (`src/components/published-benchmarks-section.tsx`):** Upgrade the shared published packs widget (also used on `/leaderboard`) with an interactive Chart / Table view toggle using `EditorialBarChart` and provider-colored badges.
