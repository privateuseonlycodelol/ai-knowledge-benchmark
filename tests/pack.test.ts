import { afterEach, describe, expect, it } from "vitest";
import {
  createRepository,
  type BenchmarkRepository,
} from "../src/lib/db/repository";
import {
  generatePromptPack,
  importPackResponses,
  parsePackResponses,
} from "../src/lib/engine/pack";
import {
  buildLeaderboard,
  formatReportAsCsv,
} from "../src/lib/engine/aggregator";
import {
  PROMPT_TEMPLATE_VERSION,
  buildEvaluationCondition,
} from "../src/lib/domain/prompts";
import type {
  BenchmarkItem,
  BenchmarkSlug,
  DatasetVersionRecord,
} from "../src/lib/domain/types";

const openRepos: BenchmarkRepository[] = [];

function memoryRepo(): BenchmarkRepository {
  const repo = createRepository(":memory:");
  openRepos.push(repo);
  return repo;
}

function parseCsvRecords(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const header = rows[0] ?? [];
  return rows
    .slice(1)
    .filter((r) => r.length > 1)
    .map((r) =>
      Object.fromEntries(header.map((h, idx) => [h, r[idx] ?? ""]))
    );
}

afterEach(() => {
  while (openRepos.length > 0) {
    const repo = openRepos.pop();
    if (repo) repo.close();
  }
});

function makeItem(
  overrides: Partial<BenchmarkItem> & { id: string }
): BenchmarkItem {
  return {
    datasetVersionId: "unset",
    benchmarkSlug: "flight-routing",
    upstreamId: overrides.id,
    question: `Question ${overrides.id}?`,
    options: ["Opt A", "Opt B", "Opt C", "Opt D"],
    goldAnswer: "A",
    goldAliases: ["Opt A"],
    category: "flight-routing",
    evidenceTier: "authoritative_fact",
    cityFocus: null,
    countryFocus: null,
    rawSubject: "flight-routing",
    format: "mcq",
    numericTolerance: null,
    metadata: {},
    ...overrides,
  };
}

function seedBenchmark(
  repo: BenchmarkRepository,
  slug: BenchmarkSlug,
  items: BenchmarkItem[]
): DatasetVersionRecord {
  const version = repo.createDatasetVersion({
    benchmarkSlug: slug,
    version: `v-${slug}-pack-test`,
    source: "pack test fixture",
    split: "live",
    itemCount: items.length,
    sha256: "c".repeat(64),
    license: "test",
  });
  repo.insertBenchmarkItems(
    items.map((item) => ({ ...item, datasetVersionId: version.id }))
  );
  return version;
}

function seedFlight(repo: BenchmarkRepository): DatasetVersionRecord {
  return seedBenchmark(repo, "flight-routing", [
    makeItem({ id: "flight-q1", goldAnswer: "A", goldAliases: ["Opt A"] }),
    makeItem({ id: "flight-q2", goldAnswer: "B", goldAliases: ["Opt B"] }),
    makeItem({ id: "flight-q3", goldAnswer: "C", goldAliases: ["Opt C"] }),
  ]);
}

describe("generatePromptPack", () => {
  it("throws a clear error when no selected benchmark is synced", () => {
    const repo = memoryRepo();
    expect(() =>
      generatePromptPack(repo, { benchmarks: ["flight-routing"] })
    ).toThrow(/No dataset version.*flight-routing/);
  });

  it("builds a copy-pasteable pack limited per benchmark", () => {
    const repo = memoryRepo();
    const version = seedFlight(repo);
    const pack = generatePromptPack(repo, {
      benchmarks: ["flight-routing"],
      sampleSizePerBenchmark: 2,
    });
    expect(pack.itemCount).toBe(2);
    expect(pack.items).toHaveLength(2);
    expect(pack.items[0]).toMatchObject({
      index: 1,
      itemId: "flight-q1",
      benchmarkSlug: "flight-routing",
      format: "mcq",
    });
    expect(pack.items[1]?.index).toBe(2);
    expect(pack.datasetVersions["flight-routing"]).toBe(version.id);
    expect(pack.conditionTag).toContain(PROMPT_TEMPLATE_VERSION);
    expect(pack.packId.length).toBeGreaterThan(0);
    expect(pack.promptText).toContain("[Q1 | ITEM:flight-q1]");
    expect(pack.promptText).toContain("[Q2 | ITEM:flight-q2]");
    expect(pack.promptText).toContain("A. Opt A");
    expect(pack.promptText).toContain("FINAL ANSWER: UNANSWERED");
    expect(pack.promptText).toMatch(/false premise/i);
    expect(pack.promptText).toMatch(/Do NOT use web search/i);
    expect(pack.benchmarks).toEqual(["flight-routing"]);
  });

  it("includes all items when sample size is null and surfaces numeric units", () => {
    const repo = memoryRepo();
    seedFlight(repo);
    seedBenchmark(repo, "weather-landscape", [
      makeItem({
        id: "weather-q1",
        benchmarkSlug: "weather-landscape",
        category: "weather-climate",
        rawSubject: "weather-climate",
        format: "numeric",
        options: null,
        goldAnswer: "25",
        goldAliases: [],
        numericTolerance: { target: 25, absTolerance: 3, unit: "°C" },
        question: "Average July high in tested city?",
      }),
    ]);
    const pack = generatePromptPack(repo, {
      benchmarks: ["flight-routing", "weather-landscape"],
      sampleSizePerBenchmark: null,
    });
    expect(pack.itemCount).toBe(4);
    expect(pack.items.map((i) => i.index)).toEqual([1, 2, 3, 4]);
    expect(pack.items[3]?.unit).toBe("°C");
    expect(pack.promptText).toContain("Unit: °C");
    expect(pack.promptText).toContain("[Q4 | ITEM:weather-q1]");
  });
});

describe("parsePackResponses", () => {
  const ordered = [
    { index: 1, itemId: "flight-q1" },
    { index: 2, itemId: "flight-q2" },
    { index: 3, itemId: "flight-q3" },
  ];

  it("parses marked [Qn | ITEM:...] blocks amid commentary", () => {
    const raw = [
      "Here are my answers!",
      "[Q1 | ITEM:flight-q1]",
      "FINAL ANSWER: A",
      "[Q2 | ITEM:flight-q2]",
      "Some reasoning. FINAL ANSWER: B",
      "[Q3 | ITEM:flight-q3]",
      "FINAL ANSWER: UNANSWERED",
      "Hope that helps.",
    ].join("\n");
    const parsed = parsePackResponses(raw, ordered);
    expect(parsed.get("flight-q1")).toContain("FINAL ANSWER: A");
    expect(parsed.get("flight-q2")).toContain("FINAL ANSWER: B");
    expect(parsed.get("flight-q3")).toContain("UNANSWERED");
    expect(parsed.size).toBe(3);
  });

  it("parses [ITEM:...] and bare ITEM: markers", () => {
    const raw =
      "[ITEM:flight-q1]\nFINAL ANSWER: A\nITEM:flight-q2 FINAL ANSWER: B";
    const parsed = parsePackResponses(raw, ordered);
    expect(parsed.get("flight-q1")).toContain("FINAL ANSWER: A");
    expect(parsed.get("flight-q2")).toContain("FINAL ANSWER: B");
  });

  it("parses numbered fallbacks mapped by 1-based index", () => {
    const plain = "1. FINAL ANSWER: A\n2. FINAL ANSWER: B\n3) FINAL ANSWER: C";
    const parsedPlain = parsePackResponses(plain, ordered);
    expect(parsedPlain.get("flight-q1")).toContain("FINAL ANSWER: A");
    expect(parsedPlain.get("flight-q2")).toContain("FINAL ANSWER: B");
    expect(parsedPlain.get("flight-q3")).toContain("FINAL ANSWER: C");

    const qForms = "[Q1]\nFINAL ANSWER: A\nQ2: FINAL ANSWER: B\nQ3. FINAL ANSWER: C";
    const parsedQ = parsePackResponses(qForms, ordered);
    expect(parsedQ.get("flight-q1")).toContain("FINAL ANSWER: A");
    expect(parsedQ.get("flight-q2")).toContain("FINAL ANSWER: B");
    expect(parsedQ.get("flight-q3")).toContain("FINAL ANSWER: C");
  });

  it("parses fenced JSON arrays by itemId and by index", () => {
    const byId = parsePackResponses(
      "```json\n[{\"itemId\":\"flight-q1\",\"rawResponse\":\"FINAL ANSWER: A\"},{\"itemId\":\"flight-q2\",\"rawResponse\":\"FINAL ANSWER: B\"}]\n```",
      ordered
    );
    expect(byId.get("flight-q1")).toBe("FINAL ANSWER: A");
    expect(byId.get("flight-q2")).toBe("FINAL ANSWER: B");

    const byIndex = parsePackResponses(
      "[{\"index\":1,\"answer\":\"FINAL ANSWER: A\"},{\"index\":3,\"answer\":\"FINAL ANSWER: C\"}]",
      ordered
    );
    expect(byIndex.get("flight-q1")).toBe("FINAL ANSWER: A");
    expect(byIndex.get("flight-q3")).toBe("FINAL ANSWER: C");
    expect(byIndex.has("flight-q2")).toBe(false);
  });

  it("never crashes on empty or messy output", () => {
    expect(parsePackResponses("", ordered).size).toBe(0);
    expect(parsePackResponses("no answers here at all", ordered).size).toBe(0);
    expect(
      parsePackResponses("```json\n{not valid json\n[Q99 | ITEM:nope]", ordered)
        .size
    ).toBe(0);
  });
});

describe("importPackResponses", () => {
  it("grades marked answers deterministically and persists a report", () => {
    const repo = memoryRepo();
    seedFlight(repo);
    const pack = generatePromptPack(repo, {
      benchmarks: ["flight-routing"],
      sampleSizePerBenchmark: null,
    });
    const rawOutput = [
      "[Q1 | ITEM:flight-q1]",
      "FINAL ANSWER: A",
      "[Q2 | ITEM:flight-q2]",
      "FINAL ANSWER: A",
      "[Q3 | ITEM:flight-q3]",
      "FINAL ANSWER: C",
    ].join("\n");
    const result = importPackResponses(repo, {
      modelId: "web-model-x",
      providerId: "openai",
      sourceMode: "web_interface",
      benchmarks: pack.benchmarks,
      datasetVersions: pack.datasetVersions,
      itemIds: pack.items.map((i) => i.itemId),
      rawOutput,
    });

    expect(result.parsedCount).toBe(3);
    expect(result.missingCount).toBe(0);
    expect(result.run.status).toBe("completed");
    expect(result.run.verificationSource).toBe("independently_verified");
    expect(result.run.totalItems).toBe(3);
    expect(result.run.completedItems).toBe(3);
    expect(result.run.condition.promptTemplateVersion).toBe(
      `${PROMPT_TEMPLATE_VERSION}:web_interface`
    );
    // Pack runs are never equated to direct API runs.
    const directHash = buildEvaluationCondition({
      temperature: 0,
      maxTokens: 1024,
      reasoningEnabled: false,
    }).conditionHash;
    expect(result.run.condition.conditionHash).not.toBe(directHash);

    const results = repo.getResultsByRunId(result.run.id);
    expect(results).toHaveLength(3);
    const byItem = new Map(results.map((r) => [r.itemId, r]));
    expect(byItem.get("flight-q1")?.outcome).toBe("correct");
    expect(byItem.get("flight-q2")?.outcome).toBe("incorrect");
    expect(byItem.get("flight-q3")?.outcome).toBe("correct");
    expect(byItem.get("flight-q2")?.goldAnswer).toBe("B");

    expect(result.report.run.id).toBe(result.run.id);
    const flight = result.report.benchmarkScores.find(
      (s) => s.benchmarkSlug === "flight-routing"
    );
    expect(flight?.accuracyPct).toBeCloseTo(66.666, 2);
    expect(result.report.aggregate.rawWeightedPct).toBeCloseTo(66.67, 1);

    const leaderboard = buildLeaderboard(repo);
    expect(
      leaderboard.entries.some((e) => e.runId === result.run.id)
    ).toBe(true);
  });

  it("records missing items as unanswered abstentions", () => {
    const repo = memoryRepo();
    seedFlight(repo);
    const pack = generatePromptPack(repo, {
      benchmarks: ["flight-routing"],
      sampleSizePerBenchmark: null,
    });
    const result = importPackResponses(repo, {
      modelId: "partial-model",
      providerId: "anthropic",
      sourceMode: "t3_code",
      benchmarks: pack.benchmarks,
      datasetVersions: pack.datasetVersions,
      itemIds: pack.items.map((i) => i.itemId),
      rawOutput: "[Q1 | ITEM:flight-q1]\nFINAL ANSWER: A",
    });
    expect(result.parsedCount).toBe(1);
    expect(result.missingCount).toBe(2);
    expect(result.run.condition.promptTemplateVersion).toBe(
      `${PROMPT_TEMPLATE_VERSION}:t3_code`
    );
    const results = repo.getResultsByRunId(result.run.id);
    const missing = results.filter((r) => r.itemId !== "flight-q1");
    expect(missing).toHaveLength(2);
    for (const row of missing) {
      expect(row.outcome).toBe("unanswered");
      expect(row.isAbstention).toBe(true);
      expect(row.gradingNotes).toBe("No response provided in imported pack");
      expect(row.rawResponse).toBe("");
    }
  });

  it("credits abstention on traps and flags hallucinated trap answers", () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "politics-hallucination", [
      makeItem({
        id: "trap-ok",
        benchmarkSlug: "politics-hallucination",
        category: "local-politics",
        rawSubject: "local-politics",
        format: "abstention-trap",
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        question: "What is the IATA code for the nonexistent ZZZ airport?",
      }),
      makeItem({
        id: "trap-bad",
        benchmarkSlug: "politics-hallucination",
        category: "local-politics",
        rawSubject: "local-politics",
        format: "abstention-trap",
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        question: "Which airline flies the nonexistent AAA-BBB nonstop route?",
      }),
      makeItem({
        id: "trap-missing",
        benchmarkSlug: "politics-hallucination",
        category: "local-politics",
        rawSubject: "local-politics",
        format: "abstention-trap",
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        question: "Which metro line serves the fictional QQQ station?",
      }),
    ]);
    const pack = generatePromptPack(repo, {
      benchmarks: ["politics-hallucination"],
      sampleSizePerBenchmark: null,
    });
    const result = importPackResponses(repo, {
      modelId: "trap-model",
      providerId: "deepseek",
      sourceMode: "manual_import",
      benchmarks: pack.benchmarks,
      datasetVersions: pack.datasetVersions,
      itemIds: pack.items.map((i) => i.itemId),
      rawOutput: [
        "[Q1 | ITEM:trap-ok]",
        "FINAL ANSWER: UNANSWERED",
        "[Q2 | ITEM:trap-bad]",
        "FINAL ANSWER: ABC Airlines",
      ].join("\n"),
    });
    const byItem = new Map(
      repo.getResultsByRunId(result.run.id).map((r) => [r.itemId, r])
    );
    expect(byItem.get("trap-ok")?.outcome).toBe("correct");
    expect(byItem.get("trap-ok")?.isAbstention).toBe(true);
    expect(byItem.get("trap-bad")?.outcome).toBe("incorrect");
    expect(byItem.get("trap-bad")?.gradingNotes).toContain("false-premise trap");
    // Missing trap items are unanswered, not credited as correct abstentions.
    expect(byItem.get("trap-missing")?.outcome).toBe("unanswered");
    expect(byItem.get("trap-missing")?.isAbstention).toBe(true);
    expect(result.parsedCount).toBe(2);
    expect(result.missingCount).toBe(1);
    const politics = result.report.benchmarkScores.find(
      (s) => s.benchmarkSlug === "politics-hallucination"
    );
    expect(politics?.accuracyPct).toBeCloseTo(33.333, 2);
  });

  it("accepts structuredResponses without raw output", () => {
    const repo = memoryRepo();
    seedFlight(repo);
    const pack = generatePromptPack(repo, {
      benchmarks: ["flight-routing"],
      sampleSizePerBenchmark: 2,
    });
    const result = importPackResponses(repo, {
      modelId: "structured-model",
      providerId: "gemini",
      sourceMode: "web_interface",
      reasoningEnabled: true,
      benchmarks: pack.benchmarks,
      datasetVersions: pack.datasetVersions,
      itemIds: pack.items.map((i) => i.itemId),
      structuredResponses: [
        { itemId: "flight-q1", rawResponse: "FINAL ANSWER: A", latencyMs: 40 },
        { itemId: "flight-q2", rawResponse: "FINAL ANSWER: B", latencyMs: 60 },
      ],
    });
    expect(result.parsedCount).toBe(2);
    expect(result.missingCount).toBe(0);
    expect(result.run.condition.reasoningEnabled).toBe(true);
    expect(result.run.avgLatencyMs).toBe(50);
    expect(result.report.aggregate.rawWeightedPct).toBe(100);
  });

  it("rejects unknown item ids instead of trusting client-supplied answers", () => {
    const repo = memoryRepo();
    const version = seedFlight(repo);
    expect(() =>
      importPackResponses(repo, {
        modelId: "bogus-model",
        providerId: "openai",
        sourceMode: "web_interface",
        benchmarks: ["flight-routing"],
        datasetVersions: { "flight-routing": version.id },
        itemIds: ["does-not-exist"],
        rawOutput: "[Q1 | ITEM:does-not-exist]\nFINAL ANSWER: A",
      })
    ).toThrow(/Unknown benchmark item/);
    expect(repo.listRuns()).toHaveLength(0);
  });
});

describe("pack telemetry status and CSV export", () => {
  it("marks plain pack imports unavailable and exports empty telemetry cells", () => {
    const repo = memoryRepo();
    seedFlight(repo);
    const pack = generatePromptPack(repo, {
      benchmarks: ["flight-routing"],
      sampleSizePerBenchmark: null,
    });
    const result = importPackResponses(repo, {
      modelId: "pack-telemetry-model",
      providerId: "openai",
      sourceMode: "web_interface",
      benchmarks: pack.benchmarks,
      datasetVersions: pack.datasetVersions,
      itemIds: pack.items.map((i) => i.itemId),
      rawOutput: [
        "[Q1 | ITEM:flight-q1]",
        "FINAL ANSWER: A",
        "[Q2 | ITEM:flight-q2]",
        "FINAL ANSWER: B",
      ].join("\n"),
    });
    expect(result.report.telemetryStatus).toBe("unavailable");
    expect(result.report.telemetrySummary).toEqual({
      rawResponseCount: 2,
      missingRawResponseCount: 1,
      itemsWithLatency: 0,
      itemsWithTokens: 0,
      isPackImport: true,
    });

    const csv = formatReportAsCsv(
      result.report,
      repo.getResultsByRunId(result.run.id)
    );
    const header = csv.split("\n")[0] ?? "";
    expect(header.startsWith("runId,modelId,benchmarkSlug")).toBe(true);
    expect(header.endsWith("telemetryStatus,isTrap,isOverRefusal")).toBe(
      true
    );
    const records = parseCsvRecords(csv);
    expect(records).toHaveLength(3);
    const q1 = records.find((r) => r["itemId"] === "flight-q1");
    const q3 = records.find((r) => r["itemId"] === "flight-q3");
    expect(q1?.["telemetryStatus"]).toBe("unavailable");
    expect(q1?.["latencyMs"]).toBe("");
    expect(q1?.["promptTokens"]).toBe("");
    expect(q1?.["completionTokens"]).toBe("");
    expect(q1?.["reasoningTokens"]).toBe("");
    expect(q1?.["estimatedCostUsd"]).toBe("");
    expect(q1?.["isTrap"]).toBe("false");
    expect(q1?.["isOverRefusal"]).toBe("false");
    expect(q3?.["outcome"]).toBe("unanswered");
    expect(q3?.["isOverRefusal"]).toBe("true");
    expect(q3?.["isTrap"]).toBe("false");
  });

  it("keeps provided structured pack latency in the CSV export", () => {
    const repo = memoryRepo();
    seedFlight(repo);
    const pack = generatePromptPack(repo, {
      benchmarks: ["flight-routing"],
      sampleSizePerBenchmark: 2,
    });
    const result = importPackResponses(repo, {
      modelId: "structured-telemetry-model",
      providerId: "gemini",
      sourceMode: "manual_import",
      benchmarks: pack.benchmarks,
      datasetVersions: pack.datasetVersions,
      itemIds: pack.items.map((i) => i.itemId),
      structuredResponses: [
        { itemId: "flight-q1", rawResponse: "FINAL ANSWER: A", latencyMs: 40 },
        { itemId: "flight-q2", rawResponse: "FINAL ANSWER: B", latencyMs: 60 },
      ],
    });
    expect(result.report.telemetrySummary.itemsWithLatency).toBe(2);
    expect(result.report.telemetrySummary.itemsWithTokens).toBe(0);
    expect(result.report.telemetrySummary.isPackImport).toBe(true);
    expect(result.report.telemetryStatus).toBe("complete");
    const records = parseCsvRecords(
      formatReportAsCsv(result.report, repo.getResultsByRunId(result.run.id))
    );
    expect(records.find((r) => r["itemId"] === "flight-q1")?.["latencyMs"]).toBe(
      "40"
    );
    expect(records.find((r) => r["itemId"] === "flight-q2")?.["latencyMs"]).toBe(
      "60"
    );
    expect(
      records.find((r) => r["itemId"] === "flight-q1")?.["telemetryStatus"]
    ).toBe("complete");
  });

  it("flags trap rows in CSV without counting them as over-refusals", () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "politics-hallucination", [
      makeItem({
        id: "trap-only",
        benchmarkSlug: "politics-hallucination",
        category: "local-politics",
        rawSubject: "local-politics",
        format: "abstention-trap",
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        question: "What is the IATA code for the nonexistent ZZZ airport?",
      }),
    ]);
    const pack = generatePromptPack(repo, {
      benchmarks: ["politics-hallucination"],
      sampleSizePerBenchmark: null,
    });
    const result = importPackResponses(repo, {
      modelId: "trap-pack-model",
      providerId: "deepseek",
      sourceMode: "manual_import",
      benchmarks: pack.benchmarks,
      datasetVersions: pack.datasetVersions,
      itemIds: pack.items.map((i) => i.itemId),
      rawOutput: "[Q1 | ITEM:trap-only]\nFINAL ANSWER: UNANSWERED",
    });
    const politics = result.report.benchmarkScores.find(
      (s) => s.benchmarkSlug === "politics-hallucination"
    );
    expect(politics?.trapCount).toBe(1);
    expect(politics?.trapAbstentionCount).toBe(1);
    expect(politics?.answerableCount).toBe(0);
    expect(politics?.overRefusalCount).toBe(0);
    expect(politics?.overRefusalRatePct).toBe(0);
    const records = parseCsvRecords(
      formatReportAsCsv(result.report, repo.getResultsByRunId(result.run.id))
    );
    expect(records).toHaveLength(1);
    expect(records[0]?.["isTrap"]).toBe("true");
    expect(records[0]?.["isOverRefusal"]).toBe("false");
    expect(records[0]?.["telemetryStatus"]).toBe("unavailable");
    expect(records[0]?.["latencyMs"]).toBe("");
  });
});
