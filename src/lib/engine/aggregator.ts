import { BENCHMARKS, BENCHMARK_MAP } from "../domain/benchmarks";
import { CATEGORY_MAP, EVALUATION_CATEGORIES } from "../domain/categories";
import type {
  BenchmarkScoreSummary,
  BenchmarkSlug,
  CategoryScoreSummary,
  DatasetVersionRecord,
  DetailedEvaluationReport,
  EvaluationResultRecord,
  EvidenceTier,
  EvaluationRunRecord,
  GovernanceTrapSplit,
  ExternalReportedResult,
  FailurePattern,
  LeaderboardEntry,
  ProviderId,
  RunStatus,
  TelemetryStatus,
  VerificationSource,
} from "../domain/types";
import type { BenchmarkRepository } from "../db/repository";
import {
  computeAggregateScore,
  computeEvidenceTierBreakdown,
  computeScoreBreakdown,
  isTrapResult,
} from "../scoring/statistics";

export type ExternalResultWithVerification = ExternalReportedResult & {
  verificationSource: "externally_reported";
};

export interface LeaderboardResult {
  entries: LeaderboardEntry[];
  externalResults: ExternalResultWithVerification[];
  availableProviders: ProviderId[];
  availableFamilies: string[];
  conditionHashes: string[];
}

export interface LeaderboardOptions {
  provider?: ProviderId;
  providerId?: ProviderId;
  family?: string;
  verification?: VerificationSource | "all";
  sortBy?: string;
  sortDir?: "asc" | "desc" | string;
}

export interface OverviewResult {
  topModels: LeaderboardEntry[];
  averageOverallPct: number | null;
  averageHallucinationPct: number | null;
  totalVerifiedRuns: number;
  totalItemsEvaluated: number;
  benchmarkCoverage: Array<{
    slug: BenchmarkSlug;
    name: string;
    shortName: string;
    weight: number;
    evidenceTier: EvidenceTier;
    latestVersion: DatasetVersionRecord | null;
    itemCount: number;
  }>;
  recentRuns: EvaluationRunRecord[];
  performanceTrends: Array<{
    date: string;
    model: string;
    overallPct: number;
    runId: string;
  }>;
}

export interface ComparisonResult {
  runs: DetailedEvaluationReport[];
  conditionsCompatible: boolean;
  conditionHashes: string[];
}

interface ScoredRun {
  run: EvaluationRunRecord;
  results: EvaluationResultRecord[];
  benchmarkScores: BenchmarkScoreSummary[];
  aggregate: ReturnType<typeof computeAggregateScore>;
  evaluatedAt: string;
}

function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function round6(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return rounded === 0 ? 0 : rounded;
}

function evaluatedAtOf(run: EvaluationRunRecord): string {
  return run.completedAt ?? run.startedAt ?? run.createdAt;
}

function scoreRun(repo: BenchmarkRepository, run: EvaluationRunRecord): ScoredRun {
  const results = repo.getResultsByRunId(run.id);
  const bySlug = new Map<BenchmarkSlug, EvaluationResultRecord[]>();
  for (const result of results) {
    const existing = bySlug.get(result.benchmarkSlug);
    if (existing) existing.push(result);
    else bySlug.set(result.benchmarkSlug, [result]);
  }
  const benchmarkScores: BenchmarkScoreSummary[] = run.benchmarks.map((slug) => {
    const definition = BENCHMARK_MAP[slug];
    const group = bySlug.get(slug) ?? [];
    return {
      ...computeScoreBreakdown(group, definition ? definition.chanceBaseline : 0),
      benchmarkSlug: slug,
      datasetVersionId: run.datasetVersions[slug] ?? null,
      weight: definition ? definition.weight : 0,
    };
  });
  return {
    run,
    results,
    benchmarkScores,
    aggregate: computeAggregateScore(benchmarkScores),
    evaluatedAt: evaluatedAtOf(run),
  };
}

function collectScoredRuns(
  repo: BenchmarkRepository,
  statuses: RunStatus[]
): ScoredRun[] {
  const allowed = new Set(statuses);
  return repo
    .listRuns()
    .filter(
      (run) =>
        allowed.has(run.status) &&
        run.verificationSource === "independently_verified"
    )
    .map((run) => scoreRun(repo, run))
    .filter((scored) => scored.aggregate.rawWeightedPct !== null);
}

function analyzeFailurePatterns(
  results: EvaluationResultRecord[]
): FailurePattern[] {
  const buckets = new Map<string, string[]>();
  const add = (pattern: string, itemId: string): void => {
    const existing = buckets.get(pattern);
    if (existing) existing.push(itemId);
    else buckets.set(pattern, [itemId]);
  };
  for (const result of results) {
    if (result.outcome === "correct") continue;
    if (result.outcome === "error") {
      add("Provider API error", result.itemId);
    } else if (result.gradingNotes.includes("false-premise trap")) {
      add("Hallucinated on false-premise trap", result.itemId);
    } else if (result.outcome === "unanswered") {
      add("Unparseable / abstained answer", result.itemId);
    } else {
      const label = CATEGORY_MAP[result.category]?.label ?? result.category;
      add(`Wrong answer in ${label}`, result.itemId);
    }
  }
  const sorted = [...buckets.entries()].sort((a, b) => {
    if (b[1].length !== a[1].length) return b[1].length - a[1].length;
    return a[0].localeCompare(b[0]);
  });
  return sorted.map(([pattern, itemIds]) => ({
    pattern,
    count: itemIds.length,
    percentage:
      results.length > 0 ? round2((itemIds.length / results.length) * 100) : 0,
    exampleItemIds: itemIds.slice(0, 5),
  }));
}

export function computeTelemetryStatus(
  run: EvaluationRunRecord,
  results: EvaluationResultRecord[]
): { status: TelemetryStatus; summary: DetailedEvaluationReport["telemetrySummary"] } {
  const isPackImport =
    run.condition.promptTemplateVersion.startsWith("pack-") ||
    (run.notes ?? "").toLowerCase().includes("prompt-pack");
  let rawResponseCount = 0;
  let missingRawResponseCount = 0;
  let itemsWithLatency = 0;
  let itemsWithTokens = 0;
  let nonErrorCount = 0;
  for (const result of results) {
    if (result.rawResponse.trim().length > 0) rawResponseCount += 1;
    if (result.outcome !== "error") {
      nonErrorCount += 1;
      if (result.rawResponse.trim().length === 0) {
        missingRawResponseCount += 1;
      }
    }
    if (result.latencyMs > 0) itemsWithLatency += 1;
    if (
      result.promptTokens + result.completionTokens + result.reasoningTokens >
      0
    ) {
      itemsWithTokens += 1;
    }
  }
  const summary: DetailedEvaluationReport["telemetrySummary"] = {
    rawResponseCount,
    missingRawResponseCount,
    itemsWithLatency,
    itemsWithTokens,
    isPackImport,
  };
  let status: TelemetryStatus;
  if (
    results.length === 0 ||
    (itemsWithLatency === 0 && itemsWithTokens === 0)
  ) {
    status = "unavailable";
  } else if (
    missingRawResponseCount > 0 ||
    (!isPackImport &&
      (itemsWithLatency < nonErrorCount || itemsWithTokens < nonErrorCount))
  ) {
    status = "partial";
  } else {
    status = "complete";
  }
  return { status, summary };
}

export function computeGovernanceTrapSplit(
  results: EvaluationResultRecord[]
): GovernanceTrapSplit {
  const isTrap = (r: EvaluationResultRecord): boolean => isTrapResult(r);
  return {
    hallucinationTraps: computeScoreBreakdown(results.filter(isTrap), 0),
    governance: computeScoreBreakdown(
      results.filter(
        (r) =>
          !isTrap(r) &&
          (r.category === "local-politics" ||
            r.benchmarkSlug === "politics-hallucination")
      ),
      0
    ),
    factualAnswerable: computeScoreBreakdown(
      results.filter((r) => !isTrap(r)),
      0
    ),
  };
}

export function buildDetailedReport(
  repo: BenchmarkRepository,
  runId: string,
  opts?: { sampleLimit?: number; sampleResultsLimit?: number }
): DetailedEvaluationReport | null {
  const run = repo.getRunById(runId);
  if (!run) return null;
  const scored = scoreRun(repo, run);
  const results = scored.results;

  const byCategory = new Map<string, EvaluationResultRecord[]>();
  for (const result of results) {
    const existing = byCategory.get(result.category);
    if (existing) existing.push(result);
    else byCategory.set(result.category, [result]);
  }
  const categoryScores: CategoryScoreSummary[] = [];
  for (const definition of EVALUATION_CATEGORIES) {
    const group = byCategory.get(definition.id);
    if (!group || group.length === 0) continue;
    categoryScores.push({
      ...computeScoreBreakdown(group, 0),
      category: definition.id,
      label: definition.label,
    });
  }

  const verified = collectScoredRuns(repo, ["completed", "running"]);
  const raws = verified
    .map((entry) => entry.aggregate.rawWeightedPct)
    .filter((value): value is number => value !== null);
  const selfRaw = scored.aggregate.rawWeightedPct;
  let rankAmongVerified: number | null = null;
  let deltaFromMeanPct: number | null = null;
  if (selfRaw !== null && verified.some((entry) => entry.run.id === runId)) {
    const sortedDesc = [...verified].sort((a, b) => {
      const av = a.aggregate.rawWeightedPct ?? -1;
      const bv = b.aggregate.rawWeightedPct ?? -1;
      return bv - av;
    });
    const index = sortedDesc.findIndex((entry) => entry.run.id === runId);
    rankAmongVerified = index >= 0 ? index + 1 : null;
    if (raws.length > 0) {
      const mean = raws.reduce((sum, value) => sum + value, 0) / raws.length;
      deltaFromMeanPct = round2(selfRaw - mean);
    }
  }

  const sampleLimit = opts?.sampleLimit ?? opts?.sampleResultsLimit ?? 10;
  const telemetry = computeTelemetryStatus(run, results);
  return {
    run,
    aggregate: scored.aggregate,
    benchmarkScores: scored.benchmarkScores,
    categoryScores,
    evidenceTierScores: computeEvidenceTierBreakdown(results),
    failurePatterns: analyzeFailurePatterns(results),
    peerComparison: {
      rankAmongVerified,
      totalVerifiedModels: verified.length,
      deltaFromMeanPct,
    },
    sampleResults: results.slice(0, Math.max(0, sampleLimit)),
    governanceTrapSplit: computeGovernanceTrapSplit(results),
    telemetryStatus: telemetry.status,
    telemetrySummary: telemetry.summary,
  };
}

function entryFromScored(
  scored: ScoredRun,
  historicalDeltaPct: number | null
): LeaderboardEntry {
  const benchmarks: Partial<Record<BenchmarkSlug, BenchmarkScoreSummary>> = {};
  for (const summary of scored.benchmarkScores) {
    if (summary.total > 0) benchmarks[summary.benchmarkSlug] = summary;
  }
  let latencySum = 0;
  let totalTokens = 0;
  let cost = 0;
  for (const result of scored.results) {
    latencySum += result.latencyMs;
    totalTokens +=
      result.promptTokens + result.completionTokens + result.reasoningTokens;
    cost += result.estimatedCostUsd;
  }
  return {
    rank: 0,
    runId: scored.run.id,
    modelId: scored.run.modelId,
    modelDisplayName: scored.run.modelDisplayName,
    modelFamily: scored.run.modelFamily,
    modelVersion: scored.run.modelVersion,
    providerId: scored.run.providerId,
    verificationSource: scored.run.verificationSource,
    evaluatedAt: scored.evaluatedAt,
    conditionHash: scored.run.condition.conditionHash,
    reasoningEnabled: scored.run.condition.reasoningEnabled,
    aggregate: scored.aggregate,
    benchmarks,
    totalSampleSize: scored.results.length,
    avgLatencyMs:
      scored.results.length > 0
        ? round2(latencySum / scored.results.length)
        : 0,
    totalTokens,
    estimatedCostUsd: round6(cost),
    historicalDeltaPct,
  };
}

function computeHistoricalDeltas(scoredRuns: ScoredRun[]): Map<string, number | null> {
  const byModel = new Map<string, ScoredRun[]>();
  for (const scored of scoredRuns) {
    const existing = byModel.get(scored.run.modelId);
    if (existing) existing.push(scored);
    else byModel.set(scored.run.modelId, [scored]);
  }
  const deltas = new Map<string, number | null>();
  for (const group of byModel.values()) {
    const ordered = [...group].sort((a, b) => {
      const byDate = a.evaluatedAt.localeCompare(b.evaluatedAt);
      if (byDate !== 0) return byDate;
      const byCreated = a.run.createdAt.localeCompare(b.run.createdAt);
      if (byCreated !== 0) return byCreated;
      return a.run.id.localeCompare(b.run.id);
    });
    let previous: number | null = null;
    for (const scored of ordered) {
      const raw = scored.aggregate.rawWeightedPct;
      deltas.set(
        scored.run.id,
        previous !== null && raw !== null ? round2(raw - previous) : null
      );
      if (raw !== null) previous = raw;
    }
  }
  return deltas;
}

type SortKey =
  | "overall"
  | "normalized"
  | "evaluatedAt"
  | "avgLatencyMs"
  | "totalTokens"
  | "estimatedCostUsd"
  | "modelId";

function normalizeSortBy(sortBy: string | undefined): SortKey {
  switch (sortBy) {
    case "normalizedPct":
    case "normalized":
    case "normalizedWeightedPct":
      return "normalized";
    case "evaluatedAt":
    case "date":
    case "evaluated":
      return "evaluatedAt";
    case "avgLatencyMs":
    case "latency":
      return "avgLatencyMs";
    case "totalTokens":
    case "tokens":
      return "totalTokens";
    case "estimatedCostUsd":
    case "cost":
      return "estimatedCostUsd";
    case "modelId":
    case "model":
      return "modelId";
    case "overallPct":
    case "overall":
    case "rawWeightedPct":
    default:
      return "overall";
  }
}

function sortValue(entry: LeaderboardEntry, key: SortKey): number | string {
  switch (key) {
    case "normalized":
      return entry.aggregate.normalizedWeightedPct ?? -1;
    case "evaluatedAt":
      return entry.evaluatedAt;
    case "avgLatencyMs":
      return entry.avgLatencyMs;
    case "totalTokens":
      return entry.totalTokens;
    case "estimatedCostUsd":
      return entry.estimatedCostUsd;
    case "modelId":
      return entry.modelId;
    case "overall":
    default:
      return entry.aggregate.rawWeightedPct ?? -1;
  }
}

export function buildLeaderboard(
  repo: BenchmarkRepository,
  opts?: LeaderboardOptions
): LeaderboardResult {
  const providerId = opts?.providerId ?? opts?.provider;
  const family = opts?.family;
  const verification = opts?.verification;
  const sortKey = normalizeSortBy(opts?.sortBy);
  const sortDir =
    opts?.sortDir === "asc"
      ? "asc"
      : opts?.sortDir === "desc"
        ? "desc"
        : sortKey === "modelId"
          ? "asc"
          : "desc";

  const scored = collectScoredRuns(repo, ["completed", "running"]);
  const availableProviders = [
    ...new Set(scored.map((entry) => entry.run.providerId)),
  ].sort();
  const availableFamilies = [
    ...new Set(scored.map((entry) => entry.run.modelFamily)),
  ].sort();
  const conditionHashes = [
    ...new Set(
      scored
        .map((entry) => entry.run.condition.conditionHash)
        .filter((hash) => hash.length > 0)
    ),
  ].sort();

  const deltas = computeHistoricalDeltas(scored);
  let entries: LeaderboardEntry[] = [];
  if (verification !== "externally_reported") {
    entries = scored
      .filter((entry) => !providerId || entry.run.providerId === providerId)
      .filter((entry) => !family || entry.run.modelFamily === family)
      .map((entry) => entryFromScored(entry, deltas.get(entry.run.id) ?? null));
    entries.sort((a, b) => {
      const av = sortValue(a, sortKey);
      const bv = sortValue(b, sortKey);
      let cmp: number;
      if (typeof av === "string" && typeof bv === "string") {
        cmp = av.localeCompare(bv);
      } else {
        cmp = Number(av) - Number(bv);
      }
      if (cmp === 0) {
        const byRaw =
          (b.aggregate.rawWeightedPct ?? -1) - (a.aggregate.rawWeightedPct ?? -1);
        if (byRaw !== 0) return byRaw;
        return a.modelId.localeCompare(b.modelId);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    entries = entries.map((entry, index) => ({ ...entry, rank: index + 1 }));
  }

  const externalResults: ExternalResultWithVerification[] = repo
    .listExternalResults()
    .filter((result) => !providerId || result.providerId === providerId)
    .filter((result) => !family || result.modelFamily === family)
    .map((result) => ({ ...result, verificationSource: "externally_reported" as const }));

  return { entries, externalResults, availableProviders, availableFamilies, conditionHashes };
}

export function buildOverview(repo: BenchmarkRepository): OverviewResult {
  const completedScored = collectScoredRuns(repo, ["completed"]);
  const deltas = computeHistoricalDeltas(completedScored);
  const allEntries = completedScored
    .map((scored) => entryFromScored(scored, deltas.get(scored.run.id) ?? null))
    .sort((a, b) => {
      const byRaw =
        (b.aggregate.rawWeightedPct ?? -1) - (a.aggregate.rawWeightedPct ?? -1);
      if (byRaw !== 0) return byRaw;
      return a.modelId.localeCompare(b.modelId);
    });
  const topModels = allEntries.slice(0, 5).map((entry, index) => ({
    ...entry,
    rank: index + 1,
  }));

  const raws = completedScored
    .map((entry) => entry.aggregate.rawWeightedPct)
    .filter((value): value is number => value !== null);
  const averageOverallPct =
    raws.length > 0
      ? round2(raws.reduce((sum, value) => sum + value, 0) / raws.length)
      : null;

  let totalResults = 0;
  let incorrectResults = 0;
  const trends: OverviewResult["performanceTrends"] = [];
  for (const scored of completedScored) {
    totalResults += scored.results.length;
    for (const result of scored.results) {
      if (result.outcome === "incorrect") incorrectResults += 1;
    }
    if (scored.aggregate.rawWeightedPct !== null) {
      trends.push({
        date: scored.evaluatedAt.slice(0, 10),
        model: scored.run.modelDisplayName,
        overallPct: scored.aggregate.rawWeightedPct,
        runId: scored.run.id,
      });
    }
  }
  trends.sort((a, b) => a.date.localeCompare(b.date) || a.runId.localeCompare(b.runId));

  const completedVerifiedCount = repo
    .listRuns()
    .filter(
      (run) =>
        run.status === "completed" &&
        run.verificationSource === "independently_verified"
    ).length;

  return {
    topModels,
    averageOverallPct,
    averageHallucinationPct:
      totalResults > 0 ? round2((incorrectResults / totalResults) * 100) : null,
    totalVerifiedRuns: completedVerifiedCount,
    totalItemsEvaluated: totalResults,
    benchmarkCoverage: BENCHMARKS.map((definition) => {
      const latestVersion = repo.getLatestDatasetVersion(definition.slug);
      return {
        slug: definition.slug,
        name: definition.name,
        shortName: definition.shortName,
        weight: definition.weight,
        evidenceTier: definition.evidenceTier,
        latestVersion,
        itemCount: latestVersion
          ? repo.countBenchmarkItems({ datasetVersionId: latestVersion.id })
          : 0,
      };
    }),
    recentRuns: repo.listRuns({ limit: 10 }),
    performanceTrends: trends,
  };
}

export function buildComparison(
  repo: BenchmarkRepository,
  runIds: string[]
): ComparisonResult {
  const runs: DetailedEvaluationReport[] = [];
  const seen = new Set<string>();
  for (const runId of runIds) {
    if (seen.has(runId)) continue;
    seen.add(runId);
    const report = buildDetailedReport(repo, runId);
    if (report) runs.push(report);
  }
  const conditionHashes = [
    ...new Set(runs.map((report) => report.run.condition.conditionHash)),
  ];
  const conditionsCompatible =
    conditionHashes.length === 1 && conditionHashes[0]!.length > 0;
  return { runs, conditionsCompatible, conditionHashes };
}

function csvCell(value: string | number | boolean | null): string {
  const text = value === null ? "" : String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.split('"').join('""')}"`;
  }
  return text;
}

export function formatReportAsCsv(
  report: DetailedEvaluationReport,
  results: EvaluationResultRecord[]
): string {
  const header = [
    "runId",
    "modelId",
    "benchmarkSlug",
    "category",
    "evidenceTier",
    "itemId",
    "outcome",
    "isAbstention",
    "extractedAnswer",
    "goldAnswer",
    "gradingMethod",
    "gradingNotes",
    "latencyMs",
    "promptTokens",
    "completionTokens",
    "reasoningTokens",
    "estimatedCostUsd",
    "errorMessage",
    "promptSent",
    "rawResponse",
    "createdAt",
    "telemetryStatus",
    "isTrap",
    "isOverRefusal",
  ];
  const lines = [header.join(",")];
  const telemetryUnavailable = report.telemetryStatus === "unavailable";
  const unavailableZero = (value: number): number | null =>
    telemetryUnavailable && value === 0 ? null : value;
  for (const result of results) {
    const trap = isTrapResult(result);
    lines.push(
      [
        report.run.id,
        report.run.modelId,
        result.benchmarkSlug,
        result.category,
        result.evidenceTier,
        result.itemId,
        result.outcome,
        result.isAbstention,
        result.extractedAnswer,
        result.goldAnswer,
        result.gradingMethod,
        result.gradingNotes,
        unavailableZero(result.latencyMs),
        unavailableZero(result.promptTokens),
        unavailableZero(result.completionTokens),
        unavailableZero(result.reasoningTokens),
        unavailableZero(result.estimatedCostUsd),
        result.errorMessage,
        result.promptSent,
        result.rawResponse,
        result.createdAt,
        report.telemetryStatus ?? null,
        trap,
        !trap && result.outcome === "unanswered",
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return `${lines.join("\n")}\n`;
}

export function formatReportAsJson(
  report: DetailedEvaluationReport,
  results: EvaluationResultRecord[]
): string {
  return JSON.stringify({ report, results }, null, 2);
}
