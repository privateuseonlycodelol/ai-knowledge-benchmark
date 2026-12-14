import {
  BENCHMARK_MAP,
  BENCHMARK_SLUGS,
  TOTAL_BENCHMARK_WEIGHT,
} from "../domain/benchmarks";
import { EVIDENCE_TIER_LABELS } from "../domain/categories";
import type {
  AggregateScore,
  BenchmarkScoreSummary,
  BenchmarkSlug,
  ConfidenceInterval,
  EvaluationResultRecord,
  EvidenceTier,
  EvidenceTierSummary,
  ScoreBreakdown,
} from "../domain/types";

const Z_95 = 1.959963984540054;

function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function round6(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return rounded === 0 ? 0 : rounded;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function ciLevelForZ(z: number): number {
  if (Math.abs(z - Z_95) < 1e-9) return 0.95;
  if (Math.abs(z - 2.5758293035489004) < 1e-6) return 0.99;
  if (Math.abs(z - 1.6448536269514722) < 1e-6) return 0.9;
  // Normal CDF approximation (Abramowitz and Stegun 26.2.17) for other z values.
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    1.061405429 * t -
    1.453152027 * t * t +
    1.421413741 * t * t * t -
    0.284496736 * t * t * t * t +
    0.254829592 * t * t * t * t * t;
  const level = sign * (1 - poly * Math.exp(-x * x));
  return Math.round(clamp(level, 0, 1) * 10_000) / 10_000;
}

export function wilsonConfidenceInterval(
  correct: number,
  total: number,
  z: number = Z_95
): ConfidenceInterval {
  const level = ciLevelForZ(z);
  const n = Math.floor(total);
  if (!Number.isFinite(n) || n <= 0) {
    return { lower: 0, upper: 100, level, method: "wilson" };
  }
  const successes = clamp(Number.isFinite(correct) ? correct : 0, 0, n);
  const phat = successes / n;
  const z2 = z * z;
  const denominator = 1 + z2 / n;
  const centre = phat + z2 / (2 * n);
  const margin =
    z * Math.sqrt((phat * (1 - phat) + z2 / (4 * n)) / n);
  const lower = clamp((centre - margin) / denominator, 0, 1);
  const upper = clamp((centre + margin) / denominator, 0, 1);
  return {
    lower: round2(lower * 100),
    upper: round2(upper * 100),
    level,
    method: "wilson",
  };
}

export function normalizeChanceAdjusted(
  accuracyPct: number,
  chanceBaseline: number
): number {
  if (!Number.isFinite(accuracyPct)) return 0;
  const chance = Number.isFinite(chanceBaseline)
    ? clamp(chanceBaseline, 0, 1)
    : 0;
  if (chance >= 1) return 0;
  const accuracy = clamp(accuracyPct, 0, 100);
  const adjusted = ((accuracy / 100 - chance) / (1 - chance)) * 100;
  return round2(clamp(adjusted, 0, 100));
}

export function isTrapResult(result: EvaluationResultRecord): boolean {
  return result.goldAnswer.trim().toUpperCase() === "UNANSWERED";
}

export function computeScoreBreakdown(
  results: EvaluationResultRecord[],
  chanceBaseline: number = 0
): ScoreBreakdown {
  const total = results.length;
  let correct = 0;
  let incorrect = 0;
  let unanswered = 0;
  let errors = 0;
  let latencySum = 0;
  let totalTokens = 0;
  let estimatedCostUsd = 0;
  let answerableCount = 0;
  let trapCount = 0;
  let trapAbstentionCount = 0;
  let overRefusalCount = 0;

  for (const result of results) {
    if (result.outcome === "correct") correct += 1;
    else if (result.outcome === "incorrect") incorrect += 1;
    else if (result.outcome === "unanswered") unanswered += 1;
    else errors += 1;
    if (isTrapResult(result)) {
      trapCount += 1;
      if (result.outcome === "correct" && result.isAbstention === true) {
        trapAbstentionCount += 1;
      }
    } else {
      answerableCount += 1;
      if (result.outcome === "unanswered") overRefusalCount += 1;
    }
    latencySum += result.latencyMs;
    totalTokens +=
      result.promptTokens + result.completionTokens + result.reasoningTokens;
    estimatedCostUsd += result.estimatedCostUsd;
  }

  const accuracyPct = total > 0 ? round2((correct / total) * 100) : 0;

  return {
    total,
    correct,
    incorrect,
    unanswered,
    errors,
    accuracyPct,
    normalizedPct: normalizeChanceAdjusted(accuracyPct, chanceBaseline),
    hallucinationRatePct:
      total > 0 ? round2((incorrect / total) * 100) : 0,
    abstentionRatePct:
      total > 0 ? round2((unanswered / total) * 100) : 0,
    answerableCount,
    trapCount,
    trapAbstentionCount,
    overRefusalCount,
    overRefusalRatePct:
      answerableCount > 0
        ? round2((overRefusalCount / answerableCount) * 100)
        : 0,
    ci95: wilsonConfidenceInterval(correct, total),
    avgLatencyMs: total > 0 ? round2(latencySum / total) : 0,
    totalTokens,
    estimatedCostUsd: round6(estimatedCostUsd),
  };
}

export function computeAggregateScore(
  benchmarkScores: BenchmarkScoreSummary[]
): AggregateScore {
  // Deduplicate by slug, keeping the first entry for each benchmark.
  const bySlug = new Map<BenchmarkSlug, BenchmarkScoreSummary>();
  for (const summary of benchmarkScores) {
    if (!bySlug.has(summary.benchmarkSlug)) {
      bySlug.set(summary.benchmarkSlug, summary);
    }
  }

  const evaluated = [...bySlug.values()].filter((s) => s.total > 0);
  if (evaluated.length === 0) {
    return {
      rawWeightedPct: null,
      normalizedWeightedPct: null,
      ci95: null,
      coveragePct: 0,
      isFullCoverage: false,
      evaluatedBenchmarks: [],
    };
  }

  const evaluatedBenchmarks = BENCHMARK_SLUGS.filter((slug) => {
    const summary = bySlug.get(slug);
    return summary !== undefined && summary.total > 0;
  });

  let totalWeight = 0;
  for (const summary of evaluated) {
    totalWeight += BENCHMARK_MAP[summary.benchmarkSlug].weight;
  }
  if (totalWeight <= 0) {
    return {
      rawWeightedPct: null,
      normalizedWeightedPct: null,
      ci95: null,
      coveragePct: 0,
      isFullCoverage: false,
      evaluatedBenchmarks: [],
    };
  }

  let rawWeighted = 0;
  let normalizedWeighted = 0;
  let variance = 0;
  for (const summary of evaluated) {
    const renormalizedWeight =
      BENCHMARK_MAP[summary.benchmarkSlug].weight / totalWeight;
    rawWeighted += renormalizedWeight * summary.accuracyPct;
    normalizedWeighted += renormalizedWeight * summary.normalizedPct;
    const p =
      summary.total > 0
        ? clamp(summary.correct / summary.total, 0, 1)
        : clamp(summary.accuracyPct / 100, 0, 1);
    const binomialVariance = (p * (1 - p)) / summary.total;
    variance += renormalizedWeight * renormalizedWeight * binomialVariance;
  }

  const coveragePct = round2(
    clamp((totalWeight / TOTAL_BENCHMARK_WEIGHT) * 100, 0, 100)
  );
  const standardErrorPct = Math.sqrt(variance) * 100;
  const rawRounded = round2(rawWeighted);

  return {
    rawWeightedPct: rawRounded,
    normalizedWeightedPct: round2(normalizedWeighted),
    ci95: {
      lower: round2(clamp(rawWeighted - Z_95 * standardErrorPct, 0, 100)),
      upper: round2(clamp(rawWeighted + Z_95 * standardErrorPct, 0, 100)),
      level: 0.95,
      method: "wilson",
    },
    coveragePct,
    isFullCoverage:
      evaluatedBenchmarks.length === BENCHMARK_SLUGS.length &&
      coveragePct >= 99.99,
    evaluatedBenchmarks,
  };
}

const EVIDENCE_TIER_ORDER: readonly EvidenceTier[] = [
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
];

export function computeEvidenceTierBreakdown(
  results: EvaluationResultRecord[]
): EvidenceTierSummary[] {
  const grouped = new Map<EvidenceTier, EvaluationResultRecord[]>();
  for (const result of results) {
    const existing = grouped.get(result.evidenceTier);
    if (existing) existing.push(result);
    else grouped.set(result.evidenceTier, [result]);
  }

  const summaries: EvidenceTierSummary[] = [];
  for (const tier of EVIDENCE_TIER_ORDER) {
    const group = grouped.get(tier);
    if (!group || group.length === 0) continue;
    summaries.push({
      ...computeScoreBreakdown(group, 0),
      evidenceTier: tier,
      label: EVIDENCE_TIER_LABELS[tier],
    });
  }
  return summaries;
}

export function areConditionsCompatible(
  a: { conditionHash: string },
  b: { conditionHash: string }
): boolean {
  return a.conditionHash.length > 0 && a.conditionHash === b.conditionHash;
}
