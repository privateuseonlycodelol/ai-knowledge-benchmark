import { describe, expect, it } from "vitest";
import { BENCHMARK_MAP, BENCHMARK_SLUGS } from "../src/lib/domain/benchmarks";
import { EVIDENCE_TIER_LABELS } from "../src/lib/domain/categories";
import type {
  BenchmarkScoreSummary,
  BenchmarkSlug,
  EvaluationResultRecord,
  EvidenceTier,
  ItemOutcome,
} from "../src/lib/domain/types";
import {
  areConditionsCompatible,
  computeAggregateScore,
  computeEvidenceTierBreakdown,
  computeScoreBreakdown,
  isTrapResult,
  normalizeChanceAdjusted,
  wilsonConfidenceInterval,
} from "../src/lib/scoring/statistics";

function makeResult(
  overrides: Partial<EvaluationResultRecord> = {}
): EvaluationResultRecord {
  return {
    id: "r1",
    runId: "run1",
    itemId: "item1",
    benchmarkSlug: "flight-routing",
    category: "flight-routing",
    evidenceTier: "authoritative_fact",
    promptSent: "prompt",
    rawResponse: "FINAL ANSWER: A",
    extractedAnswer: "A",
    goldAnswer: "A",
    outcome: "correct",
    isAbstention: false,
    gradingMethod: "deterministic",
    gradingNotes: "",
    latencyMs: 100,
    promptTokens: 10,
    completionTokens: 5,
    reasoningTokens: 0,
    estimatedCostUsd: 0.001,
    errorMessage: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeResults(
  outcomes: ItemOutcome[],
  overrides: Partial<EvaluationResultRecord> = {}
): EvaluationResultRecord[] {
  return outcomes.map((outcome, index) =>
    makeResult({ ...overrides, id: `r${index}`, outcome })
  );
}

function makeBenchmarkSummary(
  benchmarkSlug: BenchmarkSlug,
  correct: number,
  total: number
): BenchmarkScoreSummary {
  const outcomes: ItemOutcome[] = [];
  for (let i = 0; i < correct; i += 1) outcomes.push("correct");
  for (let i = correct; i < total; i += 1) outcomes.push("incorrect");
  const breakdown = computeScoreBreakdown(
    makeResults(outcomes, { benchmarkSlug }),
    BENCHMARK_MAP[benchmarkSlug].chanceBaseline
  );
  return {
    ...breakdown,
    benchmarkSlug,
    datasetVersionId: "ds1",
    weight: BENCHMARK_MAP[benchmarkSlug].weight,
  };
}

describe("wilsonConfidenceInterval", () => {
  it("computes a known 95% interval for 80/100", () => {
    const ci = wilsonConfidenceInterval(80, 100);
    expect(ci.lower).toBe(71.12);
    expect(ci.upper).toBe(86.66);
    expect(ci.level).toBe(0.95);
    expect(ci.method).toBe("wilson");
  });

  it("handles total === 0 cleanly", () => {
    const ci = wilsonConfidenceInterval(0, 0);
    expect(ci.lower).toBe(0);
    expect(ci.upper).toBe(100);
    expect(ci.level).toBe(0.95);
    expect(ci.method).toBe("wilson");
  });

  it("bounds 0/100 at zero and 100/100 at 100", () => {
    expect(wilsonConfidenceInterval(0, 100).lower).toBe(0);
    expect(wilsonConfidenceInterval(0, 100).upper).toBe(3.7);
    expect(wilsonConfidenceInterval(100, 100).upper).toBe(100);
    expect(wilsonConfidenceInterval(100, 100).lower).toBe(96.3);
  });

  it("returns values rounded to 2 decimals within 0..100", () => {
    const ci = wilsonConfidenceInterval(6, 10);
    expect(ci.lower).toBe(31.27);
    expect(ci.upper).toBe(83.18);
    for (const value of [ci.lower, ci.upper]) {
      expect(Math.round(value * 100)).toBe(value * 100);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
  });

  it("widens when a larger z is supplied", () => {
    const narrow = wilsonConfidenceInterval(50, 100);
    const wide = wilsonConfidenceInterval(50, 100, 2.5758293035489004);
    expect(wide.lower).toBeLessThan(narrow.lower);
    expect(wide.upper).toBeGreaterThan(narrow.upper);
    expect(wide.level).toBe(0.99);
  });
});

describe("normalizeChanceAdjusted", () => {
  it("adjusts 80% accuracy against a 0.25 chance baseline to 73.33", () => {
    expect(normalizeChanceAdjusted(80, 0.25)).toBe(73.33);
  });

  it("maps chance-level accuracy to 0 and perfect accuracy to 100", () => {
    expect(normalizeChanceAdjusted(25, 0.25)).toBe(0);
    expect(normalizeChanceAdjusted(100, 0.25)).toBe(100);
    expect(normalizeChanceAdjusted(0, 0.25)).toBe(0);
  });

  it("passes accuracy through when the baseline is 0", () => {
    expect(normalizeChanceAdjusted(50, 0)).toBe(50);
    expect(normalizeChanceAdjusted(73.33, 0)).toBe(73.33);
  });

  it("handles a 0.5 baseline", () => {
    expect(normalizeChanceAdjusted(60, 0.5)).toBe(20);
  });

  it("clamps below-chance accuracy to 0", () => {
    expect(normalizeChanceAdjusted(10, 0.25)).toBe(0);
  });
});

describe("computeScoreBreakdown", () => {
  it("handles an empty result set", () => {
    const breakdown = computeScoreBreakdown([]);
    expect(breakdown.total).toBe(0);
    expect(breakdown.correct).toBe(0);
    expect(breakdown.accuracyPct).toBe(0);
    expect(breakdown.normalizedPct).toBe(0);
    expect(breakdown.hallucinationRatePct).toBe(0);
    expect(breakdown.abstentionRatePct).toBe(0);
    expect(breakdown.avgLatencyMs).toBe(0);
    expect(breakdown.totalTokens).toBe(0);
    expect(breakdown.estimatedCostUsd).toBe(0);
    expect(breakdown.ci95.lower).toBe(0);
    expect(breakdown.ci95.upper).toBe(100);
    expect(breakdown.answerableCount).toBe(0);
    expect(breakdown.trapCount).toBe(0);
    expect(breakdown.trapAbstentionCount).toBe(0);
    expect(breakdown.overRefusalCount).toBe(0);
    expect(breakdown.overRefusalRatePct).toBe(0);
  });

  it("computes counts, rates, latency, tokens and cost", () => {
    const results = makeResults(
      [
        "correct",
        "correct",
        "correct",
        "correct",
        "correct",
        "correct",
        "incorrect",
        "incorrect",
        "unanswered",
        "error",
      ],
      {
        latencyMs: 200,
        promptTokens: 10,
        completionTokens: 5,
        reasoningTokens: 3,
        estimatedCostUsd: 0.002,
      }
    );
    const breakdown = computeScoreBreakdown(results, 0.25);
    expect(breakdown.total).toBe(10);
    expect(breakdown.correct).toBe(6);
    expect(breakdown.incorrect).toBe(2);
    expect(breakdown.unanswered).toBe(1);
    expect(breakdown.errors).toBe(1);
    expect(breakdown.accuracyPct).toBe(60);
    expect(breakdown.normalizedPct).toBe(46.67);
    expect(breakdown.hallucinationRatePct).toBe(20);
    expect(breakdown.abstentionRatePct).toBe(10);
    expect(breakdown.avgLatencyMs).toBe(200);
    expect(breakdown.totalTokens).toBe(180);
    expect(breakdown.estimatedCostUsd).toBeCloseTo(0.02, 6);
    expect(breakdown.ci95.lower).toBe(31.27);
    expect(breakdown.ci95.upper).toBe(83.18);
    expect(breakdown.ci95.level).toBe(0.95);
  });

  it("averages latency across results with different values", () => {
    const results = [
      makeResult({ id: "a", latencyMs: 100 }),
      makeResult({ id: "b", latencyMs: 300 }),
    ];
    expect(computeScoreBreakdown(results).avgLatencyMs).toBe(200);
  });

  it("defaults the normalized score to accuracy without a baseline", () => {
    const breakdown = computeScoreBreakdown(
      makeResults(["correct", "incorrect"])
    );
    expect(breakdown.accuracyPct).toBe(50);
    expect(breakdown.normalizedPct).toBe(50);
  });

  it("separates trap abstentions from over-refusals on answerable items", () => {
    const results: EvaluationResultRecord[] = [
      makeResult({ id: "a-correct", outcome: "correct" }),
      makeResult({ id: "a-incorrect", outcome: "incorrect" }),
      makeResult({
        id: "a-refused",
        outcome: "unanswered",
        isAbstention: true,
      }),
      makeResult({
        id: "a-refused-2",
        outcome: "unanswered",
        isAbstention: true,
      }),
      makeResult({
        id: "t-ok",
        goldAnswer: "UNANSWERED",
        outcome: "correct",
        isAbstention: true,
      }),
      makeResult({
        id: "t-bad",
        goldAnswer: "UNANSWERED",
        outcome: "incorrect",
        isAbstention: false,
      }),
      makeResult({
        id: "t-unanswered",
        goldAnswer: "UNANSWERED",
        outcome: "unanswered",
        isAbstention: true,
      }),
    ];
    const breakdown = computeScoreBreakdown(results);
    expect(breakdown.total).toBe(7);
    expect(breakdown.unanswered).toBe(3);
    expect(breakdown.answerableCount).toBe(4);
    expect(breakdown.trapCount).toBe(3);
    expect(breakdown.trapAbstentionCount).toBe(1);
    expect(breakdown.overRefusalCount).toBe(2);
    expect(breakdown.overRefusalRatePct).toBe(50);
    // The 1 correct trap abstention and 1 unanswered trap must not inflate
    // the over-refusal rate, which counts answerable items only.
    expect(breakdown.abstentionRatePct).toBeCloseTo(42.86, 2);
  });

  it("treats only correct abstentions as trap abstentions", () => {
    const results: EvaluationResultRecord[] = [
      makeResult({
        id: "t1",
        goldAnswer: " unanswered ",
        outcome: "correct",
        isAbstention: false,
      }),
      makeResult({
        id: "t2",
        goldAnswer: "Unanswered",
        outcome: "correct",
        isAbstention: true,
      }),
      makeResult({
        id: "a1",
        goldAnswer: "A",
        outcome: "correct",
        isAbstention: true,
      }),
    ];
    const breakdown = computeScoreBreakdown(results);
    expect(breakdown.trapCount).toBe(2);
    expect(breakdown.answerableCount).toBe(1);
    expect(breakdown.trapAbstentionCount).toBe(1);
    expect(breakdown.overRefusalCount).toBe(0);
    expect(breakdown.overRefusalRatePct).toBe(0);
  });

  it("reports a zero over-refusal rate when there are no answerable items", () => {
    const breakdown = computeScoreBreakdown([
      makeResult({
        goldAnswer: "UNANSWERED",
        outcome: "correct",
        isAbstention: true,
      }),
      makeResult({ goldAnswer: "UNANSWERED", outcome: "unanswered" }),
    ]);
    expect(breakdown.answerableCount).toBe(0);
    expect(breakdown.trapCount).toBe(2);
    expect(breakdown.overRefusalCount).toBe(0);
    expect(breakdown.overRefusalRatePct).toBe(0);
  });

  it("detects trap items case-insensitively with surrounding whitespace", () => {
    expect(isTrapResult(makeResult({ goldAnswer: "UNANSWERED" }))).toBe(true);
    expect(isTrapResult(makeResult({ goldAnswer: " unanswered " }))).toBe(
      true
    );
    expect(isTrapResult(makeResult({ goldAnswer: "Unanswered" }))).toBe(true);
    expect(isTrapResult(makeResult({ goldAnswer: "A" }))).toBe(false);
    expect(isTrapResult(makeResult({ goldAnswer: "UNANSWEREDX" }))).toBe(
      false
    );
  });
});

describe("computeAggregateScore", () => {
  it("returns nulls and zero coverage when nothing was evaluated", () => {
    const aggregate = computeAggregateScore([]);
    expect(aggregate.rawWeightedPct).toBeNull();
    expect(aggregate.normalizedWeightedPct).toBeNull();
    expect(aggregate.ci95).toBeNull();
    expect(aggregate.coveragePct).toBe(0);
    expect(aggregate.isFullCoverage).toBe(false);
    expect(aggregate.evaluatedBenchmarks).toEqual([]);
  });

  it("ignores benchmarks with total 0", () => {
    const aggregate = computeAggregateScore(
      BENCHMARK_SLUGS.map((slug) => makeBenchmarkSummary(slug, 0, 0))
    );
    expect(aggregate.rawWeightedPct).toBeNull();
    expect(aggregate.coveragePct).toBe(0);
    expect(aggregate.evaluatedBenchmarks).toEqual([]);
  });

  it("re-normalizes weights over evaluated benchmarks only", () => {
    const aggregate = computeAggregateScore([
      makeBenchmarkSummary("flight-routing", 80, 100),
      makeBenchmarkSummary("politics-hallucination", 60, 100),
    ]);
    // Weights 0.20 and 0.15 renormalize over 0.35.
    expect(aggregate.rawWeightedPct).toBeCloseTo(71.43, 2);
    expect(aggregate.coveragePct).toBe(35);
    expect(aggregate.isFullCoverage).toBe(false);
    expect(aggregate.evaluatedBenchmarks).toEqual([
      "flight-routing",
      "politics-hallucination",
    ]);
    expect(aggregate.ci95).not.toBeNull();
    if (aggregate.ci95) {
      expect(aggregate.ci95.lower).toBeLessThanOrEqual(71.43);
      expect(aggregate.ci95.upper).toBeGreaterThanOrEqual(71.43);
      expect(aggregate.ci95.lower).toBeGreaterThanOrEqual(0);
      expect(aggregate.ci95.upper).toBeLessThanOrEqual(100);
      expect(aggregate.ci95.method).toBe("wilson");
      expect(aggregate.ci95.level).toBe(0.95);
    }
  });

  it("reports full coverage when all six benchmarks are evaluated", () => {
    const summaries = BENCHMARK_SLUGS.map((slug) =>
      makeBenchmarkSummary(slug, 80, 100)
    );
    const aggregate = computeAggregateScore(summaries);
    expect(aggregate.coveragePct).toBe(100);
    expect(aggregate.isFullCoverage).toBe(true);
    expect(aggregate.evaluatedBenchmarks).toEqual([...BENCHMARK_SLUGS]);
    expect(aggregate.rawWeightedPct).toBe(80);
    // Five MCQ benchmarks normalize 80 -> 73.33; politics (chance 0) stays 80.
    // Weighted mean: 0.85 * 73.33 + 0.15 * 80 = 74.33 (approx).
    expect(aggregate.normalizedWeightedPct).toBeCloseTo(74.33, 1);
    expect(aggregate.ci95).not.toBeNull();
    if (aggregate.ci95) {
      expect(aggregate.ci95.lower).toBeLessThan(80);
      expect(aggregate.ci95.upper).toBeGreaterThan(80);
    }
  });

  it("uses BENCHMARK_MAP weights regardless of the summary weight field", () => {
    const flight = { ...makeBenchmarkSummary("flight-routing", 100, 100), weight: 0 };
    const politics = {
      ...makeBenchmarkSummary("politics-hallucination", 0, 100),
      weight: 0,
    };
    const aggregate = computeAggregateScore([flight, politics]);
    // Map weights 0.20 / 0.15 renormalize to 4/7 and 3/7.
    expect(aggregate.rawWeightedPct).toBeCloseTo(57.14, 2);
    expect(aggregate.coveragePct).toBe(35);
  });

  it("clamps the combined interval to 0..100 at perfect accuracy", () => {
    const summaries = BENCHMARK_SLUGS.map((slug) =>
      makeBenchmarkSummary(slug, 100, 100)
    );
    const aggregate = computeAggregateScore(summaries);
    expect(aggregate.rawWeightedPct).toBe(100);
    expect(aggregate.ci95?.upper).toBe(100);
    expect(aggregate.ci95?.lower).toBeLessThanOrEqual(100);
  });

  it("narrows the combined interval with larger samples", () => {
    const small = computeAggregateScore([
      makeBenchmarkSummary("flight-routing", 8, 10),
    ]);
    const large = computeAggregateScore([
      makeBenchmarkSummary("flight-routing", 800, 1000),
    ]);
    expect(small.ci95?.upper ?? 0).not.toBe(large.ci95?.upper ?? 0);
    const smallWidth = (small.ci95?.upper ?? 0) - (small.ci95?.lower ?? 0);
    const largeWidth = (large.ci95?.upper ?? 0) - (large.ci95?.lower ?? 0);
    expect(largeWidth).toBeLessThan(smallWidth);
  });
});

describe("computeEvidenceTierBreakdown", () => {
  it("groups results by evidence tier with labels", () => {
    const results: EvaluationResultRecord[] = [
      makeResult({ id: "a1", evidenceTier: "authoritative_fact", outcome: "correct" }),
      makeResult({ id: "a2", evidenceTier: "authoritative_fact", outcome: "incorrect" }),
      makeResult({ id: "m1", evidenceTier: "measured_index", outcome: "correct" }),
      makeResult({ id: "c1", evidenceTier: "curated_rubric", outcome: "unanswered" }),
    ];
    const breakdown = computeEvidenceTierBreakdown(results);
    expect(breakdown.map((b) => b.evidenceTier)).toEqual([
      "authoritative_fact",
      "measured_index",
      "curated_rubric",
    ]);
    for (const entry of breakdown) {
      expect(entry.label).toBe(EVIDENCE_TIER_LABELS[entry.evidenceTier]);
    }
    const authoritative = breakdown.find(
      (b) => b.evidenceTier === ("authoritative_fact" as EvidenceTier)
    );
    const measured = breakdown.find(
      (b) => b.evidenceTier === ("measured_index" as EvidenceTier)
    );
    const curated = breakdown.find(
      (b) => b.evidenceTier === ("curated_rubric" as EvidenceTier)
    );
    expect(authoritative?.total).toBe(2);
    expect(authoritative?.accuracyPct).toBe(50);
    expect(measured?.total).toBe(1);
    expect(measured?.accuracyPct).toBe(100);
    expect(curated?.total).toBe(1);
    expect(curated?.unanswered).toBe(1);
    expect(curated?.abstentionRatePct).toBe(100);
    // No single chance baseline applies across tiers, so normalized == accuracy.
    expect(measured?.normalizedPct).toBe(measured?.accuracyPct);
  });

  it("returns an empty array for no results and omits absent tiers", () => {
    expect(computeEvidenceTierBreakdown([])).toEqual([]);
    const breakdown = computeEvidenceTierBreakdown([
      makeResult({ evidenceTier: "measured_index" }),
    ]);
    expect(breakdown).toHaveLength(1);
    expect(breakdown[0]?.evidenceTier).toBe("measured_index");
  });

});

describe("areConditionsCompatible", () => {
  it("is true for identical non-empty hashes", () => {
    expect(
      areConditionsCompatible({ conditionHash: "abc" }, { conditionHash: "abc" })
    ).toBe(true);
  });

  it("is false for different hashes", () => {
    expect(
      areConditionsCompatible({ conditionHash: "abc" }, { conditionHash: "xyz" })
    ).toBe(false);
  });

  it("is false when a hash is empty", () => {
    expect(
      areConditionsCompatible({ conditionHash: "" }, { conditionHash: "" })
    ).toBe(false);
    expect(
      areConditionsCompatible({ conditionHash: "abc" }, { conditionHash: "" })
    ).toBe(false);
  });
});
