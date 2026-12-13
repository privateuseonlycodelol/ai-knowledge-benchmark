"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Download,
  FlaskConical,
  Play,
  Sparkles,
} from "lucide-react";
import type {
  PublishedBenchmarkPack,
  PublishedModelRow,
} from "@/app/api/published-benchmarks/route";
import { PerformanceTrendChart } from "@/components/charts/benchmark-charts";
import {
  EditorialBarChart,
  FrontierScatterChart,
  MiniSummaryBarChart,
  SmallMultipleSliceCard,
  type EditorialBarDatum,
  type FrontierScatterDatum,
} from "@/components/charts/editorial-charts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  PillTabs,
  SectionHeading,
  cn,
} from "@/components/ui/primitives";
import { BENCHMARK_MAP, BENCHMARKS } from "@/lib/domain/benchmarks";
import { EVIDENCE_TIER_LABELS } from "@/lib/domain/categories";
import type {
  BenchmarkSlug,
  DatasetVersionRecord,
  EvaluationRunRecord,
  EvidenceTier,
  LeaderboardEntry,
  RunStatus,
} from "@/lib/domain/types";
import {
  buildPackCsv,
  dedupeBestPerModel,
  formatEffortShort,
  parseNumericMetric,
  parseSliceFraction,
  resolveModelFamily,
} from "@/lib/ui/model-families";

/* ------------------------------------------------------------------ */
/* Types & Helpers                                                     */
/* ------------------------------------------------------------------ */

interface OverviewBenchmarkCoverage {
  slug: BenchmarkSlug;
  name: string;
  shortName: string;
  weight: number;
  evidenceTier: EvidenceTier;
  latestVersion: DatasetVersionRecord | null;
  itemCount: number;
}

interface OverviewPerformanceTrend {
  date: string;
  model: string;
  overallPct: number;
  runId: string;
}

interface OverviewResponse {
  topModels: LeaderboardEntry[];
  averageOverallPct: number | null;
  averageHallucinationPct: number | null;
  totalVerifiedRuns: number;
  totalItemsEvaluated: number;
  benchmarkCoverage: OverviewBenchmarkCoverage[];
  recentRuns: EvaluationRunRecord[];
  performanceTrends: OverviewPerformanceTrend[];
}

const STATUS_VARIANTS: Record<
  RunStatus,
  "verified" | "info" | "warning" | "error" | "neutral"
> = {
  queued: "neutral",
  running: "info",
  paused: "warning",
  completed: "verified",
  failed: "error",
  cancelled: "neutral",
};

const JUMP_SECTIONS = [
  { id: "rilah-pricing", label: "Rilah Pricing", color: "#5c1cfe" },
  { id: "seoul-livability", label: "Seoul Livability", color: "#004c43" },
  { id: "korea-spatial", label: "Korea Spatial", color: "#7c42fe" },
  { id: "live-evaluations", label: "Live Evaluations", color: "#171717" },
  { id: "slice-benchmarks", label: "Slice Benchmarks", color: "#ff7734" },
  { id: "coverage", label: "Open-Data Suites", color: "#52525b" },
] as const;

function tierBadgeVariant(tier: EvidenceTier): "verified" | "info" | "warning" {
  if (tier === "authoritative_fact") return "verified";
  if (tier === "measured_index") return "info";
  return "warning";
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatInt(value: number): string {
  return value.toLocaleString("en-US");
}

function downloadCsvFile(filename: string, csvContent: string) {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function rowsToAccuracyBars(
  rows: readonly PublishedModelRow[],
  mode: "best" | "all"
): EditorialBarDatum[] {
  const selected =
    mode === "best" ? dedupeBestPerModel(rows, "higher") : [...rows];
  return selected
    .sort((a, b) => b.accuracyPct - a.accuracyPct)
    .map((r, idx) => ({
      key: `${r.modelId}-${r.effort}-${r.rank}-${idx}`,
      label: r.label,
      modelId: r.modelId,
      effort: r.effort,
      value: r.accuracyPct,
      correct: r.correct,
      total: r.total,
      ci95: r.ci95,
      subtext: `${r.secondaryMetricLabel}: ${r.secondaryMetricValue}`,
    }));
}

function rowsToSecondaryBars(
  rows: readonly PublishedModelRow[],
  mode: "best" | "all"
): EditorialBarDatum[] {
  const filtered =
    mode === "best"
      ? dedupeBestPerModel(rows, "lower", (r) =>
          parseNumericMetric(r.secondaryMetricValue)
        )
      : rows.filter((r) => parseNumericMetric(r.secondaryMetricValue) !== null);

  return filtered
    .map((r, idx) => {
      const val = parseNumericMetric(r.secondaryMetricValue);
      if (val === null) return null;
      return {
        key: `${r.modelId}-${r.effort}-${r.rank}-sec-${idx}`,
        label: r.label,
        modelId: r.modelId,
        effort: r.effort,
        value: val,
        correct: r.correct,
        total: r.total,
        ci95: r.ci95,
        subtext: `Overall Accuracy: ${r.accuracyPct.toFixed(1)}%`,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.value - b.value);
}

/* ------------------------------------------------------------------ */
/* Reusable Pack Table                                                 */
/* ------------------------------------------------------------------ */

function PackDataTable({
  pack,
  rows,
}: {
  pack: PublishedBenchmarkPack;
  rows: readonly PublishedModelRow[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-neutral-200 dark:border-neutral-800">
            <th className="px-3 py-2 text-left text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
              Rank
            </th>
            <th className="px-3 py-2 text-left text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
              Model
            </th>
            <th className="tnum px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
              Accuracy
            </th>
            <th className="tnum px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
              95% Wilson CI
            </th>
            <th className="tnum px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
              {pack.secondaryHeader}
            </th>
            {pack.sliceHeaders.map((header) => (
              <th
                key={header}
                className="tnum px-3 py-2 text-right text-[11px] font-semibold tracking-wider whitespace-nowrap text-neutral-500 uppercase dark:text-neutral-400"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
          {rows.map((row, idx) => {
            const fam = resolveModelFamily(`${row.modelId} ${row.label}`);
            return (
              <tr
                key={`${row.modelId}-${row.effort}-${row.rank}-${idx}`}
                className="hover:bg-neutral-50/80 dark:hover:bg-neutral-900/50"
              >
                <td className="tnum px-3 py-2.5 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                  #{idx + 1}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <span className="inline-flex items-center gap-2">
                    <span
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]"
                      style={{ backgroundColor: fam.color }}
                      aria-hidden
                    />
                    <span className="font-medium text-neutral-950 dark:text-neutral-50">
                      {row.label}
                    </span>
                    <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                      {formatEffortShort(row.effort)}
                    </span>
                  </span>
                </td>
                <td className="tnum px-3 py-2.5 text-right whitespace-nowrap">
                  <span className="font-semibold text-neutral-950 dark:text-neutral-50">
                    {row.accuracyPct.toFixed(1)}%
                  </span>{" "}
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    ({row.correct}/{row.total})
                  </span>
                </td>
                <td className="tnum px-3 py-2.5 text-right font-mono text-xs whitespace-nowrap text-neutral-500 dark:text-neutral-400">
                  {row.ci95.lower.toFixed(1)}–{row.ci95.upper.toFixed(1)}%
                </td>
                <td className="tnum px-3 py-2.5 text-right font-medium whitespace-nowrap text-neutral-800 dark:text-neutral-200">
                  {row.secondaryMetricValue}
                </td>
                {row.slices.map((slice) => (
                  <td
                    key={slice.label}
                    className="tnum px-3 py-2.5 text-right text-xs whitespace-nowrap text-neutral-600 dark:text-neutral-300"
                  >
                    {slice.value}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main EditorialOverview                                              */
/* ------------------------------------------------------------------ */

export function EditorialOverview() {
  const [packs, setPacks] = useState<PublishedBenchmarkPack[]>([]);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Global view filter: Best per Model (Latest) vs All Effort Runs
  const [runFilter, setRunFilter] = useState<"best" | "all">("all");
  const [activeSection, setActiveSection] = useState<string>("rilah-pricing");

  // Per-section pill tab states
  const [rilahTab, setRilahTab] = useState<"accuracy" | "ape" | "frontier" | "table">("accuracy");
  const [seoulTab, setSeoulTab] = useState<"accuracy" | "hallucination" | "table">("accuracy");
  const [koreaTab, setKoreaTab] = useState<"accuracy" | "hallucination" | "table">("accuracy");
  const [liveTab, setLiveTab] = useState<"models" | "trends" | "runs">("models");
  const [slicePackFilter, setSlicePackFilter] = useState<string>("all");

  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      try {
        const [packsRes, overviewRes] = await Promise.all([
          fetch("/api/published-benchmarks"),
          fetch("/api/overview"),
        ]);

        if (!cancelled) {
          if (packsRes.ok) {
            const pJson: { packs: PublishedBenchmarkPack[] } = await packsRes.json();
            if (Array.isArray(pJson.packs)) setPacks(pJson.packs);
          }
          if (overviewRes.ok) {
            const oJson: OverviewResponse = await overviewRes.json();
            setOverview(oJson);
            setError(null);
          } else {
            setError(`Overview request failed (${overviewRes.status})`);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load benchmark data.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, []);

  // Scroll spy for left sticky jump-index
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveSection(visible[0].target.id);
        }
      },
      { rootMargin: "-96px 0px -65% 0px", threshold: 0.05 }
    );
    for (const sec of JUMP_SECTIONS) {
      const el = document.getElementById(sec.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [loading, packs.length]);

  const rilahPack = useMemo(
    () => packs.find((p) => p.id === "rilah-live-prices-v2") ?? null,
    [packs]
  );
  const seoulPack = useMemo(
    () => packs.find((p) => p.id === "seoul-livability-v1") ?? null,
    [packs]
  );
  const koreaPack = useMemo(
    () => packs.find((p) => p.id === "south-korea-spatial-200") ?? null,
    [packs]
  );

  // 3-Up Hero Mini Charts
  const heroAccuracyData = useMemo(() => {
    if (!rilahPack) return [];
    return rowsToAccuracyBars(rilahPack.models, runFilter).slice(0, 10);
  }, [rilahPack, runFilter]);

  const heroHallucinationData = useMemo(() => {
    const source = koreaPack ?? seoulPack;
    if (!source) return [];
    return rowsToSecondaryBars(source.models, "best");
  }, [koreaPack, seoulPack]);

  const heroApeData = useMemo(() => {
    if (!rilahPack) return [];
    return rowsToSecondaryBars(rilahPack.models, runFilter).slice(0, 10);
  }, [rilahPack, runFilter]);

  // Rilah chart data
  const rilahAccuracyBars = useMemo(
    () => (rilahPack ? rowsToAccuracyBars(rilahPack.models, runFilter) : []),
    [rilahPack, runFilter]
  );
  const rilahApeBars = useMemo(
    () => (rilahPack ? rowsToSecondaryBars(rilahPack.models, runFilter) : []),
    [rilahPack, runFilter]
  );
  const rilahFrontierPoints = useMemo<FrontierScatterDatum[]>(() => {
    if (!rilahPack) return [];
    const base =
      runFilter === "best"
        ? dedupeBestPerModel(rilahPack.models, "higher")
        : rilahPack.models;
    return base
      .map((r, idx) => {
        const ape = parseNumericMetric(r.secondaryMetricValue);
        if (ape === null) return null;
        return {
          key: `${r.modelId}-${r.effort}-${idx}`,
          label: r.label,
          modelId: r.modelId,
          effort: r.effort,
          x: ape,
          y: r.accuracyPct,
          correct: r.correct,
          total: r.total,
          ci95: r.ci95,
        };
      })
      .filter((pt): pt is NonNullable<typeof pt> => pt !== null);
  }, [rilahPack, runFilter]);

  // Seoul & Korea chart data
  const seoulAccuracyBars = useMemo(
    () => (seoulPack ? rowsToAccuracyBars(seoulPack.models, "all") : []),
    [seoulPack]
  );
  const seoulHallucBars = useMemo(
    () => (seoulPack ? rowsToSecondaryBars(seoulPack.models, "all") : []),
    [seoulPack]
  );
  const koreaAccuracyBars = useMemo(
    () => (koreaPack ? rowsToAccuracyBars(koreaPack.models, "all") : []),
    [koreaPack]
  );
  const koreaHallucBars = useMemo(
    () => (koreaPack ? rowsToSecondaryBars(koreaPack.models, "all") : []),
    [koreaPack]
  );

  // Live overview charts
  const liveModelBars = useMemo<EditorialBarDatum[]>(() => {
    return (overview?.topModels ?? []).map((entry) => ({
      key: entry.runId,
      label: entry.modelDisplayName,
      modelId: entry.modelId || entry.modelFamily,
      value: entry.aggregate.normalizedWeightedPct ?? 0,
      ci95: entry.aggregate.ci95 ?? undefined,
      subtext: `Sample N = ${entry.totalSampleSize}`,
    }));
  }, [overview]);

  const trendData = useMemo(
    () =>
      (overview?.performanceTrends ?? []).map((point) => ({
        model: point.model,
        date: point.date,
        score: point.overallPct,
      })),
    [overview]
  );

  // Small-multiples slices across all published packs
  const sliceCards = useMemo(() => {
    const cards: Array<{
      id: string;
      packId: string;
      packShort: string;
      title: string;
      subtitle: string;
      data: EditorialBarDatum[];
    }> = [];

    for (const pack of packs) {
      if (slicePackFilter !== "all" && pack.id !== slicePackFilter) continue;
      const baseRows = dedupeBestPerModel(pack.models, "higher");
      pack.sliceHeaders.forEach((header, sliceIdx) => {
        const data: EditorialBarDatum[] = [];
        let sampleTotal = 0;
        baseRows.forEach((row, rIdx) => {
          const slice = row.slices[sliceIdx];
          if (!slice) return;
          const parsed = parseSliceFraction(slice.value);
          if (!parsed) return;
          sampleTotal = Math.max(sampleTotal, parsed.total);
          data.push({
            key: `${pack.id}-${sliceIdx}-${row.modelId}-${rIdx}`,
            label: row.label,
            modelId: row.modelId,
            effort: row.effort,
            value: parsed.pct,
            correct: parsed.correct,
            total: parsed.total,
          });
        });
        data.sort((a, b) => b.value - a.value);
        cards.push({
          id: `${pack.id}-${sliceIdx}`,
          packId: pack.id,
          packShort: pack.shortTitle,
          title: header.replace(/\s*\(\d+\)\s*$/, ""),
          subtitle: `${sampleTotal > 0 ? `${sampleTotal} items · ` : ""}Closed-book accuracy`,
          data,
        });
      });
    }
    return cards;
  }, [packs, slicePackFilter]);

  const coverageBySlug = useMemo(() => {
    const map = new Map<BenchmarkSlug, OverviewBenchmarkCoverage>();
    for (const item of overview?.benchmarkCoverage ?? []) map.set(item.slug, item);
    return map;
  }, [overview]);

  const totalPublishedQuestions = useMemo(
    () => packs.reduce((sum, p) => sum + p.totalQuestions, 0),
    [packs]
  );
  const totalPublishedRuns = useMemo(
    () => packs.reduce((sum, p) => sum + p.runCount, 0),
    [packs]
  );

  return (
    <div className="space-y-10">
      {/* ============================================================ */}
      {/* 1. EDITORIAL HERO ROW                                        */}
      {/* ============================================================ */}
      <section className="grid grid-cols-1 gap-6 pt-2 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-7">
          <h1 className="font-serif text-[2.75rem] leading-[1.03] font-normal tracking-tight text-neutral-950 sm:text-[3.5rem] lg:text-[4rem] dark:text-neutral-50">
            Independent
            <br />
            analysis of AI
          </h1>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-neutral-600 sm:text-[17px] dark:text-neutral-400">
            Understand how well frontier language models know real-world
            geography, transit, city livability, and live travel pricing —
            measured against versioned open data.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
              Zero fabricated scores
            </span>
            <span className="tnum rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-1 dark:border-neutral-800 dark:bg-neutral-900">
              {formatInt(totalPublishedQuestions)} closed-book items
            </span>
            <span className="tnum rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-1 dark:border-neutral-800 dark:bg-neutral-900">
              {formatInt(totalPublishedRuns)} published runs
            </span>
          </div>
        </div>

        {/* Right Hero Callout Cards (AA-style stacked NEW updates) */}
        <div className="flex flex-col gap-3 lg:col-span-5">
          <a
            href="#rilah-pricing"
            className="group rounded-xl border border-neutral-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-neutral-300 hover:shadow-sm dark:border-neutral-800 dark:bg-neutral-950 dark:hover:border-neutral-700"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold tracking-[0.14em] text-[#741a67] uppercase dark:text-purple-300">
                  NEW · LIVE TRAVEL PRICING
                </p>
                <p className="mt-1 text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                  Rilah Live Prices v2
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                  16 model &amp; reasoning runs evaluated against 12,432 live
                  solo stays and 179 confirmed flights.
                </p>
              </div>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-neutral-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-neutral-950 dark:group-hover:text-neutral-50" />
            </div>
          </a>

          <a
            href="#seoul-livability"
            className="group rounded-xl border border-neutral-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-neutral-300 hover:shadow-sm dark:border-neutral-800 dark:bg-neutral-950 dark:hover:border-neutral-700"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold tracking-[0.14em] text-[#004c43] uppercase dark:text-emerald-300">
                  NEW · CITY &amp; SPATIAL
                </p>
                <p className="mt-1 text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                  Seoul Livability v1 &amp; South Korea Spatial v2
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                  300 verified items covering 25 Seoul districts, DEM elevation
                  relief, transit routing, and false-premise traps.
                </p>
              </div>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-neutral-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-neutral-950 dark:group-hover:text-neutral-50" />
            </div>
          </a>
        </div>
      </section>

      {error ? (
        <Card className="border-red-200 dark:border-red-900">
          <CardContent className="flex items-start gap-3 pt-5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" aria-hidden />
            <div>
              <p className="text-sm font-semibold text-red-700 dark:text-red-300">
                Could not load live overview telemetry
              </p>
              <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
                {error} — Published benchmark packs below remain available.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* ============================================================ */}
      {/* 2. SUITE FILTER PILL BAR & BEST/ALL TOGGLE                   */}
      {/* ============================================================ */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#43003a] px-3.5 py-1.5 text-xs font-medium text-white shadow-xs dark:bg-purple-600">
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
              City &amp; Travel Benchmarks
            </span>
            <a
              href="#rilah-pricing"
              className="rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-900"
            >
              Rilah Pricing
            </a>
            <a
              href="#seoul-livability"
              className="rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-900"
            >
              Seoul Livability
            </a>
            <a
              href="#korea-spatial"
              className="rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-900"
            >
              Korea Spatial
            </a>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-neutral-500 dark:text-neutral-400">
              Filter:
            </span>
            <PillTabs
              size="sm"
              value={runFilter}
              onChange={setRunFilter}
              options={[
                { id: "best", label: "Best per Model" },
                { id: "all", label: "All Runs" },
              ]}
            />
          </div>
        </div>

        {/* ============================================================ */}
        {/* 3. 3-UP OVERVIEW SUMMARY CARDS                               */}
        {/* ============================================================ */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Card 1: Accuracy */}
          <Card className="p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[#5c1cfe]" />
                <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                  Accuracy
                </h2>
              </div>
              <span className="text-[11px] font-medium text-neutral-400">
                Rilah Pricing v2
              </span>
            </div>
            <p className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              Closed-book travel pricing accuracy (%). Higher is better.
            </p>
            <MiniSummaryBarChart
              data={heroAccuracyData}
              unit="%"
              maxDomain={100}
              height={176}
              emptyMessage={loading ? "Loading…" : "No accuracy data."}
            />
          </Card>

          {/* Card 2: Hallucination Rate */}
          <Card className="p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[#facc15]" />
                <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                  Hallucination Rate
                </h2>
              </div>
              <span className="text-[11px] font-medium text-neutral-400">
                Korea Spatial v2
              </span>
            </div>
            <p className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              Incorrect &amp; false-premise rate on 200 items (%). Lower is better.
            </p>
            <MiniSummaryBarChart
              data={heroHallucinationData}
              unit="%"
              lowerIsBetter
              height={176}
              emptyMessage={loading ? "Loading…" : "No hallucination data."}
            />
          </Card>

          {/* Card 3: Pricing Error (APE) */}
          <Card className="p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[#ff7734]" />
                <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                  Pricing Error (APE)
                </h2>
              </div>
              <span className="text-[11px] font-medium text-neutral-400">
                Rilah Pricing v2
              </span>
            </div>
            <p className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              Median absolute percentage error on live prices (%). Lower is better.
            </p>
            <MiniSummaryBarChart
              data={heroApeData}
              unit="%"
              lowerIsBetter
              height={176}
              emptyMessage={loading ? "Loading…" : "No pricing error data."}
            />
          </Card>
        </div>

        {/* ============================================================ */}
        {/* 4. 4-COLUMN FEATURE CARDS + CHANGELOG STRIP                  */}
        {/* ============================================================ */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* Dark Feature Card (TokedeX-inspired) */}
          <a
            href="#rilah-pricing"
            className="group relative flex min-h-48 flex-col justify-between overflow-hidden rounded-xl border border-neutral-800 bg-[#111114] p-5 text-white transition-transform hover:-translate-y-0.5"
          >
            <div
              className="pointer-events-none absolute -right-10 -bottom-10 h-36 w-36 rounded-full bg-[#7c42fe]/25 blur-2xl"
              aria-hidden
            />
            <div className="relative z-10 flex items-center justify-between">
              <span className="font-mono text-[10px] tracking-widest text-amber-300/90 uppercase">
                LIVE PRICING INDEX
              </span>
              <ArrowUpRight className="h-4 w-4 text-neutral-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white" />
            </div>
            <div className="relative z-10 mt-6">
              <p className="font-serif text-2xl font-medium tracking-tight">
                Rilah Prices v2
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-neutral-300">
                47 questions · 16 model runs · 12,432 live solo stays &amp; 179
                flights.
              </p>
            </div>
          </a>

          {/* Emerald Feature Card (Optima-inspired) */}
          <a
            href="#seoul-livability"
            className="group relative flex min-h-48 flex-col justify-between overflow-hidden rounded-xl border border-emerald-900/60 bg-gradient-to-br from-[#003b34] via-[#004c43] to-[#0a6b5c] p-5 text-white transition-transform hover:-translate-y-0.5"
          >
            <div
              className="pointer-events-none absolute -top-8 -right-8 h-32 w-32 rounded-full bg-emerald-300/20 blur-2xl"
              aria-hidden
            />
            <div className="relative z-10 flex items-center justify-between">
              <span className="font-mono text-[10px] tracking-widest text-emerald-200 uppercase">
                CITY LIVABILITY
              </span>
              <ArrowUpRight className="h-4 w-4 text-emerald-200/80 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white" />
            </div>
            <div className="relative z-10 mt-6">
              <p className="font-serif text-2xl font-medium tracking-tight">
                Seoul Livability
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-emerald-100/90">
                100 closed-book questions across all 25 gu, SRTM DEM relief, and
                metro routing.
              </p>
            </div>
          </a>

          {/* Plum-Violet Feature Card (Model Recommender-inspired) */}
          <Link
            href="/compare"
            className="group relative flex min-h-48 flex-col justify-between overflow-hidden rounded-xl border border-purple-800/40 bg-gradient-to-br from-[#43003a] via-[#6d1f7c] to-[#5c1cfe] p-5 text-white transition-transform hover:-translate-y-0.5"
          >
            <div
              className="pointer-events-none absolute -bottom-10 -left-10 h-36 w-36 rounded-full bg-fuchsia-400/25 blur-2xl"
              aria-hidden
            />
            <div className="relative z-10 flex items-center justify-between">
              <span className="font-mono text-[10px] tracking-widest text-purple-200 uppercase">
                SIDE-BY-SIDE AUDIT
              </span>
              <ArrowUpRight className="h-4 w-4 text-purple-200/80 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white" />
            </div>
            <div className="relative z-10 mt-6">
              <p className="font-serif text-2xl font-medium tracking-tight">
                Model Comparison
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-purple-100/90">
                Compare category radar profiles, evidence tiers, latency &amp;
                hallucinations.
              </p>
            </div>
          </Link>

          {/* Changelog & Recent Runs Card */}
          <Card className="flex min-h-48 flex-col justify-between p-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
                  Changelog &amp; Runs
                </p>
                <Link
                  href="/reports"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-neutral-200 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-950 dark:border-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-50"
                  aria-label="View all evaluation reports"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <ul className="mt-3 space-y-2.5 text-xs">
                {packs.slice(0, 2).map((pack) => (
                  <li key={pack.id} className="flex items-start gap-2">
                    <span className="mt-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#7c42fe]" />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-neutral-900 dark:text-neutral-100">
                        {pack.shortTitle}
                      </p>
                      <p className="tnum text-[11px] text-neutral-500 dark:text-neutral-400">
                        {pack.runCount} runs · {pack.totalQuestions} items
                      </p>
                    </div>
                  </li>
                ))}
                {(overview?.recentRuns ?? []).slice(0, 2).map((run) => (
                  <li key={run.id} className="flex items-start gap-2">
                    <span className="mt-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                    <div className="min-w-0">
                      <Link
                        href={`/reports/${run.id}`}
                        className="block truncate font-medium text-neutral-900 hover:underline dark:text-neutral-100"
                      >
                        {run.modelDisplayName}
                      </Link>
                      <p className="tnum text-[11px] text-neutral-500 dark:text-neutral-400">
                        {formatDate(run.createdAt)} · {run.completedItems}/{run.totalItems}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-3 border-t border-neutral-100 pt-2.5 dark:border-neutral-800">
              <Link
                href="/evaluate"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#741a67] hover:underline dark:text-purple-300"
              >
                Run a new evaluation
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </Card>
        </div>
      </section>

      {/* ============================================================ */}
      {/* 5. TWO-COLUMN STICKY JUMP-INDEX + ANALYTICAL SECTIONS        */}
      {/* ============================================================ */}
      <div className="flex items-start gap-10 pt-4">
        {/* Sticky Left Jump-Index (Desktop xl+) */}
        <aside className="sticky top-24 hidden w-44 shrink-0 xl:block">
          <p className="mb-3 text-[10px] font-semibold tracking-[0.14em] text-neutral-400 uppercase dark:text-neutral-500">
            On this page
          </p>
          <nav aria-label="Section index" className="space-y-1">
            {JUMP_SECTIONS.map((sec) => {
              const active = activeSection === sec.id;
              return (
                <a
                  key={sec.id}
                  href={`#${sec.id}`}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors",
                    active
                      ? "bg-neutral-100 font-semibold text-neutral-950 dark:bg-neutral-900 dark:text-neutral-50"
                      : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-900/60 dark:hover:text-neutral-200"
                  )}
                >
                  <span
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-[1.5px]"
                    style={{
                      backgroundColor: active ? sec.color : "currentColor",
                      opacity: active ? 1 : 0.45,
                    }}
                    aria-hidden
                  />
                  <span className="truncate">{sec.label}</span>
                </a>
              );
            })}
          </nav>

          <div className="mt-6 rounded-xl border border-neutral-200/80 bg-neutral-50/70 p-3 text-[11px] leading-relaxed text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/40 dark:text-neutral-400">
            <p className="font-semibold text-neutral-800 dark:text-neutral-200">
              Reproducible Data
            </p>
            <p className="mt-1">
              Every pack is SHA-256 checksummed with raw model outputs committed
              for full auditability.
            </p>
            <Link
              href="/methodology"
              className="mt-2 inline-flex items-center gap-1 font-medium text-[#741a67] hover:underline dark:text-purple-300"
            >
              Read methodology
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        </aside>

        {/* Main Analytical Column */}
        <div className="min-w-0 flex-1 space-y-14">
          {/* -------------------------------------------------------- */}
          {/* SECTION A: Rilah Live Travel Pricing v2                  */}
          {/* -------------------------------------------------------- */}
          {rilahPack ? (
            <section id="rilah-pricing" className="scroll-mt-24">
              <SectionHeading
                title="Rilah Live Travel Pricing"
                markerColor="#5c1cfe"
                badge={<Badge variant="plum">16 Runs</Badge>}
                description={rilahPack.description}
                action={
                  <Link
                    href="/leaderboard"
                    className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-200 dark:hover:bg-neutral-900"
                  >
                    Full Leaderboard
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                }
              />

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <PillTabs
                  value={rilahTab}
                  onChange={setRilahTab}
                  options={[
                    { id: "accuracy", label: "Accuracy" },
                    { id: "ape", label: "Pricing Error (APE)" },
                    { id: "frontier", label: "Accuracy vs. Error" },
                    { id: "table", label: "Data Table" },
                  ]}
                />
                <div className="flex items-center gap-2">
                  <Badge variant="neutral" className="font-mono text-[10px]">
                    sha256 {rilahPack.sha256.slice(0, 10)}…
                  </Badge>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsvFile(
                        `${rilahPack.id}.csv`,
                        buildPackCsv(rilahPack)
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                </div>
              </div>

              <Card className="p-5">
                {rilahTab === "accuracy" ? (
                  <>
                    <div className="mb-4">
                      <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                        Rilah Live Pricing Accuracy Index ({rilahPack.totalQuestions}{" "}
                        questions)
                      </h3>
                      <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                        Showing{" "}
                        {runFilter === "best"
                          ? "best run per model"
                          : `all ${rilahPack.runCount} evaluated model & reasoning-effort configurations`}
                        . Click any lab pill to filter.
                      </p>
                    </div>
                    <EditorialBarChart
                      data={rilahAccuracyBars}
                      unit="%"
                      maxDomain={100}
                    />
                  </>
                ) : rilahTab === "ape" ? (
                  <>
                    <div className="mb-4">
                      <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                        Median Absolute Percentage Error (Flight &amp; Stay
                        Medians)
                      </h3>
                      <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                        Median percentage deviation from live Rilah median
                        prices across numeric pricing questions. Lower is better.
                      </p>
                    </div>
                    <EditorialBarChart
                      data={rilahApeBars}
                      unit="%"
                      lowerIsBetter
                    />
                  </>
                ) : rilahTab === "frontier" ? (
                  <>
                    <div className="mb-4">
                      <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                        Accuracy vs. Median Pricing Error (Pareto Frontier)
                      </h3>
                      <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                        Models in the top-left achieve the highest closed-book
                        accuracy while minimizing median price estimation error.
                      </p>
                    </div>
                    <FrontierScatterChart
                      data={rilahFrontierPoints}
                      xLabel="Median Absolute Percentage Error (Lower is better)"
                      yLabel="Overall Accuracy (%)"
                      xUnit="%"
                      yUnit="%"
                      xBetter="lower"
                      yBetter="higher"
                    />
                  </>
                ) : (
                  <PackDataTable
                    pack={rilahPack}
                    rows={
                      runFilter === "best"
                        ? dedupeBestPerModel(rilahPack.models, "higher")
                        : rilahPack.models
                    }
                  />
                )}
              </Card>
            </section>
          ) : null}

          {/* -------------------------------------------------------- */}
          {/* SECTION B: Seoul City-Specific Livability v1             */}
          {/* -------------------------------------------------------- */}
          {seoulPack ? (
            <section id="seoul-livability" className="scroll-mt-24">
              <SectionHeading
                title="Seoul City-Specific Livability"
                markerColor="#004c43"
                badge={<Badge variant="verified">{seoulPack.evidenceBadge}</Badge>}
                description={seoulPack.description}
              />

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <PillTabs
                  value={seoulTab}
                  onChange={setSeoulTab}
                  options={[
                    { id: "accuracy", label: "Accuracy" },
                    { id: "hallucination", label: "Hallucination Rate" },
                    { id: "table", label: "Data Table" },
                  ]}
                />
                <div className="flex items-center gap-2">
                  <Badge variant="neutral" className="font-mono text-[10px]">
                    sha256 {seoulPack.sha256.slice(0, 10)}…
                  </Badge>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsvFile(
                        `${seoulPack.id}.csv`,
                        buildPackCsv(seoulPack)
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                </div>
              </div>

              <Card className="p-5">
                {seoulTab === "accuracy" ? (
                  <EditorialBarChart
                    data={seoulAccuracyBars}
                    unit="%"
                    maxDomain={100}
                    height={300}
                  />
                ) : seoulTab === "hallucination" ? (
                  <EditorialBarChart
                    data={seoulHallucBars}
                    unit="%"
                    lowerIsBetter
                    height={300}
                  />
                ) : (
                  <PackDataTable pack={seoulPack} rows={seoulPack.models} />
                )}
              </Card>
            </section>
          ) : null}

          {/* -------------------------------------------------------- */}
          {/* SECTION C: South Korea Hard Spatial & Topography v2      */}
          {/* -------------------------------------------------------- */}
          {koreaPack ? (
            <section id="korea-spatial" className="scroll-mt-24">
              <SectionHeading
                title="South Korea Spatial & Topography"
                markerColor="#7c42fe"
                badge={<Badge variant="info">{koreaPack.evidenceBadge}</Badge>}
                description={koreaPack.description}
              />

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <PillTabs
                  value={koreaTab}
                  onChange={setKoreaTab}
                  options={[
                    { id: "accuracy", label: "Accuracy" },
                    { id: "hallucination", label: "Hallucination Rate" },
                    { id: "table", label: "Data Table" },
                  ]}
                />
                <div className="flex items-center gap-2">
                  <Badge variant="neutral" className="font-mono text-[10px]">
                    sha256 {koreaPack.sha256.slice(0, 10)}…
                  </Badge>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsvFile(
                        `${koreaPack.id}.csv`,
                        buildPackCsv(koreaPack)
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                </div>
              </div>

              <Card className="p-5">
                {koreaTab === "accuracy" ? (
                  <EditorialBarChart
                    data={koreaAccuracyBars}
                    unit="%"
                    maxDomain={100}
                    height={300}
                  />
                ) : koreaTab === "hallucination" ? (
                  <EditorialBarChart
                    data={koreaHallucBars}
                    unit="%"
                    lowerIsBetter
                    height={300}
                  />
                ) : (
                  <PackDataTable pack={koreaPack} rows={koreaPack.models} />
                )}
              </Card>
            </section>
          ) : null}

          {/* -------------------------------------------------------- */}
          {/* SECTION D: Live Open-Data Evaluations (/api/overview)    */}
          {/* -------------------------------------------------------- */}
          <section id="live-evaluations" className="scroll-mt-24">
            <SectionHeading
              title="Live Open-Data Evaluations"
              markerColor="#171717"
              badge={
                overview ? (
                  <Badge variant="neutral">
                    {formatInt(overview.totalVerifiedRuns)} verified runs
                  </Badge>
                ) : null
              }
              description="Weighted chance-adjusted scores from live evaluations run through AtlasEval against synced open-data suites."
              action={
                <Link href="/evaluate">
                  <Button variant="brand" size="sm">
                    <Play className="h-3 w-3 fill-current" aria-hidden />
                    Run Evaluation
                  </Button>
                </Link>
              }
            />

            <div className="mb-3">
              <PillTabs
                value={liveTab}
                onChange={setLiveTab}
                options={[
                  { id: "models", label: "Top Models" },
                  { id: "trends", label: "Progress Over Time" },
                  { id: "runs", label: "Recent Runs" },
                ]}
              />
            </div>

            <Card className="p-5">
              {!overview && loading ? (
                <p className="py-12 text-center text-sm text-neutral-500">
                  Loading live evaluation telemetry…
                </p>
              ) : overview &&
                overview.totalVerifiedRuns === 0 &&
                overview.recentRuns.length === 0 ? (
                <EmptyState
                  icon={<FlaskConical className="h-9 w-9" aria-hidden />}
                  title="No live evaluations recorded yet"
                  description="Sync open-data benchmarks and run your first live evaluation against a model provider to populate this chart."
                  action={
                    <div className="flex flex-wrap justify-center gap-2">
                      <Link href="/benchmarks">
                        <Button variant="secondary" size="sm">
                          <Database className="h-3.5 w-3.5" />
                          Sync Datasets
                        </Button>
                      </Link>
                      <Link href="/evaluate">
                        <Button variant="brand" size="sm">
                          <Play className="h-3.5 w-3.5 fill-current" />
                          Run Evaluation
                        </Button>
                      </Link>
                    </div>
                  }
                />
              ) : liveTab === "models" ? (
                <EditorialBarChart
                  data={liveModelBars}
                  unit="%"
                  maxDomain={100}
                  height={290}
                  emptyMessage="No completed verified runs yet."
                />
              ) : liveTab === "trends" ? (
                <PerformanceTrendChart data={trendData} height={300} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-neutral-200 dark:border-neutral-800">
                        <th className="px-3 py-2 text-left text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
                          Model
                        </th>
                        <th className="px-3 py-2 text-left text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
                          Date
                        </th>
                        <th className="tnum px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
                          Items
                        </th>
                        <th className="px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
                          Status
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
                      {(overview?.recentRuns ?? []).map((run) => (
                        <tr key={run.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/50">
                          <td className="px-3 py-2.5 font-medium">
                            <Link
                              href={`/reports/${run.id}`}
                              className="text-neutral-950 hover:underline dark:text-neutral-50"
                            >
                              {run.modelDisplayName}
                            </Link>
                          </td>
                          <td className="tnum px-3 py-2.5 text-xs text-neutral-500">
                            {formatDate(run.createdAt)}
                          </td>
                          <td className="tnum px-3 py-2.5 text-right text-xs text-neutral-600 dark:text-neutral-300">
                            {formatInt(run.completedItems)} / {formatInt(run.totalItems)}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <Badge variant={STATUS_VARIANTS[run.status]}>
                              {run.status}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </section>

          {/* -------------------------------------------------------- */}
          {/* SECTION E: Slice Benchmarks (2-Column Small Multiples)   */}
          {/* -------------------------------------------------------- */}
          <section id="slice-benchmarks" className="scroll-mt-24">
            <SectionHeading
              title="Benchmarks & Slices"
              markerColor="#ff7734"
              badge={<Badge variant="neutral">{sliceCards.length} slices</Badge>}
              description="Granular per-slice accuracy across all closed-book benchmark packs — flights, stays, elevation relief, transit routing, and false-premise traps."
            />

            <div className="mb-4">
              <PillTabs
                size="sm"
                value={slicePackFilter}
                onChange={setSlicePackFilter}
                options={[
                  { id: "all", label: "All Packs" },
                  ...packs.map((p) => ({ id: p.id, label: p.shortTitle })),
                ]}
              />
            </div>

            {sliceCards.length === 0 ? (
              <Card className="p-8 text-center text-sm text-neutral-500">
                {loading ? "Loading slice benchmarks…" : "No benchmark slices available."}
              </Card>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {sliceCards.map((card) => (
                  <SmallMultipleSliceCard
                    key={card.id}
                    title={card.title}
                    subtitle={card.subtitle}
                    packBadge={card.packShort}
                    data={card.data}
                  />
                ))}
              </div>
            )}
          </section>

          {/* -------------------------------------------------------- */}
          {/* SECTION F: 6-Suite Open-Data Coverage                    */}
          {/* -------------------------------------------------------- */}
          <section id="coverage" className="scroll-mt-24">
            <SectionHeading
              title="Open-Data Suite Coverage"
              markerColor="#52525b"
              description="Six weighted live-synced suites grounded in authoritative open datasets (OpenFlights, Wikidata, ERA5, OpenStreetMap, World Bank)."
              action={
                <Link
                  href="/benchmarks"
                  className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-200 dark:hover:bg-neutral-900"
                >
                  Manage Datasets
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              }
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {BENCHMARKS.map((benchmark) => {
                const coverage = coverageBySlug.get(benchmark.slug);
                const itemCount =
                  coverage?.itemCount ?? coverage?.latestVersion?.itemCount ?? 0;
                const tier = coverage?.evidenceTier ?? benchmark.evidenceTier;
                const def = BENCHMARK_MAP[benchmark.slug];
                return (
                  <Card
                    key={benchmark.slug}
                    className="flex flex-col justify-between p-4 transition-colors hover:border-neutral-300 dark:hover:border-neutral-700"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                          {def.shortName}
                        </h3>
                        <Badge variant={tierBadgeVariant(tier)}>
                          {EVIDENCE_TIER_LABELS[tier]}
                        </Badge>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-neutral-400">
                        {benchmark.slug}
                      </p>
                      <dl className="mt-4 space-y-1.5 text-xs">
                        <div className="flex justify-between">
                          <dt className="text-neutral-500">Weight</dt>
                          <dd className="tnum font-semibold text-neutral-900 dark:text-neutral-100">
                            {(benchmark.weight * 100).toFixed(0)}%
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-neutral-500">Synced items</dt>
                          <dd className="tnum font-semibold text-neutral-900 dark:text-neutral-100">
                            {formatInt(itemCount)}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-neutral-500">Version</dt>
                          <dd className="max-w-36 truncate font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                            {coverage?.latestVersion?.version ?? "not synced"}
                          </dd>
                        </div>
                      </dl>
                    </div>
                    <div className="mt-4 border-t border-neutral-100 pt-3 dark:border-neutral-800">
                      <Link
                        href="/benchmarks"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#741a67] hover:underline dark:text-purple-300"
                      >
                        Inspect suite
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
