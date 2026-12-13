/**
 * Grades the three Gemini 4 Neon runs (low / medium / high reasoning) on the
 * South Korea Hard District & Topography Quiz (199 questions) and writes
 * benchmarks/south-korea-hard-199.json.
 *
 * Gold key: benchmarks/south-korea-hard-199/questions.jsonl (quizId
 * 0ba080b1-217e-4f83-8c61-c46c10b9afc1, canonical SHA-256
 * 01c9d5755985914cb7d0f12c605ebddadaa960b662b83ef71acb5780d2edcbeb).
 * Grading reuses the repo engine (gradeCountryQuiz -> gradeBenchmarkItem),
 * so scores are identical to the /quizzes grade endpoint.
 *
 * Run: npm run grade:korea-hard-199
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gradeCountryQuiz } from "../src/lib/engine/country-quiz";
import type {
  CountryQuizItem,
  CountryQuizRecord,
  EvaluationCategory,
} from "../src/lib/domain/types";

const ROOT = process.cwd();
const BENCH_DIR = path.join(ROOT, "benchmarks", "south-korea-hard-199");
const EXPECTED_SHA256 =
  "01c9d5755985914cb7d0f12c605ebddadaa960b662b83ef71acb5780d2edcbeb";
const QUIZ_ID = "0ba080b1-217e-4f83-8c61-c46c10b9afc1";
const QUIZ_TITLE =
  "South Korea Hard District & Topography Quiz (199 Questions)";

interface QuestionRow {
  upstreamId: string;
  benchmarkSlug: CountryQuizItem["benchmarkSlug"];
  question: string;
  options: string[] | null;
  goldAnswer: string;
  goldAliases: string[];
  category: EvaluationCategory;
  evidenceTier: CountryQuizItem["evidenceTier"];
  cityFocus: string | null;
  countryFocus: string;
  format: CountryQuizItem["format"];
  numericTolerance?: CountryQuizItem["numericTolerance"];
  metadata: Record<string, unknown>;
}

const RUNS = [
  {
    id: "gemini-4-neon-low",
    label: "Gemini 4 Neon (low)",
    modelId: "gemini-4-neon",
    effort: "low",
    reasoningSetting: "thought_level: low",
    responseFile: "benchmarks/south-korea-hard-199/responses/gemini-4-neon-low.txt",
  },
  {
    id: "gemini-4-neon-medium",
    label: "Gemini 4 Neon (medium)",
    modelId: "gemini-4-neon",
    effort: "medium",
    reasoningSetting: "thought_level: medium",
    responseFile:
      "benchmarks/south-korea-hard-199/responses/gemini-4-neon-medium.txt",
  },
  {
    id: "gemini-4-neon-high",
    label: "Gemini 4 Neon (high)",
    modelId: "gemini-4-neon",
    effort: "high",
    reasoningSetting: "thought_level: high",
    responseFile: "benchmarks/south-korea-hard-199/responses/gemini-4-neon-high.txt",
  },
  {
    id: "muse-ember-1-1-max",
    label: "Muse Ember 1.1 (max)",
    modelId: "muse-ember-1.1",
    effort: "max",
    reasoningSetting: "reasoningEffort: max",
    responseFile: "benchmarks/south-korea-hard-199/responses/muse-ember-1-1-max.txt",
  },
  {
    id: "muse-ember-1-1-medium",
    label: "Muse Ember 1.1 (medium)",
    modelId: "muse-ember-1.1",
    effort: "medium",
    reasoningSetting: "reasoningEffort: medium",
    responseFile:
      "benchmarks/south-korea-hard-199/responses/muse-ember-1-1-medium.txt",
  },
  {
    id: "claude-opus-5-5-medium",
    label: "Claude Opus 5.5 (medium)",
    modelId: "claude-opus-5-5",
    effort: "medium",
    reasoningSetting: "effort: medium (provider default)",
    responseFile:
      "benchmarks/south-korea-hard-199/responses/claude-opus-5-5-medium.txt",
  },
] as const;

function canonicalSha256(rows: QuestionRow[]): string {
  const payload = rows.map((row) => ({
    q: row.question,
    o: row.options,
    a: row.goldAnswer,
    c: row.category,
    f: row.format,
  }));
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function loadPromptPackItemIds(): Map<number, string> {
  const text = readFileSync(path.join(BENCH_DIR, "prompt-pack.txt"), "utf8");
  const ids = new Map<number, string>();
  for (const match of text.matchAll(/\[Q(\d+) \| ITEM:([^\]]+)\]/g)) {
    ids.set(Number(match[1]), match[2] ?? "");
  }
  return ids;
}

function loadItems(): CountryQuizItem[] {
  const rows = readFileSync(
    path.join(BENCH_DIR, "questions.jsonl"),
    "utf8"
  )
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as QuestionRow);

  const sha256 = canonicalSha256(rows);
  if (sha256 !== EXPECTED_SHA256) {
    throw new Error(
      `Gold key SHA-256 mismatch: got ${sha256}, expected ${EXPECTED_SHA256}`
    );
  }

  const packIds = loadPromptPackItemIds();
  return rows.map((row, idx) => {
    const position = idx + 1;
    const upstreamPrefix = row.upstreamId.split("-").pop() ?? "";
    const itemId = packIds.get(position) ?? "";
    if (!itemId.startsWith(upstreamPrefix)) {
      throw new Error(
        `Item ${position}: prompt-pack id ${itemId} does not match upstream ${row.upstreamId}`
      );
    }
    return {
      id: itemId,
      quizId: QUIZ_ID,
      position,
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
    };
  });
}

function main(): void {
  const items = loadItems();
  const categories = Array.from(
    new Set(items.map((item) => item.category))
  ) as EvaluationCategory[];
  const quiz: CountryQuizRecord = {
    id: QUIZ_ID,
    title: QUIZ_TITLE,
    countryCode: "KR",
    countryName: "South Korea",
    description:
      "Hard-tier district topography, hydrology, green-space, and museum geography quiz for South Korea.",
    categories,
    itemCount: items.length,
    sha256: EXPECTED_SHA256,
    sourceSummary:
      "OpenFlights · District Topography & Urban Geography · Wikidata Spatial Graph · Curated City Facts · Synced Benchmark DB",
    createdAt: "2026-12-13T23:12:00+09:00",
    updatedAt: "2026-12-13T23:12:00+09:00",
  };

  const formats: Record<string, number> = {};
  for (const item of items) {
    formats[item.format] = (formats[item.format] ?? 0) + 1;
  }

  const results = RUNS.map((run) => {
    const rawOutput = readFileSync(path.join(ROOT, run.responseFile), "utf8");
    const report = gradeCountryQuiz(quiz, items, { rawOutput });
    if (report.parsedCount !== items.length) {
      throw new Error(
        `${run.id}: parsed ${report.parsedCount}/${items.length} answers`
      );
    }

    const byFormat: Record<
      string,
      { correct: number; incorrect: number; unanswered: number; total: number }
    > = {};
    for (const result of report.itemResults) {
      const bucket = (byFormat[result.format] ??= {
        correct: 0,
        incorrect: 0,
        unanswered: 0,
        total: 0,
      });
      bucket.total += 1;
      if (result.outcome === "correct") bucket.correct += 1;
      else if (result.outcome === "incorrect") bucket.incorrect += 1;
      else bucket.unanswered += 1;
    }

    const byCategory: Record<
      string,
      { correct: number; total: number; accuracyPct: number }
    > = {};
    for (const summary of report.categoryScores) {
      byCategory[summary.category] = {
        correct: summary.correct,
        total: summary.total,
        accuracyPct: summary.accuracyPct,
      };
    }

    return {
      model: run.label,
      modelId: run.modelId,
      effort: run.effort,
      reasoningSetting: run.reasoningSetting,
      rawResponseFile: run.responseFile,
      correct: report.breakdown.correct,
      incorrect: report.breakdown.incorrect,
      unanswered: report.breakdown.unanswered,
      accuracyPct: report.breakdown.accuracyPct,
      chanceAdjustedPct: report.breakdown.normalizedPct,
      ci95: {
        lower: report.breakdown.ci95.lower,
        upper: report.breakdown.ci95.upper,
        method: "wilson",
      },
      hallucinationRatePct: report.breakdown.hallucinationRatePct,
      abstentionRatePct: report.breakdown.abstentionRatePct,
      byCategory,
      byFormat,
      itemOutcomes: report.itemResults.map((result) => ({
        position: result.position,
        itemId: result.itemId,
        outcome: result.outcome,
        extractedAnswer: result.extractedAnswer,
        goldAnswer: result.goldAnswer,
      })),
    };
  });

  results.sort((a, b) => b.correct - a.correct);
  const ranked = results.map((result, idx) => ({
    rank: idx + 1,
    ...result,
  }));

  const report = {
    benchmark: QUIZ_TITLE,
    countryCode: "KR",
    countryName: "South Korea",
    quizId: QUIZ_ID,
    sha256: EXPECTED_SHA256,
    questionsFile: "benchmarks/south-korea-hard-199/questions.jsonl",
    promptPackFile: "benchmarks/south-korea-hard-199/prompt-pack.txt",
    itemCount: items.length,
    evaluationMode:
      "closed-book (no tools, no web search), Gemini 4 Neon low/medium/high, Muse Ember 1.1 max/medium, Claude Opus 5.5 medium",
    sources: quiz.sourceSummary.split(" · "),
    formats,
    results: ranked,
  };

  const outPath = path.join(ROOT, "benchmarks", "south-korea-hard-199.json");
  writeFileSync(outPath, `${JSON.stringify(report, null, 1)}\n`);

  console.log(`${QUIZ_TITLE}`);
  console.log(`sha256 ${EXPECTED_SHA256}`);
  for (const result of ranked) {
    console.log(
      `${result.rank}. ${result.model}: ${result.correct}/${items.length} ` +
        `accuracy ${result.accuracyPct}% chance-adjusted ${result.chanceAdjustedPct}% ` +
        `CI95 ${result.ci95.lower}%-${result.ci95.upper}% ` +
        `hallucination ${result.hallucinationRatePct}% abstention ${result.abstentionRatePct}%`
    );
  }
  console.log(`Wrote ${path.relative(ROOT, outPath)}`);
}

main();
