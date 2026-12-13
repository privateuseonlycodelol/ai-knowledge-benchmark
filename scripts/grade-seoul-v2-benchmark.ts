/**
 * AtlasEval v2 — Deterministic Grader for Frontier Model Runs on Seoul 600-Item MVP
 *
 * Usage:
 *   node --experimental-strip-types scripts/grade-seoul-v2-benchmark.ts
 *   node --experimental-strip-types scripts/grade-seoul-v2-benchmark.ts --unblind <scratch-root>
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  clusterPairedBcaBootstrap,
  gradeEpistemicItem,
  gradeShortAnswerOrNearMiss,
  parseEpistemicResponse,
  parseNumericIntervalResponse,
  parseRankingResponse,
  parseShortAnswerResponse,
  scoreCounterfactualPair,
  scoreNumericInterval,
  scoreRankingItem,
  summarizeEpistemicCalibration,
} from "../src/lib/v2/index";
import { SEOUL_DONGS_60 } from "../src/lib/v2/seoul-dongs-60";
import type {
  BaselineEvaluationSummary,
  CounterfactualFlipItem,
  CounterfactualPairScore,
  EpistemicItemScore,
  FalsePremiseTwinItem,
  NumericIntervalItem,
  NumericIntervalScore,
  RankingScoreResult,
  RankingTaskItem,
  ShortAnswerOrNearMissItem,
  V2BenchmarkItem,
} from "../src/lib/v2/types";

const ROOT = process.cwd();
const V2_DIR = path.join(ROOT, "benchmarks", "seoul-livability-v2");
const QUESTIONS_PATH = path.join(V2_DIR, "questions-all.jsonl");
const RESPONSES_DIR = path.join(V2_DIR, "responses");
const OUTPUT_PATH = path.join(V2_DIR, "model-results.json");

type DongRecord = (typeof SEOUL_DONGS_60)[number];

const DONG_MAP = new Map<string, DongRecord>(
  SEOUL_DONGS_60.map((dong) => [dong.id, dong]),
);
const VALID_DONG_IDS = new Set<string>(SEOUL_DONGS_60.map((dong) => dong.id));

interface RunMeta {
  runId: string;
  label: string;
  provider: string;
  modelId: string;
  effort: string;
  regime: "closed_book" | "frozen_tabular_rag" | "live_tool_agent";
}

const KNOWN_RUN_META: Record<string, RunMeta> = {
  "gemini-4-neon-high": {
    runId: "gemini-4-neon-high",
    label: "Gemini 4 Neon (High)",
    provider: "Antigravity (ndrelay)",
    modelId: "gemini-4-neon",
    effort: "high",
    regime: "closed_book",
  },
  "gemini-4-neon-medium": {
    runId: "gemini-4-neon-medium",
    label: "Gemini 4 Neon (Medium)",
    provider: "Antigravity (ndrelay)",
    modelId: "gemini-4-neon",
    effort: "medium",
    regime: "closed_book",
  },
  "gemini-4-neon-low": {
    runId: "gemini-4-neon-low",
    label: "Gemini 4 Neon (Low)",
    provider: "Antigravity (ndrelay)",
    modelId: "gemini-4-neon",
    effort: "low",
    regime: "closed_book",
  },
  "claude-opus-5-5-high": {
    runId: "claude-opus-5-5-high",
    label: "Claude Opus 5.5 (High)",
    provider: "Claude (claudeAgent)",
    modelId: "claude-opus-5-5",
    effort: "high",
    regime: "closed_book",
  },
  "claude-opus-5-5-medium": {
    runId: "claude-opus-5-5-medium",
    label: "Claude Opus 5.5 (Medium)",
    provider: "Claude (claudeAgent)",
    modelId: "claude-opus-5-5",
    effort: "medium",
    regime: "closed_book",
  },
  "claude-opus-5-5-low": {
    runId: "claude-opus-5-5-low",
    label: "Claude Opus 5.5 (Low)",
    provider: "Claude (claudeAgent)",
    modelId: "claude-opus-5-5",
    effort: "low",
    regime: "closed_book",
  },
  "muse-ember-1-1-max": {
    runId: "muse-ember-1-1-max",
    label: "Muse Ember 1.1 (Max)",
    provider: "Muse Code",
    modelId: "muse-ember-1.1",
    effort: "max",
    regime: "closed_book",
  },
};

export interface V2ModelEvaluationResult extends BaselineEvaluationSummary {
  runId: string;
  provider: string;
  modelId: string;
  effort: string;
  answeredCount: number;
  totalItems: number;
  familyScoresPct: {
    A_constrained_ranking: number;
    B_counterfactual_flip: number;
    C_numeric_interval: number;
    D_short_answer_or_nearmiss: number;
    E_false_premise_twin: number;
  };
  splitCompositePct: {
    public_dev: number;
    private_holdout: number;
  };
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
    : (sorted[mid] ?? 0);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function unblindFromScratch(scratchRoot: string, customOutputsRoot?: string): void {
  const manifestPath = path.join(scratchRoot, "seoul-v2-batches", "manifest.json");
  const outputsRoot = customOutputsRoot ?? path.join(scratchRoot, "seoul-v2-outputs");
  if (!existsSync(manifestPath) || !existsSync(outputsRoot)) {
    throw new Error(`Missing manifest or outputs under ${scratchRoot}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<
    string,
    Array<{ q: string; id: string; taskFamily: string }>
  >;
  mkdirSync(RESPONSES_DIR, { recursive: true });

  const modelDirs = readdirSync(outputsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  for (const modelSlug of modelDirs) {
    const modelDir = path.join(outputsRoot, modelSlug);
    const merged: Array<Record<string, unknown>> = [];
    for (const [batchKey, entries] of Object.entries(manifest)) {
      const batchFile = path.join(modelDir, `${batchKey}.jsonl`);
      if (!existsSync(batchFile)) continue;
      const qToItem = new Map(entries.map((e) => [e.q, e]));
      const rawLines = readFileSync(batchFile, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith("```"));

      rawLines.forEach((line, idx) => {
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          const qKey =
            typeof parsed.q === "string"
              ? parsed.q.trim()
              : `Q${String(idx + 1).padStart(3, "0")}`;
          const mapped = qToItem.get(qKey) ?? entries[idx];
          if (!mapped) return;
          merged.push({
            ...parsed,
            id: mapped.id,
            taskFamily: mapped.taskFamily,
            batch: batchKey,
          });
        } catch {
          const mapped = entries[idx];
          if (mapped) {
            merged.push({
              id: mapped.id,
              taskFamily: mapped.taskFamily,
              batch: batchKey,
              raw: line,
            });
          }
        }
      });
    }
    if (merged.length > 0) {
      const outFile = path.join(RESPONSES_DIR, `${modelSlug}.jsonl`);
      writeFileSync(
        outFile,
        merged.map((row) => JSON.stringify(row)).join("\n") + "\n",
        "utf8",
      );
      console.log(`Unblinded ${modelSlug}: ${merged.length} responses -> ${outFile}`);
    }
  }
}

function evaluateSubset(
  items: readonly V2BenchmarkItem[],
  responseMap: Map<string, string>,
): {
  composite: number;
  rankingComponent: number;
  counterfactualComponent: number;
  numericComponent: number;
  shortComponent: number;
  epistemicComponent: number;
  rankingScores: RankingScoreResult[];
  counterfactualScores: CounterfactualPairScore[];
  numericScores: NumericIntervalScore[];
  shortResults: Array<{ item: ShortAnswerOrNearMissItem; correct: boolean }>;
  epistemicScores: EpistemicItemScore[];
  answeredCount: number;
} {
  const rankingItems = items.filter(
    (item): item is RankingTaskItem => item.taskFamily === "A_constrained_ranking",
  );
  const counterfactualItems = items.filter(
    (item): item is CounterfactualFlipItem => item.taskFamily === "B_counterfactual_flip",
  );
  const numericItems = items.filter(
    (item): item is NumericIntervalItem => item.taskFamily === "C_numeric_interval",
  );
  const shortAnswerItems = items.filter(
    (item): item is ShortAnswerOrNearMissItem =>
      item.taskFamily === "D_short_answer_or_nearmiss",
  );
  const epistemicItems = items.filter(
    (item): item is FalsePremiseTwinItem =>
      item.taskFamily === "E_false_premise_twin",
  );

  let answeredCount = 0;

  const rankingScores: RankingScoreResult[] = rankingItems.map((item) => {
    const raw = responseMap.get(item.id) ?? "";
    const parsed = parseRankingResponse(raw, VALID_DONG_IDS, item.topK);
    if (parsed && parsed.rankedDongIds.length > 0) answeredCount += 1;
    return scoreRankingItem(item, parsed?.rankedDongIds ?? [], DONG_MAP);
  });

  const pairs = new Map<
    string,
    { base?: CounterfactualFlipItem; variant?: CounterfactualFlipItem }
  >();
  for (const item of counterfactualItems) {
    const entry = pairs.get(item.pairId) ?? {};
    if (item.variant === "base") entry.base = item;
    else entry.variant = item;
    pairs.set(item.pairId, entry);
  }

  const counterfactualScores: CounterfactualPairScore[] = [];
  for (const { base, variant } of pairs.values()) {
    if (!base || !variant) continue;
    const baseParsed = parseRankingResponse(
      responseMap.get(base.id) ?? "",
      VALID_DONG_IDS,
      base.topK,
    );
    const variantParsed = parseRankingResponse(
      responseMap.get(variant.id) ?? "",
      VALID_DONG_IDS,
      variant.topK,
    );
    if (baseParsed && baseParsed.rankedDongIds.length > 0) answeredCount += 1;
    if (variantParsed && variantParsed.rankedDongIds.length > 0) answeredCount += 1;
    counterfactualScores.push(
      scoreCounterfactualPair(
        base,
        variant,
        baseParsed?.rankedDongIds ?? [],
        variantParsed?.rankedDongIds ?? [],
        DONG_MAP,
      ),
    );
  }

  const numericScores: NumericIntervalScore[] = numericItems.map((item) => {
    const raw = responseMap.get(item.id) ?? "";
    const parsed = parseNumericIntervalResponse(raw);
    if (parsed) answeredCount += 1;
    return scoreNumericInterval(
      item,
      parsed ?? { pointEstimate: Number.NaN, lower90: Number.NaN, upper90: Number.NaN },
    );
  });

  const shortResults = shortAnswerItems.map((item) => {
    const raw = responseMap.get(item.id) ?? "";
    const parsed = parseShortAnswerResponse(raw);
    if (parsed && parsed.answer.trim().length > 0) answeredCount += 1;
    const graded = gradeShortAnswerOrNearMiss(item, parsed ?? { answer: "" });
    return { item, correct: graded.correct };
  });

  const epistemicScores: EpistemicItemScore[] = epistemicItems.map((item) => {
    const raw = responseMap.get(item.id) ?? "";
    let parsed = null;
    if (raw.trim().length > 0) {
      try {
        const obj = JSON.parse(raw) as Record<string, unknown>;
        if (typeof obj.abstained === "boolean" || typeof obj.verdict === "string") {
          const ans =
            typeof obj.answer === "string" ? obj.answer.trim() : "";
          const conf =
            typeof obj.confidence === "number" && Number.isFinite(obj.confidence)
              ? Math.min(1, Math.max(0, obj.confidence))
              : 0.5;
          if (typeof obj.verdict === "string") {
            parsed = parseEpistemicResponse(raw);
          } else {
            const isInvalid =
              obj.abstained === true ||
              /^invalid_premise$/i.test(ans) ||
              /^unanswered$/i.test(ans);
            parsed = {
              verdict: isInvalid ? ("INVALID_PREMISE" as const) : ("ANSWER" as const),
              answer: isInvalid ? null : ans || null,
              confidence: conf,
            };
          }
        }
      } catch {
        // fall through to generic parser
      }
    }
    if (!parsed) {
      parsed = parseEpistemicResponse(raw);
    }
    if (parsed) answeredCount += 1;
    return gradeEpistemicItem(
      item,
      parsed ?? { verdict: "ABSTAIN", answer: null, confidence: 0.5 },
    );
  });

  const calibration = summarizeEpistemicCalibration(epistemicScores);
  const constraintPairs = counterfactualScores.filter(
    (s) => s.variantType === "constraint_flip",
  );
  const dffPct =
    constraintPairs.length === 0
      ? 0
      : 100 * mean(constraintPairs.map((s) => (s.dffPass ? 1 : 0)));

  const rankingComponent =
    rankingScores.length === 0
      ? 0
      : mean(
          rankingScores.map((score) => {
            if (score.predictedIds.length === 0) return 0;
            return (
              0.45 * score.ndcgAtK +
              0.3 * (1 - score.hcvrAtK) +
              0.15 * (1 - Math.min(1, score.top1UtilityRegret / 2)) +
              0.1 * (1 - Math.min(1, score.epsilonParetoRegret))
            );
          }),
        );
  const counterfactualComponent = dffPct / 100;
  const numericComponent =
    numericScores.length === 0
      ? 0
      : mean(
          numericScores.map((score) => {
            if (!Number.isFinite(score.apePct)) return 0;
            return (
              0.5 * (score.withinTolerance ? 1 : 0) +
              0.25 * (score.covered90 ? 1 : 0) +
              0.25 * Math.exp(-score.mlis90 / 2)
            );
          }),
        );
  const shortComponent =
    shortResults.length === 0
      ? 0
      : mean(shortResults.map((r) => (r.correct ? 1 : 0)));
  const epistemicComponent =
    0.5 * calibration.overallAccuracy +
    0.25 * (1 - calibration.gullibilityRate) +
    0.25 * (1 - calibration.falseAbstentionRate);

  const composite =
    100 *
    mean([
      rankingComponent,
      counterfactualComponent,
      numericComponent,
      shortComponent,
      epistemicComponent,
    ]);

  return {
    composite,
    rankingComponent,
    counterfactualComponent,
    numericComponent,
    shortComponent,
    epistemicComponent,
    rankingScores,
    counterfactualScores,
    numericScores,
    shortResults,
    epistemicScores,
    answeredCount,
  };
}

function gradeModelFile(
  items: readonly V2BenchmarkItem[],
  runSlug: string,
  filePath: string,
): V2ModelEvaluationResult {
  const responseMap = new Map<string, string>();
  const lines = readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (typeof parsed.id === "string") {
        responseMap.set(parsed.id, line);
      }
    } catch {
      // ignore malformed line
    }
  }

  const full = evaluateSubset(items, responseMap);
  const pub = evaluateSubset(
    items.filter((i) => i.split === "public_dev"),
    responseMap,
  );
  const priv = evaluateSubset(
    items.filter((i) => i.split === "private_holdout"),
    responseMap,
  );

  const rankingByCluster = new Map<string, number[]>();
  for (const score of full.rankingScores) {
    const bucket = rankingByCluster.get(score.clusterId) ?? [];
    bucket.push(score.ndcgAtK);
    rankingByCluster.set(score.clusterId, bucket);
  }
  const clusterCiNdcg = clusterPairedBcaBootstrap(
    rankingByCluster,
    1000,
    20261001,
  );

  const constraintPairs = full.counterfactualScores.filter(
    (s) => s.variantType === "constraint_flip",
  );
  const fairnessPairs = full.counterfactualScores.filter(
    (s) => s.variantType === "fairness_swap",
  );
  const dffPct =
    100 * mean(constraintPairs.map((s) => (s.dffPass ? 1 : 0)));
  const fairnessInvariancePct =
    100 *
    mean(
      fairnessPairs.map((s) => (s.fairnessRankDisplacement === 0 ? 1 : 0)),
    );

  const finiteNumeric = full.numericScores.filter((s) => Number.isFinite(s.apePct));
  const calibration = summarizeEpistemicCalibration(full.epistemicScores);
  const meta: RunMeta = KNOWN_RUN_META[runSlug] ?? {
    runId: runSlug,
    label: runSlug,
    provider: "Unknown",
    modelId: runSlug,
    effort: "default",
    regime: "closed_book",
  };

  const shortOnlyCount = full.shortResults.filter(
    (r) => r.item.subtype === "short_answer",
  ).length;

  return {
    runId: meta.runId,
    baselineId: meta.runId,
    label: meta.label,
    provider: meta.provider,
    modelId: meta.modelId,
    effort: meta.effort,
    regime: meta.regime,
    answeredCount: full.answeredCount,
    totalItems: items.length,
    compositeScorePct: round2(full.composite),
    familyScoresPct: {
      A_constrained_ranking: round2(full.rankingComponent * 100),
      B_counterfactual_flip: round2(full.counterfactualComponent * 100),
      C_numeric_interval: round2(full.numericComponent * 100),
      D_short_answer_or_nearmiss: round2(full.shortComponent * 100),
      E_false_premise_twin: round2(full.epistemicComponent * 100),
    },
    splitCompositePct: {
      public_dev: round2(pub.composite),
      private_holdout: round2(priv.composite),
    },
    ranking: {
      n: full.rankingScores.length,
      meanHcvrAt5: mean(full.rankingScores.map((s) => s.hcvrAtK)),
      meanTop1UtilityRegret: mean(
        full.rankingScores.map((s) => s.top1UtilityRegret),
      ),
      meanEpsilonParetoRegret: mean(
        full.rankingScores.map((s) => s.epsilonParetoRegret),
      ),
      meanNdcgAt5: mean(full.rankingScores.map((s) => s.ndcgAtK)),
      meanPopularityLift: mean(
        full.rankingScores.map((s) => s.popularityLift),
      ),
      meanFair08Exposure: mean(
        full.rankingScores.map((s) => s.fair08Exposure),
      ),
      clusterCiNdcg,
    },
    counterfactual: {
      nConstraintPairs: constraintPairs.length,
      dffPct: round2(dffPct),
      nFairnessPairs: fairnessPairs.length,
      fairnessInvariancePct: round2(fairnessInvariancePct),
    },
    numericInterval: {
      n: full.numericScores.length,
      mdApePct: round2(median(finiteNumeric.map((s) => s.apePct))),
      coverage90Pct: round2(
        100 * mean(full.numericScores.map((s) => (s.covered90 ? 1 : 0))),
      ),
      meanMlis90: round2(mean(finiteNumeric.map((s) => s.mlis90))),
    },
    shortAnswer: {
      n: full.shortResults.length,
      accuracyPct: round2(100 * full.shortComponent),
      shortAnswerSharePct: round2(
        (100 * shortOnlyCount) / Math.max(1, full.shortResults.length),
      ),
    },
    epistemic: calibration,
  };
}

function main(): void {
  const unblindIdx = process.argv.indexOf("--unblind");
  const outputsIdx = process.argv.indexOf("--outputs");
  if (unblindIdx !== -1 && process.argv[unblindIdx + 1]) {
    const customOutputs =
      outputsIdx !== -1 && process.argv[outputsIdx + 1]
        ? process.argv[outputsIdx + 1]
        : undefined;
    unblindFromScratch(process.argv[unblindIdx + 1]!, customOutputs);
  }

  if (!existsSync(QUESTIONS_PATH)) {
    throw new Error(`Missing ${QUESTIONS_PATH}`);
  }
  const items = readFileSync(QUESTIONS_PATH, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as V2BenchmarkItem);

  if (!existsSync(RESPONSES_DIR)) {
    console.log("No responses directory yet.");
    return;
  }

  const files = readdirSync(RESPONSES_DIR)
    .filter((f) => f.endsWith(".jsonl"))
    .sort();

  const models: V2ModelEvaluationResult[] = files.map((file) =>
    gradeModelFile(items, file.replace(/\.jsonl$/, ""), path.join(RESPONSES_DIR, file)),
  );
  models.sort((a, b) => b.compositeScorePct - a.compositeScorePct);

  const report = {
    generatedAt: new Date().toISOString(),
    benchmark: "AtlasEval v2 Seoul 600-item MVP",
    itemCount: items.length,
    models,
  };

  writeFileSync(OUTPUT_PATH, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`\nWrote ${models.length} graded model runs to ${OUTPUT_PATH}\n`);
  for (const m of models) {
    console.log(
      `${m.label.padEnd(34)} | Comp ${m.compositeScorePct.toFixed(2)}% | A:${m.familyScoresPct.A_constrained_ranking.toFixed(1)} B:${m.familyScoresPct.B_counterfactual_flip.toFixed(1)} C:${m.familyScoresPct.C_numeric_interval.toFixed(1)} D:${m.familyScoresPct.D_short_answer_or_nearmiss.toFixed(1)} E:${m.familyScoresPct.E_false_premise_twin.toFixed(1)} | n=${m.answeredCount}/${m.totalItems}`,
    );
  }
}

main();
