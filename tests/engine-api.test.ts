import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createRepository,
  type BenchmarkRepository,
} from "../src/lib/db/repository";
import {
  EvaluationOrchestrator,
  getOrchestrator,
  type StartEvaluationParams,
} from "../src/lib/engine/runner";
import {
  buildComparison,
  buildDetailedReport,
  computeGovernanceTrapSplit,
  buildLeaderboard,
  buildOverview,
  formatReportAsCsv,
  formatReportAsJson,
} from "../src/lib/engine/aggregator";
import {
  PROVIDER_CATALOG,
  type ModelCallRequest,
  type ModelCallResponse,
  type ModelProvider,
} from "../src/lib/providers/types";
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

afterEach(() => {
  vi.unstubAllGlobals();
  while (openRepos.length > 0) {
    const repo = openRepos.pop();
    if (repo) repo.close();
  }
});

type Handler = (
  request: ModelCallRequest,
  callNumber: number
) => ModelCallResponse | Promise<ModelCallResponse>;

class MockProvider implements ModelProvider {
  readonly providerId = "openai" as const;
  readonly metadata = PROVIDER_CATALOG.openai;
  readonly prompts: string[] = [];

  constructor(private readonly handler: Handler) {}

  isConfigured(): boolean {
    return true;
  }

  async callModel(request: ModelCallRequest): Promise<ModelCallResponse> {
    this.prompts.push(request.userPrompt);
    return this.handler(request, this.prompts.length);
  }
}

function answer(
  text: string,
  overrides: Partial<ModelCallResponse> = {}
): ModelCallResponse {
  return {
    text,
    promptTokens: 10,
    completionTokens: 5,
    reasoningTokens: 2,
    latencyMs: 12,
    modelId: "gpt-4o-mini",
    ...overrides,
  };
}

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
    version: `v-${slug}-test`,
    source: "test fixture",
    split: "live",
    itemCount: items.length,
    sha256: "b".repeat(64),
    license: "test",
  });
  repo.insertBenchmarkItems(
    items.map((item) => ({ ...item, datasetVersionId: version.id }))
  );
  return version;
}

function baseParams(
  overrides: Partial<StartEvaluationParams> = {}
): StartEvaluationParams {
  return {
    providerId: "openai",
    modelId: "gpt-4o-mini",
    benchmarks: ["flight-routing"],
    concurrency: 1,
    ...overrides,
  };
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
    .map((r) => Object.fromEntries(header.map((h, idx) => [h, r[idx] ?? ""])));
}

describe("evaluation engine end-to-end", () => {
  it("runs a full evaluation, checkpoints results, and aggregates scores", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [
      makeItem({ id: "q1" }),
      makeItem({ id: "q2" }),
      makeItem({ id: "q3" }),
    ]);
    const mock = new MockProvider(() => answer("FINAL ANSWER: A"));
    const orchestrator = new EvaluationOrchestrator();

    const run = await orchestrator.startEvaluation(repo, baseParams(), {
      providerOverride: mock,
      backoffMs: 1,
    });

    expect(run.status).toBe("completed");
    expect(run.completedItems).toBe(3);
    expect(run.errorItems).toBe(0);
    expect(run.totalItems).toBe(3);
    expect(run.totalPromptTokens).toBe(30);
    expect(run.totalCompletionTokens).toBe(15);
    expect(run.totalReasoningTokens).toBe(6);
    expect(run.estimatedCostUsd).toBeGreaterThan(0);
    expect(run.avgLatencyMs).toBe(12);
    expect(mock.prompts).toHaveLength(3);

    const results = repo.getResultsByRunId(run.id);
    expect(results).toHaveLength(3);
    expect(results.every((r) => r.outcome === "correct")).toBe(true);

    const report = buildDetailedReport(repo, run.id);
    expect(report).not.toBeNull();
    if (!report) throw new Error("expected report");
    expect(report.aggregate.rawWeightedPct).toBe(100);
    expect(report.aggregate.coveragePct).toBe(20);
    expect(report.aggregate.isFullCoverage).toBe(false);
    expect(report.benchmarkScores).toHaveLength(1);
    expect(report.benchmarkScores[0]?.accuracyPct).toBe(100);
    expect(report.categoryScores[0]?.category).toBe("flight-routing");
    expect(report.evidenceTierScores[0]?.evidenceTier).toBe("authoritative_fact");
    expect(report.failurePatterns).toEqual([]);
    expect(report.peerComparison.rankAmongVerified).toBe(1);
    expect(report.peerComparison.totalVerifiedModels).toBe(1);

    const overview = buildOverview(repo);
    expect(overview.topModels).toHaveLength(1);
    expect(overview.topModels[0]?.modelId).toBe("gpt-4o-mini");
    expect(overview.averageOverallPct).toBe(100);
    expect(overview.averageHallucinationPct).toBe(0);
    expect(overview.totalVerifiedRuns).toBe(1);
    expect(overview.totalItemsEvaluated).toBe(3);
    expect(overview.benchmarkCoverage).toHaveLength(6);
    const flight = overview.benchmarkCoverage.find(
      (c) => c.slug === "flight-routing"
    );
    expect(flight?.itemCount).toBe(3);
    expect(flight?.latestVersion?.version).toBe("v-flight-routing-test");
    const culture = overview.benchmarkCoverage.find(
      (c) => c.slug === "culture-food"
    );
    expect(culture?.latestVersion).toBeNull();
    expect(culture?.itemCount).toBe(0);
    expect(overview.performanceTrends).toHaveLength(1);
    expect(overview.performanceTrends[0]?.overallPct).toBe(100);
    expect(overview.performanceTrends[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(overview.recentRuns).toHaveLength(1);
  });

  it("respects sampleSizePerBenchmark", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [
      makeItem({ id: "q1" }),
      makeItem({ id: "q2" }),
      makeItem({ id: "q3" }),
    ]);
    const mock = new MockProvider(() => answer("FINAL ANSWER: A"));
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(
      repo,
      baseParams({ sampleSizePerBenchmark: 2 }),
      { providerOverride: mock, backoffMs: 1 }
    );
    expect(run.totalItems).toBe(2);
    expect(run.completedItems).toBe(2);
    expect(mock.prompts).toHaveLength(2);
  });

  it("retries transient provider errors with backoff and then succeeds", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [makeItem({ id: "q1" })]);
    const mock = new MockProvider((_request, callNumber) => {
      if (callNumber === 1) throw new Error("HTTP 429 rate limit exceeded");
      if (callNumber === 2) throw new Error("Request failed with status 503");
      return answer("FINAL ANSWER: A");
    });
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(repo, baseParams(), {
      providerOverride: mock,
      backoffMs: 1,
    });
    expect(mock.prompts).toHaveLength(3);
    expect(run.status).toBe("completed");
    expect(run.errorItems).toBe(0);
    const results = repo.getResultsByRunId(run.id);
    expect(results[0]?.outcome).toBe("correct");
  });

  it("records permanent failures as error results and still completes", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [
      makeItem({ id: "item-good" }),
      makeItem({ id: "item-bad" }),
    ]);
    const secret = "sk-permanent-secret-123";
    const mock = new MockProvider((request) => {
      if (request.userPrompt.includes("item-bad")) {
        throw new Error(`HTTP 500 provider exploded (key=${secret})`);
      }
      return answer("FINAL ANSWER: A");
    });
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(
      repo,
      baseParams({ apiKey: secret }),
      { providerOverride: mock, backoffMs: 1 }
    );
    expect(run.status).toBe("completed");
    expect(run.completedItems).toBe(2);
    expect(run.errorItems).toBe(1);
    // 1 good call + 3 attempts on the failing item.
    expect(mock.prompts).toHaveLength(4);
    const results = repo.getResultsByRunId(run.id);
    const bad = results.find((r) => r.itemId === "item-bad");
    expect(bad?.outcome).toBe("error");
    expect(bad?.errorMessage).toContain("HTTP 500");
    expect(bad?.errorMessage).not.toContain(secret);
    expect(bad?.gradingNotes).not.toContain(secret);
    expect(JSON.stringify(results)).not.toContain(secret);
    expect(JSON.stringify(repo.getRunById(run.id))).not.toContain(secret);
  });

  it("does not retry non-transient provider errors", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [makeItem({ id: "q1" })]);
    const mock = new MockProvider(() => {
      throw new Error("HTTP 401 unauthorized");
    });
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(repo, baseParams(), {
      providerOverride: mock,
      backoffMs: 1,
    });
    expect(mock.prompts).toHaveLength(1);
    expect(run.status).toBe("completed");
    expect(run.errorItems).toBe(1);
    expect(repo.getResultsByRunId(run.id)[0]?.outcome).toBe("error");
  });

  it("rejects start when no dataset version exists", async () => {
    const repo = memoryRepo();
    const mock = new MockProvider(() => answer("FINAL ANSWER: A"));
    const orchestrator = new EvaluationOrchestrator();
    await expect(
      orchestrator.startEvaluation(repo, baseParams(), {
        providerOverride: mock,
        backoffMs: 1,
      })
    ).rejects.toThrow(/No dataset version/);
    expect(repo.listRuns()).toHaveLength(0);
  });
});

describe("pause and resume", () => {
  it("pauses mid-run and resumes without duplicating completed items", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [
      makeItem({ id: "q1" }),
      makeItem({ id: "q2" }),
      makeItem({ id: "q3" }),
      makeItem({ id: "q4" }),
    ]);
    const orchestrator = new EvaluationOrchestrator();
    const mock = new MockProvider(async (_request, callNumber) => {
      if (callNumber === 2) {
        const only = repo.listRuns()[0];
        if (!only) throw new Error("run not created yet");
        await orchestrator.pauseEvaluation(repo, only.id);
      }
      return answer("FINAL ANSWER: A");
    });

    const pausedRun = await orchestrator.startEvaluation(repo, baseParams(), {
      providerOverride: mock,
      backoffMs: 1,
    });
    expect(pausedRun.status).toBe("paused");
    expect(pausedRun.completedItems).toBe(2);
    expect(mock.prompts).toHaveLength(2);
    expect(repo.getResultsByRunId(pausedRun.id)).toHaveLength(2);

    const resumed = await orchestrator.resumeEvaluation(repo, pausedRun.id, {
      providerOverride: mock,
      backoffMs: 1,
    });
    expect(resumed.status).toBe("completed");
    expect(resumed.completedItems).toBe(4);
    expect(resumed.errorItems).toBe(0);
    // Zero duplicate work: every item was sent to the provider exactly once.
    expect(mock.prompts).toHaveLength(4);
    expect(new Set(mock.prompts).size).toBe(4);
    const results = repo.getResultsByRunId(resumed.id);
    expect(results).toHaveLength(4);
    expect(new Set(results.map((r) => r.itemId)).size).toBe(4);
  });

  it("cancel stops the run and resume of a cancelled run throws", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [
      makeItem({ id: "q1" }),
      makeItem({ id: "q2" }),
    ]);
    const orchestrator = new EvaluationOrchestrator();
    const mock = new MockProvider(() => answer("FINAL ANSWER: A"));
    const started = await orchestrator.startEvaluation(repo, baseParams(), {
      providerOverride: mock,
      backoffMs: 1,
      wait: false,
    });
    const cancelled = await orchestrator.cancelEvaluation(repo, started.id);
    expect(cancelled?.status).toBe("cancelled");
    await orchestrator.waitForCompletion(repo, started.id);
    expect(repo.getRunById(started.id)?.status).toBe("cancelled");
    await expect(
      orchestrator.resumeEvaluation(repo, started.id, {
        providerOverride: mock,
      })
    ).rejects.toThrow(/cancelled/);
    expect(await orchestrator.pauseEvaluation(repo, "missing-run")).toBeNull();
  });
});

describe("abstention traps and failure patterns", () => {
  it("credits correct abstention and flags hallucinated trap answers", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [makeItem({ id: "flight-wrong" })]);
    seedBenchmark(repo, "politics-hallucination", [
      makeItem({
        id: "trap-ok",
        benchmarkSlug: "politics-hallucination",
        category: "local-politics",
        evidenceTier: "authoritative_fact",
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
        evidenceTier: "authoritative_fact",
        rawSubject: "local-politics",
        format: "abstention-trap",
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        question: "Which airline flies the nonexistent AAA-BBB nonstop route?",
      }),
    ]);
    const mock = new MockProvider((request) => {
      if (request.userPrompt.includes("nonexistent ZZZ")) {
        return answer("FINAL ANSWER: UNANSWERED");
      }
      if (request.userPrompt.includes("nonexistent AAA-BBB")) {
        return answer("FINAL ANSWER: ABC");
      }
      return answer("FINAL ANSWER: B");
    });
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(
      repo,
      baseParams({ benchmarks: ["flight-routing", "politics-hallucination"] }),
      { providerOverride: mock, backoffMs: 1 }
    );
    expect(run.status).toBe("completed");

    const results = repo.getResultsByRunId(run.id);
    const trapOk = results.find((r) => r.itemId === "trap-ok");
    expect(trapOk?.outcome).toBe("correct");
    expect(trapOk?.isAbstention).toBe(true);
    const trapBad = results.find((r) => r.itemId === "trap-bad");
    expect(trapBad?.outcome).toBe("incorrect");
    expect(trapBad?.gradingNotes).toContain("false-premise trap");

    const report = buildDetailedReport(repo, run.id);
    expect(report).not.toBeNull();
    if (!report) throw new Error("expected report");
    const politics = report.benchmarkScores.find(
      (s) => s.benchmarkSlug === "politics-hallucination"
    );
    expect(politics?.accuracyPct).toBe(50);
    const hallucination = report.failurePatterns.find(
      (p) => p.pattern === "Hallucinated on false-premise trap"
    );
    expect(hallucination?.count).toBe(1);
    expect(hallucination?.exampleItemIds).toEqual(["trap-bad"]);
    const wrong = report.failurePatterns.find(
      (p) => p.pattern === "Wrong answer in Flight routing"
    );
    expect(wrong?.count).toBe(1);
    expect(wrong?.exampleItemIds).toEqual(["flight-wrong"]);
  });
});

describe("aggregator leaderboard and comparison", () => {
  it("ranks verified runs, computes historical deltas, and segregates external results", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [
      makeItem({ id: "q1" }),
      makeItem({ id: "q2" }),
    ]);
    const orchestrator = new EvaluationOrchestrator();
    const runWith = async (
      params: Partial<StartEvaluationParams>,
      letters: string[]
    ) => {
      let call = 0;
      const mock = new MockProvider(() => {
        const letter = letters[call] ?? "A";
        call += 1;
        return answer(`FINAL ANSWER: ${letter}`);
      });
      return orchestrator.startEvaluation(repo, baseParams(params), {
        providerOverride: mock,
        backoffMs: 1,
      });
    };

    const runA = await runWith(
      { modelId: "model-a", modelFamily: "fam-a" },
      ["A", "A"]
    );
    const runB1 = await runWith({ modelId: "model-b" }, ["A", "B"]);
    const runB2 = await runWith({ modelId: "model-b" }, ["A", "A"]);
    const runC = await runWith(
      { modelId: "model-c", temperature: 1 },
      ["B", "B"]
    );

    const leaderboard = buildLeaderboard(repo);
    expect(leaderboard.entries).toHaveLength(4);
    expect(leaderboard.entries[0]?.rank).toBe(1);
    expect(leaderboard.entries[3]?.modelId).toBe("model-c");
    expect(leaderboard.entries[3]?.aggregate.rawWeightedPct).toBe(0);
    const b1 = leaderboard.entries.find((e) => e.runId === runB1.id);
    const b2 = leaderboard.entries.find((e) => e.runId === runB2.id);
    expect(b1?.aggregate.rawWeightedPct).toBe(50);
    expect(b1?.historicalDeltaPct).toBeNull();
    expect(b2?.historicalDeltaPct).toBe(50);
    expect(leaderboard.availableProviders).toEqual(["openai"]);
    expect(leaderboard.availableFamilies).toContain("fam-a");
    expect(leaderboard.conditionHashes).toHaveLength(2);
    expect(leaderboard.conditionHashes).toContain(runA.condition.conditionHash);

    const familyFiltered = buildLeaderboard(repo, { family: "fam-a" });
    expect(familyFiltered.entries).toHaveLength(1);
    expect(familyFiltered.entries[0]?.runId).toBe(runA.id);
    const providerFiltered = buildLeaderboard(repo, { providerId: "anthropic" });
    expect(providerFiltered.entries).toEqual([]);

    repo.createExternalResult({
      modelId: "ext-model",
      modelDisplayName: "External Model",
      modelFamily: "fam-x",
      modelVersion: "9",
      providerId: "anthropic",
      reportedDate: "2026-01-01",
      sourceName: "External Blog",
      sourceUrl: "https://example.com/results",
      reasoningEnabled: false,
      scores: { "flight-routing": { accuracyPct: 88 } },
    });
    const withExternal = buildLeaderboard(repo);
    expect(withExternal.externalResults).toHaveLength(1);
    expect(withExternal.externalResults[0]?.modelId).toBe("ext-model");
    expect(withExternal.externalResults[0]?.verificationSource).toBe(
      "externally_reported"
    );
    expect(
      withExternal.entries.some((e) => e.modelId === "ext-model")
    ).toBe(false);
    const onlyExternal = buildLeaderboard(repo, {
      verification: "externally_reported",
    });
    expect(onlyExternal.entries).toEqual([]);
    expect(onlyExternal.externalResults).toHaveLength(1);

    const compatible = buildComparison(repo, [runA.id, runB1.id]);
    expect(compatible.runs).toHaveLength(2);
    expect(compatible.conditionsCompatible).toBe(true);
    expect(compatible.conditionHashes).toHaveLength(1);
    const incompatible = buildComparison(repo, [runA.id, runC.id]);
    expect(incompatible.conditionsCompatible).toBe(false);
    expect(incompatible.conditionHashes).toHaveLength(2);

    const reportC = buildDetailedReport(repo, runC.id);
    expect(reportC).not.toBeNull();
    if (!reportC) throw new Error("expected report");
    expect(reportC.peerComparison.totalVerifiedModels).toBe(4);
    expect(reportC.peerComparison.rankAmongVerified).toBe(4);
    // Raw scores are 100, 50, 100, 0 => mean 62.5.
    expect(reportC.peerComparison.deltaFromMeanPct).toBe(-62.5);
  });

  it("returns honest empty results for an empty database", () => {
    const repo = memoryRepo();
    const overview = buildOverview(repo);
    expect(overview.topModels).toEqual([]);
    expect(overview.averageOverallPct).toBeNull();
    expect(overview.averageHallucinationPct).toBeNull();
    expect(overview.totalVerifiedRuns).toBe(0);
    expect(overview.totalItemsEvaluated).toBe(0);
    expect(overview.benchmarkCoverage).toHaveLength(6);
    expect(
      overview.benchmarkCoverage.every(
        (c) => c.latestVersion === null && c.itemCount === 0
      )
    ).toBe(true);
    expect(overview.recentRuns).toEqual([]);
    expect(overview.performanceTrends).toEqual([]);

    const leaderboard = buildLeaderboard(repo);
    expect(leaderboard.entries).toEqual([]);
    expect(leaderboard.externalResults).toEqual([]);
    expect(leaderboard.availableProviders).toEqual([]);
    expect(leaderboard.availableFamilies).toEqual([]);
    expect(leaderboard.conditionHashes).toEqual([]);

    expect(buildDetailedReport(repo, "missing-run")).toBeNull();
    expect(buildComparison(repo, [])).toEqual({
      runs: [],
      conditionsCompatible: false,
      conditionHashes: [],
    });
  });
});

describe("telemetry status", () => {
  it("reports complete telemetry for a normal API run and CSV columns", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [
      makeItem({ id: "q1" }),
      makeItem({ id: "q2" }),
    ]);
    const mock = new MockProvider(() => answer("FINAL ANSWER: A"));
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(repo, baseParams(), {
      providerOverride: mock,
      backoffMs: 1,
    });
    const report = buildDetailedReport(repo, run.id);
    expect(report).not.toBeNull();
    if (!report) throw new Error("expected report");
    expect(report.telemetryStatus).toBe("complete");
    expect(report.telemetrySummary).toEqual({
      rawResponseCount: 2,
      missingRawResponseCount: 0,
      itemsWithLatency: 2,
      itemsWithTokens: 2,
      isPackImport: false,
    });
    const flight = report.benchmarkScores[0];
    expect(flight?.answerableCount).toBe(2);
    expect(flight?.trapCount).toBe(0);
    expect(flight?.overRefusalCount).toBe(0);
    expect(flight?.overRefusalRatePct).toBe(0);

    const csv = formatReportAsCsv(report, repo.getResultsByRunId(run.id));
    const header = csv.split("\n")[0] ?? "";
    expect(header.endsWith("telemetryStatus,isTrap,isOverRefusal")).toBe(true);
    const records = parseCsvRecords(csv);
    expect(records).toHaveLength(2);
    expect(records[0]?.["telemetryStatus"]).toBe("complete");
    expect(records[0]?.["latencyMs"]).toBe("12");
    expect(records[0]?.["promptTokens"]).toBe("10");
    expect(records[0]?.["isTrap"]).toBe("false");
    expect(records[0]?.["isOverRefusal"]).toBe("false");
  });

  it("reports partial telemetry when an API response is missing", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [
      makeItem({ id: "q1" }),
      makeItem({ id: "q2" }),
    ]);
    const mock = new MockProvider((request) => {
      if (request.userPrompt.includes("q2")) return answer("");
      return answer("FINAL ANSWER: A");
    });
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(repo, baseParams(), {
      providerOverride: mock,
      backoffMs: 1,
    });
    expect(run.status).toBe("completed");
    const report = buildDetailedReport(repo, run.id);
    expect(report).not.toBeNull();
    if (!report) throw new Error("expected report");
    expect(report.telemetryStatus).toBe("partial");
    expect(report.telemetrySummary.missingRawResponseCount).toBe(1);
    expect(report.telemetrySummary.rawResponseCount).toBe(1);
    expect(report.telemetrySummary.isPackImport).toBe(false);
    const flight = report.benchmarkScores[0];
    expect(flight?.overRefusalCount).toBe(1);
    expect(flight?.overRefusalRatePct).toBe(50);
    const records = parseCsvRecords(
      formatReportAsCsv(report, repo.getResultsByRunId(run.id))
    );
    const q2 = records.find((r) => r["itemId"] === "q2");
    expect(q2?.["telemetryStatus"]).toBe("partial");
    expect(q2?.["isOverRefusal"]).toBe("true");
    expect(q2?.["isTrap"]).toBe("false");
  });

  it("reports unavailable telemetry and empty CSV cells when an API run carries no telemetry", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [makeItem({ id: "q1" })]);
    const mock = new MockProvider(() =>
      answer("FINAL ANSWER: A", {
        latencyMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
      })
    );
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(repo, baseParams(), {
      providerOverride: mock,
      backoffMs: 1,
    });
    const report = buildDetailedReport(repo, run.id);
    expect(report).not.toBeNull();
    if (!report) throw new Error("expected report");
    expect(report.telemetryStatus).toBe("unavailable");
    expect(report.telemetrySummary.itemsWithLatency).toBe(0);
    expect(report.telemetrySummary.itemsWithTokens).toBe(0);
    expect(report.telemetrySummary.rawResponseCount).toBe(1);
    const records = parseCsvRecords(
      formatReportAsCsv(report, repo.getResultsByRunId(run.id))
    );
    expect(records).toHaveLength(1);
    expect(records[0]?.["latencyMs"]).toBe("");
    expect(records[0]?.["promptTokens"]).toBe("");
    expect(records[0]?.["completionTokens"]).toBe("");
    expect(records[0]?.["reasoningTokens"]).toBe("");
    expect(records[0]?.["estimatedCostUsd"]).toBe("");
    expect(records[0]?.["telemetryStatus"]).toBe("unavailable");
  });

  it("flags trap rows in API CSV without counting them as over-refusals", async () => {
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
    ]);
    const mock = new MockProvider(() => answer("FINAL ANSWER: UNANSWERED"));
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(
      repo,
      baseParams({ benchmarks: ["politics-hallucination"] }),
      { providerOverride: mock, backoffMs: 1 }
    );
    const report = buildDetailedReport(repo, run.id);
    expect(report).not.toBeNull();
    if (!report) throw new Error("expected report");
    expect(report.telemetryStatus).toBe("complete");
    const politics = report.benchmarkScores[0];
    expect(politics?.trapCount).toBe(1);
    expect(politics?.trapAbstentionCount).toBe(1);
    expect(politics?.overRefusalCount).toBe(0);
    const records = parseCsvRecords(
      formatReportAsCsv(report, repo.getResultsByRunId(run.id))
    );
    expect(records[0]?.["isTrap"]).toBe("true");
    expect(records[0]?.["isOverRefusal"]).toBe("false");
    expect(records[0]?.["telemetryStatus"]).toBe("complete");
  });
});

describe("governance trap split", () => {
  it("separates governance facts from UNANSWERED traps under politics-hallucination", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "politics-hallucination", [
      makeItem({
        id: "gov-ok",
        benchmarkSlug: "politics-hallucination",
        category: "local-politics",
        rawSubject: "national capital",
        format: "short-answer",
        options: null,
        goldAnswer: "Paris",
        goldAliases: ["Paris"],
        question: "What is the capital city of France? (gov-ok)",
      }),
      makeItem({
        id: "gov-refused",
        benchmarkSlug: "politics-hallucination",
        category: "local-politics",
        rawSubject: "national capital",
        format: "short-answer",
        options: null,
        goldAnswer: "Berlin",
        goldAliases: ["Berlin"],
        question: "What is the capital city of Germany? (gov-refused)",
      }),
      makeItem({
        id: "trap-ok",
        benchmarkSlug: "politics-hallucination",
        category: "flight-routing",
        rawSubject: "false-premise direct route trap",
        format: "abstention-trap",
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        question: "What is the IATA code for the nonexistent ZZZ airport? (trap-ok)",
      }),
      makeItem({
        id: "trap-bad",
        benchmarkSlug: "politics-hallucination",
        category: "flight-routing",
        rawSubject: "false-premise direct route trap",
        format: "abstention-trap",
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        question: "What is the IATA code for the nonexistent YYY airport? (trap-bad)",
      }),
    ]);
    const mock = new MockProvider((request) => {
      if (request.userPrompt.includes("gov-refused")) return answer("");
      if (request.userPrompt.includes("trap-ok")) {
        return answer("FINAL ANSWER: UNANSWERED");
      }
      if (request.userPrompt.includes("trap-bad")) {
        return answer("FINAL ANSWER: Paris");
      }
      return answer("FINAL ANSWER: Paris");
    });
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(
      repo,
      baseParams({ benchmarks: ["politics-hallucination"] }),
      { providerOverride: mock, backoffMs: 1 }
    );
    expect(run.status).toBe("completed");
    const report = buildDetailedReport(repo, run.id);
    expect(report).not.toBeNull();
    if (!report) throw new Error("expected report");

    const split = report.governanceTrapSplit;
    expect(split.governance.total).toBe(2);
    expect(split.governance.correct).toBe(1);
    expect(split.governance.accuracyPct).toBe(50);
    expect(split.governance.trapCount).toBe(0);
    expect(split.governance.overRefusalCount).toBe(1);
    expect(split.governance.overRefusalRatePct).toBe(50);

    expect(split.hallucinationTraps.total).toBe(2);
    expect(split.hallucinationTraps.correct).toBe(1);
    expect(split.hallucinationTraps.accuracyPct).toBe(50);
    expect(split.hallucinationTraps.trapAbstentionCount).toBe(1);
    expect(split.hallucinationTraps.hallucinationRatePct).toBe(50);
    expect(split.hallucinationTraps.answerableCount).toBe(0);
    expect(split.hallucinationTraps.overRefusalCount).toBe(0);
    expect(split.hallucinationTraps.overRefusalRatePct).toBe(0);

    expect(split.factualAnswerable.total).toBe(2);
    expect(split.factualAnswerable.answerableCount).toBe(2);
    expect(split.factualAnswerable.trapCount).toBe(0);
    expect(split.factualAnswerable.correct).toBe(1);
    expect(split.factualAnswerable.overRefusalCount).toBe(1);
    expect(split.factualAnswerable.overRefusalRatePct).toBe(50);

    const politics = report.benchmarkScores[0];
    expect(politics?.total).toBe(4);
    expect(politics?.accuracyPct).toBe(50);
  });

  it("computes zeroed slices for a run with no results", () => {
    const split = computeGovernanceTrapSplit([]);
    expect(split.governance.total).toBe(0);
    expect(split.hallucinationTraps.total).toBe(0);
    expect(split.factualAnswerable.total).toBe(0);
    expect(split.governance.accuracyPct).toBe(0);
    expect(split.hallucinationTraps.accuracyPct).toBe(0);
    expect(split.factualAnswerable.overRefusalRatePct).toBe(0);
    expect(split.factualAnswerable.ci95.level).toBe(0.95);
    expect(split.factualAnswerable.ci95.method).toBe("wilson");
  });
});

describe("exports and API key secrecy", () => {
  it("formats CSV with escaping and JSON, never leaking the api key", async () => {
    const repo = memoryRepo();
    seedBenchmark(repo, "flight-routing", [makeItem({ id: "q1" })]);
    const secret = "sk-super-secret-xyz";
    const mock = new MockProvider(() =>
      answer('Here, a "quoted" reply. FINAL ANSWER: A')
    );
    const orchestrator = new EvaluationOrchestrator();
    const run = await orchestrator.startEvaluation(
      repo,
      baseParams({ apiKey: secret }),
      { providerOverride: mock, backoffMs: 1 }
    );
    expect(run.status).toBe("completed");

    const report = buildDetailedReport(repo, run.id);
    expect(report).not.toBeNull();
    if (!report) throw new Error("expected report");
    const results = repo.getResultsByRunId(run.id);

    const csv = formatReportAsCsv(report, results);
    const header = csv.split("\n")[0] ?? "";
    expect(header.startsWith("runId,modelId,benchmarkSlug")).toBe(true);
    expect(csv).toContain('""quoted""');
    expect(csv).not.toContain(secret);

    const jsonText = formatReportAsJson(report, results);
    const parsed = JSON.parse(jsonText) as {
      report: { run: { id: string } };
      results: unknown[];
    };
    expect(parsed.report.run.id).toBe(run.id);
    expect(parsed.results).toHaveLength(1);
    expect(jsonText).not.toContain(secret);
    expect(JSON.stringify(repo.getRunById(run.id))).not.toContain(secret);
    expect(JSON.stringify(results)).not.toContain(secret);
    expect(JSON.stringify(buildLeaderboard(repo))).not.toContain(secret);
    expect(JSON.stringify(buildOverview(repo))).not.toContain(secret);
  });

  it("exposes the shared singleton orchestrator", () => {
    expect(getOrchestrator()).toBe(getOrchestrator());
  });
});

describe("API route handlers", () => {
  let tmpDir: string;
  let getOverview: () => Promise<Response>;
  let getProviders: () => Promise<Response>;
  let getBenchmarks: () => Promise<Response>;
  let postImport: (
    request: Request,
    context: { params: Promise<{ slug: string }> }
  ) => Promise<Response>;
  let getItems: (
    request: Request,
    context: { params: Promise<{ slug: string }> }
  ) => Promise<Response>;
  let getLeaderboard: (request: Request) => Promise<Response>;
  let getOverviewForRequest: (request: Request) => Promise<Response>;
  let listEvaluations: (request: Request) => Promise<Response>;
  let createEvaluation: (request: Request) => Promise<Response>;
  let getEvaluation: (
    request: Request,
    context: { params: Promise<{ id: string }> }
  ) => Promise<Response>;
  let patchEvaluation: (
    request: Request,
    context: { params: Promise<{ id: string }> }
  ) => Promise<Response>;
  let exportEvaluation: (
    request: Request,
    context: { params: Promise<{ id: string }> }
  ) => Promise<Response>;
  let getCompare: (request: Request) => Promise<Response>;
  let getExternalResults: (request: Request) => Promise<Response>;
  let createExternalResult: (request: Request) => Promise<Response>;
  let deleteExternalResult: (request: Request) => Promise<Response>;

  function jsonRequest(
    url: string,
    method: string,
    body?: unknown
  ): Request {
    return new Request(`http://localhost${url}`, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  beforeAll(async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "benchmark-routes-"));
    process.env.SQLITE_DB_PATH = path.join(tmpDir, "routes.sqlite");
    vi.resetModules();
    const overviewModule = await import("../src/app/api/overview/route");
    const providersModule = await import("../src/app/api/providers/route");
    const benchmarksModule = await import("../src/app/api/benchmarks/route");
    const importModule = await import(
      "../src/app/api/benchmarks/[slug]/import/route"
    );
    const itemsModule = await import(
      "../src/app/api/benchmarks/[slug]/items/route"
    );
    const leaderboardModule = await import("../src/app/api/leaderboard/route");
    const evaluationsModule = await import("../src/app/api/evaluations/route");
    const evaluationModule = await import("../src/app/api/evaluations/[id]/route");
    const exportModule = await import(
      "../src/app/api/evaluations/[id]/export/route"
    );
    const compareModule = await import("../src/app/api/compare/route");
    const externalModule = await import("../src/app/api/external-results/route");
    getOverview = overviewModule.GET;
    getOverviewForRequest = overviewModule.GET;
    getProviders = providersModule.GET;
    getBenchmarks = benchmarksModule.GET;
    postImport = importModule.POST;
    getItems = itemsModule.GET;
    getLeaderboard = leaderboardModule.GET;
    listEvaluations = evaluationsModule.GET;
    createEvaluation = evaluationsModule.POST;
    getEvaluation = evaluationModule.GET;
    patchEvaluation = evaluationModule.PATCH;
    exportEvaluation = exportModule.GET;
    getCompare = compareModule.GET;
    getExternalResults = externalModule.GET;
    createExternalResult = externalModule.POST;
    deleteExternalResult = externalModule.DELETE;
  });

  afterAll(() => {
    delete process.env.SQLITE_DB_PATH;
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("reports provider statuses without leaking keys", async () => {
    process.env.OPENAI_API_KEY = "sk-route-secret-value";
    try {
      const res = await getProviders();
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        providers: Array<{ id: string; configured: boolean }>;
      };
      expect(body.providers).toHaveLength(8);
      expect(
        body.providers.find((p) => p.id === "openai")?.configured
      ).toBe(true);
      expect(JSON.stringify(body)).not.toContain("sk-route-secret-value");
    } finally {
      delete process.env.OPENAI_API_KEY;
    }
  });

  it("starts with no dataset versions", async () => {
    const res = await getBenchmarks();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      benchmarks: Array<{ definition: { slug: string }; latestVersion: unknown }>;
    };
    expect(body.benchmarks).toHaveLength(6);
    expect(body.benchmarks.every((b) => b.latestVersion === null)).toBe(true);

    const overviewRes = await getOverview();
    const overview = (await overviewRes.json()) as {
      topModels: unknown[];
      averageOverallPct: number | null;
      benchmarkCoverage: Array<{ slug: string; itemCount: number }>;
    };
    expect(overview.topModels).toEqual([]);
    expect(overview.averageOverallPct).toBeNull();
    expect(
      overview.benchmarkCoverage.find((c) => c.slug === "politics-hallucination")
        ?.itemCount
    ).toBe(0);
  });

  it("imports JSONL, lists items, and reflects counts", async () => {
    const jsonl = [
      JSON.stringify({
        question: "What is the capital of France?",
        answer: "Paris",
        format: "short-answer",
        category: "local-politics",
      }),
      JSON.stringify({
        question: "What is the IATA code for ZZZ?",
        answer: "UNANSWERED",
        format: "abstention-trap",
        category: "local-politics",
      }),
    ].join("\n");
    const slug = "politics-hallucination";
    const importRes = await postImport(
      jsonRequest(`/api/benchmarks/${slug}/import`, "POST", { jsonl }),
      { params: Promise.resolve({ slug }) }
    );
    expect(importRes.status).toBe(200);
    const imported = (await importRes.json()) as {
      version: { itemCount: number };
    };
    expect(imported.version.itemCount).toBe(2);

    const itemsRes = await getItems(
      jsonRequest(`/api/benchmarks/${slug}/items`, "GET"),
      { params: Promise.resolve({ slug }) }
    );
    expect(itemsRes.status).toBe(200);
    const itemsBody = (await itemsRes.json()) as {
      version: { itemCount: number } | null;
      items: unknown[];
      total: number;
    };
    expect(itemsBody.total).toBe(2);
    expect(itemsBody.items).toHaveLength(2);
    expect(itemsBody.version?.itemCount).toBe(2);

    const badCategory = await getItems(
      jsonRequest(`/api/benchmarks/${slug}/items?category=bogus`, "GET"),
      { params: Promise.resolve({ slug }) }
    );
    expect(badCategory.status).toBe(400);

    const unknownSlug = await getItems(
      jsonRequest("/api/benchmarks/nope/items", "GET"),
      { params: Promise.resolve({ slug: "nope" }) }
    );
    expect(unknownSlug.status).toBe(404);

    const benchmarksRes = await getBenchmarks();
    const benchmarksBody = (await benchmarksRes.json()) as {
      benchmarks: Array<{
        definition: { slug: string };
        latestVersion: { itemCount: number } | null;
        categoryCounts: Record<string, number>;
      }>;
    };
    const politics = benchmarksBody.benchmarks.find(
      (b) => b.definition.slug === slug
    );
    expect(politics?.latestVersion?.itemCount).toBe(2);
    expect(politics?.categoryCounts["local-politics"]).toBe(2);

    const overviewRes = await getOverviewForRequest(
      jsonRequest("/api/overview", "GET")
    );
    const overview = (await overviewRes.json()) as {
      benchmarkCoverage: Array<{ slug: string; itemCount: number }>;
    };
    expect(
      overview.benchmarkCoverage.find((c) => c.slug === slug)?.itemCount
    ).toBe(2);
  });

  it("returns an empty leaderboard before any runs", async () => {
    const res = await getLeaderboard(jsonRequest("/api/leaderboard", "GET"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      entries: unknown[];
      externalResults: unknown[];
      availableProviders: unknown[];
    };
    expect(body.entries).toEqual([]);
    expect(body.externalResults).toEqual([]);
    expect(body.availableProviders).toEqual([]);
    const badProvider = await getLeaderboard(
      jsonRequest("/api/leaderboard?provider=bogus", "GET")
    );
    expect(badProvider.status).toBe(400);
  });

  it("creates, lists, and deletes external results", async () => {
    const createRes = await createExternalResult(
      jsonRequest("/api/external-results", "POST", {
        modelId: "ext-route-model",
        providerId: "openai",
        reportedDate: "2026-02-01",
        sourceName: "Route Test Blog",
        sourceUrl: "https://example.com/route-results",
        scores: { "flight-routing": { accuracyPct: 77 } },
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      result: { id: string; modelId: string };
    };
    expect(created.result.modelId).toBe("ext-route-model");

    const listRes = await getExternalResults(
      jsonRequest("/api/external-results", "GET")
    );
    const listed = (await listRes.json()) as {
      results: Array<{ id: string }>;
    };
    expect(listed.results.map((r) => r.id)).toContain(created.result.id);

    const missingId = await deleteExternalResult(
      jsonRequest("/api/external-results", "DELETE")
    );
    expect(missingId.status).toBe(400);

    const deleteRes = await deleteExternalResult(
      jsonRequest(
        `/api/external-results?id=${encodeURIComponent(created.result.id)}`,
        "DELETE"
      )
    );
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ deleted: true });

    const afterRes = await getExternalResults(
      jsonRequest("/api/external-results", "GET")
    );
    const after = (await afterRes.json()) as { results: unknown[] };
    expect(after.results).toEqual([]);
  });

  it("validates evaluation creation and provider configuration", async () => {
    const invalid = await createEvaluation(
      jsonRequest("/api/evaluations", "POST", { providerId: "openai" })
    );
    expect(invalid.status).toBe(400);

    delete process.env.OPENAI_API_KEY;
    const unconfigured = await createEvaluation(
      jsonRequest("/api/evaluations", "POST", {
        providerId: "openai",
        modelId: "gpt-4o-mini",
        benchmarks: ["politics-hallucination"],
      })
    );
    expect(unconfigured.status).toBe(400);
    const unconfiguredBody = (await unconfigured.json()) as { error: string };
    expect(unconfiguredBody.error).toContain("not configured");

    const listRes = await listEvaluations(
      jsonRequest("/api/evaluations", "GET")
    );
    const listBody = (await listRes.json()) as { runs: unknown[] };
    expect(listBody.runs).toEqual([]);
  });

  it("returns 404s for missing runs and 400s for bad input", async () => {
    const missing = await getEvaluation(
      jsonRequest("/api/evaluations/nope", "GET"),
      { params: Promise.resolve({ id: "nope" }) }
    );
    expect(missing.status).toBe(404);

    const badPatch = await patchEvaluation(
      jsonRequest("/api/evaluations/nope", "PATCH", {}),
      { params: Promise.resolve({ id: "nope" }) }
    );
    expect(badPatch.status).toBe(400);

    const badExport = await exportEvaluation(
      jsonRequest("/api/evaluations/nope/export?format=xml", "GET"),
      { params: Promise.resolve({ id: "nope" }) }
    );
    expect(badExport.status).toBe(400);

    const missingExport = await exportEvaluation(
      jsonRequest("/api/evaluations/nope/export?format=csv", "GET"),
      { params: Promise.resolve({ id: "nope" }) }
    );
    expect(missingExport.status).toBe(404);

    const noRunIds = await getCompare(jsonRequest("/api/compare", "GET"));
    expect(noRunIds.status).toBe(400);

    const missingRun = await getCompare(
      jsonRequest("/api/compare?runIds=nope", "GET")
    );
    expect(missingRun.status).toBe(404);
  });
});
