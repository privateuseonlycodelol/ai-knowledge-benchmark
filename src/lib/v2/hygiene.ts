/**
 * AtlasEval v2 — Four-Gate Automated Hygiene Pipeline
 *
 * Gate 1: stateless structural integrity + glossary version lock
 * Gate 2: cross-item entity-leakage linter (twin/counterfactual aware)
 * Gate 3: TF-IDF + L2 logistic-regression shortcut probe with stratified CV
 * Gate 4: canary presence, checksum shape, split/family/cluster coverage
 */

import { createHash } from "node:crypto";
import type {
  DatasetSplit,
  FalsePremiseTwinItem,
  HygieneEntityLeak,
  HygieneReport,
  TaskFamily,
  V2BenchmarkItem,
} from "./types";
import { OPERATIONAL_GLOSSARY } from "./types";

const TASK_FAMILIES: readonly TaskFamily[] = [
  "A_constrained_ranking",
  "B_counterfactual_flip",
  "C_numeric_interval",
  "D_short_answer_or_nearmiss",
  "E_false_premise_twin",
];

const SPLITS: readonly DatasetSplit[] = ["public_dev", "private_holdout"];

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      out[key] = canonicalize(record[key]);
    }
    return out;
  }
  return value;
}

/** Stable SHA-256 over a canonical (key-sorted) JSON encoding. */
export function computeDatasetSha256(items: V2BenchmarkItem[]): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(items)))
    .digest("hex");
}

/** Gate 1 — unique ids, non-empty prompts, glossary version lock. */
export function runGate1StatelessAndGlossary(
  items: V2BenchmarkItem[]
): HygieneReport["gate1StatelessAndGlossary"] {
  const seen = new Set<string>();
  let duplicateIdCount = 0;
  let missingGlossaryCount = 0;
  let emptyPromptCount = 0;

  for (const item of items) {
    if (seen.has(item.id)) duplicateIdCount += 1;
    else seen.add(item.id);

    if (
      typeof item.glossaryVersion !== "string" ||
      item.glossaryVersion !== OPERATIONAL_GLOSSARY.version
    ) {
      missingGlossaryCount += 1;
    }

    if (typeof item.prompt !== "string" || item.prompt.trim().length === 0) {
      emptyPromptCount += 1;
    }
  }

  const passed =
    items.length > 0 &&
    duplicateIdCount === 0 &&
    missingGlossaryCount === 0 &&
    emptyPromptCount === 0;

  return {
    passed,
    totalItems: items.length,
    missingGlossaryCount,
    duplicateIdCount,
  };
}

// ---------------------------------------------------------------------------
// Gate 2 — cross-item entity leakage
// ---------------------------------------------------------------------------

const LEAK_PREFIXES = [
  "fact:",
  "answer:",
  "gold:",
  "truth:",
  "policy:",
  "trap:",
  "assert:",
  "claim:",
] as const;

/**
 * Namespaces that carry factual assertions about a specific place, route,
 * policy, or program. Bare administrative names (e.g. "buam-dong", "seongsu")
 * are intentionally NOT leakable: neighbourhood names co-occur naturally
 * across independent ranking scenarios.
 */
const LEAK_NAMESPACES = new Set([
  "station",
  "station-exit",
  "line",
  "bus",
  "route",
  "policy",
  "feature",
  "infra",
  "program",
  "fare",
  "card",
  "fact",
]);

function isLeakableEntity(entity: string): boolean {
  const normalized = entity.trim().toLowerCase();
  if (normalized.length === 0) return false;
  if (LEAK_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return true;
  }
  const colon = normalized.indexOf(":");
  if (colon > 0) {
    const namespace = normalized.slice(0, colon);
    if (LEAK_NAMESPACES.has(namespace)) return true;
  }
  return false;
}

function isEntityLeakTarget(item: V2BenchmarkItem): boolean {
  if (item.taskFamily === "E_false_premise_twin") return item.isTrap;
  if (item.taskFamily === "D_short_answer_or_nearmiss") return true;
  return false;
}

function arePairedItems(a: V2BenchmarkItem, b: V2BenchmarkItem): boolean {
  if (a.id === b.id) return true;
  if (
    a.taskFamily === "E_false_premise_twin" &&
    b.taskFamily === "E_false_premise_twin" &&
    a.twinPairId.length > 0 &&
    a.twinPairId === b.twinPairId
  ) {
    return true;
  }
  if (
    a.taskFamily === "B_counterfactual_flip" &&
    b.taskFamily === "B_counterfactual_flip" &&
    a.pairId.length > 0 &&
    a.pairId === b.pairId
  ) {
    return true;
  }
  return false;
}

/**
 * Gate 2 — flag premise entities in one item that assert the protected target
 * of an unrelated trap or short-answer item.
 *
 * A "protected target" is only an entity carrying an explicit factual
 * assertion: a `fact:*`/`policy:*`/etc. prefix, or a namespaced entity such as
 * `station:*` or `line:*`. Plain dong/gu names never trigger leakage. Items
 * that form a twin pair or a counterfactual pair are mutually exempt.
 */
export function runGate2EntityLeakageLinter(
  items: V2BenchmarkItem[]
): HygieneReport["gate2EntityLeakageLinter"] {
  const leaks: HygieneEntityLeak[] = [];
  let checkedPairs = 0;

  const protectedTargets = new Map<number, string[]>();
  items.forEach((item, index) => {
    if (!isEntityLeakTarget(item)) return;
    const entities = item.targetEntities
      .filter(isLeakableEntity)
      .map((entity) => entity.trim().toLowerCase());
    if (entities.length > 0) protectedTargets.set(index, entities);
  });

  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      checkedPairs += 1;
      const a = items[i] as V2BenchmarkItem;
      const b = items[j] as V2BenchmarkItem;
      if (arePairedItems(a, b)) continue;

      const examine = (
        sourceIndex: number,
        targetIndex: number
      ): void => {
        const targets = protectedTargets.get(targetIndex);
        if (!targets || targets.length === 0) return;
        const source = items[sourceIndex] as V2BenchmarkItem;
        const target = items[targetIndex] as V2BenchmarkItem;
        const premise = new Set(
          source.premiseEntities.map((entity) =>
            entity.trim().toLowerCase()
          )
        );
        const shared = targets.filter((entity) => premise.has(entity));
        if (shared.length === 0) return;

        const targetKind =
          target.taskFamily === "E_false_premise_twin"
            ? "false-premise trap"
            : "short-answer";
        leaks.push({
          sourceItemId: source.id,
          targetItemId: target.id,
          sharedEntities: shared,
          reason: `Source premise asserts protected ${targetKind} target ${shared
            .map((entity) => `"${entity}"`)
            .join(", ")} of item ${target.id}.`,
        });
      };

      examine(i, j);
      examine(j, i);
    }
  }

  return {
    passed: leaks.length === 0,
    checkedPairs,
    leakCount: leaks.length,
    leaks,
  };
}

// ---------------------------------------------------------------------------
// Gate 3 — TF-IDF + logistic-regression shortcut probe
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(values: T[], rng: () => number): T[] {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const temp = copy[i] as T;
    copy[i] = copy[j] as T;
    copy[j] = temp;
  }
  return copy;
}

function tokenize(text: string): string[] {
  const normalized = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (normalized.length === 0) return [];
  const unigrams = normalized.split(/\s+/).filter((token) => token.length > 0);
  const tokens = [...unigrams];
  for (let i = 0; i + 1 < unigrams.length; i += 1) {
    tokens.push(`${unigrams[i]}_${unigrams[i + 1]}`);
  }
  return tokens;
}

interface SparseVector {
  indices: number[];
  values: number[];
}

function vectorize(
  tokens: string[],
  vocabulary: Map<string, number>,
  idf: number[]
): SparseVector {
  const counts = new Map<number, number>();
  for (const token of tokens) {
    const index = vocabulary.get(token);
    if (index === undefined) continue;
    counts.set(index, (counts.get(index) ?? 0) + 1);
  }
  const indices: number[] = [];
  const values: number[] = [];
  let norm = 0;
  for (const [index, count] of counts) {
    const weight = count * (idf[index] ?? 1);
    indices.push(index);
    values.push(weight);
    norm += weight * weight;
  }
  if (norm > 0) {
    const scale = 1 / Math.sqrt(norm);
    for (let i = 0; i < values.length; i += 1) {
      values[i] = (values[i] as number) * scale;
    }
  }
  return { indices, values };
}

function sigmoid(z: number): number {
  if (z >= 0) {
    const exp = Math.exp(-Math.min(z, 40));
    return 1 / (1 + exp);
  }
  const exp = Math.exp(Math.max(z, -40));
  return exp / (1 + exp);
}

function trainLogistic(
  vectors: SparseVector[],
  labels: number[],
  dimension: number
): { weights: number[]; bias: number } {
  const weights = new Array<number>(dimension).fill(0);
  let bias = 0;
  const n = vectors.length;
  if (n === 0) return { weights, bias };

  const learningRate = 1;
  const l2 = 1e-3;
  const iterations = 600;

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const gradient = new Array<number>(dimension).fill(0);
    let biasGradient = 0;

    for (let row = 0; row < n; row += 1) {
      const vector = vectors[row] as SparseVector;
      const label = labels[row] ?? 0;
      let z = bias;
      for (let k = 0; k < vector.indices.length; k += 1) {
        z += weights[vector.indices[k] as number] * (vector.values[k] as number);
      }
      const error = sigmoid(z) - label;
      biasGradient += error;
      for (let k = 0; k < vector.indices.length; k += 1) {
        const index = vector.indices[k] as number;
        gradient[index] =
          (gradient[index] ?? 0) + error * (vector.values[k] as number);
      }
    }

    for (let index = 0; index < dimension; index += 1) {
      weights[index] =
        (weights[index] as number) -
        learningRate *
          ((gradient[index] as number) / n +
            l2 * (weights[index] as number));
    }
    bias -= learningRate * (biasGradient / n);
  }

  return { weights, bias };
}

function scoreLogistic(
  vector: SparseVector,
  weights: number[],
  bias: number
): number {
  let z = bias;
  for (let k = 0; k < vector.indices.length; k += 1) {
    z += weights[vector.indices[k] as number] * (vector.values[k] as number);
  }
  return z;
}

/** Exact Mann-Whitney U ROC-AUC with tie-averaged ranks. */
export function computeRocAuc(scores: number[], labels: boolean[]): number {
  const nPos = labels.filter(Boolean).length;
  const nNeg = labels.length - nPos;
  if (nPos === 0 || nNeg === 0) return 0.5;

  const order = scores
    .map((score, index) => ({ score, index }))
    .sort((a, b) => a.score - b.score || a.index - b.index);

  const ranks = new Array<number>(scores.length).fill(0);
  let cursor = 0;
  while (cursor < order.length) {
    let end = cursor;
    while (
      end + 1 < order.length &&
      (order[end + 1] as { score: number }).score ===
        (order[cursor] as { score: number }).score
    ) {
      end += 1;
    }
    const average = (cursor + 1 + (end + 1)) / 2;
    for (let i = cursor; i <= end; i += 1) {
      ranks[(order[i] as { index: number }).index] = average;
    }
    cursor = end + 1;
  }

  let positiveRankSum = 0;
  labels.forEach((label, index) => {
    if (label) positiveRankSum += ranks[index] as number;
  });
  const u = positiveRankSum - (nPos * (nPos + 1)) / 2;
  return u / (nPos * nNeg);
}

/**
 * Deterministic shortcut probe: can a linear bag-of-ngrams model separate
 * traps from true twins from prompt text alone? Uses unigrams + bigrams,
 * TF-IDF, L2-regularized logistic regression, and deterministic stratified
 * k-fold CV. Passes when the out-of-fold ROC-AUC is at or below the threshold.
 */
export function runGate3ShortcutProbeTfIdf(
  items: FalsePremiseTwinItem[],
  cvFolds = 5,
  maxAllowedAuc = 0.55
): HygieneReport["gate3ShortcutProbeTfIdf"] {
  const traps = items.filter((item) => item.isTrap);
  const twins = items.filter((item) => !item.isTrap);
  const folds = Math.max(2, Math.floor(cvFolds));

  if (traps.length < folds || twins.length < folds) {
    return {
      passed: true,
      trapCount: traps.length,
      twinCount: twins.length,
      cvFolds: folds,
      rocAuc: 0.5,
      maxAllowedAuc,
    };
  }

  const labels = items.map((item) => item.isTrap);
  const tokenized = items.map((item) => tokenize(item.prompt));

  // Keep each twin pair in exactly one fold. Splitting paired items across
  // folds leaks opposite labels for identical prompts and manufactures a
  // spurious inverse signal even when the text carries no shortcut at all.
  // Identical prompt text is also unioned so that even malformed fixtures
  // without a shared twinPairId cannot leak across folds.
  const parent = items.map((_, index) => index);
  const find = (index: number): number => {
    let current = index;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current] as number] as number;
      current = parent[current] as number;
    }
    return current;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };

  const firstByPair = new Map<string, number>();
  items.forEach((item, index) => {
    if (!item.twinPairId) return;
    const previous = firstByPair.get(item.twinPairId);
    if (previous === undefined) firstByPair.set(item.twinPairId, index);
    else union(previous, index);
  });

  const firstByPrompt = new Map<string, number>();
  items.forEach((item, index) => {
    const promptKey = item.prompt.trim().toLowerCase();
    const previous = firstByPrompt.get(promptKey);
    if (previous === undefined) firstByPrompt.set(promptKey, index);
    else union(previous, index);
  });

  const groups = new Map<number, number[]>();
  items.forEach((_item, index) => {
    const root = find(index);
    const bucket = groups.get(root);
    if (bucket) bucket.push(index);
    else groups.set(root, [index]);
  });

  const rng = mulberry32(0x5eed1234);
  const shuffledGroups = shuffled([...groups.values()], rng);

  const foldAssignment = new Array<number>(items.length).fill(-1);
  const foldPositiveCounts = new Array<number>(folds).fill(0);
  const foldNegativeCounts = new Array<number>(folds).fill(0);

  for (const group of shuffledGroups) {
    let positive = 0;
    for (const index of group) {
      if (labels[index]) positive += 1;
    }
    const negative = group.length - positive;

    // Stratified group assignment: place the whole group in the fold that
    // keeps both class counts as balanced as possible.
    let bestFold = 0;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let fold = 0; fold < folds; fold += 1) {
      const nextPositive = (foldPositiveCounts[fold] ?? 0) + positive;
      const nextNegative = (foldNegativeCounts[fold] ?? 0) + negative;
      const cost = Math.max(nextPositive, nextNegative);
      if (cost < bestCost) {
        bestCost = cost;
        bestFold = fold;
      }
    }

    foldPositiveCounts[bestFold] =
      (foldPositiveCounts[bestFold] ?? 0) + positive;
    foldNegativeCounts[bestFold] =
      (foldNegativeCounts[bestFold] ?? 0) + negative;
    for (const index of group) {
      foldAssignment[index] = bestFold;
    }
  }

  const outOfFoldScores = new Array<number>(items.length).fill(0);
  const outOfFoldLabels = new Array<boolean>(items.length).fill(false);

  for (let fold = 0; fold < folds; fold += 1) {
    const trainIndices: number[] = [];
    const testIndices: number[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (foldAssignment[index] === fold) testIndices.push(index);
      else trainIndices.push(index);
    }
    if (testIndices.length === 0) continue;

    const documentFrequency = new Map<string, number>();
    for (const index of trainIndices) {
      const unique = new Set(tokenized[index] as string[]);
      for (const token of unique) {
        documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
      }
    }
    const vocabularyTokens = [...documentFrequency.keys()].sort();
    const vocabulary = new Map<string, number>();
    vocabularyTokens.forEach((token, index) => vocabulary.set(token, index));
    const idf = vocabularyTokens.map(
      (token) =>
        Math.log(
          (1 + trainIndices.length) /
            (1 + (documentFrequency.get(token) ?? 0))
        ) + 1
    );

    const trainVectors = trainIndices.map((index) =>
      vectorize(tokenized[index] as string[], vocabulary, idf)
    );
    const trainLabels = trainIndices.map((index) =>
      (labels[index] as boolean) ? 1 : 0
    );
    const { weights, bias } = trainLogistic(
      trainVectors,
      trainLabels,
      vocabularyTokens.length
    );

    for (const index of testIndices) {
      const vector = vectorize(
        tokenized[index] as string[],
        vocabulary,
        idf
      );
      outOfFoldScores[index] = scoreLogistic(vector, weights, bias);
      outOfFoldLabels[index] = labels[index] as boolean;
    }
  }

  const rocAuc = computeRocAuc(outOfFoldScores, outOfFoldLabels);

  return {
    passed: rocAuc <= maxAllowedAuc,
    trapCount: traps.length,
    twinCount: twins.length,
    cvFolds: folds,
    rocAuc,
    maxAllowedAuc,
  };
}

/** Gate 4 + full pipeline orchestration. */
export function runFullHygienePipeline(
  items: V2BenchmarkItem[],
  canaryGuid: string,
  maxAllowedAuc = 0.55
): HygieneReport {
  const datasetSha256 = computeDatasetSha256(items);
  const gate1 = runGate1StatelessAndGlossary(items);
  const gate2 = runGate2EntityLeakageLinter(items);

  const twinItems = items.filter(
    (item): item is FalsePremiseTwinItem =>
      item.taskFamily === "E_false_premise_twin"
  );
  const gate3 = runGate3ShortcutProbeTfIdf(
    twinItems,
    5,
    maxAllowedAuc
  );

  const splitCounts: Record<DatasetSplit, number> = {
    public_dev: 0,
    private_holdout: 0,
  };
  const taskFamilyCounts = Object.fromEntries(
    TASK_FAMILIES.map((family) => [family, 0])
  ) as Record<TaskFamily, number>;
  const clusters = new Set<string>();

  let canaryPresent = false;
  const trimmedCanary = typeof canaryGuid === "string" ? canaryGuid.trim() : "";
  for (const item of items) {
    if (item.split === "public_dev" || item.split === "private_holdout") {
      splitCounts[item.split] += 1;
    }
    if (item.taskFamily in taskFamilyCounts) {
      taskFamilyCounts[item.taskFamily] += 1;
    }
    if (item.clusterId) clusters.add(item.clusterId);
    if (
      trimmedCanary.length > 0 &&
      (item.prompt.includes(trimmedCanary) ||
        JSON.stringify(item).includes(trimmedCanary))
    ) {
      canaryPresent = true;
    }
  }

  const gate4Passed =
    items.length > 0 &&
    datasetSha256.length === 64 &&
    canaryPresent;

  const gate4: HygieneReport["gate4CanaryAndChecksum"] = {
    passed: gate4Passed,
    canaryPresent,
    splitCounts,
    taskFamilyCounts,
    clusterCount: clusters.size,
  };

  return {
    generatedAt: new Date().toISOString(),
    datasetSha256,
    canaryGuid,
    passedAllGates:
      gate1.passed && gate2.passed && gate3.passed && gate4.passed,
    gate1StatelessAndGlossary: gate1,
    gate2EntityLeakageLinter: gate2,
    gate3ShortcutProbeTfIdf: gate3,
    gate4CanaryAndChecksum: gate4,
  };
}
