import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export interface PublishedModelRow {
  rank: number;
  label: string;
  modelId: string;
  effort: string;
  correct: number;
  total: number;
  accuracyPct: number;
  ci95: { lower: number; upper: number };
  /** Primary secondary metric (e.g. Median APE % for pricing, Hallucination % for spatial) */
  secondaryMetricLabel: string;
  secondaryMetricValue: string;
  slices: Array<{ label: string; value: string }>;
}

export interface PublishedBenchmarkPack {
  id: string;
  title: string;
  shortTitle: string;
  description: string;
  version: string;
  sha256: string;
  totalQuestions: number;
  runCount: number;
  evidenceBadge: string;
  secondaryHeader: string;
  sliceHeaders: string[];
  models: PublishedModelRow[];
}

function loadRilahV2(benchmarksDir: string): PublishedBenchmarkPack | null {
  const filePath = path.join(benchmarksDir, "rilah-live-prices-v2.json");
  if (!existsSync(filePath)) return null;
  const raw = JSON.parse(readFileSync(filePath, "utf8")) as {
    version: string;
    sha256: string;
    totalQuestions: number;
    models: Array<{
      label: string;
      modelId: string;
      effort: string;
      correct: number;
      accuracyPct: number;
      ci95: { lower: number; upper: number };
      medianApePct: number | null;
      slices: {
        flightMcq: { correct: number; total: number };
        stayMcq: { correct: number; total: number };
        flightNumeric: { correct: number; total: number };
        stayNumeric: { correct: number; total: number };
        abstentionTrap: { correct: number; total: number };
      };
    }>;
  };

  return {
    id: "rilah-live-prices-v2",
    title: "Rilah Live Travel Pricing v2",
    shortTitle: "Rilah Live Prices v2",
    description:
      "Closed-book travel pricing benchmark from 50 live Rilah trips (12,432 qualifying solo private-room stays + 179 confirmed unfiltered-clock flights): 12 large-margin relative MCQs, 27 numeric medians, and 8 stealth false-premise traps.",
    version: raw.version,
    sha256: raw.sha256,
    totalQuestions: raw.totalQuestions,
    runCount: raw.models.length,
    evidenceBadge: "Measured Index",
    secondaryHeader: "Median APE",
    sliceHeaders: ["F-MCQ (6)", "S-MCQ (6)", "Flights (12)", "Stays (15)", "Traps (8)"],
    models: raw.models.map((m, idx) => ({
      rank: idx + 1,
      label: m.label,
      modelId: m.modelId,
      effort: m.effort,
      correct: m.correct,
      total: raw.totalQuestions,
      accuracyPct: m.accuracyPct,
      ci95: m.ci95,
      secondaryMetricLabel: "Median APE",
      secondaryMetricValue:
        m.medianApePct !== null ? `${m.medianApePct.toFixed(1)}%` : "—",
      slices: [
        { label: "F-MCQ", value: `${m.slices.flightMcq.correct}/${m.slices.flightMcq.total}` },
        { label: "S-MCQ", value: `${m.slices.stayMcq.correct}/${m.slices.stayMcq.total}` },
        {
          label: "Flights",
          value: `${m.slices.flightNumeric.correct}/${m.slices.flightNumeric.total}`,
        },
        {
          label: "Stays",
          value: `${m.slices.stayNumeric.correct}/${m.slices.stayNumeric.total}`,
        },
        {
          label: "Traps",
          value: `${m.slices.abstentionTrap.correct}/${m.slices.abstentionTrap.total}`,
        },
      ],
    })),
  };
}

function loadKoreaV2(benchmarksDir: string): PublishedBenchmarkPack | null {
  const filePath = path.join(benchmarksDir, "south-korea-spatial-200.json");
  if (!existsSync(filePath)) return null;
  const raw = JSON.parse(readFileSync(filePath, "utf8")) as {
    version: string;
    sha256: string;
    itemCount: number;
    results: Array<{
      rank: number;
      model: string;
      modelId: string;
      reasoningSetting: string;
      correct: number;
      accuracyPct: number;
      ci95: { lower: number; upper: number };
      hallucinationRatePct: number;
      byCategory: Record<string, { correct: number; total: number }>;
      byFormat: Record<string, { correct: number; total: number }>;
    }>;
  };

  return {
    id: "south-korea-spatial-200",
    title: "South Korea Hard Spatial & Topography v2",
    shortTitle: "South Korea Spatial v2",
    description:
      "Closed-book 200-question spatial geography benchmark (matched high reasoning effort, 0 mixed-granularity distractors): WGS-84 Haversine proximity, mountain elevations, rivers, same-tier parks/districts, and disjoint false-premise traps.",
    version: raw.version,
    sha256: raw.sha256,
    totalQuestions: raw.itemCount,
    runCount: raw.results.length,
    evidenceBadge: "Authoritative Fact",
    secondaryHeader: "Hallucination",
    sliceHeaders: ["Topography", "Layout", "Elevations", "Short-Ans", "Traps"],
    models: raw.results.map((r) => ({
      rank: r.rank,
      label: r.model.replace(/\s*\([^)]*\)\s*$/, ""),
      modelId: r.modelId,
      effort: r.reasoningSetting.split(":").pop()?.trim() || "high",
      correct: r.correct,
      total: raw.itemCount,
      accuracyPct: r.accuracyPct,
      ci95: r.ci95,
      secondaryMetricLabel: "Hallucination",
      secondaryMetricValue: `${r.hallucinationRatePct.toFixed(1)}%`,
      slices: [
        {
          label: "Topography",
          value: `${r.byCategory["landscape-geography"]?.correct ?? 0}/${r.byCategory["landscape-geography"]?.total ?? 0}`,
        },
        {
          label: "Layout",
          value: `${r.byCategory["city-layout-quality"]?.correct ?? 0}/${r.byCategory["city-layout-quality"]?.total ?? 0}`,
        },
        {
          label: "Elevations",
          value: `${r.byFormat.numeric?.correct ?? 0}/${r.byFormat.numeric?.total ?? 0}`,
        },
        {
          label: "Short-Ans",
          value: `${r.byFormat["short-answer"]?.correct ?? 0}/${r.byFormat["short-answer"]?.total ?? 0}`,
        },
        {
          label: "Traps",
          value: `${r.byFormat["abstention-trap"]?.correct ?? 0}/${r.byFormat["abstention-trap"]?.total ?? 0}`,
        },
      ],
    })),
  };
}

function loadSeoulLivabilityV1(benchmarksDir: string): PublishedBenchmarkPack | null {
  const filePath = path.join(benchmarksDir, "seoul-livability-v1.json");
  if (!existsSync(filePath)) return null;
  const raw = JSON.parse(readFileSync(filePath, "utf8")) as {
    version: string;
    sha256: string;
    itemCount: number;
    results: Array<{
      rank: number;
      model: string;
      modelId: string;
      effort: string;
      reasoningSetting: string;
      correct: number;
      accuracyPct: number;
      ci95: { lower: number; upper: number };
      hallucinationRatePct: number;
      bySlice: Record<string, { correct: number; total: number }>;
    }>;
  };

  return {
    id: "seoul-livability-v1",
    title: "Seoul City-Specific Livability & Spatial v1",
    shortTitle: "Seoul Livability v1",
    description:
      "Closed-book 100-question Seoul city-specific benchmark across all 25 gu and 30 dongs (live Wikidata, Open-Meteo SRTM/Copernicus DEM relief, OpenStreetMap Overpass, Seoul Metro routing, KNPA safety & 10 Seoul relocation false-premise traps).",
    version: raw.version,
    sha256: raw.sha256,
    totalQuestions: raw.itemCount,
    runCount: raw.results.length,
    evidenceBadge: "Measured Index",
    secondaryHeader: "Hallucination",
    sliceHeaders: ["Spatial (20)", "Nature/DEM (20)", "Transit (20)", "Demo/Safety (15)", "Traps (10)"],
    models: raw.results.map((r) => ({
      rank: r.rank,
      label: r.model.replace(/\s*\([^)]*\)\s*$/, ""),
      modelId: r.modelId,
      effort: r.effort || r.reasoningSetting.split(":").pop()?.trim() || "high",
      correct: r.correct,
      total: raw.itemCount,
      accuracyPct: r.accuracyPct,
      ci95: r.ci95,
      secondaryMetricLabel: "Hallucination",
      secondaryMetricValue: `${r.hallucinationRatePct.toFixed(1)}%`,
      slices: [
        {
          label: "Spatial",
          value: `${r.bySlice["spatial-containment"]?.correct ?? 0}/${r.bySlice["spatial-containment"]?.total ?? 0}`,
        },
        {
          label: "Nature/DEM",
          value: `${r.bySlice["nature-views-topo"]?.correct ?? 0}/${r.bySlice["nature-views-topo"]?.total ?? 0}`,
        },
        {
          label: "Transit",
          value: `${r.bySlice["transit-walkability"]?.correct ?? 0}/${r.bySlice["transit-walkability"]?.total ?? 0}`,
        },
        {
          label: "Demo/Safety",
          value: `${r.bySlice["demographics-safety"]?.correct ?? 0}/${r.bySlice["demographics-safety"]?.total ?? 0}`,
        },
        {
          label: "Traps",
          value: `${r.bySlice["abstention-trap"]?.correct ?? 0}/${r.bySlice["abstention-trap"]?.total ?? 0}`,
        },
      ],
    })),
  };
}

export async function GET(): Promise<NextResponse> {
  try {
    const benchmarksDir = path.join(process.cwd(), "benchmarks");
    const packs = [
      loadSeoulLivabilityV1(benchmarksDir),
      loadRilahV2(benchmarksDir),
      loadKoreaV2(benchmarksDir),
    ].filter((p): p is PublishedBenchmarkPack => p !== null);

    return NextResponse.json({ packs });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load published benchmarks";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
