"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Database,
  FlaskConical,
  Play,
  Trophy,
} from "lucide-react";
import { PerformanceTrendChart } from "@/components/charts/benchmark-charts";
import { PublishedBenchmarksSection } from "@/components/published-benchmarks-section";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  MetricCard,
  PageHeader,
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

function tierBadgeVariant(tier: EvidenceTier): "verified" | "info" | "warning" {
  if (tier === "authoritative_fact") return "verified";
  if (tier === "measured_index") return "info";
  return "warning";
}

function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value.toFixed(1)}%`;
}

function formatInt(value: number): string {
  return value.toLocaleString("en-US");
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

function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 12)}…` : hash;
}

export default function OverviewPage() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/overview");
        if (!res.ok) throw new Error(`Overview request failed (${res.status})`);
        const json: OverviewResponse = await res.json();
        if (!cancelled) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load overview.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const trendData = useMemo(
    () =>
      (data?.performanceTrends ?? []).map((point) => ({
        model: point.model,
        date: point.date,
        score: point.overallPct,
      })),
    [data]
  );

  const coverageBySlug = useMemo(() => {
    const map = new Map<BenchmarkSlug, OverviewBenchmarkCoverage>();
    for (const item of data?.benchmarkCoverage ?? []) map.set(item.slug, item);
    return map;
  }, [data]);

  const hasRuns = (data?.totalVerifiedRuns ?? 0) > 0 || (data?.recentRuns.length ?? 0) > 0;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Overview"
        title="City &amp; travel knowledge, measured honestly"
        description="AtlasEval evaluates how well large language models actually know flights, transit, city layout, weather, costs, culture, and local politics — against versioned open data, with published chance-adjusted scoring and 95% confidence intervals. No score on this page is fabricated or hand-entered."
        actions={
          <>
            <Link href="/benchmarks">
              <Button variant="secondary">Sync Datasets</Button>
            </Link>
            <Link href="/evaluate">
              <Button>
                <Play className="h-4 w-4" aria-hidden />
                Run Evaluation
              </Button>
            </Link>
          </>
        }
      />

      {error ? (
        <Card className="border-red-200 dark:border-red-900">
          <CardContent className="flex items-start gap-3 pt-5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" aria-hidden />
            <div>
              <p className="font-medium text-red-700 dark:text-red-300">
                Could not load overview data
              </p>
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{error}</p>
              <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
                Make sure the API server is running, then refresh this page.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <PublishedBenchmarksSection />

      {loading && !data ? (
        <p className="py-16 text-center text-sm text-neutral-500 dark:text-neutral-400">
          Loading overview…
        </p>
      ) : null}

      {data ? (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <MetricCard
              label="Verified Runs"
              value={formatInt(data.totalVerifiedRuns)}
              description="Independently evaluated runs"
            />
            <MetricCard
              label="Mean Overall Score"
              value={formatPct(data.averageOverallPct)}
              description="Chance-adjusted, across verified runs"
            />
            <MetricCard
              label="Mean Hallucination Rate"
              value={formatPct(data.averageHallucinationPct)}
              description="Incorrect answers ÷ total items"
            />
            <MetricCard
              label="Synced Open-Data Items"
              value={formatInt(data.totalItemsEvaluated)}
              description="Items evaluated across all runs"
            />
          </div>

          {!hasRuns ? (
            <EmptyState
              icon={<FlaskConical className="h-10 w-10" aria-hidden />}
              title="No evaluations yet"
              description="AtlasEval has not recorded any runs. Sync live open-data benchmarks first, then run your first evaluation against a real model provider. Scores appear here only after a verified run completes."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Link href="/benchmarks">
                    <Button variant="secondary">
                      <Database className="h-4 w-4" aria-hidden />
                      Sync Live Datasets
                    </Button>
                  </Link>
                  <Link href="/evaluate">
                    <Button>
                      <Play className="h-4 w-4" aria-hidden />
                      Run First Evaluation
                    </Button>
                  </Link>
                </div>
              }
            />
          ) : null}

          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Top-Performing Models</CardTitle>
                <CardDescription>
                  Highest-scoring verified runs under the current evaluation
                  condition. Open a report to audit every question.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {data.topModels.length === 0 ? (
                  <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
                    No completed verified runs yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px]">
                      <thead>
                        <tr className="border-b border-neutral-200 dark:border-neutral-800">
                          <th className="px-3 py-2.5 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                            Rank
                          </th>
                          <th className="px-3 py-2.5 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                            Model
                          </th>
                          <th className="px-3 py-2.5 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                            Overall
                          </th>
                          <th className="px-3 py-2.5 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                            Hallucination
                          </th>
                          <th className="px-3 py-2.5 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                            Sample N
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.topModels.map((entry) => (
                          <tr
                            key={entry.runId}
                            className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                          >
                            <td className="tnum px-3 py-3 align-top text-sm font-medium text-neutral-900 dark:text-neutral-50">
                              {entry.rank}
                            </td>
                            <td className="px-3 py-3 align-top text-sm">
                              <Link
                                href={`/reports/${entry.runId}`}
                                className="font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                              >
                                {entry.modelDisplayName}
                              </Link>
                              <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                                {entry.modelFamily}
                                {entry.modelVersion ? ` · ${entry.modelVersion}` : ""}
                              </span>
                              <span className="mt-1 block font-mono text-xs text-neutral-400 dark:text-neutral-500">
                                {shortHash(entry.conditionHash)}
                              </span>
                            </td>
                            <td className="tnum px-3 py-3 text-right align-top text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                              {formatPct(entry.aggregate.normalizedWeightedPct)}
                              {entry.aggregate.ci95 ? (
                                <span className="block text-xs font-normal text-neutral-500 dark:text-neutral-400">
                                  {entry.aggregate.ci95.lower.toFixed(1)}–
                                  {entry.aggregate.ci95.upper.toFixed(1)}%
                                </span>
                              ) : null}
                            </td>
                            <td className="tnum px-3 py-3 text-right align-top text-sm text-neutral-700 dark:text-neutral-300">
                              {formatPct(entry.benchmarks["politics-hallucination"]?.hallucinationRatePct)}
                            </td>
                            <td className="tnum px-3 py-3 text-right align-top text-sm text-neutral-700 dark:text-neutral-300">
                              {formatInt(entry.totalSampleSize)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="mt-4">
                  <Link
                    href="/leaderboard"
                    className="inline-flex items-center gap-1 text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                  >
                    View full leaderboard
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Recent Activity</CardTitle>
                <CardDescription>Latest evaluation runs, any status.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.recentRuns.length === 0 ? (
                  <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
                    No runs recorded yet.
                  </p>
                ) : (
                  <ul className="space-y-4">
                    {data.recentRuns.map((run) => (
                      <li key={run.id} className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <Link
                            href={`/reports/${run.id}`}
                            className="truncate text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                          >
                            {run.modelDisplayName}
                          </Link>
                          <p className="tnum mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                            {formatDate(run.createdAt)} · {formatInt(run.completedItems)}/
                            {formatInt(run.totalItems)} items
                          </p>
                        </div>
                        <Badge variant={STATUS_VARIANTS[run.status]}>{run.status}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-4">
                  <Link
                    href="/reports"
                    className="inline-flex items-center gap-1 text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                  >
                    All reports
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Performance Trends</CardTitle>
                  <CardDescription>
                    Chance-adjusted overall score over time, per model.
                  </CardDescription>
                </div>
                <Trophy className="h-5 w-5 text-neutral-400 dark:text-neutral-500" aria-hidden />
              </div>
            </CardHeader>
            <CardContent>
              <PerformanceTrendChart data={trendData} />
            </CardContent>
          </Card>

          <section aria-labelledby="coverage-heading">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2
                  id="coverage-heading"
                  className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50"
                >
                  Benchmark Coverage
                </h2>
                <p className="mt-1 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
                  Six weighted suites. Item counts reflect the latest synced
                  dataset version on the server.
                </p>
              </div>
              <Link
                href="/benchmarks"
                className="inline-flex items-center gap-1 text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
              >
                Manage datasets
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {BENCHMARKS.map((benchmark) => {
                const coverage = coverageBySlug.get(benchmark.slug);
                const itemCount = coverage?.itemCount ?? coverage?.latestVersion?.itemCount ?? 0;
                const tier = coverage?.evidenceTier ?? benchmark.evidenceTier;
                const definition = BENCHMARK_MAP[benchmark.slug];
                return (
                  <Card key={benchmark.slug}>
                    <CardHeader>
                      <div className="flex items-start justify-between gap-2">
                        <CardTitle className="text-sm">{definition.shortName}</CardTitle>
                        <Badge variant={tierBadgeVariant(tier)}>
                          {EVIDENCE_TIER_LABELS[tier]}
                        </Badge>
                      </div>
                      <p className="mt-1 font-mono text-xs text-neutral-400 dark:text-neutral-500">
                        {benchmark.slug}
                      </p>
                    </CardHeader>
                    <CardContent>
                      <dl className="space-y-2 text-sm">
                        <div className="flex items-center justify-between">
                          <dt className="text-neutral-500 dark:text-neutral-400">Weight</dt>
                          <dd className="tnum font-medium text-neutral-900 dark:text-neutral-50">
                            {(benchmark.weight * 100).toFixed(0)}%
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-neutral-500 dark:text-neutral-400">
                            Synced items
                          </dt>
                          <dd className="tnum font-medium text-neutral-900 dark:text-neutral-50">
                            {formatInt(itemCount)}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-neutral-500 dark:text-neutral-400">
                            Latest version
                          </dt>
                          <dd className="tnum max-w-40 truncate font-mono text-xs text-neutral-700 dark:text-neutral-300">
                            {coverage?.latestVersion?.version ?? "not synced"}
                          </dd>
                        </div>
                      </dl>
                      {itemCount === 0 ? (
                        <p className="mt-3">
                          <Badge variant="warning">Not synced yet</Badge>
                        </p>
                      ) : null}
                      <p className="mt-3">
                        <Link
                          href="/benchmarks"
                          className="inline-flex items-center gap-1 text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                        >
                          Open in Benchmarks
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      </p>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}


