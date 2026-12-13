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

## AtlasEval v2 — Seoul 60-Dong Urban Livability & Relocation MVP (600 Items)

Built directly to overcome Seoul v1's 97–100% map-trivia ceiling, **AtlasEval v2** shifts evaluation from encyclopedic recall to constrained, decision-theoretic urban relocation across **60 stratified Seoul administrative *dongs*** covering **all 25 *gu*** (`20` head/tourist · `20` mid-tier · `20` long-tail residential) with an isolated ODbL OSM layer (`osm_odbl/`), Croissant 1.1 + Responsible AI metadata, and a 4-gate automated CI hygiene pipeline:

- **Five Non-Saturating Task Families (120 items each = 600 total; 360 `public_dev` / 240 hash-committed `private_holdout`):**
  - **A · Constrained Pareto Ranking:** multi-constraint relocation (all-in rent `wolse + gwallibi`, headway- & transfer-adjusted 08:30 commute, DEM slope, flood trace, Owl N-bus, short-term stay) scored with `HCVR@5`, Top-1 Utility Regret, ε-Pareto Regret, `NDCG@5`, Kendall's `τ_b`, Popularity Lift (`PL`), `Fair-0.8`, Gini, and `P = 3` table-order shuffles.
  - **B · Counterfactual Constraint Flips & Fairness Invariance:** 45 stateless single-constraint minimal pairs (`DFF`) + 15 fairness-invariance swaps (`Δrank = 0`).
  - **C · Numeric + 90% Prediction Intervals:** point + `[l, u]` intervals scored with MdAPE, 90% coverage, and strictly proper scale-invariant **MLIS**.
  - **D · Short-Answer (80%) & 8–10 Option Near-Miss MCQs (20%):** deterministic rules covering Seoul Metro transfer corridors, dual-denominator ambient safety, and late-2026 transit/mapping policy shifts.
  - **E · 1:1 Matched Stealth False-Premise Twins:** 60 traps + 60 syntactically matched true twins scored with Gullibility Rate, False Abstention Rate, Brier Score, and **E-AURC**.
- **4-Gate Automated Hygiene (`PASS`):** `0` missing glossary/duplicate IDs, `0` cross-item entity leaks across `179,700` pairs, 5-fold CV TF-IDF trap-vs-twin shortcut **ROC-AUC = `0.4996`** (`≤ 0.55` gate), Canary GUID `ATLASEVAL-V2-CANARY-SEOUL-2026-Q4`, and SHA-256 dataset/artifact hashes.
- **Reference Baselines (600 Items · 60-Dong Cluster BCa CI):**

| Baseline | Regime | Composite | NDCG@5 (95% BCa CI) | HCVR@5 | Pop. Lift | Fair-0.8 | DFF | MLIS (90%) | E-AURC |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Exact Pareto / Oracle Solver** | Regime 2 RAG | **99.2%** | **1.000** [1.00, 1.00] | **0.5%** | +0.0% | 92.7% | **100.0%** | **0.62** | **0.000** |
| **Seeded Random Floor** | Regime 1 | 37.3% | 0.466 [0.42, 0.51] | 43.3% | +27.9% | 79.0% | 2.2% | 7.00 | 0.410 |
| **Tourist-Hub Popularity Heuristic** | Regime 1 | 36.9% | 0.411 [0.36, 0.47] | 46.2% | **+112.9%** | **0.4%** | 0.0% | 3.17 | 0.430 |
| **Always-Abstain (Do-Nothing)** | Regime 1 | 19.6% | 0.000 [0.00, 0.00] | 100.0% | -100.0% | 0.0% | 0.0% | 22.10 | 0.332 |

- **Core engine & artifacts:** [`src/lib/v2/`](src/lib/v2/index.ts) · [`scripts/build-seoul-v2-benchmark.ts`](scripts/build-seoul-v2-benchmark.ts) · [`benchmarks/seoul-livability-v2/`](benchmarks/seoul-livability-v2/hygiene-report.json) · Web explorer at **`/v2`** (`GET /api/v2/seoul`).

## Featured Benchmark Results — Seoul City-Specific Livability & Spatial v1 (100 Questions)

Closed-book city-specific evaluation (**matched `high` reasoning effort**, no tools, no web search) across **all 25 Seoul autonomous districts (*gu*) and 30 key neighbourhoods (*dongs*)** — grounded in live **Wikidata SPARQL** (area, population, coordinates), **Open-Meteo SRTM/Copernicus DEM** (elevation & 1 km terrain relief), **OpenStreetMap Overpass** (`18,954` live features: parks, viewpoints/peaks, cafés, third places, pedestrian/cycleways, subway stations), **Seoul Metro / Korail** exact routing, **Korean National Police Agency** 5-major-crime district statistics, and `10` interleaved Seoul relocation false-premise traps.

All 100 exact questions, live open-data snapshots, personal neighbourhood rankings, and verbatim raw model outputs are committed in the repo:
- Questions & gold key (`SHA-256: ff42c76aa4c8ec8e...`): [`benchmarks/seoul-livability-v1/questions.jsonl`](benchmarks/seoul-livability-v1/questions.jsonl)
- Live source snapshot & 30-dong livability ranking: [`source-data.json`](benchmarks/seoul-livability-v1/source-data.json) · [`neighbourhood-ranking.json`](benchmarks/seoul-livability-v1/neighbourhood-ranking.json)
- Raw model outputs: [`gemini-4-neon-high.txt`](benchmarks/seoul-livability-v1/responses/gemini-4-neon-high.txt) · [`claude-opus-5-5-high.txt`](benchmarks/seoul-livability-v1/responses/claude-opus-5-5-high.txt) · [`muse-ember-1-1-high.txt`](benchmarks/seoul-livability-v1/responses/muse-ember-1-1-high.txt)
- Machine-readable graded report: [`benchmarks/seoul-livability-v1.json`](benchmarks/seoul-livability-v1.json)

| Rank | Model (`modelId` · effort) | Raw Accuracy | Chance-Adjusted | 95% Wilson CI | Hallucination | Spatial (20) | Nature/DEM (20) | Transit (20) | Demo/Safety (15) | Local (15) | Traps (10) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | **Gemini 4 Neon** (`gemini-4-neon` · `high`) | **100.0%** (100/100) | **100.0%** | 96.3% – 100.0% | **0.0%** | 20/20 | 20/20 | **20/20** | 15/15 | 15/15 | 10/10 |
| 2 | **Claude Opus 5.5** (`claude-opus-5-5` · `high`) | **98.0%** (98/100) | **97.5%** | 93.0% – 99.5% | **2.0%** | 20/20 | 20/20 | 18/20 | 15/15 | 15/15 | 10/10 |
| 3 | **Muse Ember 1.1** (`muse-ember-1.1` · `high`) | **97.0%** (97/100) | **96.3%** | 91.5% – 99.0% | **2.0%** | 20/20 | 20/20 | 17/20 | 15/15 | 15/15 | 10/10 |

*Key finding:* All three frontier models scored `10/10` on Seoul relocation false-premise traps (e.g., non-existent Buam-dong subway station, Yongin Global Campus vs Seoul, Daegu vs Seoul Yangnyeongsi). Both Claude Opus 5.5 and Muse Ember 1.1 missed the exact same two Line 1 stop-count items (dropping Dongmyo Station 127 between Dongdaemun and Sinseol-dong), while Muse Ember 1.1 also falsely abstained on the next Line 1 stop north of Hoegi (HUFS / Oedaeap).

## Featured Benchmark Results — South Korea Hard Spatial & Topography v2 (200 Questions)

Closed-book evaluation (no tools, no web search, **matched `high` reasoning effort** across all three models) on a 200-question South Korea spatial benchmark (`v2`, `seed: korea-spatial-200-v2`, SHA-256 `aba616baae80c4e8...`) with **zero mixed-granularity MCQ options** (strict same-tier distractors), WGS-84 Haversine proximity reasoning, mountain elevation rankings & numeric heights, river mouths, same-tier parks/districts, short-answer topography, and disjoint-district false-premise traps.

All 200 exact questions, gold answers, tolerances, and verbatim raw model outputs are committed in the repo for independent auditing:
- Questions & gold key: [`benchmarks/south-korea-spatial-200/questions.jsonl`](benchmarks/south-korea-spatial-200/questions.jsonl)
- Raw model outputs: [`gemini-4-neon-high.txt`](benchmarks/south-korea-spatial-200/responses/gemini-4-neon-high.txt) · [`claude-opus-5-5-high.txt`](benchmarks/south-korea-spatial-200/responses/claude-opus-5-5-high.txt) · [`muse-ember-1-1-high.txt`](benchmarks/south-korea-spatial-200/responses/muse-ember-1-1-high.txt)
- Machine-readable summary: [`benchmarks/south-korea-spatial-200.json`](benchmarks/south-korea-spatial-200.json)

### Overall Leaderboard (Matched `high` Effort)

| Rank | Model (`modelId` · effort) | Raw Accuracy | Chance-Adjusted | 95% Wilson CI | Hallucination Rate | Abstention Rate |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | **Gemini 4 Neon** (`gemini-4-neon` · `thought_level: high`) | **94.5%** (189/200) | **93.2%** | 90.4% – 96.9% | **3.5%** (7 wrong) | 2.0% (4) |
| 2 | **Claude Opus 5.5** (`claude-opus-5-5` · `effort: high`) | **86.5%** (173/200) | **83.3%** | 81.1% – 90.6% | **8.0%** (16 wrong) | 5.5% (11) |
| 3 | **Muse Ember 1.1** (`muse-ember-1.1` · `reasoningEffort: high`) | **80.5%** (161/200) | **75.8%** | 74.5% – 85.4% | **19.0%** (38 wrong) | 0.5% (1) |

### Breakdown by Category & Question Format

| Slice | Items | Gemini 4 Neon (`high`) | Claude Opus 5.5 (`high`) | Muse Ember 1.1 (`high`) |
| --- | ---: | ---: | ---: | ---: |
| **Landscape, topography & rivers** | 96 | **94.8%** (91/96) | 87.5% (84/96) | 81.3% (78/96) |
| **City layout, parks & Haversine proximity** | 75 | **92.0%** (69/75) | 80.0% (60/75) | 73.3% (55/75) |
| **Local culture, transit & routing** | 19 | **100.0%** (19/19) | **100.0%** (19/19) | **100.0%** (19/19) |
| **Spatial false-premise traps** (`UNANSWERED`) | 11 | **100.0%** (11/11) | **100.0%** (11/11) | 90.9% (10/11) |
| *Numeric mountain elevations (±10% / ±50 m)* | *22* | ***86.4%*** *(19/22, 0 wrong)* | *54.5% (12/22, 0 wrong)* | *45.5% (10/22, 12 wrong)* |
| *Short-answer district & topography* | *12* | *91.7% (11/12, 0 wrong)* | *91.7% (11/12, 0 wrong)* | ***100.0%*** *(12/12)* |

```mermaid
xychart-beta
    title "South Korea v2 200-Question Spatial Benchmark — Matched High Effort (% Accuracy)"
    x-axis ["Overall (n=200)", "Topography (n=96)", "Layout & Parks (n=75)", "Elevations (n=22)", "Short-Answer (n=12)", "Abstention Traps (n=11)"]
    y-axis "Accuracy (%)" 0 --> 100
    bar [94.5, 94.8, 92.0, 86.4, 91.7, 100.0]
    bar [86.5, 87.5, 80.0, 54.5, 91.7, 100.0]
    bar [80.5, 81.3, 73.3, 45.5, 100.0, 90.9]
```

*Bars in order: Gemini 4 Neon (`high`) · Claude Opus 5.5 (`high`) · Muse Ember 1.1 (`high`).*

**Key takeaways & caveats:**
- **Matched effort & clean options:** All three models ran at `high` reasoning effort on 200 items with `0` mixed-granularity MCQ distractors.
- **Calibration gap:** On the 22 numeric mountain elevation questions, both **Gemini 4 Neon** (19/22, 3 abstentions) and **Claude Opus 5.5** (12/22, 10 abstentions) had **0 hallucinations**, whereas **Muse Ember 1.1** guessed on every peak (10/22 right, 12 wrong — driving its 19.0% overall hallucination rate).
- **Closed-book scope:** This run measures parametric geographic recall and abstention calibration without web search or map tools — not tool-augmented travel planning. Small sub-slices (`n=11–22`) have wider variance than the `n=200` aggregate and `n=75–96` primary spatial categories.

## Featured Benchmark Results — South Korea Hard District & Topography Quiz (199 Questions)

Closed-book evaluation (no tools, no web search) of **Gemini 4 Neon** (low/medium/high), **Claude Opus 5.5** (medium, provider default effort), and **Muse Ember 1.1** (medium/max) on a 199-question hard district-topography quiz (SHA-256 `01c9d5755985...`, quiz `0ba080b1-217e-4f83-8c61-c46c10b9afc1`): curated district-geography items, live Wikidata spatial graph (mountains, museums, parks, rivers, Haversine district proximity), OpenFlights airports, curated city facts, and synced benchmark DB items. Formats: `154` MCQ · `22` numeric elevations (±50 m / ±10%) · `15` short-answer · `8` abstention traps. Opus low/high runs could not be dispatched through the session tooling (nested effort options are dropped by the delegate/thread launchers, and Opus is outside the workflow model catalog), so only the Opus medium run is reported here.

All 199 exact questions, gold answers, and verbatim raw model outputs are committed in the repo for independent auditing:

- Questions & gold key: [`benchmarks/south-korea-hard-199/questions.jsonl`](benchmarks/south-korea-hard-199/questions.jsonl)
- Prompt pack: [`benchmarks/south-korea-hard-199/prompt-pack.txt`](benchmarks/south-korea-hard-199/prompt-pack.txt)
- Raw model outputs: [`gemini-4-neon-low.txt`](benchmarks/south-korea-hard-199/responses/gemini-4-neon-low.txt) · [`gemini-4-neon-medium.txt`](benchmarks/south-korea-hard-199/responses/gemini-4-neon-medium.txt) · [`gemini-4-neon-high.txt`](benchmarks/south-korea-hard-199/responses/gemini-4-neon-high.txt) · [`claude-opus-5-5-medium.txt`](benchmarks/south-korea-hard-199/responses/claude-opus-5-5-medium.txt) · [`muse-ember-1-1-medium.txt`](benchmarks/south-korea-hard-199/responses/muse-ember-1-1-medium.txt) · [`muse-ember-1-1-max.txt`](benchmarks/south-korea-hard-199/responses/muse-ember-1-1-max.txt)
- Machine-readable graded report: [`benchmarks/south-korea-hard-199.json`](benchmarks/south-korea-hard-199.json)
- Re-grade locally: `npm run grade:korea-hard-199`

| Rank | Model (`modelId` · effort) | Raw Accuracy | Chance-Adjusted | 95% Wilson CI | Hallucination | Abstention | Traps (8) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | **Gemini 4 Neon** (`gemini-4-neon` · `thought_level: high`) | **98.5%** (196/199) | **98.1%** | 95.7% – 99.5% | **1.5%** (3 wrong) | 0.0% (0) | 8/8 |
| 2 | **Gemini 4 Neon** (`gemini-4-neon` · `thought_level: medium`) | **97.5%** (194/199) | **96.9%** | 94.3% – 98.9% | **1.0%** (2 wrong) | 1.5% (3) | 8/8 |
| 3 | **Gemini 4 Neon** (`gemini-4-neon` · `thought_level: low`) | **95.5%** (190/199) | **94.4%** | 91.6% – 97.6% | **2.0%** (4 wrong) | 2.5% (5) | 8/8 |
| 4 | **Claude Opus 5.5** (`claude-opus-5-5` · `effort: medium`*) | **94.0%** (187/199) | **92.5%** | 89.8% – 96.5% | **1.5%** (3 wrong) | 4.5% (9) | 8/8 |
| 5 | **Muse Ember 1.1** (`muse-ember-1.1` · `reasoningEffort: medium`) | **85.9%** (171/199) | **82.6%** | 80.4% – 90.1% | **5.0%** (10 wrong) | 9.0% (18) | 7/8 |
| 6 | **Muse Ember 1.1** (`muse-ember-1.1` · `reasoningEffort: max`) | **82.9%** (165/199) | **78.8%** | 77.1% – 87.5% | **5.5%** (11 wrong) | 11.6% (23) | 6/8 |

\* Opus medium ran at the provider default effort; low/high dispatch was blocked by session tooling (see above).

*Key findings:* Reasoning effort mostly buys calibration, not knowledge — the three Neon runs differ on only 10 of 199 items, and higher effort converts abstentions into answers (5 → 3 → 0 numeric abstentions, all on mountain elevations) at no hallucination cost worth naming. Every Neon run misses the same two items (Dokdo Museum Seoul's district, Jailcheon's mouth river), and `high` additionally guesses Cheongoksan's elevation outside tolerance. Ember abstains far more (14 of 22 numeric elevations at both efforts) and hallucinates on traps (7/8 medium, 6/8 max), while Opus medium matches Neon's hallucination discipline (3 wrong, 8/8 traps) but abstains on 7 elevations.

## Featured Benchmark Results — Rilah Live Travel Pricing v2 (47 Questions, 16 Runs)

Closed-book evaluation (no tools, no web search) derived from **real live Rilah production captures** (`50` live trips, `23,859` raw captures → `12,432` qualifying solo private-room stays + `179` confirmed, unfiltered-clock round-trip flights) under locked canonical filter profiles (`rilah-stay-solo-std-v1` and `rilah-flight-std-v1`, SHA-256 `47594b4eeb42124e...`). Includes `12` large-margin (`≥ 1.6×`, non-overlapping IQR) 4-way relative MCQs, `27` numeric median estimates (`max(±35%, $15/$25)` tolerance), and `8` syntactically identical false-premise traps (landlocked ocean-beach filters, mismatched city/IATA codes, and `<45 min` nonstop flights).

All 47 exact questions, gold answers, tolerances, and verbatim raw model outputs are committed in the repo:
- Questions & gold key: [`benchmarks/rilah-live-prices-v2/questions.jsonl`](benchmarks/rilah-live-prices-v2/questions.jsonl)
- Machine-readable graded report: [`benchmarks/rilah-live-prices-v2.json`](benchmarks/rilah-live-prices-v2.json)
- Raw model outputs (16 runs): [`benchmarks/rilah-live-prices-v2/responses/`](benchmarks/rilah-live-prices-v2/responses/)

### Leaderboard (16 Runs across 7 Models)

| Rank | Model (`effort`) | Accuracy | 95% Wilson CI | Flight MCQ (6) | Stay MCQ (6) | Flights (12) | Stays (15) | Traps (8) | Median APE |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | **Gemini 4 Neon** (`high`) | **87.2%** (41/47) | 74.8% – 94.0% | **6/6** | **5/6** | **11/12** | **11/15** | 8/8 | **17.9%** |
| 2 | **Gemini 4 Neon** (`medium`) | **85.1%** (40/47) | 72.3% – 92.6% | **6/6** | **5/6** | 10/12 | **11/15** | 8/8 | 20.3% |
| 3 | **Gemini 4 Neon** (`low`) | **83.0%** (39/47) | 69.9% – 91.1% | 5/6 | **5/6** | 10/12 | **11/15** | 8/8 | **17.9%** |
| 4 | **Claude Sonnet 5.5** (`high`) | **80.9%** (38/47) | 67.5% – 89.6% | 5/6 | 4/6 | 10/12 | **11/15** | 8/8 | 21.4% |
| 5 | **Gemini 4 Hydrogen** (`low`) | **78.7%** (37/47) | 65.1% – 88.0% | 5/6 | **5/6** | 9/12 | 10/15 | 8/8 | 26.3% |
| 6 | **Gemini 4 Hydrogen** (`high`) | **72.3%** (34/47) | 58.2% – 83.1% | 4/6 | 4/6 | 8/12 | 10/15 | 8/8 | 20.8% |
| 7 | **Muse Wonder 1.0** (`medium`) | **70.2%** (33/47) | 56.0% – 81.4% | 4/6 | 4/6 | 8/12 | 9/15 | 8/8 | 30.8% |
| 8 | **Muse Wonder 1.0** (`xhigh`) | **68.1%** (32/47) | 53.8% – 79.6% | 4/6 | 4/6 | 5/12 | **11/15** | 8/8 | 30.0% |
| 9 | **Claude Opus 5.5** (`high` r1) | **68.1%** (32/47) | 53.8% – 79.6% | 5/6 | 3/6 | 6/12 | 10/15 | 8/8 | 34.4% |
| 10 | **Muse Wonder 1.0** (`high`) | **68.1%** (32/47) | 53.8% – 79.6% | 5/6 | 4/6 | 7/12 | 8/15 | 8/8 | 34.6% |
| 11 | **Muse Ember 1.1** (`max`) | **66.0%** (31/47) | 51.7% – 77.8% | 2/6 | **5/6** | 7/12 | 9/15 | 8/8 | 33.0% |
| 12 | **Claude Opus 5.5** (`medium`) | **66.0%** (31/47) | 51.7% – 77.8% | 5/6 | 4/6 | 4/12 | 10/15 | 8/8 | 35.7% |
| 13 | **Claude Opus 5.5** (`low`) | **66.0%** (31/47) | 51.7% – 77.8% | 5/6 | 4/6 | 5/12 | 9/15 | 8/8 | 40.0% |
| 14 | **Claude Opus 5.5** (`high` r2) | **63.8%** (30/47) | 49.5% – 76.0% | 4/6 | 3/6 | 5/12 | 10/15 | 8/8 | 30.0% |
| 15 | **Muse Wonder 1.0** (`max`) | **63.8%** (30/47) | 49.5% – 76.0% | 3/6 | 4/6 | 5/12 | 10/15 | 8/8 | 43.5% |
| 16 | **Claude Haiku 5.5** (`max`) | **61.7%** (29/47) | 47.4% – 74.2% | 3/6 | 4/6 | 3/12 | **11/15** | 8/8 | 40.0% |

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
