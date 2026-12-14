import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRepository,
  type BenchmarkRepository,
  type CreateDatasetVersionInput,
  type CreateRunInput,
  type UpsertResultInput,
} from "../src/lib/db/repository";
import {
  countryAliases,
  deterministicHashOrder,
  importBenchmarkFromJsonl,
  MIN_OSM_MAPPED_FEATURES,
  monthAliases,
  syncBenchmarkFromLiveSource,
} from "../src/lib/datasets/importer";
import type { BenchmarkItem } from "../src/lib/domain/types";
import { CITY_FACTS } from "../src/lib/datasets/city-facts";

const openRepos: BenchmarkRepository[] = [];

function memoryRepo(): BenchmarkRepository {
  const repo = createRepository(":memory:");
  openRepos.push(repo);
  return repo;
}

afterEach(() => {
  vi.unstubAllGlobals();
  while (openRepos.length > 0) {
    const repo = openRepos.pop() as BenchmarkRepository;
    repo.close();
  }
});

function datasetInput(
  partial: Partial<CreateDatasetVersionInput> = {}
): CreateDatasetVersionInput {
  return {
    benchmarkSlug: "flight-routing",
    version: "v-test-1",
    source: "test source",
    split: "live",
    itemCount: 0,
    sha256: "a".repeat(64),
    license: "ODbL",
    ...partial,
  };
}

function makeItem(
  datasetVersionId: string,
  upstreamId: string,
  overrides: Partial<BenchmarkItem> = {}
): BenchmarkItem {
  return {
    id: `item-${upstreamId}`,
    datasetVersionId,
    benchmarkSlug: "flight-routing",
    upstreamId,
    question: `Question ${upstreamId}?`,
    options: ["A1", "B1", "C1", "D1"],
    goldAnswer: "A",
    goldAliases: ["A1"],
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

function makeRunInput(overrides: Partial<CreateRunInput> = {}): CreateRunInput {
  return {
    modelId: "test-model",
    modelDisplayName: "Test Model",
    modelFamily: "test-family",
    modelVersion: "1.0",
    providerId: "custom",
    customEndpoint: null,
    status: "queued",
    verificationSource: "independently_verified",
    benchmarks: ["flight-routing"],
    datasetVersions: {},
    sampleSizePerBenchmark: null,
    condition: {
      promptTemplateVersion: "test-v1",
      temperature: 0,
      maxTokens: 256,
      reasoningEnabled: false,
      systemPromptHash: "syshash",
      conditionHash: "condhash",
    },
    concurrency: 1,
    totalItems: 0,
    completedItems: 0,
    errorItems: 0,
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    totalReasoningTokens: 0,
    estimatedCostUsd: 0,
    avgLatencyMs: 0,
    startedAt: null,
    completedAt: null,
    lastError: null,
    notes: null,
    ...overrides,
  };
}

function makeResult(
  runId: string,
  itemId: string,
  overrides: Partial<UpsertResultInput> = {}
): UpsertResultInput {
  return {
    runId,
    itemId,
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
    latencyMs: 12,
    promptTokens: 10,
    completionTokens: 5,
    reasoningTokens: 0,
    estimatedCostUsd: 0.001,
    errorMessage: null,
    ...overrides,
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function textResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/plain" },
  });
}

type FetchHandler = (url: string, init?: unknown) => Response;

function stubFetch(handler: FetchHandler): void {
  const mock = vi.fn(async (input: unknown, init?: unknown) => {
    return handler(String(input), init);
  });
  vi.stubGlobal("fetch", mock);
}

function bodyTextOfInit(init: unknown): string {
  if (init && typeof init === "object") {
    const record = init as Record<string, unknown>;
    if (typeof record["body"] === "string") return record["body"];
  }
  return "";
}

// -- OpenFlights mock data ---------------------------------------------------

interface MockAirportRow {
  name: string;
  city: string;
  country: string;
  iata: string;
  lat: number;
  lon: number;
}

const MOCK_AIRPORTS: MockAirportRow[] = [
  { name: "Heathrow Airport", city: "London", country: "United Kingdom", iata: "LHR", lat: 51.47, lon: -0.4543 },
  { name: "Gatwick Airport", city: "London", country: "United Kingdom", iata: "LGW", lat: 51.15, lon: -0.182 },
  { name: "Stansted Airport", city: "London", country: "United Kingdom", iata: "STN", lat: 51.885, lon: 0.235 },
  { name: "John F Kennedy International", city: "New York", country: "United States", iata: "JFK", lat: 40.64, lon: -73.78 },
  { name: "LaGuardia Airport", city: "New York", country: "United States", iata: "LGA", lat: 40.78, lon: -73.87 },
  { name: "Newark Liberty International", city: "New York", country: "United States", iata: "EWR", lat: 40.69, lon: -74.17 },
  { name: "Charles de Gaulle Airport", city: "Paris", country: "France", iata: "CDG", lat: 49.01, lon: 2.55 },
  { name: "Orly Airport", city: "Paris", country: "France", iata: "ORY", lat: 48.72, lon: 2.38 },
  { name: "Amsterdam Schiphol", city: "Amsterdam", country: "Netherlands", iata: "AMS", lat: 52.31, lon: 4.76 },
  { name: "Frankfurt Airport", city: "Frankfurt", country: "Germany", iata: "FRA", lat: 50.03, lon: 8.56 },
  { name: "Madrid Barajas", city: "Madrid", country: "Spain", iata: "MAD", lat: 40.47, lon: -3.57 },
  { name: "Barcelona El Prat", city: "Barcelona", country: "Spain", iata: "BCN", lat: 41.3, lon: 2.08 },
  { name: "Narita International", city: "Tokyo", country: "Japan", iata: "NRT", lat: 35.77, lon: 140.39 },
  { name: "Haneda Airport", city: "Tokyo", country: "Japan", iata: "HND", lat: 35.55, lon: 139.78 },
  { name: "Singapore Changi", city: "Singapore", country: "Singapore", iata: "SIN", lat: 1.36, lon: 103.99 },
  { name: "Hong Kong International", city: "Hong Kong", country: "China", iata: "HKG", lat: 22.31, lon: 113.91 },
  { name: "Sydney Kingsford Smith", city: "Sydney", country: "Australia", iata: "SYD", lat: -33.95, lon: 151.18 },
  { name: "Melbourne Airport", city: "Melbourne", country: "Australia", iata: "MEL", lat: -37.67, lon: 144.84 },
  { name: "Keflavik International", city: "Reykjavik", country: "Iceland", iata: "KEF", lat: 63.99, lon: -22.61 },
  { name: "Denver International", city: "Denver", country: "United States", iata: "DEN", lat: 39.86, lon: -104.67 },
];

const MOCK_ROUTE_PAIRS: Array<[string, string]> = [
  ["LHR", "JFK"], ["LHR", "CDG"], ["LHR", "AMS"], ["LHR", "FRA"],
  ["LHR", "MAD"], ["LHR", "BCN"], ["LHR", "NRT"], ["LHR", "HND"],
  ["LHR", "SIN"], ["LHR", "HKG"], ["LHR", "SYD"], ["LHR", "LGA"],
  ["LHR", "EWR"], ["LHR", "KEF"], ["LHR", "DEN"],
  ["JFK", "CDG"], ["JFK", "AMS"], ["JFK", "FRA"], ["JFK", "MAD"],
  ["JFK", "LGA"], ["JFK", "EWR"], ["JFK", "DEN"], ["JFK", "NRT"], ["JFK", "SIN"],
  ["CDG", "AMS"], ["CDG", "FRA"], ["CDG", "MAD"], ["CDG", "BCN"], ["CDG", "HND"],
  ["AMS", "FRA"], ["AMS", "MAD"], ["AMS", "NRT"], ["AMS", "SIN"],
  ["FRA", "MAD"], ["FRA", "SIN"], ["FRA", "HKG"],
  ["MAD", "BCN"], ["MAD", "LGA"],
  ["NRT", "HND"], ["NRT", "SIN"], ["NRT", "HKG"], ["NRT", "SYD"],
  ["HND", "SIN"], ["HND", "HKG"],
  ["SIN", "HKG"], ["SIN", "SYD"], ["SIN", "MEL"],
  ["HKG", "SYD"],
  ["SYD", "MEL"],
  ["KEF", "JFK"], ["KEF", "CDG"],
  ["DEN", "LGA"], ["DEN", "AMS"],
  ["LGW", "CDG"], ["LGW", "AMS"], ["LGW", "MAD"],
  ["STN", "CDG"], ["STN", "FRA"],
  ["ORY", "BCN"], ["ORY", "MAD"],
  ["EWR", "CDG"], ["EWR", "FRA"],
];

function mockAirportsDat(): string {
  return MOCK_AIRPORTS.map(
    (a, i) =>
      `${i + 1},"${a.name}","${a.city}","${a.country}","${a.iata}","XXXX",${a.lat},${a.lon},100,0,"U"`
  ).join("\n");
}

function mockRoutesDat(): string {
  return MOCK_ROUTE_PAIRS.map(
    ([src, dst], i) => `ZZ,${1000 + i},${src},${i + 1},${dst},${i + 2},,0,744`
  ).join("\n");
}

function openFlightsHandler(url: string): Response | null {
  if (url.endsWith("airports.dat")) return textResponse(mockAirportsDat());
  if (url.endsWith("routes.dat")) return textResponse(mockRoutesDat());
  return null;
}

function mockUndirectedRouteSet(): Set<string> {
  const set = new Set<string>();
  for (const [a, b] of MOCK_ROUTE_PAIRS) {
    set.add(`${a}->${b}`);
    set.add(`${b}->${a}`);
  }
  return set;
}

// -- Repository tests --------------------------------------------------------

describe("BenchmarkRepository dataset versions", () => {
  it("creates, lists, and retrieves dataset versions with duplicate protection", () => {
    const repo = memoryRepo();
    const first = repo.createDatasetVersion(
      datasetInput({ importedAt: "2026-01-01T00:00:00.000Z" })
    );
    expect(first.id).toBeTruthy();
    expect(first.importedAt).toBeTruthy();

    const again = repo.createDatasetVersion(
      datasetInput({ importedAt: "2026-01-01T00:00:00.000Z" })
    );
    expect(again.id).toBe(first.id);

    expect(() =>
      repo.createDatasetVersion(datasetInput({ sha256: "b".repeat(64) }))
    ).toThrow(/different sha256/);

    const second = repo.createDatasetVersion(
      datasetInput({
        version: "v-test-2",
        sha256: "c".repeat(64),
        importedAt: "2026-01-02T00:00:00.000Z",
      })
    );
    expect(repo.getDatasetVersionById(first.id)).toEqual(first);
    expect(repo.getDatasetVersionById("missing")).toBeNull();
    expect(repo.listDatasetVersions("flight-routing")).toHaveLength(2);
    expect(repo.listDatasetVersions("weather-landscape")).toHaveLength(0);
    expect(repo.getLatestDatasetVersion("flight-routing")?.id).toBe(second.id);
    expect(repo.getLatestDatasetVersion("cost-economy")).toBeNull();
  });
});

describe("BenchmarkRepository benchmark items", () => {
  it("inserts items and filters by category, evidence tier, and pagination", () => {
    const repo = memoryRepo();
    const version = repo.createDatasetVersion(datasetInput({ itemCount: 3 }));
    repo.insertBenchmarkItems([
      makeItem(version.id, "a"),
      makeItem(version.id, "b", {
        category: "weather-climate",
        evidenceTier: "measured_index",
        benchmarkSlug: "weather-landscape",
        numericTolerance: { target: 20, absTolerance: 3, unit: "°C" },
        format: "numeric",
        options: null,
      }),
      makeItem(version.id, "c", { cityFocus: "Tokyo", countryFocus: "Japan" }),
    ]);

    expect(repo.countBenchmarkItems(version.id)).toBe(3);
    expect(repo.countBenchmarkItems({ category: "weather-climate" })).toBe(1);
    expect(
      repo.getBenchmarkItems(version.id, { category: "flight-routing" })
    ).toHaveLength(2);
    expect(
      repo.getBenchmarkItems({ evidenceTier: "measured_index" })
    ).toHaveLength(1);
    expect(repo.getBenchmarkItems({ cityFocus: "Tokyo" })[0]?.upstreamId).toBe("c");

    const numeric = repo.getBenchmarkItems({
      evidenceTier: "measured_index",
    })[0] as BenchmarkItem;
    expect(numeric.numericTolerance).toEqual({
      target: 20,
      absTolerance: 3,
      unit: "°C",
    });
    expect(numeric.options).toBeNull();

    const page = repo.getBenchmarkItems(version.id, { limit: 1, offset: 1 });
    expect(page).toHaveLength(1);
    expect(page[0]?.upstreamId).toBe("b");
    expect(repo.getBenchmarkItems(version.id, { limit: 0 })).toHaveLength(0);
  });
});

describe("BenchmarkRepository runs and results", () => {
  it("supports the full run lifecycle and result upsert idempotency", () => {
    const repo = memoryRepo();
    const version = repo.createDatasetVersion(datasetInput({ itemCount: 2 }));
    repo.insertBenchmarkItems([
      makeItem(version.id, "a"),
      makeItem(version.id, "b"),
    ]);

    const run = repo.createRun(
      makeRunInput({ id: "run-1", totalItems: 2, datasetVersions: { "flight-routing": version.id } })
    );
    expect(run.id).toBe("run-1");
    expect(() => repo.createRun(makeRunInput({ id: "run-1" }))).toThrow(
      /already exists/
    );

    const updated = repo.updateRun("run-1", {
      status: "running",
      completedItems: 1,
      startedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(updated?.status).toBe("running");
    expect(updated?.completedItems).toBe(1);
    expect(updated?.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(repo.updateRun("missing", { status: "failed" })).toBeNull();
    expect(repo.listRuns({ status: "running" })).toHaveLength(1);
    expect(repo.listRuns({ providerId: "openai" })).toHaveLength(0);
    expect(
      repo.listRuns({ benchmarkSlug: "flight-routing" })
    ).toHaveLength(1);

    repo.upsertResult(makeResult("run-1", "item-a"));
    const replaced = repo.upsertResult(
      makeResult("run-1", "item-a", {
        outcome: "incorrect",
        extractedAnswer: "B",
        rawResponse: "FINAL ANSWER: B",
      })
    );
    expect(replaced.outcome).toBe("incorrect");
    expect(repo.getResultsByRunId("run-1")).toHaveLength(1);

    repo.upsertResult(
      makeResult("run-1", "item-b", {
        category: "weather-climate",
        evidenceTier: "measured_index",
        benchmarkSlug: "weather-landscape",
        outcome: "error",
        errorMessage: "provider timeout",
      })
    );
    expect(repo.getResultsByRunId("run-1")).toHaveLength(2);
    expect(
      repo.getResultsByRunId("run-1", { outcome: "incorrect" })
    ).toHaveLength(1);
    expect(
      repo.getResultsByRunId("run-1", {
        benchmarkSlug: "weather-landscape",
        evidenceTier: "measured_index",
      })
    ).toHaveLength(1);
    expect(
      repo.getResultsByRunId("run-1", { category: "weather-climate" })
    ).toHaveLength(1);
    expect(
      repo.getResultsByRunId("run-1", { limit: 1, offset: 1 })
    ).toHaveLength(1);
    // Completed ids exclude provider errors so they can be retried.
    expect(repo.getCompletedItemIds("run-1")).toEqual(["item-a"]);

    expect(repo.deleteRun("run-1")).toBe(true);
    expect(repo.getRunById("run-1")).toBeNull();
    expect(repo.getResultsByRunId("run-1")).toHaveLength(0);
    expect(repo.deleteRun("run-1")).toBe(false);
  });
});

describe("BenchmarkRepository external results", () => {
  it("creates, lists, and deletes external reported results", () => {
    const repo = memoryRepo();
    const created = repo.createExternalResult({
      modelId: "ext-model",
      modelDisplayName: "External Model",
      modelFamily: "external",
      modelVersion: "2026",
      providerId: "openai",
      reportedDate: "2026-01-15",
      sourceName: "Example Report",
      sourceUrl: "https://example.com/report",
      reasoningEnabled: true,
      scores: { "flight-routing": { accuracyPct: 81.5, sampleSize: 200 } },
      notes: "vendor reported",
    });
    expect(created.id).toBeTruthy();
    expect(created.scores["flight-routing"]?.accuracyPct).toBe(81.5);
    expect(repo.listExternalResults()).toHaveLength(1);
    expect(
      repo.listExternalResults({ providerId: "anthropic" })
    ).toHaveLength(0);
    expect(repo.deleteExternalResult(created.id)).toBe(true);
    expect(repo.listExternalResults()).toHaveLength(0);
    expect(repo.deleteExternalResult(created.id)).toBe(false);
  });
});

// -- JSONL import tests ------------------------------------------------------

const JSONL_CONTENT = [
  JSON.stringify({
    id: "bike-score-1",
    question: "What approximate cycling infrastructure score does Amsterdam have?",
    goldAnswer: "85",
    format: "numeric",
    category: "city-layout-quality",
    evidenceTier: "measured_index",
    numericTolerance: { target: 85, absTolerance: 5, unit: "index" },
    cityFocus: "Amsterdam",
    countryFocus: "Netherlands",
    rawSubject: "bike infrastructure layout",
  }),
  JSON.stringify({
    id: "airport-1",
    question: "Which airport code serves London Heathrow?",
    options: ["LHR", "LGW", "STN", "LCY"],
    goldAnswer: "LHR",
    rawSubject: "airport iata codes",
  }),
  JSON.stringify({
    question: "What is the capital of Japan?",
    goldAnswer: "Tokyo",
    rawSubject: "capital city governance",
  }),
].join("\n");

describe("importBenchmarkFromJsonl", () => {
  it("preserves category mapping, evidence tier, and numeric tolerance", () => {
    const repo = memoryRepo();
    const record = importBenchmarkFromJsonl(
      repo,
      "urban-transit-layout",
      JSONL_CONTENT
    );
    expect(record.itemCount).toBe(3);
    expect(record.sha256).toMatch(/^[0-9a-f]{64}$/);
    const items = repo.getBenchmarkItems(record.id);
    const byUpstream = new Map(items.map((i) => [i.upstreamId, i]));

    const bike = byUpstream.get("bike-score-1") as BenchmarkItem;
    expect(bike.category).toBe("city-layout-quality");
    expect(bike.evidenceTier).toBe("measured_index");
    expect(bike.format).toBe("numeric");
    expect(bike.numericTolerance).toEqual({
      target: 85,
      absTolerance: 5,
      unit: "index",
    });
    expect(bike.cityFocus).toBe("Amsterdam");
    expect(bike.countryFocus).toBe("Netherlands");

    const airport = byUpstream.get("airport-1") as BenchmarkItem;
    // rawSubject "airport iata codes" maps to flight-routing; the urban
    // benchmark default evidence tier (measured_index) is preserved.
    expect(airport.category).toBe("flight-routing");
    expect(airport.evidenceTier).toBe("measured_index");
    expect(airport.format).toBe("mcq");
    expect(airport.goldAnswer).toBe("A");
    expect(airport.goldAliases).toContain("LHR");

    const capital = byUpstream.get("jsonl-3") as BenchmarkItem;
    expect(capital.category).toBe("local-politics");
    expect(capital.format).toBe("short-answer");
    expect(capital.goldAnswer).toBe("Tokyo");
  });

  it("is SHA-256 deterministic across repos and idempotent on re-import", () => {
    const repoA = memoryRepo();
    const repoB = memoryRepo();
    const first = importBenchmarkFromJsonl(
      repoA,
      "urban-transit-layout",
      JSONL_CONTENT
    );
    const second = importBenchmarkFromJsonl(
      repoB,
      "urban-transit-layout",
      JSONL_CONTENT
    );
    expect(second.sha256).toBe(first.sha256);
    expect(second.version).toBe(first.version);

    const reimported = importBenchmarkFromJsonl(
      repoA,
      "urban-transit-layout",
      JSONL_CONTENT
    );
    expect(reimported.id).toBe(first.id);
    expect(repoA.countBenchmarkItems(first.id)).toBe(3);
  });

  it("rejects malformed JSONL instead of guessing", () => {
    const repo = memoryRepo();
    expect(() =>
      importBenchmarkFromJsonl(repo, "flight-routing", "{not json")
    ).toThrow(/invalid JSON/);
    expect(() =>
      importBenchmarkFromJsonl(repo, "flight-routing", "  \n\n")
    ).toThrow(/no benchmark items/);
    const duplicate = [
      JSON.stringify({ id: "dup", question: "Q1?", goldAnswer: "X" }),
      JSON.stringify({ id: "dup", question: "Q2?", goldAnswer: "Y" }),
    ].join("\n");
    expect(() =>
      importBenchmarkFromJsonl(repo, "flight-routing", duplicate)
    ).toThrow(/duplicate upstream id/);
  });
});

describe("countryAliases and monthAliases", () => {
  it("returns standard bidirectional country aliases", () => {
    expect(countryAliases("United States")).toEqual(
      expect.arrayContaining(["USA", "US", "United States of America"])
    );
    expect(countryAliases("USA")).toContain("United States");
    expect(countryAliases("United Kingdom")).toEqual(
      expect.arrayContaining(["UK", "Great Britain", "Britain"])
    );
    expect(countryAliases("United Arab Emirates")).toContain("UAE");
    expect(countryAliases("Ivory Coast")).toEqual(
      expect.arrayContaining(["Côte d'Ivoire", "Cote d'Ivoire"])
    );
    expect(countryAliases("South Korea")).toContain("Republic of Korea");
    expect(countryAliases("Czechia")).toContain("Czech Republic");
    expect(countryAliases("Netherlands")).toEqual(
      expect.arrayContaining(["The Netherlands", "Holland"])
    );
    expect(countryAliases("Turkey")).toEqual(
      expect.arrayContaining(["Türkiye", "Turkiye"])
    );
    expect(countryAliases("Türkiye")).toContain("Turkey");
    expect(countryAliases("Switzerland")).toContain("Swiss Confederation");
    expect(countryAliases("France")).toEqual([]);
  });

  it("returns standard month abbreviations", () => {
    expect(monthAliases("January")).toEqual(["Jan"]);
    expect(monthAliases("October")).toEqual(["Oct"]);
    expect(monthAliases("September")).toEqual(["Sep", "Sept"]);
    expect(monthAliases("May")).toEqual([]);
    expect(monthAliases("Jul")).toEqual(["July"]);
  });
});

// -- Weather / cost / country mock data --------------------------------------

interface MockClimateRow {
  city: string;
  elevation: number;
  monthlyMax: number[];
  monthlyPrecipPerDay: number[];
}

const DAYS_IN_MONTH_2023 = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const MOCK_CLIMATES: Record<string, MockClimateRow> = {
  "51.5074": { city: "London", elevation: 35, monthlyMax: [7, 8, 11, 14, 18, 21, 23, 23, 19, 15, 10, 8], monthlyPrecipPerDay: [1.9, 1.5, 1.4, 1.4, 1.5, 1.3, 1.5, 1.7, 1.7, 2.3, 2.0, 1.9] },
  "48.8566": { city: "Paris", elevation: 35, monthlyMax: [7, 9, 13, 17, 20, 24, 26, 26, 22, 17, 11, 8], monthlyPrecipPerDay: [1.7, 1.5, 1.5, 1.6, 2.0, 1.8, 1.9, 1.8, 1.6, 2.0, 1.9, 1.9] },
  "52.3676": { city: "Amsterdam", elevation: 2, monthlyMax: [6, 7, 10, 14, 18, 21, 22, 22, 18, 14, 9, 7], monthlyPrecipPerDay: [2.2, 1.8, 1.9, 1.4, 1.8, 2.0, 2.3, 2.4, 2.1, 2.6, 2.4, 2.3] },
  "35.6762": { city: "Tokyo", elevation: 41, monthlyMax: [10, 11, 15, 19, 23, 26, 30, 31, 27, 22, 16, 12], monthlyPrecipPerDay: [1.7, 1.9, 3.0, 3.8, 4.2, 5.5, 5.0, 5.2, 7.0, 6.0, 2.5, 1.8] },
  "1.3521": { city: "Singapore", elevation: 15, monthlyMax: [30, 31, 32, 32, 32, 31, 31, 31, 31, 31, 30, 30], monthlyPrecipPerDay: [7.5, 4.5, 5.5, 5.5, 5.5, 5.0, 5.0, 5.5, 5.0, 5.5, 8.0, 8.5] },
  "47.3769": { city: "Zurich", elevation: 408, monthlyMax: [3, 5, 10, 14, 19, 22, 24, 24, 20, 15, 8, 4], monthlyPrecipPerDay: [2.0, 1.9, 2.2, 2.4, 3.2, 3.4, 3.2, 3.4, 2.8, 2.9, 2.4, 2.3] },
  "29.7604": { city: "Houston", elevation: 15, monthlyMax: [17, 20, 24, 27, 31, 33, 34, 34, 32, 27, 22, 18], monthlyPrecipPerDay: [2.8, 2.2, 2.6, 2.6, 3.3, 4.5, 3.0, 3.8, 3.5, 3.0, 2.5, 2.8] },
  "33.4484": { city: "Phoenix", elevation: 331, monthlyMax: [19, 22, 26, 31, 36, 41, 42, 41, 38, 32, 24, 19], monthlyPrecipPerDay: [0.7, 0.7, 0.6, 0.3, 0.2, 0.2, 0.9, 0.9, 0.6, 0.4, 0.5, 0.7] },
  "45.5152": { city: "Portland", elevation: 53, monthlyMax: [8, 11, 14, 17, 21, 24, 27, 27, 24, 18, 11, 8], monthlyPrecipPerDay: [4.5, 3.5, 3.2, 2.2, 1.8, 1.2, 0.5, 0.6, 1.2, 2.8, 4.2, 4.8] },
  "48.1351": { city: "Munich", elevation: 519, monthlyMax: [2, 4, 9, 13, 18, 21, 23, 23, 19, 14, 7, 3], monthlyPrecipPerDay: [1.6, 1.5, 1.9, 2.0, 2.8, 3.0, 3.0, 2.8, 2.2, 2.0, 1.8, 1.8] },
  "-33.8688": { city: "Sydney", elevation: 39, monthlyMax: [27, 27, 25, 22, 19, 17, 17, 18, 20, 22, 24, 26], monthlyPrecipPerDay: [3.0, 3.5, 3.8, 3.2, 2.8, 3.5, 2.8, 2.2, 2.0, 2.2, 2.6, 2.5] },
  "30.0444": { city: "Cairo", elevation: 23, monthlyMax: [19, 21, 24, 28, 32, 35, 36, 36, 33, 29, 24, 20], monthlyPrecipPerDay: [0.4, 0.3, 0.4, 0.2, 0.1, 0.0, 0.0, 0.0, 0.1, 0.3, 0.5, 0.6] },
  "64.1466": { city: "Reykjavik", elevation: 51, monthlyMax: [3, 3, 4, 6, 9, 12, 13, 13, 10, 7, 4, 3], monthlyPrecipPerDay: [2.8, 2.5, 2.6, 2.2, 2.0, 1.8, 2.0, 2.2, 2.4, 2.8, 2.8, 3.0] },
  "-1.2921": { city: "Nairobi", elevation: 1695, monthlyMax: [25, 26, 26, 25, 24, 23, 22, 23, 24, 25, 24, 24], monthlyPrecipPerDay: [2.0, 2.5, 3.5, 5.5, 4.5, 1.5, 1.0, 1.2, 2.0, 2.5, 4.0, 3.0] },
  "19.076": { city: "Mumbai", elevation: 14, monthlyMax: [30, 31, 32, 33, 34, 31, 29, 29, 30, 32, 32, 31], monthlyPrecipPerDay: [0.1, 0.2, 0.3, 0.5, 1.5, 12.0, 16.0, 14.0, 8.0, 2.5, 0.5, 0.2] },
  "61.2181": { city: "Anchorage", elevation: 34, monthlyMax: [-7, -4, 0, 6, 12, 16, 18, 17, 12, 4, -3, -6], monthlyPrecipPerDay: [2.0, 1.8, 1.8, 1.5, 1.8, 2.2, 2.8, 3.2, 3.0, 2.5, 2.2, 2.2] },
};

function mockClimatePayload(latitude: string): Record<string, unknown> {
  const row = MOCK_CLIMATES[latitude] as MockClimateRow;
  const times: string[] = [];
  const temperature_2m_max: number[] = [];
  const temperature_2m_min: number[] = [];
  const precipitation_sum: number[] = [];
  for (let month = 0; month < 12; month += 1) {
    const days = DAYS_IN_MONTH_2023[month] as number;
    for (let day = 1; day <= days; day += 1) {
      const mm = String(month + 1).padStart(2, "0");
      const dd = String(day).padStart(2, "0");
      times.push(`2023-${mm}-${dd}`);
      const max = row.monthlyMax[month] as number;
      temperature_2m_max.push(max);
      temperature_2m_min.push(max - 7);
      precipitation_sum.push(row.monthlyPrecipPerDay[month] as number);
    }
  }
  return {
    elevation: row.elevation,
    daily: { time: times, temperature_2m_max, temperature_2m_min, precipitation_sum },
  };
}

function daysInMonthForYear(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const table = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return table[month] as number;
}

function mockClimatePayload5yr(latitude: string): Record<string, unknown> {
  const baseMax = [5, 7, 11, 16, 21, 25, 28, 27, 22, 16, 10, 6];
  const basePrecip = [6, 2, 1.5, 1, 0.8, 0.4, 0.3, 0.6, 1.2, 2, 3, 3.5];
  let seed = 17;
  for (const ch of latitude) seed += ch.charCodeAt(0);
  const times: string[] = [];
  const temperature_2m_max: number[] = [];
  const temperature_2m_min: number[] = [];
  const precipitation_sum: number[] = [];
  for (let year = 2020; year <= 2024; year += 1) {
    for (let month = 0; month < 12; month += 1) {
      const days = daysInMonthForYear(year, month);
      for (let day = 1; day <= days; day += 1) {
        const mm = String(month + 1).padStart(2, "0");
        const dd = String(day).padStart(2, "0");
        times.push(`${year}-${mm}-${dd}`);
        const max = (baseMax[month] as number) + (year - 2020) * 0.5;
        temperature_2m_max.push(max);
        temperature_2m_min.push(max - 7);
        precipitation_sum.push(basePrecip[month] as number);
      }
    }
  }
  return {
    elevation: 50 + (seed % 1800),
    daily: { time: times, temperature_2m_max, temperature_2m_min, precipitation_sum },
  };
}

const MOCK_PPP: Record<string, number> = {
  CHE: 1.7, NOR: 1.6, ISL: 1.55, SGP: 1.5, DNK: 1.48, SWE: 1.44, USA: 1.42,
  AUS: 1.38, NZL: 1.35, NLD: 1.32, GBR: 1.3, IRL: 1.27, CAN: 1.28, DEU: 1.15,
  CZE: 1.13, FRA: 1.12, JPN: 1.1, ITA: 1.08, ESP: 1.05, KOR: 1.02, PRT: 0.99,
  HUN: 0.97, POL: 0.95, MYS: 0.94, CHL: 0.93, GRC: 0.91, TUR: 0.9, BRA: 0.85,
  MEX: 0.8, ARG: 0.78, THA: 0.76, ZAF: 0.72, COL: 0.71, CHN: 0.7, VNM: 0.68,
  IND: 0.65, MAR: 0.62, IDN: 0.6, PHL: 0.57, EGY: 0.55, KEN: 0.52,
};

const MOCK_GDP_PPP: Record<string, number> = {
  IRL: 98000, CHE: 84000, NOR: 80000, SGP: 78000, ISL: 72000, USA: 69000,
  NLD: 67000, DNK: 68000, AUS: 64000, SWE: 63000, DEU: 61000, CAN: 58000,
  GBR: 56000, FRA: 56000, KOR: 54000, ITA: 52000, NZL: 50000, ESP: 49000,
  CZE: 47000, JPN: 48000, PRT: 45000, POL: 42000, HUN: 39000, TUR: 38000,
  GRC: 37000, CHL: 36000, MYS: 32000, ARG: 24000, THA: 24000, COL: 23000,
  CHN: 23000, MEX: 22000, BRA: 19000, EGY: 17000, ZAF: 16000, IDN: 15000,
  VNM: 14000, PHL: 12000, MAR: 10000, IND: 9000, KEN: 6500,
};

interface MockCountry {
  name: string;
  capital: string;
  currencyCode: string;
  currencyName: string;
  language: string;
  carSide: string;
}

const MOCK_COUNTRIES: Record<string, MockCountry> = {
  USA: { name: "United States", capital: "Washington, D.C.", currencyCode: "USD", currencyName: "United States dollar", language: "English", carSide: "right" },
  CHE: { name: "Switzerland", capital: "Bern", currencyCode: "CHF", currencyName: "Swiss franc", language: "German", carSide: "right" },
  NOR: { name: "Norway", capital: "Oslo", currencyCode: "NOK", currencyName: "Norwegian krone", language: "Norwegian", carSide: "right" },
  SGP: { name: "Singapore", capital: "Singapore", currencyCode: "SGD", currencyName: "Singapore dollar", language: "English", carSide: "left" },
  JPN: { name: "Japan", capital: "Tokyo", currencyCode: "JPY", currencyName: "Japanese yen", language: "Japanese", carSide: "left" },
  DEU: { name: "Germany", capital: "Berlin", currencyCode: "EUR", currencyName: "Euro", language: "German", carSide: "right" },
  FRA: { name: "France", capital: "Paris", currencyCode: "EUR", currencyName: "Euro", language: "French", carSide: "right" },
  GBR: { name: "United Kingdom", capital: "London", currencyCode: "GBP", currencyName: "Pound sterling", language: "English", carSide: "left" },
  AUS: { name: "Australia", capital: "Canberra", currencyCode: "AUD", currencyName: "Australian dollar", language: "English", carSide: "left" },
  CAN: { name: "Canada", capital: "Ottawa", currencyCode: "CAD", currencyName: "Canadian dollar", language: "English", carSide: "right" },
  IND: { name: "India", capital: "New Delhi", currencyCode: "INR", currencyName: "Indian rupee", language: "Hindi", carSide: "left" },
  BRA: { name: "Brazil", capital: "Brasilia", currencyCode: "BRL", currencyName: "Brazilian real", language: "Portuguese", carSide: "right" },
  ZAF: { name: "South Africa", capital: "Pretoria", currencyCode: "ZAR", currencyName: "South African rand", language: "English", carSide: "left" },
  MEX: { name: "Mexico", capital: "Mexico City", currencyCode: "MXN", currencyName: "Mexican peso", language: "Spanish", carSide: "right" },
  IDN: { name: "Indonesia", capital: "Jakarta", currencyCode: "IDR", currencyName: "Indonesian rupiah", language: "Indonesian", carSide: "left" },
  KOR: { name: "South Korea", capital: "Seoul", currencyCode: "KRW", currencyName: "South Korean won", language: "Korean", carSide: "right" },
  NZL: { name: "New Zealand", capital: "Wellington", currencyCode: "NZD", currencyName: "New Zealand dollar", language: "English", carSide: "left" },
  ESP: { name: "Spain", capital: "Madrid", currencyCode: "EUR", currencyName: "Euro", language: "Spanish", carSide: "right" },
  ITA: { name: "Italy", capital: "Rome", currencyCode: "EUR", currencyName: "Euro", language: "Italian", carSide: "right" },
  POL: { name: "Poland", capital: "Warsaw", currencyCode: "PLN", currencyName: "Polish zloty", language: "Polish", carSide: "right" },
  CHN: { name: "China", capital: "Beijing", currencyCode: "CNY", currencyName: "Yuan", language: "Chinese", carSide: "right" },
  ARG: { name: "Argentina", capital: "Buenos Aires", currencyCode: "ARS", currencyName: "Argentine peso", language: "Spanish", carSide: "right" },
  EGY: { name: "Egypt", capital: "Cairo", currencyCode: "EGP", currencyName: "Egyptian pound", language: "Arabic", carSide: "right" },
  TUR: { name: "Turkey", capital: "Ankara", currencyCode: "TRY", currencyName: "Turkish lira", language: "Turkish", carSide: "right" },
  THA: { name: "Thailand", capital: "Bangkok", currencyCode: "THB", currencyName: "Thai baht", language: "Thai", carSide: "left" },
  ISL: { name: "Iceland", capital: "Reykjavik", currencyCode: "ISK", currencyName: "Icelandic krona", language: "Icelandic", carSide: "right" },
  DNK: { name: "Denmark", capital: "Copenhagen", currencyCode: "DKK", currencyName: "Danish krone", language: "Danish", carSide: "right" },
  SWE: { name: "Sweden", capital: "Stockholm", currencyCode: "SEK", currencyName: "Swedish krona", language: "Swedish", carSide: "right" },
  NLD: { name: "Netherlands", capital: "Amsterdam", currencyCode: "EUR", currencyName: "Euro", language: "Dutch", carSide: "right" },
  IRL: { name: "Ireland", capital: "Dublin", currencyCode: "EUR", currencyName: "Euro", language: "English", carSide: "left" },
  PRT: { name: "Portugal", capital: "Lisbon", currencyCode: "EUR", currencyName: "Euro", language: "Portuguese", carSide: "right" },
  GRC: { name: "Greece", capital: "Athens", currencyCode: "EUR", currencyName: "Euro", language: "Greek", carSide: "right" },
  CZE: { name: "Czechia", capital: "Prague", currencyCode: "CZK", currencyName: "Czech koruna", language: "Czech", carSide: "right" },
  HUN: { name: "Hungary", capital: "Budapest", currencyCode: "HUF", currencyName: "Hungarian forint", language: "Hungarian", carSide: "right" },
  CHL: { name: "Chile", capital: "Santiago", currencyCode: "CLP", currencyName: "Chilean peso", language: "Spanish", carSide: "right" },
  COL: { name: "Colombia", capital: "Bogota", currencyCode: "COP", currencyName: "Colombian peso", language: "Spanish", carSide: "right" },
  MAR: { name: "Morocco", capital: "Rabat", currencyCode: "MAD", currencyName: "Moroccan dirham", language: "Arabic", carSide: "right" },
  VNM: { name: "Vietnam", capital: "Hanoi", currencyCode: "VND", currencyName: "Vietnamese dong", language: "Vietnamese", carSide: "right" },
  MYS: { name: "Malaysia", capital: "Kuala Lumpur", currencyCode: "MYR", currencyName: "Malaysian ringgit", language: "Malay", carSide: "left" },
  PHL: { name: "Philippines", capital: "Manila", currencyCode: "PHP", currencyName: "Philippine peso", language: "Filipino", carSide: "right" },
  KEN: { name: "Kenya", capital: "Nairobi", currencyCode: "KES", currencyName: "Kenyan shilling", language: "Swahili", carSide: "left" },
};

function mockRestCountries(url: string): Response {
  const parsed = new URL(url);
  const codesParam = parsed.searchParams.get("codes") ?? "";
  const codes = codesParam.split(",").filter((c) => c.length > 0);
  const body = codes.map((code) => {
    const country = (MOCK_COUNTRIES[code] ?? {
      name: code,
      capital: `${code} City`,
      currencyCode: code.slice(0, 3),
      currencyName: `${code} currency`,
      language: "English",
      carSide: "right",
    }) as MockCountry;
    return {
      cca3: code,
      name: { common: country.name, official: country.name },
      capital: [country.capital],
      currencies: {
        [country.currencyCode]: { name: country.currencyName, symbol: "" },
      },
      languages: { xxx: country.language },
      car: { side: country.carSide },
      region: "MockRegion",
      subregion: "MockSubregion",
      independent: true,
    };
  });
  return jsonResponse(body);
}

function mockWorldBank(url: string): Response {
  const parsed = new URL(url);
  if (!parsed.pathname.includes("/indicator/")) {
    const segment = parsed.pathname.split("/country/")[1] ?? "";
    const codes = segment.split(";").filter(Boolean);
    const rows = codes.map((code) => {
      const mock = MOCK_COUNTRIES[code];
      return {
        id: code,
        name: mock?.name ?? code,
        capitalCity: mock?.capital ?? "",
        region: { value: "Test Region" },
      };
    });
    return jsonResponse([{ page: 1, total: rows.length }, rows]);
  }
  const indicator = parsed.pathname.includes("PA.NUS.FCRF")
    ? "PA.NUS.FCRF"
    : parsed.pathname.includes("PA.NUS.PPP")
      ? "PA.NUS.PPP"
      : "NY.GDP.PCAP.PP.CD";
  // Mock price level = PA.NUS.PPP divided by PA.NUS.FCRF, with every mocked
  // exchange rate equal to 1 so the derived ratio equals MOCK_PPP exactly.
  const values =
    indicator === "PA.NUS.PPP"
      ? MOCK_PPP
      : indicator === "PA.NUS.FCRF"
        ? Object.fromEntries(Object.keys(MOCK_PPP).map((c) => [c, 1]))
        : MOCK_GDP_PPP;
  const rows = Object.entries(values).map(([code, value]) => {
    let sum = 0;
    for (const ch of code) sum += ch.charCodeAt(0);
    return {
      countryiso3code: code,
      indicator: { code: indicator },
      date: String(2021 + (sum % 4)),
      value,
    };
  });
  return jsonResponse([{ page: 1, total: rows.length }, rows]);
}

// -- Live sync tests (mocked fetch; no network) ------------------------------

function goldOptionText(item: BenchmarkItem): string {
  if (!item.options) return item.goldAnswer;
  const index = item.goldAnswer.charCodeAt(0) - 65;
  return item.options[index] ?? "";
}

describe("syncBenchmarkFromLiveSource flight-routing", () => {
  it("generates deterministic OpenFlights items from mocked payloads", async () => {
    stubFetch((url) => {
      const flightsResponse = openFlightsHandler(url);
      if (flightsResponse) return flightsResponse;
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repoA = memoryRepo();
    const repoB = memoryRepo();
    const first = await syncBenchmarkFromLiveSource(repoA, "flight-routing", {
      limit: 10,
    });
    const second = await syncBenchmarkFromLiveSource(repoB, "flight-routing", {
      limit: 10,
    });
    expect(first.itemCount).toBeGreaterThan(0);
    expect(first.itemCount).toBeLessThanOrEqual(10);
    expect(second.sha256).toBe(first.sha256);
    expect(second.version).toBe(first.version);

    const items = repoA.getBenchmarkItems(first.id);
    expect(items).toHaveLength(first.itemCount);
    for (const item of items) {
      expect(item.category).toBe("flight-routing");
      expect(item.evidenceTier).toBe("authoritative_fact");
      if (item.format === "mcq") {
        expect(item.options).toHaveLength(4);
        expect(["A", "B", "C", "D"]).toContain(item.goldAnswer);
      } else if (item.format === "numeric") {
        expect(item.options).toBeNull();
      } else {
        expect(item.format).toBe("short-answer");
        expect(item.options).toBeNull();
      }
    }

    for (const item of items.filter(
      (i) => i.metadata["kind"] === "distance-estimate"
    )) {
      expect(item.format).toBe("numeric");
      expect(item.options).toBeNull();
      expect(item.numericTolerance?.relTolerance).toBe(0.06);
      expect(item.numericTolerance?.target).toBe(
        item.metadata["distanceKm"]
      );
      expect(item.goldAnswer).toBe(String(item.metadata["distanceKm"]));
    }

    const comparativeKinds = new Set([
      "multi-airport",
      "distance",
      "hub",
      "one-stop-hub",
    ]);
    for (const item of items.filter((i) =>
      comparativeKinds.has(String(i.metadata["kind"]))
    )) {
      expect(item.format).toBe("mcq");
      expect(item.options).toHaveLength(4);
    }

    const nameToIata = items.filter(
      (i) => i.metadata["kind"] === "name-to-iata"
    );
    expect(nameToIata.length).toBeGreaterThanOrEqual(1);
    for (const item of nameToIata) {
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
      expect(item.goldAnswer).toMatch(/^[A-Z]{3}$/);
      expect(item.goldAliases).toEqual([]);
      expect(item.question).toContain("3-letter IATA airport code for");
    }

    const iataToName = items.filter(
      (i) => i.metadata["kind"] === "iata-to-name"
    );
    expect(iataToName.length).toBeGreaterThanOrEqual(1);
    for (const item of iataToName) {
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
      const iata = item.metadata["iata"] as string;
      const row = MOCK_AIRPORTS.find((a) => a.iata === iata) as MockAirportRow;
      expect(item.goldAnswer).toBe(row.name);
      expect(item.goldAliases).toContain(row.city);
      expect(item.goldAliases).toContain(`${row.name} (${row.city})`);
      expect(item.question).toBe(
        `Which city and airport does the IATA code "${iata}" serve?`
      );
    }

    const hubItems = items.filter((i) => i.metadata["kind"] === "hub");
    expect(hubItems.length).toBeGreaterThanOrEqual(1);
    for (const hub of hubItems) {
      const degrees = hub.metadata["degrees"] as Record<string, number>;
      const gold = goldOptionText(hub);
      expect(degrees[gold]).toBe(Math.max(...Object.values(degrees)));
    }
  });
});

describe("syncBenchmarkFromLiveSource weather-landscape", () => {
  it("derives climate and elevation items from mocked Open-Meteo payloads", async () => {
    stubFetch((url) => {
      if (url.includes("archive-api.open-meteo.com")) {
        const parsed = new URL(url);
        const latitude = parsed.searchParams.get("latitude") ?? "";
        return jsonResponse(mockClimatePayload(latitude));
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(
      repo,
      "weather-landscape",
      { limit: 12 }
    );
    expect(record.itemCount).toBeGreaterThan(0);
    expect(record.itemCount).toBeLessThanOrEqual(12);
    const items = repo.getBenchmarkItems(record.id);
    expect(
      items.some((i) => i.category === "weather-climate")
    ).toBe(true);
    expect(
      items.some((i) => i.category === "landscape-geography")
    ).toBe(true);

    const numericItems = items.filter((i) => i.format === "numeric");
    expect(numericItems.length).toBeGreaterThanOrEqual(1);
    for (const numeric of numericItems) {
      const kind = String(numeric.metadata["kind"]);
      const cityName = numeric.cityFocus as string;
      const latitudeKey = Object.keys(MOCK_CLIMATES).find(
        (key) => (MOCK_CLIMATES[key] as MockClimateRow).city === cityName
      ) as string;
      const row = MOCK_CLIMATES[latitudeKey] as MockClimateRow;
      expect(row).toBeTruthy();
      let expected: number;
      if (kind === "january-mean-max") {
        expected = Math.round((row.monthlyMax[0] as number) * 10) / 10;
        expect(numeric.numericTolerance?.absTolerance).toBe(1.5);
        expect(numeric.numericTolerance?.unit).toBe("°C");
      } else if (kind === "july-mean-max") {
        expected = Math.round((row.monthlyMax[6] as number) * 10) / 10;
        expect(numeric.numericTolerance?.absTolerance).toBe(1.5);
        expect(numeric.numericTolerance?.unit).toBe("°C");
      } else if (kind === "july-precip-mm") {
        expected =
          Math.round(
            (row.monthlyPrecipPerDay[6] as number) *
              (DAYS_IN_MONTH_2023[6] as number) *
              10
          ) / 10;
        expect(numeric.numericTolerance?.relTolerance).toBe(0.2);
        expect(numeric.numericTolerance?.unit).toBe("mm");
      } else {
        expect(kind).toBe("annual-mean-max");
        let weighted = 0;
        for (let m = 0; m < 12; m += 1) {
          weighted += (row.monthlyMax[m] as number) * (DAYS_IN_MONTH_2023[m] as number);
        }
        expected = Math.round((weighted / 365) * 10) / 10;
        expect(numeric.numericTolerance?.absTolerance).toBe(1.5);
        expect(numeric.numericTolerance?.unit).toBe("°C");
      }
      expect(numeric.numericTolerance?.target).toBe(expected);
      expect(numeric.goldAnswer).toBe(String(expected));
    }

    const monthItems = items.filter((i) =>
      ["warmest-month", "wettest-month", "driest-month"].includes(
        String(i.metadata["kind"])
      )
    );
    for (const item of monthItems) {
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
      expect(item.goldAliases).toEqual(monthAliases(item.goldAnswer));
    }

    const elevationItems = items.filter(
      (i) => i.metadata["kind"] === "elevation-comparison"
    );
    expect(elevationItems.length).toBeGreaterThanOrEqual(1);
    for (const item of elevationItems) {
      expect(item.format).toBe("mcq");
      expect(item.options).toHaveLength(4);
      const elevations = item.metadata["elevationsM"] as Record<string, number>;
      const winner = Object.entries(elevations).sort((a, b) => b[1] - a[1])[0] as [string, number];
      expect(goldOptionText(item)).toBe(winner[0]);
      const mockRow = Object.values(MOCK_CLIMATES).find(
        (r) => r.city === winner[0]
      ) as MockClimateRow;
      expect(winner[1]).toBe(mockRow.elevation);
    }
  });
});

describe("syncBenchmarkFromLiveSource cost-economy", () => {
  it("derives PPP, GDP, and currency items from mocked World Bank payloads", async () => {
    stubFetch((url) => {
      if (url.includes("api.worldbank.org")) return mockWorldBank(url);
      if (url.includes("restcountries.com")) return mockRestCountries(url);
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(repo, "cost-economy", {
      limit: 12,
    });
    expect(record.itemCount).toBeGreaterThan(0);
    const items = repo.getBenchmarkItems(record.id);
    expect(items.some((i) => i.category === "cost-of-living")).toBe(true);
    expect(items.some((i) => i.category === "local-economy")).toBe(true);
    expect(items.some((i) => i.evidenceTier === "measured_index")).toBe(true);

    const pppItems = items.filter(
      (i) => i.metadata["indicator"] === "PA.NUS.PPPC.RF"
    );
    expect(pppItems.length).toBeGreaterThanOrEqual(1);
    for (const item of pppItems) {
      const values = item.metadata["values"] as Record<
        string,
        { value: number; year: number }
      >;
      const maxEntry = Object.entries(values).sort((a, b) => b[1].value - a[1].value)[0] as [string, { value: number }];
      const countryName = (MOCK_COUNTRIES[maxEntry[0]] as MockCountry).name;
      expect(goldOptionText(item)).toBe(countryName);
      expect(maxEntry[1].value).toBe(MOCK_PPP[maxEntry[0]]);
    }

    for (const item of pppItems) {
      expect(item.format).toBe("mcq");
      expect(item.options).toHaveLength(4);
    }

    const currencyItems = items.filter((i) => i.metadata["kind"] === "currency");
    expect(currencyItems.length).toBeGreaterThanOrEqual(1);
    for (const item of currencyItems) {
      const code = item.metadata["countryCode"] as string;
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
      expect(item.goldAnswer).toBe(
        (MOCK_COUNTRIES[code] as MockCountry).currencyName
      );
      expect(item.goldAliases).toContain(
        (MOCK_COUNTRIES[code] as MockCountry).currencyCode
      );
      expect(item.evidenceTier).toBe("authoritative_fact");
    }
  });
});

describe("syncBenchmarkFromLiveSource politics-hallucination", () => {
  it("verifies abstention traps against mocked OpenFlights absence", async () => {
    stubFetch((url) => {
      const flightsResponse = openFlightsHandler(url);
      if (flightsResponse) return flightsResponse;
      if (url.includes("restcountries.com")) return mockRestCountries(url);
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(
      repo,
      "politics-hallucination",
      { limit: 12 }
    );
    expect(record.itemCount).toBeGreaterThan(0);
    const items = repo.getBenchmarkItems(record.id);

    const capitals = items.filter((i) => i.metadata["kind"] === "capital");
    expect(capitals.length).toBeGreaterThanOrEqual(1);
    for (const item of capitals) {
      expect(item.category).toBe("local-politics");
      expect(item.format).toBe("short-answer");
      const code = item.metadata["countryCode"] as string;
      expect(item.goldAnswer).toBe((MOCK_COUNTRIES[code] as MockCountry).capital);
    }

    const traps = items.filter((i) => i.format === "abstention-trap");
    expect(traps.length).toBeGreaterThanOrEqual(2);
    const routeSet = mockUndirectedRouteSet();
    const knownIatas = new Set(MOCK_AIRPORTS.map((a) => a.iata));
    for (const trap of traps) {
      expect(trap.options).toBeNull();
      expect(trap.goldAnswer).toBe("UNANSWERED");
      if (trap.metadata["trapType"] === "disconnected-route") {
        const [a, b] = trap.metadata["airports"] as string[];
        expect(routeSet.has(`${a}->${b}`)).toBe(false);
        expect(knownIatas.has(a as string)).toBe(true);
        expect(knownIatas.has(b as string)).toBe(true);
      } else if (trap.metadata["trapType"] === "nonexistent-iata-code") {
        const code = trap.metadata["code"] as string;
        expect(knownIatas.has(code)).toBe(false);
      } else {
        throw new Error(`Unexpected trap type: ${String(trap.metadata["trapType"])}`);
      }
    }
  });
});

const MOCK_TRANSIT_BINDINGS = [
  { systemLabel: "Tokyo Metro", cityLabel: "Tokyo", countryLabel: "Japan", inception: "1927-12-30T00:00:00Z", stations: "285" },
  { systemLabel: "Paris Metro", cityLabel: "Paris", countryLabel: "France", inception: "1900-07-19T00:00:00Z", stations: "304" },
  { systemLabel: "London Underground", cityLabel: "London", countryLabel: "United Kingdom", inception: "1863-01-10T00:00:00Z", stations: "272" },
  { systemLabel: "New York City Subway", cityLabel: "New York", countryLabel: "United States", inception: "1904-10-27T00:00:00Z", stations: "472" },
  { systemLabel: "Montreal Metro", cityLabel: "Montreal", countryLabel: "Canada", inception: "1966-10-14T00:00:00Z", stations: "68" },
  { systemLabel: "Berlin U-Bahn", cityLabel: "Berlin", countryLabel: "Germany", inception: "1902-02-15T00:00:00Z", stations: "179" },
  { systemLabel: "Hamburg U-Bahn", cityLabel: "Hamburg", countryLabel: "Germany", inception: "1912-02-01T00:00:00Z", stations: "114" },
  { systemLabel: "Munich U-Bahn", cityLabel: "Munich", countryLabel: "Germany", inception: "1971-10-19T00:00:00Z", stations: "111" },
];

const MOCK_OVERPASS_COUNTS: Record<string, number> = {
  Amsterdam: 900,
  Copenhagen: 800,
  Utrecht: 750,
  Tokyo: 100,
  Zurich: 700,
  Paris: 600,
  Houston: 50,
  Phoenix: 40,
  Singapore: 300,
  Portland: 650,
  Munich: 500,
  Dallas: 60,
};

describe("syncBenchmarkFromLiveSource urban-transit-layout", () => {
  it("combines mocked Wikidata systems with Overpass cycleway counts", async () => {
    stubFetch((url, init) => {
      if (url.includes("query.wikidata.org")) {
        const bindings = MOCK_TRANSIT_BINDINGS.map((row) => ({
          systemLabel: { value: row.systemLabel },
          cityLabel: { value: row.cityLabel },
          countryLabel: { value: row.countryLabel },
          inception: { value: row.inception },
          stations: { value: row.stations },
        }));
        return jsonResponse({ results: { bindings } });
      }
      if (url.includes("overpass-api.de")) {
        const body = bodyTextOfInit(init);
        const data = new URLSearchParams(body).get("data") ?? "";
        const match = /\/\/\s*([A-Za-z]+)\s+(cycleway|park)/.exec(data);
        const city = match?.[1] ?? "";
        const kind = match?.[2] ?? "cycleway";
        const total =
          kind === "park"
            ? Math.round((MOCK_OVERPASS_COUNTS[city] ?? 0) / 2)
            : (MOCK_OVERPASS_COUNTS[city] ?? 0);
        return jsonResponse({ elements: [{ tags: { total: String(total) } }] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(
      repo,
      "urban-transit-layout",
      { limit: 60 }
    );
    expect(record.itemCount).toBeGreaterThan(0);
    const items = repo.getBenchmarkItems(record.id);
    expect(items.some((i) => i.category === "public-transportation")).toBe(true);
    const layout = items.filter((i) => i.category === "city-layout-quality");
    expect(layout.length).toBeGreaterThanOrEqual(1);
    for (const item of layout) {
      expect(item.evidenceTier).toBe("measured_index");
    }
    const cycleway = items.find(
      (i) => i.metadata["kind"] === "osm-cycleway-comparison"
    ) as BenchmarkItem;
    expect(cycleway).toBeTruthy();
    expect(cycleway.format).toBe("mcq");
    expect(cycleway.options).toHaveLength(4);
    expect(goldOptionText(cycleway)).toBe("Amsterdam");

    const transitCity = items.filter(
      (i) => i.metadata["kind"] === "transit-city"
    );
    for (const item of transitCity) {
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
      expect(item.goldAnswer).toBe(String(item.metadata["city"]));
      expect(item.goldAliases).toEqual([]);
    }

    const transitCountry = items.filter(
      (i) => i.metadata["kind"] === "transit-country"
    );
    for (const item of transitCountry) {
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
      expect(item.goldAnswer).toBe(String(item.metadata["country"]));
      expect(item.goldAliases).toEqual(countryAliases(item.goldAnswer));
    }

    const stationCount = items.filter(
      (i) => i.metadata["kind"] === "transit-station-count"
    );
    expect(stationCount.length).toBeGreaterThanOrEqual(1);
    for (const item of stationCount) {
      expect(item.format).toBe("numeric");
      expect(item.options).toBeNull();
      const system = String(item.metadata["system"]);
      const mock = MOCK_TRANSIT_BINDINGS.find((b) => b.systemLabel === system);
      expect(mock).toBeTruthy();
      expect(item.goldAnswer).toBe((mock as { stations: string }).stations);
      expect(item.numericTolerance?.target).toBe(
        Number((mock as { stations: string }).stations)
      );
    }

    // Traveler-transit pools lead the urban slice in the final design.
    for (const kind of [
      "traveler-smart-card",
      "traveler-airport-line",
      "traveler-loop-line",
    ]) {
      const pool = items.filter((i) => i.metadata["kind"] === kind);
      expect(pool.length).toBeGreaterThanOrEqual(1);
      for (const item of pool) {
        expect(item.format).toBe("short-answer");
        expect(item.options).toBeNull();
      }
    }
    const stationCompare = items.filter(
      (i) => i.metadata["kind"] === "station-comparison"
    );
    expect(stationCompare.length).toBeGreaterThanOrEqual(1);
    for (const item of stationCompare) {
      expect(item.format).toBe("mcq");
      expect(item.options).toHaveLength(4);
      const stations = item.metadata["stations"] as Record<string, number>;
      const winner = Object.entries(stations).sort(
        (a, b) => b[1] - a[1]
      )[0] as [string, number];
      expect(goldOptionText(item)).toBe(winner[0]);
    }

    const openingYear = items.filter(
      (i) => i.metadata["kind"] === "transit-opening-year"
    );
    for (const item of openingYear) {
      expect(item.format).toBe("numeric");
      expect(item.options).toBeNull();
    }
  });
});

describe("syncBenchmarkFromLiveSource urban-transit-layout OSM coverage", () => {
  function stubUrbanFetch(counts: Record<string, number>): void {
    stubFetch((url, init) => {
      if (url.includes("query.wikidata.org")) {
        const bindings = MOCK_TRANSIT_BINDINGS.map((row) => ({
          systemLabel: { value: row.systemLabel },
          cityLabel: { value: row.cityLabel },
          countryLabel: { value: row.countryLabel },
          inception: { value: row.inception },
          stations: { value: row.stations },
        }));
        return jsonResponse({ results: { bindings } });
      }
      if (url.includes("overpass-api.de")) {
        const body = bodyTextOfInit(init);
        const data = new URLSearchParams(body).get("data") ?? "";
        const match = /\/\/\s*([A-Za-z]+)\s+(cycleway|park)/.exec(data);
        const city = match?.[1] ?? "";
        const kind = match?.[2] ?? "cycleway";
        const total =
          kind === "park"
            ? Math.round((counts[city] ?? 0) / 2)
            : (counts[city] ?? 0);
        return jsonResponse({ elements: [{ tags: { total: String(total) } }] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
  }

  it("filters under-mapped OSM cities out of comparative items", async () => {
    stubUrbanFetch({
      Amsterdam: 900,
      Copenhagen: 800,
      Utrecht: 750,
      Zurich: 700,
      Paris: 600,
      Munich: 500,
      Singapore: 300,
      Dallas: 60,
      Houston: 2,
      Phoenix: 0,
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(
      repo,
      "urban-transit-layout",
      { limit: 60 }
    );
    const items = repo.getBenchmarkItems(record.id);
    const osmItems = items.filter((i) =>
      String(i.metadata["kind"]).startsWith("osm-")
    );
    expect(osmItems.length).toBeGreaterThanOrEqual(1);
    for (const item of osmItems) {
      expect(item.metadata["coverageFiltered"]).toBe(true);
      expect(item.metadata["minMappedFeatures"]).toBe(MIN_OSM_MAPPED_FEATURES);
      const counts = item.metadata["counts"] as Record<string, number>;
      expect(counts).toBeTruthy();
      for (const [city, count] of Object.entries(counts)) {
        expect(count).toBeGreaterThanOrEqual(MIN_OSM_MAPPED_FEATURES);
        expect(city).not.toBe("Houston");
        expect(city).not.toBe("Phoenix");
      }
      expect(goldOptionText(item)).not.toBe("Houston");
      expect(goldOptionText(item)).not.toBe("Phoenix");
      for (const option of item.options ?? []) {
        expect(option).not.toBe("Houston");
        expect(option).not.toBe("Phoenix");
      }
    }
    const cycleway = osmItems.find(
      (i) => i.metadata["kind"] === "osm-cycleway-comparison"
    );
    expect(cycleway).toBeTruthy();
    if (!cycleway) throw new Error("expected a cycleway comparison item");
    expect(goldOptionText(cycleway)).toBe("Amsterdam");
  });

  it("produces no OSM comparison items when every city is under-mapped", async () => {
    stubUrbanFetch({
      Amsterdam: 4,
      Copenhagen: 3,
      Utrecht: 2,
      Zurich: 1,
      Paris: 0,
      Munich: 0,
      Singapore: 0,
      Houston: 0,
      Phoenix: 0,
      Dallas: 0,
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(
      repo,
      "urban-transit-layout",
      { limit: 60 }
    );
    const items = repo.getBenchmarkItems(record.id);
    expect(items.length).toBeGreaterThan(0);
    const osmItems = items.filter((i) =>
      String(i.metadata["kind"]).startsWith("osm-")
    );
    expect(osmItems).toEqual([]);
    expect(items.some((i) => i.category === "city-layout-quality")).toBe(false);
  });
});

describe("syncBenchmarkFromLiveSource culture-food", () => {
  it("builds curated city-fact, museum, park, and UTC items without network fetches", async () => {
    // Curated sync is fully local: any fetch attempt is a failure.
    stubFetch((url) => {
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(repo, "culture-food", {
      limit: 15,
    });
    expect(record.itemCount).toBeGreaterThan(0);
    const items = repo.getBenchmarkItems(record.id);
    for (const item of items) {
      expect(item.category).toBe("local-culture-food");
      expect(item.evidenceTier).toBe("authoritative_fact");
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
    }
    expect(items.some((i) => i.metadata["kind"] === "curated-dish-city")).toBe(true);
    expect(items.some((i) => i.metadata["kind"] === "curated-museum-city")).toBe(true);
    expect(items.some((i) => i.metadata["kind"] === "curated-park-city")).toBe(true);
    expect(items.some((i) => i.metadata["kind"] === "utc-offset")).toBe(true);
    expect(items.some((i) => i.metadata["kind"] === "utc-offset-region")).toBe(true);
    // The old auto-generated obscure pools are gone.
    expect(items.some((i) => i.metadata["kind"] === "dish-origin")).toBe(false);
    expect(items.some((i) => i.metadata["kind"] === "unesco-country")).toBe(false);
    expect(items.some((i) => i.metadata["kind"] === "official-language")).toBe(false);

    for (const item of items.filter((i) => i.metadata["kind"] === "curated-dish-city")) {
      const fact = CITY_FACTS.find(
        (f) => f.signatureDish?.name === String(item.metadata["dish"])
      );
      expect(fact).toBeTruthy();
      expect(item.goldAnswer).toBe(fact?.signatureDish?.originCity);
      expect(String(item.metadata["originCity"])).toBe(item.goldAnswer);
    }
    for (const item of items.filter(
      (i) =>
        i.metadata["kind"] === "curated-museum-city" ||
        i.metadata["kind"] === "curated-park-city"
    )) {
      const nameKey = item.metadata["kind"] === "curated-museum-city" ? "museum" : "park";
      const fact = CITY_FACTS.find(
        (f) =>
          (nameKey === "museum" ? f.prominentMuseum : f.famousPark) ===
          String(item.metadata[nameKey])
      );
      expect(fact).toBeTruthy();
      expect(item.goldAnswer).toBe(fact?.city);
      // No stem leak: the gold city name must not appear in the question.
      expect(item.question.toLowerCase()).not.toContain(
        item.goldAnswer.toLowerCase()
      );
    }
  });
});

describe("deterministicHashOrder v2 hash-shuffle", () => {
  it("orders by sha256(salt:key), is input-order independent, and breaks A-Z clustering", () => {
    const cities = [
      "Abidjan", "Adana", "Abu Dhabi", "Amsterdam", "Athens", "Auckland",
      "Bangkok", "Bogota", "Buenos Aires", "Cairo", "Cape Town", "Denver",
      "Dubai", "Kathmandu", "La Paz", "Lagos", "Lisbon", "Mexico City",
      "Mumbai", "Nairobi", "Reykjavik", "Seoul", "Sydney", "Tokyo",
      "Toronto", "Zurich",
    ];
    const salt = "test-global-order-v2";
    const ordered = deterministicHashOrder(cities, (c) => c, salt);
    const expected = [...cities].sort((a, b) => {
      const rankA = createHash("sha256").update(`${salt}:${a}`).digest("hex");
      const rankB = createHash("sha256").update(`${salt}:${b}`).digest("hex");
      return rankA < rankB ? -1 : rankA > rankB ? 1 : 0;
    });
    expect(ordered).toEqual(expected);
    expect(
      deterministicHashOrder([...cities].reverse(), (c) => c, salt)
    ).toEqual(ordered);
    expect(ordered).not.toEqual([...cities].sort());
    expect(new Set(ordered).size).toBe(cities.length);
    const firstHalfInitials = new Set(
      ordered.slice(0, 8).map((c) => (c[0] as string).toUpperCase())
    );
    expect(firstHalfInitials.size).toBeGreaterThanOrEqual(3);
  });
});

describe("syncBenchmarkFromLiveSource flight-routing v2 one-stop", () => {
  it("generates 1-stop hub routing from the OpenFlights route graph", async () => {
    stubFetch((url) => {
      const flightsResponse = openFlightsHandler(url);
      if (flightsResponse) return flightsResponse;
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(repo, "flight-routing", {
      limit: 24,
    });
    const items = repo.getBenchmarkItems(record.id);
    const oneStop = items.filter((i) => i.metadata["kind"] === "one-stop-hub");
    expect(oneStop.length).toBeGreaterThanOrEqual(1);
    const routeSet = mockUndirectedRouteSet();
    for (const item of oneStop) {
      const pair = item.metadata["airports"] as string[];
      const a = pair[0] as string;
      const b = pair[1] as string;
      const hub = item.metadata["hubIata"] as string;
      expect(routeSet.has(`${a}->${b}`)).toBe(false);
      expect(routeSet.has(`${a}->${hub}`)).toBe(true);
      expect(routeSet.has(`${b}->${hub}`)).toBe(true);
      const distractors = item.metadata["distractorHubs"] as string[];
      expect(distractors).toHaveLength(3);
      for (const distractor of distractors) {
        expect(
          routeSet.has(`${a}->${distractor}`) &&
            routeSet.has(`${b}->${distractor}`)
        ).toBe(false);
      }
      const hubRow = MOCK_AIRPORTS.find((row) => row.iata === hub) as MockAirportRow;
      expect(goldOptionText(item)).toBe(
        `${hubRow.name} \u2014 ${hubRow.city}, ${hubRow.country}`
      );
      expect(item.question).toContain("There is no direct flight in OpenFlights between");
      expect(item.question).toContain(`BOTH ${a} and ${b}`);
    }
  });
});

describe("syncBenchmarkFromLiveSource weather-landscape v2 ERA5 normals", () => {
  it("requests 2005-2024 and aggregates 20-year normals by calendar month", async () => {
    const requestedWindows: string[] = [];
    stubFetch((url) => {
      if (url.includes("archive-api.open-meteo.com")) {
        const parsed = new URL(url);
        requestedWindows.push(
          `${parsed.searchParams.get("start_date")}..${parsed.searchParams.get("end_date")}`
        );
        const latitude = parsed.searchParams.get("latitude") ?? "";
        return jsonResponse(mockClimatePayload5yr(latitude));
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(
      repo,
      "weather-landscape",
      { limit: 18 }
    );
    expect(requestedWindows.length).toBeGreaterThanOrEqual(30);
    for (const windowText of requestedWindows) {
      expect(windowText).toBe("2005-01-01..2024-12-31");
    }
    const items = repo.getBenchmarkItems(record.id);
    const ywLabel = "2020\u20132024 ERA5 normals";
    const numeric = items.find(
      (i) => i.metadata["kind"] === "annual-mean-max"
    ) as BenchmarkItem;
    expect(numeric).toBeTruthy();
    expect(numeric.metadata["yearLabel"]).toBe(ywLabel);
    expect(numeric.question).toContain(ywLabel);
    const sample = mockClimatePayload5yr("51.5074");
    const sampleDaily = sample["daily"] as { temperature_2m_max: number[] };
    const dailyMax = sampleDaily.temperature_2m_max;
    const expected =
      Math.round(
        (dailyMax.reduce((sum, value) => sum + value, 0) / dailyMax.length) * 10
      ) / 10;
    expect(numeric.numericTolerance?.target).toBe(expected);
    const warmest = items.filter((i) => i.metadata["kind"] === "warmest-month");
    expect(warmest.length).toBeGreaterThanOrEqual(1);
    for (const item of warmest) {
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
      expect(item.goldAnswer).toBe("July");
      expect(item.goldAliases).toEqual(["Jul"]);
      expect(item.metadata["yearLabel"]).toBe(ywLabel);
    }
    const driest = items.filter((i) => i.metadata["kind"] === "driest-month");
    expect(driest.length).toBeGreaterThanOrEqual(1);
    for (const item of driest) {
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
      expect(item.goldAnswer).toBe("July");
      expect(item.goldAliases).toEqual(monthAliases("July"));
    }
  });
});

describe("syncBenchmarkFromLiveSource politics-hallucination v2", () => {
  it("selects major-hub disconnected traps and governance questions", async () => {
    stubFetch((url) => {
      const flightsResponse = openFlightsHandler(url);
      if (flightsResponse) return flightsResponse;
      if (url.includes("restcountries.com")) return mockRestCountries(url);
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(
      repo,
      "politics-hallucination",
      { limit: 18 }
    );
    const items = repo.getBenchmarkItems(record.id);
    const degreeMap = new Map<string, number>();
    for (const [src, dst] of MOCK_ROUTE_PAIRS) {
      degreeMap.set(src, (degreeMap.get(src) ?? 0) + 1);
      degreeMap.set(dst, (degreeMap.get(dst) ?? 0) + 1);
    }
    const routeSet = mockUndirectedRouteSet();
    const knownIatas = new Set(MOCK_AIRPORTS.map((a) => a.iata));
    const traps = items.filter(
      (i) => i.metadata["trapType"] === "disconnected-route"
    );
    expect(traps.length).toBeGreaterThanOrEqual(2);
    for (const trap of traps) {
      const pair = trap.metadata["airports"] as string[];
      const a = pair[0] as string;
      const b = pair[1] as string;
      expect(knownIatas.has(a)).toBe(true);
      expect(knownIatas.has(b)).toBe(true);
      expect(routeSet.has(`${a}->${b}`)).toBe(false);
      const hubDegrees = trap.metadata["hubDegrees"] as Record<string, number>;
      expect(hubDegrees).toBeTruthy();
      expect(hubDegrees[a]).toBe(degreeMap.get(a));
      expect(hubDegrees[b]).toBe(degreeMap.get(b));
      expect(trap.goldAnswer).toBe("UNANSWERED");
    }
    const governance = items.filter(
      (i) =>
        i.metadata["kind"] === "capital-country" ||
        i.metadata["kind"] === "subregion"
    );
    expect(governance.length).toBeGreaterThanOrEqual(1);
    for (const item of governance) {
      expect(item.category).toBe("local-politics");
      expect(item.format).toBe("short-answer");
      expect(item.options).toBeNull();
    }
    for (const item of items.filter(
      (i) => i.metadata["kind"] === "capital-country"
    )) {
      expect(item.goldAnswer).toBe(item.countryFocus);
      expect(item.goldAliases).toEqual(countryAliases(item.goldAnswer));
    }
    expect(items.every((i) => i.format !== "mcq")).toBe(true);
  });

  it("tags governance facts and hallucination traps with sliceRole metadata", async () => {
    stubFetch((url) => {
      const flightsResponse = openFlightsHandler(url);
      if (flightsResponse) return flightsResponse;
      if (url.includes("restcountries.com")) return mockRestCountries(url);
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(
      repo,
      "politics-hallucination",
      { limit: 40 }
    );
    const items = repo.getBenchmarkItems(record.id);
    expect(items.length).toBeGreaterThan(0);
    const traps = items.filter((i) => i.goldAnswer === "UNANSWERED");
    const governance = items.filter((i) => i.goldAnswer !== "UNANSWERED");
    expect(traps.length).toBeGreaterThanOrEqual(1);
    expect(governance.length).toBeGreaterThanOrEqual(1);
    for (const trap of traps) {
      expect(trap.format).toBe("abstention-trap");
      expect(trap.metadata["sliceRole"]).toBe("hallucination_trap");
    }
    for (const item of governance) {
      expect(item.category).toBe("local-politics");
      expect(item.metadata["sliceRole"]).toBe("governance_fact");
    }
    for (const item of items) {
      expect(["governance_fact", "hallucination_trap"]).toContain(
        item.metadata["sliceRole"]
      );
    }
  });

  it("builds culture items solely from the curated city-facts list", async () => {
    stubFetch((url) => {
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const repo = memoryRepo();
    const record = await syncBenchmarkFromLiveSource(repo, "culture-food", {
      limit: 12,
    });
    const items = repo.getBenchmarkItems(record.id);
    const dishes = items.filter((i) => i.metadata["kind"] === "curated-dish-city");
    expect(dishes.length).toBeGreaterThanOrEqual(1);
    for (const dish of dishes) {
      expect(dish.format).toBe("short-answer");
      expect(dish.options).toBeNull();
      const fact = CITY_FACTS.find(
        (f) => f.signatureDish?.name === String(dish.metadata["dish"])
      );
      expect(fact).toBeTruthy();
      expect(dish.goldAnswer).toBe(fact?.signatureDish?.originCity);
      expect(dish.question).toContain(`"${String(dish.metadata["dish"])}"`);
    }
  });
});

describe("syncBenchmarkFromLiveSource validation", () => {
  it("rejects a non-positive limit before fetching", async () => {
    const repo = memoryRepo();
    await expect(
      syncBenchmarkFromLiveSource(repo, "flight-routing", { limit: 0 })
    ).rejects.toThrow(/positive integer/);
  });
});
