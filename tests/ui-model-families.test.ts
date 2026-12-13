import { describe, expect, it } from "vitest";
import {
  buildPackCsv,
  computeParetoFrontier,
  dedupeBestPerModel,
  formatEffortShort,
  parseNumericMetric,
  parseSliceFraction,
  resolveModelFamily,
} from "@/lib/ui/model-families";
import type {
  PublishedBenchmarkPack,
  PublishedModelRow,
} from "@/app/api/published-benchmarks/route";

function makeRow(overrides: Partial<PublishedModelRow>): PublishedModelRow {
  return {
    rank: 1,
    label: "Gemini 4 Neon",
    modelId: "gemini-4-neon",
    effort: "high",
    correct: 41,
    total: 47,
    accuracyPct: 87.2,
    ci95: { lower: 74.8, upper: 94.0 },
    secondaryMetricLabel: "Median APE",
    secondaryMetricValue: "17.9%",
    slices: [
      { label: "F-MCQ", value: "6/6" },
      { label: "S-MCQ", value: "5/6" },
    ],
    ...overrides,
  };
}

describe("resolveModelFamily", () => {
  it("maps known model families to distinct labs, monograms, and colors", () => {
    expect(resolveModelFamily("gemini-4-neon")).toMatchObject({
      id: "google",
      lab: "Google",
      monogram: "G",
    });
    expect(resolveModelFamily("Claude Sonnet 5.5")).toMatchObject({
      id: "anthropic",
      lab: "Anthropic",
      monogram: "A",
    });
    expect(resolveModelFamily("muse-ember-1.1")).toMatchObject({
      id: "muse",
      lab: "Muse",
      monogram: "M",
    });
    expect(resolveModelFamily("DeepSeek V4.1 Flash")).toMatchObject({
      id: "deepseek",
      lab: "DeepSeek",
      monogram: "D",
    });
    expect(resolveModelFamily("gpt-5.4")).toMatchObject({
      id: "openai",
      lab: "OpenAI",
      monogram: "O",
    });
    expect(resolveModelFamily("llama-4-maverick")).toMatchObject({
      id: "meta",
      lab: "Meta",
    });
    expect(resolveModelFamily("qwen-3-max")).toMatchObject({
      id: "alibaba",
      lab: "Alibaba",
    });
    expect(resolveModelFamily("grok-4")).toMatchObject({
      id: "xai",
      lab: "xAI",
    });
    expect(resolveModelFamily("mistral-large")).toMatchObject({
      id: "mistral",
      lab: "Mistral",
    });
  });

  it("returns a neutral fallback for unrecognized models", () => {
    const info = resolveModelFamily("custom-model-v1");
    expect(info.id).toBe("other");
    expect(info.monogram).toBe("C");
    expect(info.color).toMatch(/^#/);
  });
});

describe("metric and slice parsing", () => {
  it("parses formatted percentage strings and rejects dashes/empty values", () => {
    expect(parseNumericMetric("17.9%")).toBeCloseTo(17.9);
    expect(parseNumericMetric("0.0%")).toBe(0);
    expect(parseNumericMetric("—")).toBeNull();
    expect(parseNumericMetric("")).toBeNull();
    expect(parseNumericMetric(null)).toBeNull();
    expect(parseNumericMetric(undefined)).toBeNull();
  });

  it("parses slice fractions and guards against zero denominators", () => {
    expect(parseSliceFraction("14/15")).toEqual({
      correct: 14,
      total: 15,
      pct: (14 / 15) * 100,
    });
    expect(parseSliceFraction("0/10")).toEqual({
      correct: 0,
      total: 10,
      pct: 0,
    });
    expect(parseSliceFraction("0/0")).toBeNull();
    expect(parseSliceFraction("invalid")).toBeNull();
  });

  it("shortens verbose effort strings cleanly", () => {
    expect(formatEffortShort("high")).toBe("high");
    expect(formatEffortShort("thought_level: high")).toBe("high");
    expect(formatEffortShort("high (r1)")).toBe("high r1");
    expect(formatEffortShort("medium")).toBe("med");
  });
});

describe("dedupeBestPerModel", () => {
  const rows: PublishedModelRow[] = [
    makeRow({
      rank: 1,
      label: "Gemini 4 Neon",
      modelId: "gemini-4-neon",
      effort: "high",
      accuracyPct: 87.2,
      secondaryMetricValue: "17.9%",
    }),
    makeRow({
      rank: 2,
      label: "Gemini 4 Neon",
      modelId: "gemini-4-neon",
      effort: "medium",
      accuracyPct: 85.1,
      secondaryMetricValue: "16.1%",
    }),
    makeRow({
      rank: 3,
      label: "Claude Opus 5.5",
      modelId: "claude-opus-5-5",
      effort: "high (r1)",
      accuracyPct: 68.1,
      secondaryMetricValue: "22.0%",
    }),
    makeRow({
      rank: 4,
      label: "Claude Opus 5.5",
      modelId: "claude-opus-5-5",
      effort: "low",
      accuracyPct: 66.0,
      secondaryMetricValue: "—",
    }),
  ];

  it("picks the highest-accuracy run per modelId by default", () => {
    const deduped = dedupeBestPerModel(rows, "higher");
    expect(deduped).toHaveLength(2);
    expect(deduped[0]?.modelId).toBe("gemini-4-neon");
    expect(deduped[0]?.effort).toBe("high");
    expect(deduped[1]?.modelId).toBe("claude-opus-5-5");
    expect(deduped[1]?.effort).toBe("high (r1)");
  });

  it("picks the lowest secondary metric per modelId when mode is lower and skips nulls", () => {
    const deduped = dedupeBestPerModel(rows, "lower", (r) =>
      parseNumericMetric(r.secondaryMetricValue)
    );
    expect(deduped).toHaveLength(2);
    expect(deduped[0]?.effort).toBe("medium");
    expect(deduped[1]?.effort).toBe("high (r1)");
  });
});

describe("computeParetoFrontier", () => {
  it("computes the non-dominated frontier for lower x and higher y", () => {
    const points = [
      { id: "a", x: 18, y: 87 },
      { id: "b", x: 20, y: 85 }, // dominated by a
      { id: "c", x: 15, y: 78 }, // better x than a, lower y -> on frontier
      { id: "d", x: 25, y: 90 }, // higher y than a -> on frontier
      { id: "e", x: 22, y: 80 }, // dominated by a
    ];
    const frontier = computeParetoFrontier(points, "lower", "higher");
    expect(frontier.map((p) => p.id)).toEqual(["c", "a", "d"]);
  });

  it("handles empty and single-point arrays safely", () => {
    expect(computeParetoFrontier([])).toEqual([]);
    expect(computeParetoFrontier([{ x: 10, y: 80 }])).toEqual([{ x: 10, y: 80 }]);
  });
});

describe("buildPackCsv", () => {
  it("serializes headers, model rows, and properly escaped cells", () => {
    const pack: PublishedBenchmarkPack = {
      id: "test-pack",
      title: "Test Pack",
      shortTitle: "Test",
      description: "Desc",
      version: "1.0",
      sha256: "abcdef123456",
      totalQuestions: 47,
      runCount: 1,
      evidenceBadge: "Measured Index",
      secondaryHeader: "Median APE",
      sliceHeaders: ["F-MCQ (6)", "S-MCQ (6)"],
      models: [makeRow({ label: 'Model "A", v1' })],
    };
    const csv = buildPackCsv(pack);
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Rank,Model,Model ID,Effort,Accuracy %,Correct,Total,CI95 Low,CI95 High,Median APE,F-MCQ (6),S-MCQ (6)");
    expect(lines[1]).toContain('"Model ""A"", v1"');
  });
});
