"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, Scale } from "lucide-react";
import {
  BenchmarkComparisonBarChart,
  CategoryRadarChart,
  EvidenceTierBarChart,
  LatencyCostChart,
  type BenchmarkComparisonDatum,
  type CategoryRadarDatum,
  type EvidenceTierDatum,
  type LatencyCostDatum,
} from "@/components/charts/benchmark-charts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
} from "@/components/ui/primitives";
import { BENCHMARKS } from "@/lib/domain/benchmarks";
import { EVIDENCE_TIER_LABELS } from "@/lib/domain/categories";
import type {
  DetailedEvaluationReport,
  EvaluationRunRecord,
  EvidenceTier,
} from "@/lib/domain/types";

interface EvaluationsResponse {
  runs: EvaluationRunRecord[];
}

interface CompareResponse {
  runs: DetailedEvaluationReport[];
  conditionsCompatible: boolean;
  conditionHashes: string[];
}

const TIER_ORDER: EvidenceTier[] = [
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
];

function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value.toFixed(1)}%`;
}

function formatInt(value: number): string {
  return value.toLocaleString("en-US");
}

function formatCost(value: number): string {
  return `$${value.toFixed(2)}`;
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
  return hash.length > 10 ? `${hash.slice(0, 10)}…` : hash;
}

function modelLabel(report: DetailedEvaluationReport): string {
  return report.run.modelDisplayName || report.run.modelId;
}

function weightedRate(
  report: DetailedEvaluationReport,
  pick: (s: DetailedEvaluationReport["benchmarkScores"][number]) => number
): number | null {
  const total = report.benchmarkScores.reduce((sum, s) => sum + s.total, 0);
  if (total === 0) return null;
  const weighted = report.benchmarkScores.reduce(
    (sum, s) => sum + pick(s) * s.total,
    0
  );
  return (weighted / total) * 100;
}

function factualAccuracyPct(report: DetailedEvaluationReport): number | null {
  const total = report.benchmarkScores.reduce((sum, s) => sum + s.total, 0);
  if (total === 0) return null;
  const correct = report.benchmarkScores.reduce((sum, s) => sum + s.correct, 0);
  return (correct / total) * 100;
}

function telemetryLabel(report: DetailedEvaluationReport): string {
  if (report.telemetryStatus === "complete") return "telemetry complete";
  if (report.telemetryStatus === "partial") return "telemetry partial";
  return report.telemetrySummary.isPackImport
    ? "telemetry unavailable · pack import"
    : "telemetry unavailable";
}

function overRefusalRateLabel(report: DetailedEvaluationReport): string | null {
  const factual = report.governanceTrapSplit?.factualAnswerable;
  if (!factual || factual.answerableCount === 0) return null;
  return formatPct(factual.overRefusalRatePct);
}

function governanceAccuracyLabel(
  report: DetailedEvaluationReport
): string | null {
  const governance = report.governanceTrapSplit?.governance;
  if (!governance || governance.total === 0) return null;
  return formatPct(governance.accuracyPct);
}

function trapAccuracyLabel(report: DetailedEvaluationReport): string | null {
  const traps = report.governanceTrapSplit?.hallucinationTraps;
  if (!traps || traps.total === 0) return null;
  return formatPct(traps.accuracyPct);
}

function totalTokens(report: DetailedEvaluationReport): number {
  return (
    report.run.totalPromptTokens +
    report.run.totalCompletionTokens +
    report.run.totalReasoningTokens
  );
}

function CompareInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialRunIds = useMemo(() => {
    const raw = searchParams.get("runIds") ?? "";
    return raw.split(",").map((id) => id.trim()).filter(Boolean);
  }, [searchParams]);

  const [availableRuns, setAvailableRuns] = useState<EvaluationRunRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>(initialRunIds);
  const [reports, setReports] = useState<DetailedEvaluationReport[]>([]);
  const [conditionsCompatible, setConditionsCompatible] = useState(true);
  const [conditionHashes, setConditionHashes] = useState<string[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(true);
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep selection in sync when arriving with ?runIds= from the leaderboard.
  useEffect(() => {
    if (initialRunIds.length > 0) setSelectedIds(initialRunIds);
  }, [initialRunIds]);

  useEffect(() => {
    let cancelled = false;
    async function loadRuns() {
      try {
        const res = await fetch("/api/evaluations?limit=100");
        if (!res.ok) throw new Error(`Evaluations request failed (${res.status})`);
        const json: EvaluationsResponse = await res.json();
        if (!cancelled) setAvailableRuns(json.runs);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load runs.");
        }
      } finally {
        if (!cancelled) setLoadingRuns(false);
      }
    }
    void loadRuns();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadCompare() {
      if (selectedIds.length < 2) {
        setReports([]);
        return;
      }
      setLoadingCompare(true);
      setError(null);
      try {
        const res = await fetch(`/api/compare?runIds=${selectedIds.join(",")}`);
        if (!res.ok) throw new Error(`Comparison request failed (${res.status})`);
        const json: CompareResponse = await res.json();
        if (!cancelled) {
          setReports(json.runs);
          setConditionsCompatible(json.conditionsCompatible);
          setConditionHashes(json.conditionHashes);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load comparison.");
          setReports([]);
        }
      } finally {
        if (!cancelled) setLoadingCompare(false);
      }
    }
    void loadCompare();
    return () => {
      cancelled = true;
    };
  }, [selectedIds]);

  const completedRuns = useMemo(
    () => availableRuns.filter((run) => run.status === "completed"),
    [availableRuns]
  );

  function toggleRun(id: string, checked: boolean) {
    setSelectedIds((prev) =>
      checked ? [...new Set([...prev, id])] : prev.filter((s) => s !== id)
    );
  }

  function applySelection() {
    router.replace(
      selectedIds.length > 0 ? `/compare?runIds=${selectedIds.join(",")}` : "/compare"
    );
  }

  const benchmarkChartData: BenchmarkComparisonDatum[] = useMemo(
    () =>
      reports.map((report) => {
        const scores: BenchmarkComparisonDatum["scores"] = {};
        for (const benchmark of BENCHMARKS) {
          const summary = report.benchmarkScores.find(
            (s) => s.benchmarkSlug === benchmark.slug
          );
          scores[benchmark.slug] = summary ? summary.normalizedPct : null;
        }
        return { model: modelLabel(report), scores };
      }),
    [reports]
  );

  const radarData: CategoryRadarDatum[] = useMemo(
    () =>
      reports.map((report) => {
        const scores: CategoryRadarDatum["scores"] = {};
        for (const summary of report.categoryScores) {
          scores[summary.category] = summary.normalizedPct;
        }
        return { model: modelLabel(report), scores };
      }),
    [reports]
  );

  const tierData: EvidenceTierDatum[] = useMemo(() => {
    const rows: EvidenceTierDatum[] = [];
    for (const report of reports) {
      for (const tier of TIER_ORDER) {
        const summary = report.evidenceTierScores.find((s) => s.evidenceTier === tier);
        if (!summary) continue;
        rows.push({
          model: modelLabel(report),
          tier,
          accuracyPct: summary.accuracyPct,
          hallucinationRatePct: summary.hallucinationRatePct,
        });
      }
    }
    return rows;
  }, [reports]);

  const latencyData: LatencyCostDatum[] = useMemo(
    () =>
      reports.map((report) => ({
        model: modelLabel(report),
        accuracyPct: report.aggregate.normalizedWeightedPct,
        avgLatencyMs: report.run.avgLatencyMs,
        estimatedCostUsd: report.run.estimatedCostUsd,
      })),
    [reports]
  );

  const metricRows: { label: string; values: (string | null)[] }[] = useMemo(() => {
    if (reports.length === 0) return [];
    const ciText = (report: DetailedEvaluationReport) =>
      report.aggregate.ci95
        ? `${report.aggregate.ci95.lower.toFixed(1)}–${report.aggregate.ci95.upper.toFixed(1)}%`
        : null;
    return [
      {
        label: "Overall score (chance-adjusted)",
        values: reports.map((r) => formatPct(r.aggregate.normalizedWeightedPct)),
      },
      {
        label: "Overall score (raw accuracy)",
        values: reports.map((r) => formatPct(r.aggregate.rawWeightedPct)),
      },
      {
        label: "95% confidence interval",
        values: reports.map((r) => ciText(r)),
      },
      {
        label: "Factual accuracy",
        values: reports.map((r) => formatPct(factualAccuracyPct(r))),
      },
      {
        label: "Hallucination rate",
        values: reports.map((r) =>
          formatPct(weightedRate(r, (s) => s.hallucinationRatePct / 100))
        ),
      },
      {
        label: "Abstention rate",
        values: reports.map((r) =>
          formatPct(weightedRate(r, (s) => s.abstentionRatePct / 100))
        ),
      },
      {
        label: "Over-Refusal Rate",
        values: reports.map((r) => overRefusalRateLabel(r)),
      },
      {
        label: "Governance Facts (Decoupled)",
        values: reports.map((r) => governanceAccuracyLabel(r)),
      },
      {
        label: "Hallucination Traps (Decoupled)",
        values: reports.map((r) => trapAccuracyLabel(r)),
      },
      {
        label: "Telemetry Status",
        values: reports.map((r) => telemetryLabel(r)),
      },
      {
        label: "Avg latency",
        values: reports.map((r) =>
          r.telemetryStatus === "unavailable" && r.run.avgLatencyMs === 0
            ? "—"
            : `${formatInt(Math.round(r.run.avgLatencyMs))} ms`
        ),
      },
      {
        label: "Total tokens",
        values: reports.map((r) =>
          r.telemetryStatus === "unavailable" && totalTokens(r) === 0
            ? "—"
            : formatInt(totalTokens(r))
        ),
      },
      {
        label: "Estimated cost",
        values: reports.map((r) =>
          r.telemetryStatus === "unavailable" && r.run.estimatedCostUsd === 0
            ? "—"
            : formatCost(r.run.estimatedCostUsd)
        ),
      },
      {
        label: "Condition hash",
        values: reports.map((r) => shortHash(r.run.condition.conditionHash)),
      },
    ];
  }, [reports]);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Model Comparison"
        title="Head-to-head model comparison"
        description="Select two or more completed runs to compare benchmark scores, category profiles, evidence-tier accuracy, and latency and cost. Compatibility is checked from the evaluation condition hash."
      />

      {error ? (
        <Card className="border-red-200 dark:border-red-900">
          <CardContent className="flex items-start gap-3 pt-5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" aria-hidden />
            <div>
              <p className="font-medium text-red-700 dark:text-red-300">
                Could not load comparison data
              </p>
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{error}</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Scale className="h-5 w-5 text-neutral-400" aria-hidden />
            Select runs to compare
          </CardTitle>
          <CardDescription>
            Only completed runs can be compared. Selection is reflected in the
            URL so a comparison can be shared or bookmarked.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loadingRuns ? (
            <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
              Loading runs…
            </p>
          ) : completedRuns.length === 0 ? (
            <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
              No completed runs yet.{" "}
              <Link href="/evaluate" className="font-medium text-neutral-900 underline underline-offset-4 dark:text-neutral-50">
                Run an evaluation
              </Link>{" "}
              first, then come back to compare.
            </p>
          ) : (
            <>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {completedRuns.map((run) => {
                  const checked = selectedIds.includes(run.id);
                  return (
                    <label
                      key={run.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 ${
                        checked
                          ? "border-neutral-900 bg-neutral-50 dark:border-neutral-100 dark:bg-neutral-800/60"
                          : "border-neutral-200 hover:border-neutral-300 dark:border-neutral-800 dark:hover:border-neutral-700"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 rounded border-neutral-300 accent-neutral-900 dark:border-neutral-700"
                        checked={checked}
                        onChange={(e) => toggleRun(run.id, e.target.checked)}
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-neutral-900 dark:text-neutral-50">
                          {run.modelDisplayName}
                        </span>
                        <span className="tnum block text-xs text-neutral-500 dark:text-neutral-400">
                          {run.providerId} · {formatDate(run.completedAt ?? run.createdAt)} ·{" "}
                          {formatInt(run.completedItems)} items
                        </span>
                        <span className="block font-mono text-xs text-neutral-400 dark:text-neutral-500">
                          {shortHash(run.condition.conditionHash)}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button onClick={applySelection} disabled={selectedIds.length < 2}>
                  Compare Selected ({selectedIds.length})
                </Button>
                <Button variant="ghost" onClick={() => setSelectedIds([])}>
                  Clear selection
                </Button>
                <span className="text-xs text-neutral-500 dark:text-neutral-400">
                  {selectedIds.length < 2
                    ? "Select at least two runs."
                    : loadingCompare
                      ? "Loading comparison…"
                      : "Comparison updates automatically and is mirrored in the URL."}
                </span>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {selectedIds.length >= 2 && !conditionsCompatible ? (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300" role="alert">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">
              Selected runs used different prompt, temperature, or reasoning
              conditions — do not treat scores as strictly equivalent.
            </span>{" "}
            Condition hashes: {conditionHashes.map(shortHash).join(", ")}. The
            charts below are shown for reference only.
          </span>
        </p>
      ) : null}

      {selectedIds.length >= 2 && conditionsCompatible && reports.length >= 2 ? (
        <p className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <span>
            All selected runs share one evaluation condition (
            <span className="font-mono">{shortHash(conditionHashes[0] ?? "")}</span>).
            Scores are directly comparable.
          </span>
        </p>
      ) : null}

      {selectedIds.length < 2 ? (
        <EmptyState
          icon={<Scale className="h-10 w-10" aria-hidden />}
          title="Select at least two runs"
          description="Pick two or more completed evaluations above — or arrive from the leaderboard with Compare Selected — and the charts and metrics table will appear here."
        />
      ) : loadingCompare && reports.length === 0 ? (
        <p className="py-16 text-center text-sm text-neutral-500 dark:text-neutral-400">
          Loading comparison…
        </p>
      ) : reports.length === 0 ? (
        <EmptyState
          title="No comparison data"
          description="The selected runs could not be loaded. Check that they exist and are completed, then try again."
        />
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Benchmark Scores</CardTitle>
                <CardDescription>
                  Chance-adjusted score per benchmark (0–100).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <BenchmarkComparisonBarChart data={benchmarkChartData} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Category Radar</CardTitle>
                <CardDescription>
                  Chance-adjusted score across the nine categories.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <CategoryRadarChart data={radarData} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Evidence-Tier Accuracy vs Hallucination</CardTitle>
                <CardDescription>
                  Accuracy (model colour) and hallucination rate (red) per
                  evidence tier.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <EvidenceTierBarChart data={tierData} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Latency &amp; Cost</CardTitle>
                <CardDescription>
                  Average latency, run cost, and overall accuracy per model.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <LatencyCostChart data={latencyData} />
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Side-by-Side Metrics</CardTitle>
              <CardDescription>
                Every number below comes from the stored run record and its
                scored results. Open a report to audit question by question.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px]">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800">
                      <th className="px-3 py-2.5 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                        Metric
                      </th>
                      {reports.map((report) => (
                        <th
                          key={report.run.id}
                          className="px-3 py-2.5 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400"
                        >
                          <Link
                            href={`/reports/${report.run.id}`}
                            className="text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                          >
                            {modelLabel(report)}
                          </Link>
                          <span className="mt-0.5 block font-mono text-xs font-normal normal-case">
                            {shortHash(report.run.condition.conditionHash)}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {metricRows.map((row) => (
                      <tr
                        key={row.label}
                        className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                      >
                        <td className="px-3 py-3 text-sm font-medium whitespace-nowrap text-neutral-700 dark:text-neutral-200">
                          {row.label}
                        </td>
                        {row.values.map((value, index) => (
                          <td
                            key={`${row.label}-${reports[index]?.run.id ?? index}`}
                            className="tnum px-3 py-3 text-right text-sm whitespace-nowrap text-neutral-900 dark:text-neutral-50"
                          >
                            {value ?? "—"}
                          </td>
                        ))}
                      </tr>
                    ))}
                    <tr className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60">
                      <td className="px-3 py-3 text-sm font-medium whitespace-nowrap text-neutral-700 dark:text-neutral-200">
                        Evidence tiers present
                      </td>
                      {reports.map((report) => (
                        <td key={report.run.id} className="px-3 py-3 text-right align-top">
                          <span className="flex flex-wrap justify-end gap-1">
                            {TIER_ORDER.map((tier) => {
                              const summary = report.evidenceTierScores.find(
                                (s) => s.evidenceTier === tier
                              );
                              return summary ? (
                                <Badge key={tier} variant="neutral">
                                  {EVIDENCE_TIER_LABELS[tier]}:{" "}
                                  <span className="tnum">
                                    {formatInt(summary.total)}
                                  </span>
                                </Badge>
                              ) : null;
                            })}
                            {report.evidenceTierScores.length === 0 ? (
                              <span className="text-sm text-neutral-400">—</span>
                            ) : null}
                          </span>
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

export default function ComparePage() {
  return (
    <Suspense
      fallback={
        <p className="py-16 text-center text-sm text-neutral-500 dark:text-neutral-400">
          Loading comparison…
        </p>
      }
    >
      <CompareInner />
    </Suspense>
  );
}

