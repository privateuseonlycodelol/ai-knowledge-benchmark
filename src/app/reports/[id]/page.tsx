"use client";

import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  FileJson,
  FileSpreadsheet,
  Search,
} from "lucide-react";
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
import { BENCHMARKS, BENCHMARK_MAP } from "@/lib/domain/benchmarks";
import {
  CATEGORY_MAP,
  EVALUATION_CATEGORIES,
  EVIDENCE_TIER_LABELS,
} from "@/lib/domain/categories";
import type {
  BenchmarkSlug,
  DetailedEvaluationReport,
  EvaluationCategory,
  EvaluationResultRecord,
  EvidenceTier,
  ItemOutcome,
  RunStatus,
} from "@/lib/domain/types";

interface ReportResponse {
  report: DetailedEvaluationReport;
  results: EvaluationResultRecord[];
  totalResults: number;
}

const PAGE_SIZE = 25;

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

const OUTCOME_VARIANTS: Record<ItemOutcome, "verified" | "error" | "warning" | "neutral"> = {
  correct: "verified",
  incorrect: "error",
  unanswered: "warning",
  error: "neutral",
};

const TIER_ORDER: EvidenceTier[] = [
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
];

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

function formatCost(value: number): string {
  return `$${value.toFixed(2)}`;
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function shortHash(hash: string): string {
  return hash.length > 16 ? `${hash.slice(0, 16)}…` : hash;
}

const inputCls =
  "h-9 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 shadow-sm outline-none focus:ring-2 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:ring-neutral-500";
const labelCls =
  "mb-1.5 block text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400";
const thCls =
  "tnum px-3 py-2.5 text-right text-xs font-semibold tracking-wide whitespace-nowrap text-neutral-500 uppercase dark:text-neutral-400";
const thLeftCls =
  "px-3 py-2.5 text-left text-xs font-semibold tracking-wide whitespace-nowrap text-neutral-500 uppercase dark:text-neutral-400";

function ScoreBar({ value }: { value: number | null }) {
  if (value === null) return <span className="text-neutral-400">—</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className="inline-block h-1.5 w-24 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800"
        role="img"
        aria-label={`Score ${value.toFixed(1)} percent`}
      >
        <span
          className="block h-full bg-neutral-900 dark:bg-neutral-100"
          style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        />
      </span>
      <span className="tnum font-medium text-neutral-900 dark:text-neutral-50">
        {value.toFixed(1)}%
      </span>
    </span>
  );
}

export default function ReportDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [benchmarkFilter, setBenchmarkFilter] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [outcomeFilter, setOutcomeFilter] = useState<string>("");
  const [tierFilter, setTierFilter] = useState<string>("");
  const [offset, setOffset] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        qs.set("limit", String(PAGE_SIZE));
        qs.set("offset", String(offset));
        if (benchmarkFilter) qs.set("benchmarkSlug", benchmarkFilter);
        if (categoryFilter) qs.set("category", categoryFilter);
        if (outcomeFilter) qs.set("outcome", outcomeFilter);
        if (tierFilter) qs.set("evidenceTier", tierFilter);
        const res = await fetch(`/api/evaluations/${id}?${qs.toString()}`);
        if (!res.ok) throw new Error(`Report request failed (${res.status})`);
        const json: ReportResponse = await res.json();
        if (!cancelled) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load report.");
          setData(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [id, benchmarkFilter, categoryFilter, outcomeFilter, tierFilter, offset]);

  const report = data?.report ?? null;
  const run = report?.run ?? null;
  const results = data?.results ?? [];
  const totalResults = data?.totalResults ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalResults / PAGE_SIZE));

  const benchmarkScoresBySlug = useMemo(() => {
    const map = new Map<BenchmarkSlug, DetailedEvaluationReport["benchmarkScores"][number]>();
    for (const summary of report?.benchmarkScores ?? []) {
      map.set(summary.benchmarkSlug, summary);
    }
    return map;
  }, [report]);

  function changeFilters(
    nextBenchmark: string,
    nextCategory: string,
    nextOutcome: string,
    nextTier: string
  ) {
    setBenchmarkFilter(nextBenchmark);
    setCategoryFilter(nextCategory);
    setOutcomeFilter(nextOutcome);
    setTierFilter(nextTier);
    setOffset(0);
    setExpandedId(null);
  }

  if (loading && !data) {
    return (
      <p className="py-16 text-center text-sm text-neutral-500 dark:text-neutral-400">
        Loading report…
      </p>
    );
  }

  if (error || !report || !run) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Evaluation Report"
          title="Report unavailable"
          description="This run could not be loaded. It may not exist, or the server returned an error."
        />
        {error ? (
          <p className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        ) : null}
        <Link href="/reports" className="inline-flex items-center gap-1 text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to all reports
        </Link>
      </div>
    );
  }

  const aggregate = report.aggregate;
  const totalTokens =
    run.totalPromptTokens + run.totalCompletionTokens + run.totalReasoningTokens;
  const telemetryUnavailableLabel = report.telemetrySummary.isPackImport
    ? "N/A (pack import)"
    : "—";
  const governanceSplit = report.governanceTrapSplit ?? null;
  const splitRows = governanceSplit
    ? [
        { label: "Governance facts", summary: governanceSplit.governance },
        {
          label: "Hallucination traps",
          summary: governanceSplit.hallucinationTraps,
        },
        {
          label: "Factual answerable",
          summary: governanceSplit.factualAnswerable,
        },
      ]
    : [];

  return (
    <div className="space-y-8">
      <div>
        <Link
          href="/reports"
          className="inline-flex items-center gap-1 text-sm font-medium text-neutral-600 underline-offset-4 hover:underline dark:text-neutral-400"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          All reports
        </Link>
      </div>

      <PageHeader
        eyebrow="Evaluation Report"
        title={run.modelDisplayName}
        description={`${run.modelFamily}${run.modelVersion ? ` · ${run.modelVersion}` : ""} via ${run.providerId} · ${formatDateTime(run.completedAt ?? run.createdAt)}`}
        actions={
          <>
            <a href={`/api/evaluations/${run.id}/export?format=csv`}>
              <Button variant="secondary">
                <FileSpreadsheet className="h-4 w-4" aria-hidden />
                Download CSV
              </Button>
            </a>
            <a href={`/api/evaluations/${run.id}/export?format=json`}>
              <Button variant="secondary">
                <FileJson className="h-4 w-4" aria-hidden />
                Download JSON
              </Button>
            </a>
          </>
        }
      >
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge variant={STATUS_VARIANTS[run.status]}>{run.status}</Badge>
          {run.verificationSource === "independently_verified" ? (
            <Badge variant="verified">independently verified</Badge>
          ) : (
            <Badge variant="external">externally reported</Badge>
          )}
          {run.condition.reasoningEnabled ? (
            <Badge variant="info">
              reasoning{run.condition.reasoningEffort ? ` · ${run.condition.reasoningEffort}` : ""}
            </Badge>
          ) : null}
          {!aggregate.isFullCoverage ? (
            <Badge variant="warning">
              partial coverage · {aggregate.coveragePct.toFixed(0)}% of weight
            </Badge>
          ) : null}
          {report.telemetryStatus === "complete" ? (
            <Badge variant="verified">telemetry complete</Badge>
          ) : report.telemetryStatus === "partial" ? (
            <Badge variant="warning">telemetry partial</Badge>
          ) : (
            <Badge variant="neutral">
              {report.telemetrySummary.isPackImport
                ? "telemetry unavailable · pack import"
                : "telemetry unavailable"}
            </Badge>
          )}
          <Badge variant="neutral" className="font-mono">
            condition {shortHash(run.condition.conditionHash)}
          </Badge>
        </div>
      </PageHeader>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricCard
          label="Overall (Chance-Adjusted)"
          value={formatPct(aggregate.normalizedWeightedPct)}
          description={
            aggregate.ci95
              ? `95% CI [${aggregate.ci95.lower.toFixed(1)}–${aggregate.ci95.upper.toFixed(1)}%]`
              : "No interval available"
          }
        />
        <MetricCard
          label="Overall (Raw Accuracy)"
          value={formatPct(aggregate.rawWeightedPct)}
          description="Before chance adjustment"
        />
        <MetricCard
          label="Peer Rank"
          value={
            report.peerComparison.rankAmongVerified !== null
              ? `#${report.peerComparison.rankAmongVerified}`
              : "—"
          }
          description={
            report.peerComparison.totalVerifiedModels > 0
              ? `of ${formatInt(report.peerComparison.totalVerifiedModels)} verified models`
              : "No verified peers yet"
          }
        />
        <MetricCard
          label="Items Scored"
          value={formatInt(run.completedItems)}
          description={`of ${formatInt(run.totalItems)} planned · ${formatInt(run.errorItems)} errors`}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Run Metadata</CardTitle>
          <CardDescription>
            The exact evaluation condition, dataset versions, and cost ledger
            for this run.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">Model ID</dt>
              <dd className="mt-0.5 font-mono text-xs break-all text-neutral-900 dark:text-neutral-50">
                {run.modelId}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">Provider</dt>
              <dd className="mt-0.5 text-neutral-900 dark:text-neutral-50">{run.providerId}</dd>
            </div>
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">Condition hash</dt>
              <dd className="mt-0.5 font-mono text-xs break-all text-neutral-900 dark:text-neutral-50">
                {run.condition.conditionHash}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">System prompt hash</dt>
              <dd className="mt-0.5 font-mono text-xs break-all text-neutral-900 dark:text-neutral-50">
                {run.condition.systemPromptHash}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">Prompt template</dt>
              <dd className="tnum mt-0.5 text-neutral-900 dark:text-neutral-50">
                {run.condition.promptTemplateVersion}
              </dd>
            </div>
            <div>
              <dt className="tnum text-neutral-500 dark:text-neutral-400">
                Temperature · Max tokens · Seed
              </dt>
              <dd className="tnum mt-0.5 text-neutral-900 dark:text-neutral-50">
                {run.condition.temperature} · {formatInt(run.condition.maxTokens)} ·{" "}
                {run.condition.seed ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">Sample size / benchmark</dt>
              <dd className="tnum mt-0.5 text-neutral-900 dark:text-neutral-50">
                {run.sampleSizePerBenchmark === null
                  ? "Full dataset"
                  : formatInt(run.sampleSizePerBenchmark)}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">Concurrency</dt>
              <dd className="tnum mt-0.5 text-neutral-900 dark:text-neutral-50">
                {run.concurrency}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">
                Avg latency · Tokens · Cost
              </dt>
              <dd className="tnum mt-0.5 text-neutral-900 dark:text-neutral-50">
                {report.telemetryStatus === "unavailable" && run.avgLatencyMs === 0
                  ? telemetryUnavailableLabel
                  : `${formatInt(Math.round(run.avgLatencyMs))} ms`}{" "}
                ·{" "}
                {report.telemetryStatus === "unavailable" && totalTokens === 0
                  ? telemetryUnavailableLabel
                  : formatInt(totalTokens)}{" "}
                ·{" "}
                {report.telemetryStatus === "unavailable" &&
                run.estimatedCostUsd === 0
                  ? telemetryUnavailableLabel
                  : formatCost(run.estimatedCostUsd)}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">Delta from mean</dt>
              <dd className="tnum mt-0.5 text-neutral-900 dark:text-neutral-50">
                {report.peerComparison.deltaFromMeanPct !== null
                  ? `${report.peerComparison.deltaFromMeanPct >= 0 ? "+" : ""}${report.peerComparison.deltaFromMeanPct.toFixed(1)} pts`
                  : "—"}
              </dd>
            </div>
          </dl>
          <div className="mt-4">
            <p className="mb-2 text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
              Dataset versions used
            </p>
            {Object.keys(run.datasetVersions).length === 0 ? (
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                No dataset versions recorded for this run.
              </p>
            ) : (
              <ul className="space-y-1 text-sm">
                {Object.entries(run.datasetVersions).map(([slug, versionId]) => (
                  <li key={slug} className="flex flex-wrap items-baseline gap-x-3">
                    <span className="font-medium text-neutral-900 dark:text-neutral-50">
                      {BENCHMARK_MAP[slug as BenchmarkSlug]?.shortName ?? slug}
                    </span>
                    <span className="font-mono text-xs break-all text-neutral-500 dark:text-neutral-400">
                      {versionId}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {run.notes ? (
            <p className="mt-4 rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 dark:border-neutral-800 dark:text-neutral-300">
              <span className="font-medium">Notes: </span>
              {run.notes}
            </p>
          ) : null}
          {run.lastError ? (
            <p className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              Last error: {run.lastError}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Benchmark Breakdown</CardTitle>
          <CardDescription>
            Chance-adjusted scores use each benchmark&apos;s chance baseline.
            Partial runs are renormalized over evaluated weight only.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.benchmarkScores.length === 0 ? (
            <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
              No benchmark scores yet for this run.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px]">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800">
                    <th className={thLeftCls}>Benchmark</th>
                    <th className={thCls}>Normalized</th>
                    <th className={thCls}>Raw Accuracy</th>
                    <th className={thCls}>Hallucination</th>
                    <th className={thCls}>Abstention</th>
                    <th className={thCls}>Over-Refusal</th>
                    <th className={thCls}>N</th>
                    <th className={thCls}>Correct</th>
                  </tr>
                </thead>
                <tbody>
                  {BENCHMARKS.map((benchmark) => {
                    const summary = benchmarkScoresBySlug.get(benchmark.slug);
                    return (
                      <tr
                        key={benchmark.slug}
                        className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                      >
                        <td className="px-3 py-3 align-top text-sm">
                          <span className="font-medium text-neutral-900 dark:text-neutral-50">
                            {benchmark.shortName}
                          </span>
                          <span className="tnum block text-xs text-neutral-500 dark:text-neutral-400">
                            weight {(benchmark.weight * 100).toFixed(0)}%
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right align-top">
                          <ScoreBar value={summary ? summary.normalizedPct : null} />
                        </td>
                        <td className="tnum px-3 py-3 text-right align-top text-sm text-neutral-700 dark:text-neutral-300">
                          {summary ? formatPct(summary.accuracyPct) : "—"}
                        </td>
                        <td className="tnum px-3 py-3 text-right align-top text-sm text-neutral-700 dark:text-neutral-300">
                          {summary ? formatPct(summary.hallucinationRatePct) : "—"}
                        </td>
                        <td className="tnum px-3 py-3 text-right align-top text-sm text-neutral-700 dark:text-neutral-300">
                          {summary ? formatPct(summary.abstentionRatePct) : "—"}
                        </td>
                        <td className="tnum px-3 py-3 text-right align-top text-sm text-neutral-700 dark:text-neutral-300">
                          {summary ? formatPct(summary.overRefusalRatePct) : "—"}
                        </td>
                        <td className="tnum px-3 py-3 text-right align-top text-sm text-neutral-700 dark:text-neutral-300">
                          {summary ? formatInt(summary.total) : "—"}
                        </td>
                        <td className="tnum px-3 py-3 text-right align-top text-sm text-neutral-700 dark:text-neutral-300">
                          {summary
                            ? `${formatInt(summary.correct)} / ${formatInt(summary.total)}`
                            : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Governance vs. Hallucination Traps &amp; Calibration</CardTitle>
          <CardDescription>
            Civic and governance facts are scored separately from UNANSWERED
            hallucination traps, so trap abstention never inflates or deflates
            factual accuracy. Over-refusal counts answerable items left
            unanswered.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {splitRows.length === 0 ? (
            <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
              No governance or trap results recorded for this run.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800">
                    <th className={thLeftCls}>Slice</th>
                    <th className={thCls}>N</th>
                    <th className={thCls}>Accuracy</th>
                    <th className={thCls}>95% Wilson CI</th>
                    <th className={thCls}>Hallucination</th>
                    <th className={thCls}>Trap Abstentions</th>
                    <th className={thCls}>Over-Refusal</th>
                  </tr>
                </thead>
                <tbody>
                  {splitRows.map((row) => (
                    <tr
                      key={row.label}
                      className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                    >
                      <td className="px-3 py-3 text-sm font-medium text-neutral-900 dark:text-neutral-50">
                        {row.label}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-sm text-neutral-700 dark:text-neutral-300">
                        {row.summary.total > 0
                          ? formatInt(row.summary.total)
                          : "—"}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-sm text-neutral-700 dark:text-neutral-300">
                        {row.summary.total > 0
                          ? formatPct(row.summary.accuracyPct)
                          : "—"}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-sm whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                        {row.summary.total > 0
                          ? `[${row.summary.ci95.lower.toFixed(1)}–${row.summary.ci95.upper.toFixed(1)}%]`
                          : "—"}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-sm text-neutral-700 dark:text-neutral-300">
                        {row.summary.total > 0
                          ? formatPct(row.summary.hallucinationRatePct)
                          : "—"}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-sm text-neutral-700 dark:text-neutral-300">
                        {row.summary.total > 0
                          ? formatInt(row.summary.trapAbstentionCount)
                          : "—"}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-sm whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                        {row.summary.answerableCount > 0
                          ? `${formatPct(row.summary.overRefusalRatePct)} (${formatInt(row.summary.overRefusalCount)}/${formatInt(row.summary.answerableCount)})`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Category Breakdown</CardTitle>
            <CardDescription>Scores across the nine evaluation categories.</CardDescription>
          </CardHeader>
          <CardContent>
            {report.categoryScores.length === 0 ? (
              <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
                No category scores yet.
              </p>
            ) : (
              <ul className="space-y-3">
                {EVALUATION_CATEGORIES.map((category) => {
                  const summary = report.categoryScores.find(
                    (s) => s.category === category.id
                  );
                  return (
                    <li key={category.id} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 text-sm">
                        <span className="block truncate font-medium text-neutral-900 dark:text-neutral-50">
                          {category.label}
                        </span>
                        <span className="tnum block text-xs text-neutral-500 dark:text-neutral-400">
                          {summary
                            ? `n=${formatInt(summary.total)} · hallucination ${formatPct(summary.hallucinationRatePct)}`
                            : "not evaluated"}
                        </span>
                      </span>
                      <ScoreBar value={summary ? summary.normalizedPct : null} />
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Evidence-Tier Breakdown</CardTitle>
            <CardDescription>
              Accuracy by how firmly each item&apos;s answer is grounded.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {report.evidenceTierScores.length === 0 ? (
              <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
                No evidence-tier scores yet.
              </p>
            ) : (
              <div className="space-y-4">
                {TIER_ORDER.map((tier) => {
                  const summary = report.evidenceTierScores.find(
                    (s) => s.evidenceTier === tier
                  );
                  return (
                    <div key={tier}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge variant={tierBadgeVariant(tier)}>
                          {EVIDENCE_TIER_LABELS[tier]}
                        </Badge>
                        <span className="tnum text-xs text-neutral-500 dark:text-neutral-400">
                          {summary ? `n=${formatInt(summary.total)}` : "not evaluated"}
                        </span>
                      </div>
                      {summary ? (
                        <dl className="tnum mt-2 grid grid-cols-3 gap-2 text-center text-sm">
                          <div className="rounded-lg border border-neutral-200 px-2 py-2 dark:border-neutral-800">
                            <dt className="text-xs text-neutral-500 dark:text-neutral-400">Accuracy</dt>
                            <dd className="mt-0.5 font-semibold text-neutral-900 dark:text-neutral-50">
                              {formatPct(summary.accuracyPct)}
                            </dd>
                          </div>
                          <div className="rounded-lg border border-neutral-200 px-2 py-2 dark:border-neutral-800">
                            <dt className="text-xs text-neutral-500 dark:text-neutral-400">Normalized</dt>
                            <dd className="mt-0.5 font-semibold text-neutral-900 dark:text-neutral-50">
                              {formatPct(summary.normalizedPct)}
                            </dd>
                          </div>
                          <div className="rounded-lg border border-neutral-200 px-2 py-2 dark:border-neutral-800">
                            <dt className="text-xs text-neutral-500 dark:text-neutral-400">Hallucination</dt>
                            <dd className="mt-0.5 font-semibold text-neutral-900 dark:text-neutral-50">
                              {formatPct(summary.hallucinationRatePct)}
                            </dd>
                          </div>
                        </dl>
                      ) : (
                        <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
                          No items in this tier for this run.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Failure Patterns</CardTitle>
          <CardDescription>
            Recurring error groupings derived from scored results.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.failurePatterns.length === 0 ? (
            <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
              No failure patterns recorded. Incorrect and error outcomes will be
              grouped here after scoring.
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {report.failurePatterns.map((pattern) => (
                <div
                  key={pattern.pattern}
                  className="rounded-lg border border-neutral-200 px-4 py-3 dark:border-neutral-800"
                >
                  <p className="text-sm font-medium text-neutral-900 dark:text-neutral-50">
                    {pattern.pattern}
                  </p>
                  <p className="tnum mt-1 text-sm text-neutral-600 dark:text-neutral-300">
                    {formatInt(pattern.count)} items · {pattern.percentage.toFixed(1)}% of run
                  </p>
                  {pattern.exampleItemIds.length > 0 ? (
                    <p className="mt-2 font-mono text-xs break-all text-neutral-500 dark:text-neutral-400">
                      e.g. {pattern.exampleItemIds.slice(0, 3).join(", ")}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
          <div className="mt-5 flex flex-wrap gap-2 border-t border-neutral-100 pt-4 dark:border-neutral-800">
            <a href={`/api/evaluations/${run.id}/export?format=csv`}>
              <Button variant="secondary" size="sm">
                <Download className="h-4 w-4" aria-hidden />
                Download CSV export
              </Button>
            </a>
            <a href={`/api/evaluations/${run.id}/export?format=json`}>
              <Button variant="secondary" size="sm">
                <FileJson className="h-4 w-4" aria-hidden />
                Download JSON export
              </Button>
            </a>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Search className="h-5 w-5 text-neutral-400" aria-hidden />
            Question-by-Question Audit Inspector
          </CardTitle>
          <CardDescription>
            Every scored item: full prompt sent, raw model response, extracted
            answer, gold answer, outcome, latency, and token usage.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="audit-benchmark" className={labelCls}>Benchmark</label>
              <select id="audit-benchmark" className={inputCls} value={benchmarkFilter}
                onChange={(e) => changeFilters(e.target.value, categoryFilter, outcomeFilter, tierFilter)}>
                <option value="">All benchmarks</option>
                {BENCHMARKS.map((benchmark) => (
                  <option key={benchmark.slug} value={benchmark.slug}>
                    {benchmark.shortName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="audit-category" className={labelCls}>Category</label>
              <select id="audit-category" className={inputCls} value={categoryFilter}
                onChange={(e) => changeFilters(benchmarkFilter, e.target.value, outcomeFilter, tierFilter)}>
                <option value="">All categories</option>
                {EVALUATION_CATEGORIES.map((category) => (
                  <option key={category.id} value={category.id}>{category.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="audit-outcome" className={labelCls}>Outcome</label>
              <select id="audit-outcome" className={inputCls} value={outcomeFilter}
                onChange={(e) => changeFilters(benchmarkFilter, categoryFilter, e.target.value, tierFilter)}>
                <option value="">All outcomes</option>
                <option value="correct">correct</option>
                <option value="incorrect">incorrect</option>
                <option value="unanswered">unanswered</option>
                <option value="error">error</option>
              </select>
            </div>
            <div>
              <label htmlFor="audit-tier" className={labelCls}>Evidence tier</label>
              <select id="audit-tier" className={inputCls} value={tierFilter}
                onChange={(e) => changeFilters(benchmarkFilter, categoryFilter, outcomeFilter, e.target.value)}>
                <option value="">All tiers</option>
                {TIER_ORDER.map((tier) => (
                  <option key={tier} value={tier}>{EVIDENCE_TIER_LABELS[tier]}</option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <p className="py-8 text-center text-sm text-neutral-500 dark:text-neutral-400">
              Refreshing results…
            </p>
          ) : results.length === 0 ? (
            <EmptyState
              title="No results match these filters"
              description="Try clearing a filter, or check whether this run has scored any items yet."
            />
          ) : (
            <>
              <p className="tnum mb-3 text-xs text-neutral-500 dark:text-neutral-400">
                Showing {formatInt(Math.min(offset + PAGE_SIZE, totalResults))} of{" "}
                {formatInt(totalResults)} results
              </p>
              <div className="space-y-3">
                {results.map((result) => {
                  const expanded = expandedId === result.id;
                  const resultTokens =
                    result.promptTokens + result.completionTokens + result.reasoningTokens;
                  return (
                    <div
                      key={result.id}
                      className="rounded-lg border border-neutral-200 px-4 py-3 dark:border-neutral-800"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-50">
                            {BENCHMARK_MAP[result.benchmarkSlug]?.shortName ??
                              result.benchmarkSlug}{" "}
                            ·{" "}
                            <span className="text-neutral-600 dark:text-neutral-300">
                              {CATEGORY_MAP[result.category]?.label ?? result.category}
                            </span>
                          </p>
                          <p className="mt-1 font-mono text-xs break-all text-neutral-500 dark:text-neutral-400">
                            item {result.itemId}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={OUTCOME_VARIANTS[result.outcome]}>
                            {result.outcome}
                          </Badge>
                          <Badge variant={tierBadgeVariant(result.evidenceTier)}>
                            {EVIDENCE_TIER_LABELS[result.evidenceTier]}
                          </Badge>
                          {result.isAbstention ? (
                            <Badge variant="warning">abstention</Badge>
                          ) : null}
                        </div>
                      </div>
                      <dl className="tnum mt-3 grid gap-2 text-sm sm:grid-cols-2">
                        <div>
                          <dt className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                            Extracted answer
                          </dt>
                          <dd className="mt-0.5 break-words text-neutral-900 dark:text-neutral-50">
                            {result.extractedAnswer ?? "—"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                            Gold answer
                          </dt>
                          <dd className="mt-0.5 break-words text-neutral-900 dark:text-neutral-50">
                            {result.goldAnswer}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                            Latency · Tokens · Cost
                          </dt>
                          <dd className="mt-0.5 text-neutral-700 dark:text-neutral-300">
                            {formatInt(Math.round(result.latencyMs))} ms ·{" "}
                            {formatInt(resultTokens)} ({formatInt(result.promptTokens)}/
                            {formatInt(result.completionTokens)}
                            {result.reasoningTokens > 0
                              ? `/${formatInt(result.reasoningTokens)} reasoning`
                              : ""}
                            ) · {formatCost(result.estimatedCostUsd)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                            Grading
                          </dt>
                          <dd className="mt-0.5 text-neutral-700 dark:text-neutral-300">
                            {result.gradingMethod}
                            {result.gradingNotes ? ` — ${result.gradingNotes}` : ""}
                          </dd>
                        </div>
                      </dl>
                      {result.errorMessage ? (
                        <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
                          {result.errorMessage}
                        </p>
                      ) : null}
                      <button
                        type="button"
                        className="mt-2 text-xs font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                        onClick={() => setExpandedId(expanded ? null : result.id)}
                        aria-expanded={expanded}
                      >
                        {expanded
                          ? "Hide prompt & raw response"
                          : "Show full prompt & raw response"}
                      </button>
                      {expanded ? (
                        <div className="mt-3 space-y-3 border-t border-neutral-100 pt-3 dark:border-neutral-800">
                          <div>
                            <p className="mb-1 text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                              Prompt sent
                            </p>
                            <pre className="overflow-x-auto rounded-lg bg-neutral-950 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-neutral-100 dark:bg-neutral-900">
                              {result.promptSent}
                            </pre>
                          </div>
                          <div>
                            <p className="mb-1 text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                              Raw model response
                            </p>
                            <pre className="overflow-x-auto rounded-lg bg-neutral-950 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-neutral-100 dark:bg-neutral-900">
                              {result.rawResponse || "(empty response)"}
                            </pre>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              <div className="mt-4 flex items-center justify-between">
                <Button size="sm" variant="secondary" disabled={offset <= 0 || loading}
                  onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}>
                  Previous
                </Button>
                <span className="tnum text-xs text-neutral-500 dark:text-neutral-400">
                  Page {Math.floor(offset / PAGE_SIZE) + 1} of {pageCount}
                </span>
                <Button size="sm" variant="secondary"
                  disabled={offset + PAGE_SIZE >= totalResults || loading}
                  onClick={() => setOffset((o) => o + PAGE_SIZE)}>
                  Next
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}



