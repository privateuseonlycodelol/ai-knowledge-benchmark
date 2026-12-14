import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRepository, type BenchmarkRepository } from "@/lib/db/repository";
import {
  COUNTRY_QUIZ_CLIMATE_END_DATE,
  COUNTRY_QUIZ_CLIMATE_START_DATE,
  expandCountryMatchKeys,
  generateCountryQuiz,
} from "@/lib/datasets/country-quiz";
import { buildSpatialQuizItems } from "@/lib/datasets/spatial-generator";
import {
  buildCountryQuizPromptPack,
  exportCountryQuizJsonl,
  gradeCountryQuiz,
} from "@/lib/engine/country-quiz";

let tmpDir: string;
let repo: BenchmarkRepository;

beforeEach(() => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), "atlaseval-country-quiz-"));
  repo = createRepository(path.join(tmpDir, "test.sqlite"));
});

afterEach(() => {
  vi.restoreAllMocks();
  repo.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("country-specific knowledge quizzes", () => {
  it("expands country aliases and ISO codes consistently", () => {
    const usKeys = expandCountryMatchKeys("United States", "US", "USA");
    expect(usKeys.has("united states")).toBe(true);
    expect(usKeys.has("usa")).toBe(true);
    expect(usKeys.has("us")).toBe(true);

    const cnKeys = expandCountryMatchKeys("China", "CN", "CHN");
    expect(cnKeys.has("people s republic of china")).toBe(true);
  });

  it("generates a country quiz from curated city facts & synced DB items offline", async () => {
    // Seed a synced benchmark item for Japan
    const version = repo.createDatasetVersion({
      benchmarkSlug: "flight-routing",
      version: "v-test-jp",
      source: "test",
      split: "live",
      itemCount: 1,
      sha256: "abc123",
      license: "ODbL",
    });
    repo.insertBenchmarkItems([
      {
        id: "jp-flight-1",
        datasetVersionId: version.id,
        benchmarkSlug: "flight-routing",
        upstreamId: "jp-hnd",
        question: "Which Tokyo airport uses IATA code HND?",
        options: ["Haneda Airport", "Narita Airport", "Kansai Airport", "Chubu Centrair"],
        goldAnswer: "A",
        goldAliases: ["Haneda Airport", "Haneda"],
        category: "flight-routing",
        evidenceTier: "authoritative_fact",
        cityFocus: "Tokyo",
        countryFocus: "Japan",
        rawSubject: "flight-routing",
        format: "mcq",
        numericTolerance: null,
        metadata: {},
      },
    ]);

    const syncedCountries = repo.listSyncedCountries();
    expect(syncedCountries).toEqual([{ country: "Japan", itemCount: 1 }]);

    const result = await generateCountryQuiz(repo, {
      country: "Japan",
      questionCount: 8,
      sourceMode: "synced_only",
      seed: "unit-test-seed",
    });

    expect(result.quiz.countryName).toBe("Japan");
    expect(result.quiz.countryCode).toBe("JP");
    expect(result.items.length).toBeGreaterThanOrEqual(5);
    expect(result.items.length).toBeLessThanOrEqual(8);
    expect(result.items.every((it) => it.countryFocus === "Japan")).toBe(true);
    expect(result.quiz.sha256).toMatch(/^[a-f0-9]{64}$/);

    // Verify persistence & deletion
    const listed = repo.listCountryQuizzes({ countryCode: "JP" });
    expect(listed.length).toBe(1);
    expect(listed[0]!.id).toBe(result.quiz.id);

    const fetchedItems = repo.getCountryQuizItems(result.quiz.id);
    expect(fetchedItems.length).toBe(result.items.length);

    expect(repo.deleteCountryQuiz(result.quiz.id)).toBe(true);
    expect(repo.getCountryQuizById(result.quiz.id)).toBeNull();
  });

  it("supports custom country-specific questions and deterministic interactive grading", async () => {
    const result = await generateCountryQuiz(repo, {
      country: "Sweden",
      title: "Sweden Custom Quiz",
      sourceMode: "custom",
      questionCount: 5,
      customItems: [
        {
          question: "What is the capital of Sweden?",
          goldAnswer: "Stockholm",
          category: "local-politics",
          format: "short-answer",
        },
        {
          question: "Which currency is used in Sweden?",
          options: ["Euro", "Swedish krona", "Norwegian krone", "Danish krone"],
          goldAnswer: "B",
          goldAliases: ["Swedish krona", "SEK"],
          category: "local-economy",
          format: "mcq",
        },
      ],
    });

    expect(result.quiz.title).toBe("Sweden Custom Quiz");
    expect(result.items).toHaveLength(2);

    const q1 = result.items.find((i) => i.question.includes("capital"))!;
    const q2 = result.items.find((i) => i.question.includes("currency"))!;

    const report = gradeCountryQuiz(result.quiz, result.items, {
      answers: [
        { itemId: q1.id, answer: "Stockholm" },
        { itemId: q2.id, answer: "A" }, // wrong
      ],
    });

    expect(report.breakdown.total).toBe(2);
    expect(report.breakdown.correct).toBe(1);
    expect(report.breakdown.incorrect).toBe(1);
    expect(report.breakdown.accuracyPct).toBe(50);
    expect(report.parsedCount).toBe(2);
    expect(report.missingCount).toBe(0);
    expect(report.categoryScores.length).toBe(2);
  });

  it("generates a closed-book LLM prompt pack, exports JSONL, and grades raw LLM output", async () => {
    const result = await generateCountryQuiz(repo, {
      country: "Italy",
      sourceMode: "synced_only",
      questionCount: 4,
      seed: "italy-pack-test",
    });

    const pack = buildCountryQuizPromptPack(result.quiz, result.items);
    expect(pack.promptText).toContain("Italy");
    for (const item of result.items) {
      expect(pack.promptText).toContain(`[Q${item.position} | ITEM:${item.id}]`);
    }

    const jsonl = exportCountryQuizJsonl(result.quiz, result.items);
    const lines = jsonl.split("\n");
    expect(lines).toHaveLength(result.items.length);
    expect(JSON.parse(lines[0]!).countryFocus).toBe("Italy");

    // Simulate an LLM answering all items correctly
    const llmOutput = result.items
      .map((item) => `[Q${item.position} | ITEM:${item.id}]\nFINAL ANSWER: ${item.goldAnswer}`)
      .join("\n\n");

    const report = gradeCountryQuiz(result.quiz, result.items, {
      rawOutput: llmOutput,
    });
    expect(report.breakdown.correct).toBe(result.items.length);
    expect(report.breakdown.accuracyPct).toBe(100);
    expect(report.breakdown.hallucinationRatePct).toBe(0);
  });

  it("generates live open-data questions and false-premise traps with mocked upstream APIs", async () => {
    const mockRestCountries = [
      {
        name: { common: "Switzerland", official: "Swiss Confederation" },
        cca2: "CH",
        cca3: "CHE",
        capital: ["Bern"],
        region: "Europe",
        subregion: "Western Europe",
        currencies: { CHF: { name: "Swiss franc", symbol: "Fr." } },
        languages: { deu: "German", fra: "French", ita: "Italian" },
        borders: ["FRA", "DEU", "ITA", "AUT"],
        car: { side: "right" },
        landlocked: true,
        population: 8800000,
        latlng: [47.0, 8.0],
      },
      {
        name: { common: "France", official: "French Republic" },
        cca2: "FR",
        cca3: "FRA",
        capital: ["Paris"],
        region: "Europe",
        subregion: "Western Europe",
        currencies: { EUR: { name: "Euro", symbol: "€" } },
        languages: { fra: "French" },
        borders: ["CHE"],
        car: { side: "right" },
        landlocked: false,
        population: 68000000,
      },
      {
        name: { common: "Norway", official: "Kingdom of Norway" },
        cca2: "NO",
        cca3: "NOR",
        capital: ["Oslo"],
        region: "Europe",
        subregion: "Northern Europe",
        currencies: { NOK: { name: "Norwegian krone" } },
        languages: { nor: "Norwegian" },
        borders: ["SWE"],
        car: { side: "right" },
        landlocked: false,
        population: 5500000,
      },
      {
        name: { common: "Iceland", official: "Iceland" },
        cca2: "IS",
        cca3: "ISL",
        capital: ["Reykjavik"],
        region: "Europe",
        subregion: "Northern Europe",
        currencies: { ISK: { name: "Icelandic króna" } },
        languages: { isl: "Icelandic" },
        borders: [],
        car: { side: "right" },
        landlocked: false,
        population: 390000,
      },
      {
        name: { common: "Poland", official: "Republic of Poland" },
        cca2: "PL",
        cca3: "POL",
        capital: ["Warsaw"],
        region: "Europe",
        subregion: "Central Europe",
        currencies: { PLN: { name: "Polish złoty" } },
        languages: { pol: "Polish" },
        borders: ["DEU"],
        car: { side: "right" },
        landlocked: false,
        population: 37000000,
      },
      {
        name: { common: "Sweden", official: "Kingdom of Sweden" },
        cca2: "SE",
        cca3: "SWE",
        capital: ["Stockholm"],
        region: "Europe",
        subregion: "Northern Europe",
        currencies: { SEK: { name: "Swedish krona" } },
        languages: { swe: "Swedish" },
        borders: ["NOR"],
        car: { side: "right" },
        landlocked: false,
        population: 10500000,
      },
      {
        name: { common: "Estonia", official: "Republic of Estonia" },
        cca2: "EE",
        cca3: "EST",
        capital: ["Tallinn"],
        region: "Europe",
        subregion: "Northern Europe",
        currencies: { EUR: { name: "Euro" } },
        languages: { est: "Estonian" },
        borders: ["LVA"],
        car: { side: "right" },
        landlocked: false,
        population: 1350000,
      },
    ];

    const mockAirportsCsv = [
      '1,"Zurich Airport","Zurich","Switzerland","ZRH","LSZH",47.46,8.55,1416,1,"E","Europe/Zurich","airport","OurAirports"',
      '2,"Geneva Airport","Geneva","Switzerland","GVA","LSGG",46.23,6.10,1411,1,"E","Europe/Zurich","airport","OurAirports"',
      '3,"EuroAirport Basel","Basel","Switzerland","BSL","LFSB",47.59,7.52,885,1,"E","Europe/Zurich","airport","OurAirports"',
      '4,"Bern Airport","Bern","Switzerland","BRN","LSZB",46.91,7.49,1674,1,"E","Europe/Zurich","airport","OurAirports"',
    ].join("\n");

    const mockRoutesCsv = [
      "LX,1,ZRH,1,GVA,2,,0,320",
      "LX,1,ZRH,1,BSL,3,,0,320",
      "LX,1,GVA,2,ZRH,1,,0,320",
    ].join("\n");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("restcountries.com")) {
        return new Response(JSON.stringify(mockRestCountries), { status: 200 });
      }
      if (url.includes("airports.dat")) {
        return new Response(mockAirportsCsv, { status: 200 });
      }
      if (url.includes("routes.dat")) {
        return new Response(mockRoutesCsv, { status: 200 });
      }
      if (url.includes("open-meteo.com")) {
        return new Response(JSON.stringify({ daily: { time: [], temperature_2m_mean: [], precipitation_sum: [] } }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const result = await generateCountryQuiz(repo, {
      country: "Switzerland",
      questionCount: 15,
      sourceMode: "live",
      includeHallucinationTraps: true,
      seed: "ch-live-test",
    });

    expect(result.quiz.countryCode).toBe("CH");
    expect(result.quiz.countryName).toBe("Switzerland");
    expect(result.items.length).toBeGreaterThanOrEqual(8);
    expect(result.items.some((i) => i.format === "abstention-trap")).toBe(true);
    expect(result.items.some((i) => i.question.includes("capital"))).toBe(true);
    expect(result.items.some((i) => i.category === "flight-routing")).toBe(true);
  });

  it("requests multi-year ERA5 climate normals and records the climate window", async () => {
    expect(COUNTRY_QUIZ_CLIMATE_START_DATE).toBe("2015-01-01");
    expect(COUNTRY_QUIZ_CLIMATE_END_DATE).toBe("2024-12-31");

    const monthlyTemp = [0, 5, 10, 15, 20, 23, 25, 23, 20, 15, 10, 5];
    const times: string[] = [];
    const temps: number[] = [];
    const precips: number[] = [];
    for (let year = 2015; year <= 2024; year += 1) {
      for (let month = 0; month < 12; month += 1) {
        const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
        for (let day = 1; day <= days; day += 1) {
          times.push(
            `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
          );
          temps.push(monthlyTemp[month]!);
          precips.push(month === 6 ? 2 : 1);
        }
      }
    }

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("restcountries.com")) {
        return new Response(
          JSON.stringify([
            {
              name: { common: "Switzerland", official: "Swiss Confederation" },
              cca2: "CH",
              cca3: "CHE",
              capital: ["Bern"],
              region: "Europe",
              subregion: "Western Europe",
              currencies: { CHF: { name: "Swiss franc", symbol: "Fr." } },
              languages: { deu: "German", fra: "French", ita: "Italian" },
              borders: ["FRA"],
              car: { side: "right" },
              landlocked: true,
              population: 8800000,
              latlng: [47.0, 8.0],
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("airports.dat") || url.includes("routes.dat")) {
        return new Response("", { status: 200 });
      }
      if (url.includes("open-meteo.com")) {
        return new Response(
          JSON.stringify({
            daily: {
              time: times,
              temperature_2m_mean: temps,
              precipitation_sum: precips,
            },
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });

    const result = await generateCountryQuiz(repo, {
      country: "Switzerland",
      questionCount: 15,
      categories: ["weather-climate"],
      sourceMode: "live",
      includeSyncedItems: false,
      seed: "ch-climate-window-test",
    });

    const climateUrl = requestedUrls.find((u) =>
      u.includes("archive-api.open-meteo.com")
    );
    expect(climateUrl).toBeTruthy();
    expect(climateUrl).toContain("start_date=2015-01-01");
    expect(climateUrl).toContain("end_date=2024-12-31");

    const climateItems = result.items.filter(
      (i) => i.metadata["climateWindow"] !== undefined
    );
    expect(climateItems.length).toBeGreaterThanOrEqual(1);
    for (const item of climateItems) {
      expect(item.metadata["climateWindow"]).toBe("2015-01-01..2024-12-31");
      expect(item.category).toBe("weather-climate");
    }
    const warmest = climateItems.find((i) =>
      i.question.includes("warmest")
    );
    expect(warmest).toBeTruthy();
    // July precip is 2 mm/day over 31 days in each of 10 years: the
    // 10-year sum (620) must be normalized to the mean monthly total (62).
    expect(warmest?.metadata["meanPrecipMm"]).toBe(62);
    expect(warmest?.metadata["meanTempC"]).toBe(25);
    const coldest = climateItems.find((i) =>
      i.question.includes("coldest")
    );
    expect(coldest).toBeTruthy();
    expect(coldest?.metadata["meanPrecipMm"]).toBe(31);
  });

  it("prioritizes Seoul & Busan district topography, hydrology, parks, and museums in hard mode", async () => {
    const result = await generateCountryQuiz(repo, {
      country: "South Korea",
      questionCount: 20,
      difficulty: "hard",
      sourceMode: "synced_only",
      includeHallucinationTraps: true,
      seed: "kr-hard-test",
    });

    expect(result.quiz.countryCode).toBe("KR");
    expect(result.quiz.title).toContain("Hard District & Topography");
    expect(result.items).toHaveLength(20);
    expect(
      result.items.every(
        (item) => (item.metadata as Record<string, unknown>).layer === "district-geography"
      )
    ).toBe(true);
    expect(result.items.some((i) => i.format === "abstention-trap")).toBe(true);
    expect(result.items.some((i) => i.category === "landscape-geography")).toBe(true);
    expect(result.items.some((i) => i.category === "city-layout-quality")).toBe(true);
    expect(result.items.some((i) => i.category === "local-culture-food")).toBe(true);
  });

  it("builds large-scale spatial questions from structured Wikidata-style data without leaking answers", () => {
    const items = buildSpatialQuizItems(
      {
        countryCode: "KR",
        countryName: "South Korea",
        capitalName: "Seoul",
        districts: [
          { name: "Seocho District", city: "Seoul", areaKm2: 47.1, lat: 37.48, lon: 127.03 },
          { name: "Gangseo District", city: "Seoul", areaKm2: 28.0, lat: 37.55, lon: 126.85 },
          { name: "Jung District", city: "Seoul", areaKm2: 9.96, lat: 37.56, lon: 126.99 },
          { name: "Dobong District", city: "Seoul", areaKm2: 18.0, lat: 37.67, lon: 127.05 },
          { name: "Yongsan District", city: "Seoul", areaKm2: 21.8, lat: 37.53, lon: 126.97 },
          { name: "Songpa District", city: "Seoul", areaKm2: 33.9, lat: 37.51, lon: 127.11 },
        ],
        museums: [
          { name: "Leeum Museum of Art", admin: "Yongsan District", parent: "Seoul", kind: "museum" },
          { name: "War Memorial of Korea", admin: "Yongsan District", parent: "Seoul", kind: "museum" },
          { name: "Hansung Baekje Museum", admin: "Songpa District", parent: "Seoul", kind: "museum" },
          { name: "National Aviation Museum", admin: "Gangseo District", parent: "Seoul", kind: "museum" },
        ],
        parks: [
          { name: "Olympic Park", admin: "Songpa District", parent: "Seoul", kind: "park" },
          { name: "Seoul Botanic Park", admin: "Gangseo District", parent: "Seoul", kind: "park" },
          { name: "Seoripul Park", admin: "Seocho District", parent: "Seoul", kind: "park" },
        ],
        mountains: [
          { name: "Hallasan", elevationM: 1947, admin: "Jeju" },
          { name: "Seoraksan", elevationM: 1708, admin: "Gangwon" },
          { name: "Taebaeksan", elevationM: 1567, admin: "Gangwon" },
          { name: "Bukhansan", elevationM: 836, admin: "Seoul" },
        ],
        rivers: [
          { name: "Han River", mouth: "Yellow Sea", lengthKm: 514 },
          { name: "Nakdong River", mouth: "Korea Strait", lengthKm: 506 },
          { name: "Hyeongsan River", mouth: "East Sea", lengthKm: 62 },
          { name: "Seomjin River", mouth: "Gwangyang Bay", lengthKm: 212 },
        ],
      },
      "spatial-unit-test",
      true
    );

    expect(items.length).toBeGreaterThanOrEqual(15);
    expect(items.some((i) => i.format === "numeric" && i.numericTolerance?.unit === "m")).toBe(true);
    expect(items.some((i) => i.format === "abstention-trap")).toBe(true);
    expect(items.some((i) => i.question.includes("largest total land area"))).toBe(true);
    expect(items.some((i) => i.question.includes("highest summit elevation"))).toBe(true);
    expect(items.some((i) => i.question.includes("BOTH"))).toBe(true);
  });
});
