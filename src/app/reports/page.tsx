"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, BookOpen } from "lucide-react";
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
import type {
  AggregateScore,
  DetailedEvaluationReport,
  EvaluationRunRecord,
  ProviderId,
  RunStatus,
} from "@/lib/domain/types";

interface EvaluationsResponse {
  runs: EvaluationRunRecord[];
}

interface ReportResponse {
  report: DetailedEvaluationReport;
  results: DetailedEvaluationReport["sampleResults"];
  totalResults: number;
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

const STATUS_OPTIONS: RunStatus[] = [
  "queued",
  "running",
  "paused",
  "completed",
  "failed",
  "cancelled",
];

const PROVIDER_OPTIONS: ProviderId[] = [
  "openai",
  "anthropic",
  "gemini",
  "xai",
  "deepseek",
  "meta-llama",
  "mistral",
  "custom",
];

const inputCls =
  "h-9 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 shadow-sm outline-none focus:ring-2 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:ring-neutral-500";
const labelCls =
  "mb-1.5 block text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400";
const thCls =
  "px-3 py-2.5 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400";
const thRightCls =
  "tnum px-3 py-2.5 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400";
const tdCls =
  "px-3 py-3 align-top text-sm text-neutral-700 dark:text-neutral-300";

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
  return hash.length > 10 ? `${hash.slice(0, 10)}…` : hash;
}

export default function ReportsPage() {
  const [runs, setRuns] = useState<EvaluationRunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [providerFilter, setProviderFilter] = useState<string>("");
  const [query, setQuery] = useState("");
  const [aggregates, setAggregates] = useState<Record<string, AggregateScore>>({});

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const params = new URLSearchParams();
        params.set("limit", "200");
        if (statusFilter) params.set("status", statusFilter);
        if (providerFilter) params.set("providerId", providerFilter);
        const res = await fetch(`/api/evaluations?${params.toString()}`);
        if (!res.ok) throw new Error(`Evaluations request failed (${res.status})`);
        const json: EvaluationsResponse = await res.json();
        if (!cancelled) {
          setRuns(json.runs);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load runs.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [statusFilter, providerFilter]);

  // Overall scores live on the per-run report endpoint; fetch them for
  // completed runs so the list can show a score without a fabricated value.
  useEffect(() => {
    let cancelled = false;
    const completed = runs.filter((run) => run.status === "completed");
    if (completed.length === 0) return;
    async function loadScores() {
      const entries = await Promise.all(
        completed.map(async (run) => {
          try {
            const res = await fetch(`/api/evaluations/${run.id}?limit=1`);
            if (!res.ok) return null;
            const json: ReportResponse = await res.json();
            return [run.id, json.report.aggregate] as const;
          } catch {
            return null;
          }
        })
      );
      if (cancelled) return;
      const next: Record<string, AggregateScore> = {};
      for (const entry of entries) {
        if (entry) next[entry[0]] = entry[1];
      }
      setAggregates(next);
    }
    void loadScores();
    return () => {
      cancelled = true;
    };
  }, [runs]);

  const filteredRuns = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return runs;
    return runs.filter((run) =>
      [run.modelDisplayName, run.modelId, run.modelFamily, run.providerId, run.id]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [runs, query]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Evaluation Reports"
        title="All evaluation runs"
        description="Every run AtlasEval has executed, with status, model and provider, sample counts, and overall score. Open a report to audit scores question by question."
        actions={
          <Link href="/evaluate">
            <Button>Run New Evaluation</Button>
          </Link>
        }
      />

      {error ? (
        <Card className="border-red-200 dark:border-red-900">
          <CardContent className="flex items-start gap-3 pt-5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" aria-hidden />
            <div>
              <p className="font-medium text-red-700 dark:text-red-300">
                Could not load evaluation runs
              </p>
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{error}</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardContent className="pt-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="reports-status" className={labelCls}>Status</label>
              <select id="reports-status" className={inputCls} value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                {STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="reports-provider" className={labelCls}>Provider</label>
              <select id="reports-provider" className={inputCls} value={providerFilter}
                onChange={(e) => setProviderFilter(e.target.value)}>
                <option value="">All providers</option>
                {PROVIDER_OPTIONS.map((id) => (
                  <option key={id} value={id}>{id}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="reports-query" className={labelCls}>Search model or run</label>
              <input id="reports-query" className={inputCls} value={query}
                onChange={(e) => setQuery(e.target.value)} placeholder="e.g. GPT-4o or deepseek" />
            </div>
          </div>
        </CardContent>
      </Card>

      {loading && runs.length === 0 ? (
        <p className="py-16 text-center text-sm text-neutral-500 dark:text-neutral-400">
          Loading runs…
        </p>
      ) : filteredRuns.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="h-10 w-10" aria-hidden />}
          title={runs.length === 0 ? "No evaluation runs yet" : "No runs match these filters"}
          description={
            runs.length === 0
              ? "Sync datasets on the Benchmarks page, then launch your first evaluation. Completed runs appear here with full audit reports."
              : "Try a different status, provider, or search term."
          }
          action={
            runs.length === 0 ? (
              <div className="flex flex-wrap justify-center gap-2">
                <Link href="/benchmarks">
                  <Button variant="secondary">Sync Datasets</Button>
                </Link>
                <Link href="/evaluate">
                  <Button>Run First Evaluation</Button>
                </Link>
              </div>
            ) : undefined
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              <span className="tnum">{filteredRuns.length}</span> run
              {filteredRuns.length === 1 ? "" : "s"}
            </CardTitle>
            <CardDescription>
              Scores are chance-adjusted overall percentages from each run&apos;s
              scored report. Runs without a completed score show “—”.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px]">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800">
                    <th className={thCls}>Model</th>
                    <th className={thCls}>Status</th>
                    <th className={thRightCls}>Overall Score</th>
                    <th className={thRightCls}>Sample</th>
                    <th className={thRightCls}>Progress</th>
                    <th className={thRightCls}>Date</th>
                    <th className={thCls}>Report</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRuns.map((run) => {
                    const aggregate = aggregates[run.id];
                    const progress =
                      run.totalItems > 0
                        ? Math.round((run.completedItems / run.totalItems) * 100)
                        : 0;
                    return (
                      <tr
                        key={run.id}
                        className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                      >
                        <td className="px-3 py-3 align-top">
                          <Link
                            href={`/reports/${run.id}`}
                            className="text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                          >
                            {run.modelDisplayName}
                          </Link>
                          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                            {run.modelFamily}
                            {run.modelVersion ? ` · ${run.modelVersion}` : ""} · {run.providerId}
                          </p>
                          <p className="mt-0.5 font-mono text-xs text-neutral-400 dark:text-neutral-500">
                            {shortHash(run.condition.conditionHash)}
                          </p>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <Badge variant={STATUS_VARIANTS[run.status]}>{run.status}</Badge>
                          {run.verificationSource === "externally_reported" ? (
                            <span className="mt-1 block">
                              <Badge variant="external">external</Badge>
                            </span>
                          ) : null}
                        </td>
                        <td className="tnum px-3 py-3 text-right align-top text-sm font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-50">
                          {aggregate ? formatPct(aggregate.normalizedWeightedPct) : "—"}
                          {aggregate?.ci95 ? (
                            <span className="block text-xs font-normal text-neutral-500 dark:text-neutral-400">
                              [{aggregate.ci95.lower.toFixed(1)}–
                              {aggregate.ci95.upper.toFixed(1)}]
                            </span>
                          ) : null}
                        </td>
                        <td className="tnum px-3 py-3 text-right align-top text-sm whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {formatInt(run.completedItems)}
                          <span className="text-neutral-400 dark:text-neutral-500">
                            {" "}
                            / {formatInt(run.totalItems)}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right align-top whitespace-nowrap">
                          <span
                            className="inline-block h-1.5 w-20 overflow-hidden rounded-full bg-neutral-200 align-middle dark:bg-neutral-800"
                            role="img"
                            aria-label={`Progress ${progress}%`}
                          >
                            <span
                              className="block h-full bg-neutral-900 dark:bg-neutral-100"
                              style={{ width: `${progress}%` }}
                            />
                          </span>
                          <span className="tnum ml-2 text-sm text-neutral-700 dark:text-neutral-300">
                            {progress}%
                          </span>
                        </td>
                        <td className="tnum px-3 py-3 text-right align-top text-sm whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                          {formatDate(run.completedAt ?? run.createdAt)}
                        </td>
                        <td className="px-3 py-3 align-top whitespace-nowrap">
                          <Link
                            href={`/reports/${run.id}`}
                            className="inline-flex items-center gap-1 text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                          >
                            Open
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
