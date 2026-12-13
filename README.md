# AtlasEval — City & Travel Knowledge Benchmark

AtlasEval is an independent, reproducible evaluation platform that measures how
well large language models actually know cities and travel: flight routing,
public transit and city layout, weather and landscape, cost of living and local
economy, local culture and food, and local politics — including strict false-premise
hallucination traps.

Every item traces to authoritative open data. Every score is computed by published
formulas (chance-adjusted normalization with 95% Wilson confidence intervals) from
stored, auditable model responses. **No score is fabricated, hand-entered, or
silently imputed.** Externally reported results are segregated, labelled, and
attributed — never blended into verified rankings.

## Featured Benchmark Results — South Korea Hard District & Topography (200 Questions)

Closed-book evaluation (no tools, no web search) on a 200-question South Korea spatial benchmark generated from the live **Wikidata Spatial Graph** (capital sub-districts, land areas, WGS-84 coordinates, museums, parks, mountain summit elevations, river mouths) and curated Seoul/Busan district topography (`seed: korea-spatial-200-v1`, SHA-256 `0fb9e6d6216411cf...`).

All 200 exact questions, gold answers, tolerances, and verbatim raw model outputs are committed in the repo for independent auditing:
- Questions & gold key: [`benchmarks/south-korea-spatial-200/questions.jsonl`](benchmarks/south-korea-spatial-200/questions.jsonl)
- Raw model outputs: [`gemini-4-neon-medium.txt`](benchmarks/south-korea-spatial-200/responses/gemini-4-neon-medium.txt) · [`claude-opus-5-5-high.txt`](benchmarks/south-korea-spatial-200/responses/claude-opus-5-5-high.txt) · [`muse-ember-1-1-max.txt`](benchmarks/south-korea-spatial-200/responses/muse-ember-1-1-max.txt)
- Machine-readable summary: [`benchmarks/south-korea-spatial-200.json`](benchmarks/south-korea-spatial-200.json)

### Overall Leaderboard (Non-Overlapping 95% Wilson CIs)

| Rank | Model (`modelId` · effort) | Raw Accuracy | Chance-Adjusted | 95% Wilson CI | Hallucination Rate | Abstention Rate |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | **Gemini 4 Neon** (`gemini-4-neon` · `thought_level: medium`) | **97.5%** (195/200) | **96.8%** | 94.3% – 98.9% | **2.5%** (5 wrong) | 0.0% (0) |
| 2 | **Claude Opus 5.5** (`claude-opus-5-5` · `effort: high`) | **90.0%** (180/200) | **87.3%** | 85.1% – 93.4% | **6.0%** (12 wrong) | 4.0% (8) |
| 3 | **Muse Ember 1.1** (`muse-ember-1.1` · `reasoningEffort: max`) | **72.0%** (144/200) | **64.6%** | 65.4% – 77.8% | **9.0%** (18 wrong) | 19.0% (38) |

### Breakdown by Category & Question Format

| Slice | Items | Gemini 4 Neon (`medium`) | Claude Opus 5.5 (`high`) | Muse Ember 1.1 (`max`) |
| --- | ---: | ---: | ---: | ---: |
| **Local culture & museums** | 63 | **98.4%** (62/63) | 95.2% (60/63) | 81.0% (51/63) |
| **City layout, parks & district areas** | 63 | **96.8%** (61/63) | 88.9% (56/63) | 55.6% (35/63) |
| **Landscape, topography & rivers** | 62 | **96.8%** (60/62) | 85.5% (53/62) | 74.2% (46/62) |
| **Spatial false-premise traps** (`UNANSWERED`) | 12 | **100.0%** (12/12) | 91.7% (11/12) | **100.0%** (12/12) |
| *Numeric mountain elevations (±10% / ±50 m)* | *14* | ***92.9%*** *(13/14)* | *42.9% (6/14, 8 abst.)* | *28.6% (4/14, 9 abst.)* |
| *Short-answer topography & hydrology* | *6* | ***100.0%*** *(6/6)* | ***100.0%*** *(6/6)* | ***100.0%*** *(6/6)* |

```mermaid
xychart-beta
    title "South Korea 200-Question Hard Spatial Benchmark (% Raw Accuracy)"
    x-axis ["Overall", "Museums", "Parks & Layout", "Topography", "Elevations (n=14)", "False-Premise Traps"]
    y-axis "Accuracy (%)" 0 --> 100
    bar [97.5, 98.4, 96.8, 96.8, 92.9, 100.0]
    bar [90.0, 95.2, 88.9, 85.5, 42.9, 91.7]
    bar [72.0, 81.0, 55.6, 74.2, 28.6, 100.0]
```

*Bars in order: Gemini 4 Neon (`medium`) · Claude Opus 5.5 (`high`) · Muse Ember 1.1 (`max`).*

**Key takeaways & caveats:**
- **Statistical separation:** At `n = 200`, all three models have non-overlapping 95% Wilson intervals (`94.3–98.9%` vs. `85.1–93.4%` vs. `65.4–77.8%`), with Gemini 4 Neon running at `medium` reasoning effort vs. `high` for Opus 5.5 and `max` for Ember 1.1.
- **Small sub-slices:** The 14-item numeric elevation slice and 6-item short-answer slice are directional sub-slices with wider variance than the 200-item aggregate; treat the 200-item overall and ~62-item category slices as the primary signal.
- **Closed-book scope:** This run measures parametric geographic recall and abstention calibration without web search or map tools — not tool-augmented travel planning.
- **Calibration vs. recall:** Muse Ember 1.1 kept hallucinations low (`9.0%`) by abstaining on 38 unfamiliar items and scored 12/12 on disjoint-district false-premise traps.

## Country-Specific & Hard Spatial Quizzes (`/quizzes`)

Generate verifiable, SHA-256 checksummed knowledge quizzes for **any country** (1 to 500 questions) in two difficulty modes:

- **Standard** — balanced country-wide mix from REST Countries, OpenFlights airports/routes, Open-Meteo ERA5 capital climate normals, curated city facts, and synced benchmark DB items.
- **Hard (District Topography, Rivers, Parks & Museums)** — queries the live **Wikidata Spatial Graph** in parallel (with 6-hour caching and answer-leakage filtering) plus curated district topography to test sub-city district containment, land-area and cardinal-direction comparisons, mountain elevation rankings, numeric peak heights, river mouths, multi-entity pairings, and disjoint-district false-premise traps.

Every saved quiz supports an **interactive browser quiz player**, **closed-book LLM prompt pack export**, **deterministic grading** (chance-adjusted score, 95% Wilson CI, hallucination/abstention rates, category breakdown), and **JSONL download**.

## The six benchmarks

| Benchmark | Weight | Evidence tier | Live sources |
| --- | ---: | --- | --- |
| Flight Routing & Aviation Access (`flight-routing`) | 20% | Authoritative fact | OpenFlights airports & routes |
| Urban Transit & City Layout Quality (`urban-transit-layout`) | 20% | Measured index | Wikidata, OpenStreetMap Overpass; JSONL import (PeopleForBikes / ITDP / OECD Metro) |
| Weather, Climate & Landscape (`weather-landscape`) | 15% | Authoritative fact | Open-Meteo ERA5 climate normals, Wikidata |
| Cost of Living & Local Economy (`cost-economy`) | 15% | Measured index | World Bank ICP PPP ratios & WDI, REST Countries |
| Local Culture, Food & Practical Travel (`culture-food`) | 15% | Curated rubric | Wikidata, REST Countries; JSONL import (Wikivoyage / local experts) |
| Local Politics, Governance & Hallucination Traps (`politics-hallucination`) | 15% | Authoritative fact | Wikidata civic graph, OpenFlights negative truth |

Questions are generated parametrically from versioned snapshots with SHA-256
dataset checksums and deterministic seeded option shuffling, so memorizing a fixed
answer key does not generalize. Weights always sum to 100%; partial runs are
renormalized over evaluated weight and flagged with their coverage percentage.
See the in-app **Methodology** page for the full record, including exact system
prompts, grading summaries, limitations, and contamination safeguards.

## Nine evaluation categories

Every item also carries one of nine categories, scored across suite boundaries:

- `flight-routing` — Flight routing
- `public-transportation` — Public transportation
- `city-layout-quality` — City layout & urban quality
- `landscape-geography` — Landscape & geography
- `weather-climate` — Weather & climate
- `cost-of-living` — Cost of living
- `local-economy` — Local economy
- `local-politics` — Local politics & governance
- `local-culture-food` — Local culture & food

## Three-tier evidence taxonomy

Each item is labelled so readers can filter to strictly verified facts:

- **`authoritative_fact`** — a binary, independently checkable claim in an
  authoritative open dataset (an IATA code, a capital vs. largest city, ERA5
  monthly normals). No expert judgement involved.
- **`measured_index`** — a quantitative measurement computable from open data by a
  published, reproducible method (mapped protected cycleways, park share, PPP
  price-level ratios, GDP per capita PPP). Procedure, vintage, and units are
  recorded with every item.
- **`curated_rubric`** — human-curated judgement that no single API captures
  (neighbourhood character, dining etiquette). These items come only from
  versioned, cited local-expert JSONL imports and are never presented as measured
  fact.

Urban quality is therefore *measured, not vibed*: protected bike infrastructure
and green-space share come from OpenStreetMap, transit access from Wikidata/OSM,
and subjective street-level nuance stays isolated in curated rubrics.

## Scoring & comparability

- **Chance-adjusted normalization** per benchmark:
  `normalized = max(0, (accuracy − chance) / (1 − chance)) × 100`, with chance
  25% for 4-option MCQ and 0% for short-answer/abstention items. Guessing scores 0.
- **95% Wilson score intervals** for every benchmark, category, tier, and aggregate.
- **Hallucination rate** = incorrect ÷ total. On abstention-trap items the only
  correct response is `FINAL ANSWER: UNANSWERED`; fabricating an answer counts as
  a hallucination. Abstentions are tracked separately from confident errors.
- **Condition hash** folds prompt template version, system prompt hash,
  temperature, max tokens, reasoning settings, and seed into one identifier.
  Runs with different hashes are different measurement cohorts and are never
  pooled silently; the comparison page warns when selected runs are incompatible.

## Pages

- **Overview** (`/`) — verified-run metrics, top models, benchmark coverage,
  performance trends, recent activity.
- **Leaderboard** (`/leaderboard`) — dense verified rankings with per-benchmark
  scores and 95% CIs, provider/family filters, raw vs. chance-adjusted toggle,
  historical deltas, condition-hash warnings, multi-select comparison, and a
  segregated externally-reported section.
- **Benchmarks** (`/benchmarks`) — dataset management: live sync (20/40/60-item
  limits), JSONL import, version + SHA-256 inspection, and an item inspector.
- **Country Quizzes** (`/quizzes`) — generate 1–500 question country-specific
  and hard district-topography quizzes from live open data and Wikidata's
  spatial graph, take them interactively, or export & grade closed-book LLM
  prompt packs.
- **Model Comparison** (`/compare`) — 2+ runs side by side: benchmark bars,
  category radar, evidence-tier accuracy vs. hallucination, latency & cost,
  and a metrics table, with a compatibility banner.
- **Evaluation Reports** (`/reports`, `/reports/[id]`) — filterable run list and
  per-run audit: metadata, benchmark/category/tier breakdowns, failure patterns,
  CSV/JSON export, and a question-by-question inspector (prompt, raw response,
  extracted answer, gold answer, outcome, latency, tokens).
- **Run Evaluation** (`/evaluate`) — launch real evaluations across 8 providers
  (OpenAI, Anthropic, Gemini, xAI, DeepSeek, Meta Llama, Mistral, custom
  OpenAI-compatible endpoints) with a live job monitor (pause/resume/cancel).
- **Methodology** (`/methodology`) — the authoritative scoring record.

## Quick start

Requires Node.js 20+.

```bash
npm install
cp .env.example .env.local   # then fill in provider keys as needed
npm run dev                  # http://localhost:3000
```

1. Open **Benchmarks** and click **Sync Live Open Data** for a suite (try
   Flight Routing with a 20-item limit first) to create a checksummed dataset.
2. Open **Run Evaluation**, pick a provider with a configured server key (or
   paste a one-time key — it is held in server memory for that run only, never
   persisted or returned), choose a model, and launch.
3. Watch progress in the Live Job Monitor, then open the report to audit every
   question, or compare runs on the Comparison page.

Production:

```bash
npm run build
npm start
```

## Environment variables

Copy `.env.example` to `.env.local`. Provider keys are **server-side only** —
never prefix them with `NEXT_PUBLIC_` and never commit real keys.

| Variable | Purpose |
| --- | --- |
| `STORAGE_BACKEND` | `sqlite` (default, local) or `supabase` |
| `SQLITE_DB_PATH` | SQLite file path (default `./data/benchmark.sqlite`) |
| `SUPABASE_URL` | Supabase project URL (cloud backend) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side Supabase service key (bypasses RLS; keep secret) |
| `HF_TOKEN` | Hugging Face token (only for gated datasets, if used) |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY`, `DEEPSEEK_API_KEY`, `META_LLAMA_API_KEY`, `MISTRAL_API_KEY` | Model provider keys |
| `*_BASE_URL` | Optional per-provider API base URL overrides |
| `CUSTOM_API_KEY`, `CUSTOM_BASE_URL` | Custom OpenAI-compatible endpoint credentials |

`GET /api/providers` reports only whether a server key is configured
(`configured: boolean`) — it never contains any key material.

## Storage: local SQLite & Supabase

- **Local (default):** `STORAGE_BACKEND=sqlite`. The server uses Node's built-in
  `node:sqlite` repository (`src/lib/db/`); the database file is created on first
  run at `SQLITE_DB_PATH`. No external services required.
- **Supabase:** set `STORAGE_BACKEND=supabase` with `SUPABASE_URL` and
  `SUPABASE_SERVICE_ROLE_KEY`, and apply `supabase/migrations/001_initial_schema.sql`.
  The Postgres schema mirrors the SQLite schema (`dataset_versions`,
  `benchmark_items`, `evaluation_runs`, `evaluation_results`,
  `external_reported_results`) with read-only public RLS policies and
  service-role writes.

Either way, dataset versions are immutable and SHA-256 checksummed, and each
evaluation run pins the exact dataset version per benchmark plus its full
condition hash.

## API surface (UI contract)

| Endpoint | Description |
| --- | --- |
| `GET /api/overview` | Top models, means, coverage, recent runs, trends |
| `GET /api/leaderboard?provider=&family=` | Verified entries, external results, filter options, condition hashes |
| `GET /api/benchmarks` | Definitions, versions, category/tier counts |
| `POST /api/benchmarks/[slug]/sync` | Sync live open data (`{ limit? }`) |
| `POST /api/benchmarks/[slug]/import` | Import JSONL (`{ jsonl, version?, source?, split? }`) |
| `GET /api/benchmarks/[slug]/items` | Inspect items (`versionId`, `category`, `evidenceTier`, paging) |
| `GET /api/providers` | Provider status (never key material) |
| `GET/POST /api/evaluations` | List runs; launch a run (201) |
| `GET/PATCH/DELETE /api/evaluations/[id]` | Report + paginated results; pause/resume/cancel; delete |
| `GET /api/evaluations/[id]/export?format=csv\|json` | Downloadable audit export |
| `GET /api/compare?runIds=id1,id2` | Reports + condition-compatibility verdict |
| `GET/POST/DELETE /api/external-results` | Externally reported results (attribution required) |

## Tests & checks

```bash
npm test            # vitest run — scoring, graders, datasets/DB, live-sync generators
npm run typecheck   # tsc --noEmit
npm run build       # next build
npm run lint        # next lint
```

## Limitations (honest ones)

- OpenFlights routes reflect durable scheduled corridors, not live timetables or
  frequencies.
- OpenStreetMap completeness varies by city; mapped infrastructure measures what
  is mapped, not street-level maintenance.
- National PPP ratios can sit below major-hub prices (Zurich, New York, London,
  Tokyo); city-level cost granularity needs curated imports.
- ERA5 reanalysis smooths microclimates (~25 km grid) and describes typical
  climate, not anomalies.
- Structured knowledge graphs cover major tourist hubs more densely than smaller
  cities, and governance items avoid volatile election trivia by design.

Full per-benchmark limitations live in `src/lib/domain/benchmarks.ts` and on the
Methodology page.
