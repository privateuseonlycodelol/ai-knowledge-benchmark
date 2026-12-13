import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { gradeCountryQuiz } from "../src/lib/engine/country-quiz";
import { parsePackResponses } from "../src/lib/engine/pack";
import type {
  CountryQuizItem,
  CountryQuizRecord,
} from "../src/lib/domain/types";

const BENCH_DIR = path.join(
  process.cwd(),
  "benchmarks",
  "south-korea-hard-199"
);
const EXPECTED_SHA256 =
  "01c9d5755985914cb7d0f12c605ebddadaa960b662b83ef71acb5780d2edcbeb";
const QUIZ_ID = "0ba080b1-217e-4f83-8c61-c46c10b9afc1";

interface QuestionRow {
  upstreamId: string;
  benchmarkSlug: CountryQuizItem["benchmarkSlug"];
  question: string;
  options: string[] | null;
  goldAnswer: string;
  goldAliases: string[];
  category: CountryQuizItem["category"];
  evidenceTier: CountryQuizItem["evidenceTier"];
  cityFocus: string | null;
  countryFocus: string;
  format: CountryQuizItem["format"];
  numericTolerance?: CountryQuizItem["numericTolerance"];
  metadata: Record<string, unknown>;
}

function loadRows(): QuestionRow[] {
  return readFileSync(path.join(BENCH_DIR, "questions.jsonl"), "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as QuestionRow);
}

function loadPackIds(): Map<number, string> {
  const text = readFileSync(path.join(BENCH_DIR, "prompt-pack.txt"), "utf8");
  const ids = new Map<number, string>();
  for (const match of text.matchAll(/\[Q(\d+) \| ITEM:([^\]]+)\]/g)) {
    ids.set(Number(match[1]), match[2] ?? "");
  }
  return ids;
}

function loadItems(): CountryQuizItem[] {
  const packIds = loadPackIds();
  return loadRows().map((row, idx) => ({
    id: packIds.get(idx + 1) ?? "",
    quizId: QUIZ_ID,
    position: idx + 1,
    benchmarkSlug: row.benchmarkSlug,
    question: row.question,
    options: row.options,
    goldAnswer: row.goldAnswer,
    goldAliases: row.goldAliases,
    category: row.category,
    evidenceTier: row.evidenceTier,
    cityFocus: row.cityFocus,
    countryFocus: row.countryFocus,
    format: row.format,
    numericTolerance: row.numericTolerance ?? null,
    metadata: row.metadata,
  }));
}

const quiz: CountryQuizRecord = {
  id: QUIZ_ID,
  title: "South Korea Hard District & Topography Quiz (199 Questions)",
  countryCode: "KR",
  countryName: "South Korea",
  description: "Hard-tier district topography quiz for South Korea.",
  categories: [
    "landscape-geography",
    "local-culture-food",
    "city-layout-quality",
    "local-politics",
    "flight-routing",
    "public-transportation",
  ],
  itemCount: 199,
  sha256: EXPECTED_SHA256,
  sourceSummary:
    "OpenFlights · District Topography & Urban Geography · Wikidata Spatial Graph · Curated City Facts · Synced Benchmark DB",
  createdAt: "2026-12-13T23:12:00+09:00",
  updatedAt: "2026-12-13T23:12:00+09:00",
};

const RUN_FILES = {
  low: "gemini-4-neon-low.txt",
  medium: "gemini-4-neon-medium.txt",
  high: "gemini-4-neon-high.txt",
  "ember-max": "muse-ember-1-1-max.txt",
  "ember-medium": "muse-ember-1-1-medium.txt",
  "opus-medium": "claude-opus-5-5-medium.txt",
} as const;

function loadRun(effort: keyof typeof RUN_FILES): string {
  return readFileSync(
    path.join(BENCH_DIR, "responses", RUN_FILES[effort]),
    "utf8"
  );
}

describe("South Korea Hard 199 gold key", () => {
  it("contains 199 items whose canonical SHA-256 matches the quiz checksum", () => {
    const rows = loadRows();
    expect(rows).toHaveLength(199);
    const payload = rows.map((row) => ({
      q: row.question,
      o: row.options,
      a: row.goldAnswer,
      c: row.category,
      f: row.format,
    }));
    const sha256 = createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");
    expect(sha256).toBe(EXPECTED_SHA256);
    expect(
      new Set(rows.map((row) => row.metadata.quizId as string))
    ).toEqual(new Set([QUIZ_ID]));
  });

  it("matches the prompt pack item ids and questions by position", () => {
    const rows = loadRows();
    const packIds = loadPackIds();
    const packText = readFileSync(
      path.join(BENCH_DIR, "prompt-pack.txt"),
      "utf8"
    );
    expect(packIds.size).toBe(199);
    rows.forEach((row, idx) => {
      const upstreamPrefix = row.upstreamId.split("-").pop() ?? "";
      expect((packIds.get(idx + 1) ?? "").startsWith(upstreamPrefix)).toBe(true);
      expect(packText).toContain(row.question);
    });
  });
});

describe("Gemini 4 Neon runs on South Korea Hard 199", () => {
  const items = loadItems();

  it("parses all 199 answers from each raw run file", () => {
    for (const effort of [
      "low",
      "medium",
      "high",
      "ember-max",
      "ember-medium",
      "opus-medium",
    ] as const) {
      const parsed = parsePackResponses(
        loadRun(effort),
        items.map((item) => ({ index: item.position, itemId: item.id }))
      );
      expect(parsed.size).toBe(199);
    }
  });

  it("differs between efforts only at the expected positions", () => {
    const answers = (effort: keyof typeof RUN_FILES) => {
      const parsed = parsePackResponses(
        loadRun(effort),
        items.map((item) => ({ index: item.position, itemId: item.id }))
      );
      return items.map((item) => parsed.get(item.id) ?? "");
    };
    const low = answers("low");
    const medium = answers("medium");
    const high = answers("high");
    const diffPositions = (a: string[], b: string[]) =>
      a.flatMap((value, idx) => (value === b[idx] ? [] : [idx + 1]));
    expect(diffPositions(low, medium)).toEqual([17, 30, 49, 83, 99, 111, 116]);
    expect(diffPositions(medium, high)).toEqual([1, 5, 116, 168]);
  });

  it("grades to the pinned scores via the repo grading engine", () => {
    const expected = {
      low: { correct: 190, incorrect: 4, unanswered: 5, accuracyPct: 95.48, traps: 8 },
      medium: { correct: 194, incorrect: 2, unanswered: 3, accuracyPct: 97.49, traps: 8 },
      high: { correct: 196, incorrect: 3, unanswered: 0, accuracyPct: 98.49, traps: 8 },
      "ember-max": { correct: 165, incorrect: 11, unanswered: 23, accuracyPct: 82.91, traps: 6 },
      "ember-medium": { correct: 171, incorrect: 10, unanswered: 18, accuracyPct: 85.93, traps: 7 },
      "opus-medium": { correct: 187, incorrect: 3, unanswered: 9, accuracyPct: 93.97, traps: 8 },
    } as const;

    for (const effort of [
      "low",
      "medium",
      "high",
      "ember-max",
      "ember-medium",
      "opus-medium",
    ] as const) {
      const report = gradeCountryQuiz(quiz, items, {
        rawOutput: loadRun(effort),
      });
      expect(report.parsedCount).toBe(199);
      expect(report.breakdown.correct).toBe(expected[effort].correct);
      expect(report.breakdown.incorrect).toBe(expected[effort].incorrect);
      expect(report.breakdown.unanswered).toBe(expected[effort].unanswered);
      expect(report.breakdown.accuracyPct).toBe(
        expected[effort].accuracyPct
      );
      const traps = report.itemResults.filter(
        (result) => result.format === "abstention-trap"
      );
      expect(traps).toHaveLength(8);
      expect(
        traps.filter((result) => result.outcome === "correct")
      ).toHaveLength(expected[effort].traps);
    }
  });

  it("matches the committed graded report", () => {
    const report = JSON.parse(
      readFileSync(
        path.join(process.cwd(), "benchmarks", "south-korea-hard-199.json"),
        "utf8"
      )
    ) as {
      sha256: string;
      results: Array<{ effort: string; correct: number }>;
    };
    expect(report.sha256).toBe(EXPECTED_SHA256);
    expect(report.results.map((result) => result.effort)).toEqual([
      "high",
      "medium",
      "low",
      "medium",
      "medium",
      "max",
    ]);
    expect(report.results.map((result) => result.correct)).toEqual([
      196, 194, 190, 187, 171, 165,
    ]);
  });
});
