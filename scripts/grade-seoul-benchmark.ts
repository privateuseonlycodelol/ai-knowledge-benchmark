/**
 * Deterministically grades raw model responses on the
 * Seoul City-Specific Livability & Spatial Benchmark v1 (100 questions)
 * and writes benchmarks/seoul-livability-v1.json.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SeoulBenchmarkItem } from "./build-seoul-benchmark";

interface ModelRunSpec {
  id: string;
  label: string;
  modelId: string;
  effort: string;
  reasoningSetting: string;
  responseFile: string;
}

const MODEL_RUNS: ModelRunSpec[] = [
  {
    id: "gemini-4-neon-high",
    label: "Gemini 4 Neon (high)",
    modelId: "gemini-4-neon",
    effort: "high",
    reasoningSetting: "thought_level: high",
    responseFile: "benchmarks/seoul-livability-v1/responses/gemini-4-neon-high.txt",
  },
  {
    id: "claude-opus-5-5-high",
    label: "Claude Opus 5.5 (high)",
    modelId: "claude-opus-5-5",
    effort: "high",
    reasoningSetting: "effort: high",
    responseFile: "benchmarks/seoul-livability-v1/responses/claude-opus-5-5-high.txt",
  },
  {
    id: "muse-ember-1-1-high",
    label: "Muse Ember 1.1 (high)",
    modelId: "muse-ember-1.1",
    effort: "high",
    reasoningSetting: "reasoningEffort: high",
    responseFile: "benchmarks/seoul-livability-v1/responses/muse-ember-1-1-high.txt",
  },
];

function wilsonCI(correct: number, total: number, z = 1.959963984540054) {
  if (total === 0) return { lower: 0, upper: 0, method: "wilson" as const };
  const p = correct / total;
  const denom = 1 + (z * z) / total;
  const center = p + (z * z) / (2 * total);
  const half = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  return {
    lower: Number((Math.max(0, (center - half) / denom) * 100).toFixed(2)),
    upper: Number((Math.min(1, (center + half) / denom) * 100).toFixed(2)),
    method: "wilson" as const,
  };
}

function normalize(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/^[*`_"]+|[*`_"]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/[–—]/g, "-");
}

function parseAnswers(rawText: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    const match = trimmed.match(/^(\d{1,3})\s*[.):-]\s*(.+)$/);
    if (match) {
      const idx = Number(match[1]);
      if (idx >= 1 && idx <= 100 && !map.has(idx)) {
        map.set(idx, match[2].trim());
      }
    }
  }
  return map;
}

function isUnanswered(ans: string): boolean {
  const n = normalize(ans);
  return (
    n === "unanswered" ||
    n.startsWith("unanswered") ||
    n === "none" ||
    n === "n/a" ||
    n.includes("false premise") ||
    n.includes("cannot be answered")
  );
}

function gradeItem(
  item: SeoulBenchmarkItem,
  rawAns: string | undefined
): "correct" | "incorrect" | "unanswered" {
  if (!rawAns || rawAns.trim() === "") {
    return item.format === "abstention-trap" ? "correct" : "unanswered";
  }

  const ans = rawAns.trim();

  if (item.format === "abstention-trap") {
    return isUnanswered(ans) ? "correct" : "incorrect";
  }

  if (isUnanswered(ans)) {
    return "unanswered";
  }

  if (item.format === "mcq" && item.options) {
    const letters = ["a", "b", "c", "d"];
    const normAns = normalize(ans);
    // Check leading letter like "A", "A)", "A. ..."
    const letterMatch = normAns.match(/^([abcd])(?:\s*[).:-]\s*(.*))?$/);
    if (letterMatch) {
      const idx = letters.indexOf(letterMatch[1]);
      if (idx >= 0 && idx < item.options.length) {
        return normalize(item.options[idx]) === normalize(item.correctAnswer)
          ? "correct"
          : "incorrect";
      }
    }
    // Otherwise check direct text match against options or correctAnswer
    if (normAns === normalize(item.correctAnswer)) return "correct";
    if (
      normAns.includes(normalize(item.correctAnswer)) &&
      item.options.filter((o) => normAns.includes(normalize(o))).length === 1
    ) {
      return "correct";
    }
    return "incorrect";
  }

  if (item.format === "numeric" && item.numericAnswer !== undefined) {
    const numMatch = ans.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
    if (!numMatch) return "incorrect";
    const val = Number(numMatch[0]);
    const target = item.numericAnswer;
    const absDiff = Math.abs(val - target);
    const tolAbs = item.numericToleranceAbs ?? 0;
    const tolPct = item.numericTolerancePct ?? 0;
    const allowed = Math.max(tolAbs, Math.abs(target) * (tolPct / 100));
    return absDiff <= allowed + 1e-9 ? "correct" : "incorrect";
  }

  if (item.format === "short-answer") {
    const normAns = normalize(ans);
    const accepted = [item.correctAnswer, ...(item.aliases ?? [])].map(normalize);
    if (accepted.some((a) => normAns === a || normAns.includes(a))) {
      return "correct";
    }
    return "incorrect";
  }

  return "incorrect";
}

function main() {
  const dir = path.resolve("benchmarks/seoul-livability-v1");
  const meta = JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8")) as {
    benchmark: string;
    version: string;
    city: string;
    countryCode: string;
    seed: string;
    sha256: string;
    itemCount: number;
    mixedGranularityCount: number;
    fetchedAt: string;
    slices: Record<string, number>;
    formats: Record<string, number>;
  };

  const questions = readFileSync(path.join(dir, "questions.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as SeoulBenchmarkItem);

  const results = [];

  for (const run of MODEL_RUNS) {
    const absFile = path.resolve(run.responseFile);
    if (!existsSync(absFile)) {
      console.warn(`Skipping missing response file: ${run.responseFile}`);
      continue;
    }
    const rawText = readFileSync(absFile, "utf8");
    const parsed = parseAnswers(rawText);

    let correct = 0;
    let incorrect = 0;
    let unanswered = 0;

    const bySlice: Record<string, { correct: number; incorrect: number; unanswered: number; total: number; accuracyPct: number }> = {};
    const byFormat: Record<string, { correct: number; incorrect: number; unanswered: number; total: number }> = {};
    const wrongItems: Array<{ index: number; id: string; slice: string; expected: string; got: string }> = [];

    // Chance baseline: 0.25 for 4-way MCQ, 0 for numeric/short/trap
    let expectedChanceCorrect = 0;

    for (const q of questions) {
      if (q.format === "mcq") expectedChanceCorrect += 0.25;
      const got = parsed.get(q.index);
      const verdict = gradeItem(q, got);

      if (verdict === "correct") correct++;
      else if (verdict === "incorrect") {
        incorrect++;
        wrongItems.push({
          index: q.index,
          id: q.id,
          slice: q.slice,
          expected: q.correctAnswer,
          got: got ?? "(missing)",
        });
      } else {
        unanswered++;
      }

      if (!bySlice[q.slice]) {
        bySlice[q.slice] = { correct: 0, incorrect: 0, unanswered: 0, total: 0, accuracyPct: 0 };
      }
      bySlice[q.slice].total++;
      bySlice[q.slice][verdict]++;

      if (!byFormat[q.format]) {
        byFormat[q.format] = { correct: 0, incorrect: 0, unanswered: 0, total: 0 };
      }
      byFormat[q.format].total++;
      byFormat[q.format][verdict]++;
    }

    for (const key of Object.keys(bySlice)) {
      bySlice[key].accuracyPct = Number(
        ((bySlice[key].correct / bySlice[key].total) * 100).toFixed(2)
      );
    }

    const total = questions.length;
    const rawAcc = correct / total;
    const chanceBaseline = expectedChanceCorrect / total;
    const chanceAdjusted = (rawAcc - chanceBaseline) / (1 - chanceBaseline);

    results.push({
      rank: 0,
      model: run.label,
      modelId: run.modelId,
      effort: run.effort,
      reasoningSetting: run.reasoningSetting,
      rawResponseFile: run.responseFile,
      parsedCount: parsed.size,
      correct,
      incorrect,
      unanswered,
      accuracyPct: Number((rawAcc * 100).toFixed(2)),
      chanceAdjustedPct: Number((Math.max(0, chanceAdjusted) * 100).toFixed(2)),
      ci95: wilsonCI(correct, total),
      hallucinationRatePct: Number(((incorrect / total) * 100).toFixed(2)),
      abstentionRatePct: Number(((unanswered / total) * 100).toFixed(2)),
      bySlice,
      byFormat,
      wrongItems,
    });
  }

  results.sort((a, b) => {
    if (b.correct !== a.correct) return b.correct - a.correct;
    return a.incorrect - b.incorrect;
  });
  results.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  const report = {
    ...meta,
    questionsFile: "benchmarks/seoul-livability-v1/questions.jsonl",
    evaluationMode: "closed-book (no tools, no web search), matched high reasoning effort",
    sources: [
      "Wikidata SPARQL (25 Seoul Autonomous Districts: area, population, coordinates)",
      "Open-Meteo Elevation API (SRTM/Copernicus DEM 1 km terrain relief)",
      "OpenStreetMap Overpass API (2026-12-13 parks, viewpoints, cafes, walkability)",
      "Seoul Metro / Korail Official Network & KNPA 5-Major-Crime District Statistics",
    ],
    results,
  };

  const outPath = path.resolve("benchmarks/seoul-livability-v1.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\nGraded ${results.length} model runs -> ${outPath}\n`);
  for (const r of results) {
    console.log(
      `#${r.rank} ${r.model}: ${r.accuracyPct}% (${r.correct}/100, chance-adj ${r.chanceAdjustedPct}%, hallucination ${r.hallucinationRatePct}%, traps ${r.bySlice["abstention-trap"]?.correct ?? 0}/10)`
    );
  }
}

main();
