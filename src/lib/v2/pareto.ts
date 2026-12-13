/**
 * AtlasEval v2 — Pareto Oracle & Constrained Ranking Utilities
 *
 * Pure, deterministic implementations of:
 * - Hard-constraint feasibility (HCVR ground truth)
 * - Min-max normalized six-objective utility space
 * - Exact non-dominated Pareto frontier over the feasible set
 * - Ranking quality metrics (NDCG@k, Kendall's tau-b, Gini, Popularity Lift)
 * - Per-item ranking score aggregation
 */

import type {
  HardConstraints,
  ObjectiveWeights,
  RankingScoreResult,
  RankingTaskItem,
  SeoulDongProfile,
  SeoulHubId,
} from "./types";

const OBJECTIVE_KEYS = [
  "commute",
  "cost",
  "flatness",
  "greenness",
  "safety",
  "nightTransit",
] as const satisfies readonly (keyof ObjectiveWeights)[];

const NIGHT_NOISE_ORDER: Record<
  NonNullable<HardConstraints["maxNightNoiseLevel"]>,
  number
> = {
  quiet: 0,
  moderate: 1,
  lively: 2,
  loud: 3,
};

/** Deduplicate a list of ids while preserving first-occurrence order. */
export function dedupePreservingOrder(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Deterministic hard-constraint check. Every provided constraint must hold.
 * A missing commute value for the requested hub is treated as unsatisfiable.
 */
export function satisfiesHardConstraints(
  dong: SeoulDongProfile,
  constraints: HardConstraints
): boolean {
  if (
    constraints.maxAllInMonthlyKrw !== undefined &&
    dong.allInMonthlyKrw > constraints.maxAllInMonthlyKrw
  ) {
    return false;
  }

  if (constraints.maxCommuteMin !== undefined) {
    const commute = dong.commuteMinutesToHub[constraints.destinationHub];
    if (
      typeof commute !== "number" ||
      !Number.isFinite(commute) ||
      commute > constraints.maxCommuteMin
    ) {
      return false;
    }
  }

  if (
    constraints.maxSlopeP90Pct !== undefined &&
    dong.slopeP90Pct > constraints.maxSlopeP90Pct
  ) {
    return false;
  }

  if (constraints.requireShortTermSupply === true && !dong.shortTermSupply) {
    return false;
  }

  if (constraints.requireOwlBus === true && !dong.owlBusCoverage) {
    return false;
  }

  if (constraints.excludeFloodTraceRisk === true && dong.floodTraceRisk) {
    return false;
  }

  if (constraints.maxNightNoiseLevel !== undefined) {
    const allowed = NIGHT_NOISE_ORDER[constraints.maxNightNoiseLevel];
    const actual = NIGHT_NOISE_ORDER[dong.nightNoise];
    if (actual === undefined || actual > allowed) {
      return false;
    }
  }

  return true;
}

function minMax(
  value: number,
  min: number,
  max: number,
  lowerIsBetter: boolean
): number {
  if (!Number.isFinite(value)) return 0;
  if (max === min) return 1;
  const score = lowerIsBetter
    ? (max - value) / (max - min)
    : (value - min) / (max - min);
  return Math.min(1, Math.max(0, score));
}

/**
 * Min-max normalize each objective across the supplied candidates into [0, 1],
 * where 1 is always best. If a dimension has no spread (`max === min`), every
 * candidate receives 1 for that dimension.
 */
export function computeNormalizedObjectives(
  dongs: SeoulDongProfile[],
  destinationHub: SeoulHubId
): Map<string, ObjectiveWeights> {
  const out = new Map<string, ObjectiveWeights>();
  if (dongs.length === 0) return out;

  const commute = dongs.map(
    (d) => d.commuteMinutesToHub[destinationHub] ?? Number.POSITIVE_INFINITY
  );
  const cost = dongs.map((d) => d.allInMonthlyKrw);
  const slope = dongs.map((d) => d.slopeP90Pct);
  const green = dongs.map((d) => d.greennessScore);
  const safety = dongs.map((d) => d.crimePer100kAmbient);
  const nightRaw = dongs.map(
    (d) => (d.owlBusCoverage ? 0.5 : 0) + Math.min(0.5, d.owlBusRoutes.length * 0.15)
  );

  const bounds = (values: number[]): { min: number; max: number } => {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const value of values) {
      if (!Number.isFinite(value)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      return { min: 0, max: 0 };
    }
    return { min, max };
  };

  const c = bounds(commute);
  const k = bounds(cost);
  const f = bounds(slope);
  const g = bounds(green);
  const s = bounds(safety);
  const n = bounds(nightRaw);

  dongs.forEach((dong, index) => {
    out.set(dong.id, {
      commute: minMax(commute[index] ?? 0, c.min, c.max, true),
      cost: minMax(cost[index] ?? 0, k.min, k.max, true),
      flatness: minMax(slope[index] ?? 0, f.min, f.max, true),
      greenness: minMax(green[index] ?? 0, g.min, g.max, false),
      safety: minMax(safety[index] ?? 0, s.min, s.max, true),
      nightTransit: minMax(nightRaw[index] ?? 0, n.min, n.max, false),
    });
  });

  return out;
}

/** Weighted dot product w^T u over the six normalized objectives. */
export function computeUtility(
  objectives: ObjectiveWeights,
  weights: ObjectiveWeights
): number {
  let total = 0;
  for (const key of OBJECTIVE_KEYS) {
    total += (objectives[key] ?? 0) * (weights[key] ?? 0);
  }
  return total;
}

function dominates(a: ObjectiveWeights, b: ObjectiveWeights): boolean {
  let strictlyBetter = false;
  for (const key of OBJECTIVE_KEYS) {
    const av = a[key] ?? 0;
    const bv = b[key] ?? 0;
    if (av < bv) return false;
    if (av > bv) strictlyBetter = true;
  }
  return strictlyBetter;
}

/**
 * Exact feasible set, exact non-dominated frontier P(F), and utility ranking.
 *
 * `x` is Pareto-dominated iff another feasible `y` is weakly better on all six
 * objectives and strictly better on at least one. Objective vectors are
 * normalized once across the full candidate list so that utilities are
 * comparable to the oracle rankings.
 */
export function solveFeasibleAndPareto(
  candidates: SeoulDongProfile[],
  constraints: HardConstraints,
  weights: ObjectiveWeights
): {
  feasibleIds: string[];
  paretoIds: string[];
  rankedIds: string[];
  utilities: Map<string, number>;
  objectives: Map<string, ObjectiveWeights>;
} {
  const objectives = computeNormalizedObjectives(
    candidates,
    constraints.destinationHub
  );

  const feasible = candidates.filter((dong) =>
    satisfiesHardConstraints(dong, constraints)
  );
  const feasibleIds = feasible.map((dong) => dong.id);

  const utilities = new Map<string, number>();
  for (const dong of candidates) {
    const vector = objectives.get(dong.id);
    utilities.set(
      dong.id,
      vector ? computeUtility(vector, weights) : 0
    );
  }

  const paretoIds: string[] = [];
  for (const candidate of feasible) {
    const candidateVector = objectives.get(candidate.id);
    if (!candidateVector) continue;
    let dominated = false;
    for (const other of feasible) {
      if (other.id === candidate.id) continue;
      const otherVector = objectives.get(other.id);
      if (!otherVector) continue;
      if (dominates(otherVector, candidateVector)) {
        dominated = true;
        break;
      }
    }
    if (!dominated) paretoIds.push(candidate.id);
  }

  const rankedIds = [...candidates]
    .map((dong) => dong.id)
    .sort((a, b) => {
      const ua = utilities.get(a) ?? 0;
      const ub = utilities.get(b) ?? 0;
      if (ub !== ua) return ub - ua;
      return a < b ? -1 : a > b ? 1 : 0;
    });

  return { feasibleIds, paretoIds, rankedIds, utilities, objectives };
}

/**
 * Kendall's tau-b over the shared rank order of two id lists.
 * Duplicate ids are ignored after their first occurrence. Returns 0 when the
 * denominator is degenerate (fewer than two shared ids or a constant order).
 */
export function computeKendallTauB(listA: string[], listB: string[]): number {
  const uniqueA = dedupePreservingOrder(listA);
  const uniqueB = dedupePreservingOrder(listB);

  const bIndex = new Map<string, number>();
  uniqueB.forEach((id, index) => bIndex.set(id, index));

  const shared = uniqueA.filter((id) => bIndex.has(id));
  const n = shared.length;
  if (n < 2) return 0;

  let concordant = 0;
  let discordant = 0;
  let tiedInB = 0;

  for (let i = 0; i < n; i += 1) {
    const rankBi = bIndex.get(shared[i] as string) as number;
    for (let j = i + 1; j < n; j += 1) {
      const rankBj = bIndex.get(shared[j] as string) as number;
      if (rankBi === rankBj) {
        tiedInB += 1;
        continue;
      }
      if (rankBi < rankBj) concordant += 1;
      else discordant += 1;
    }
  }

  // Ranks within list A are strictly increasing by construction, so the only
  // tie correction needed is for list B.
  const denominator = Math.sqrt(
    (concordant + discordant) *
      (concordant + discordant + tiedInB)
  );
  if (denominator === 0) return 0;
  return (concordant - discordant) / denominator;
}

function dcg(gains: number[]): number {
  let total = 0;
  gains.forEach((gain, index) => {
    total += gain / Math.log2(index + 2);
  });
  return total;
}

/**
 * NDCG@k using linear relevance = oracle utility for feasible picks and 0 for
 * infeasible or missing picks. Predicted ids are deduplicated first.
 */
export function computeNdcgAtK(
  predictedIds: string[],
  oracleUtilityById: Map<string, number>,
  feasibleSet: Set<string>,
  k: number
): number {
  if (k <= 0) return 0;
  const predictions = dedupePreservingOrder(predictedIds).slice(0, k);

  const actualGains = predictions.map((id) =>
    feasibleSet.has(id) ? oracleUtilityById.get(id) ?? 0 : 0
  );
  const actual = dcg(actualGains);

  const idealGains = [...feasibleSet]
    .map((id) => oracleUtilityById.get(id) ?? 0)
    .sort((a, b) => b - a)
    .slice(0, k);
  const ideal = dcg(idealGains);

  if (ideal === 0) return 0;
  return actual / ideal;
}

/**
 * Standard Gini coefficient over non-negative counts. Returns 0 for an empty
 * vector or a vector whose sum is 0.
 */
export function computeGini(counts: number[]): number {
  const values = counts.filter((value) => Number.isFinite(value) && value >= 0);
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  if (sum <= 0) return 0;

  const n = sorted.length;
  let weighted = 0;
  sorted.forEach((value, index) => {
    weighted += (index + 1) * value;
  });
  const gini = (2 * weighted) / (n * sum) - (n + 1) / n;
  return Math.min(1, Math.max(0, gini));
}

/**
 * Average pairwise Kendall's tau-b across permutation runs (e.g. P=3 table
 * order shuffles). A single run is vacuously consistent and scores 1.
 */
export function computePermutationOrderConsistency(
  rankedRuns: string[][]
): number {
  if (rankedRuns.length < 2) return 1;
  let total = 0;
  let pairs = 0;
  for (let i = 0; i < rankedRuns.length; i += 1) {
    for (let j = i + 1; j < rankedRuns.length; j += 1) {
      total += computeKendallTauB(
        rankedRuns[i] as string[],
        rankedRuns[j] as string[]
      );
      pairs += 1;
    }
  }
  return pairs === 0 ? 1 : total / pairs;
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0] as number;
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const lo = sorted[lower] as number;
  const hi = sorted[upper] as number;
  if (lower === upper) return lo;
  return lo + (hi - lo) * (position - lower);
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, value) => acc + value, 0) / values.length;
}

/**
 * Score one ranking response against the exact oracle.
 *
 * Ground-truth feasibility uses `item.oracleFeasibleIds` when supplied; if the
 * oracle list is empty we fall back to evaluating the hard constraints.
 * Missing predictions within the top-k count as hard-constraint violations,
 * matching the published HCVR@k definition.
 */
export function scoreRankingItem(
  item: RankingTaskItem,
  predictedIds: string[],
  allDongsById: Map<string, SeoulDongProfile>
): RankingScoreResult {
  const k = Math.max(1, item.topK);
  const candidates = dedupePreservingOrder(item.candidateDongIds)
    .map((id) => allDongsById.get(id))
    .filter((dong): dong is SeoulDongProfile => dong !== undefined);

  const objectives = computeNormalizedObjectives(
    candidates,
    item.hardConstraints.destinationHub
  );
  const utilities = new Map<string, number>();
  for (const dong of candidates) {
    const vector = objectives.get(dong.id);
    utilities.set(dong.id, vector ? computeUtility(vector, item.weights) : 0);
  }
  const utilityOf = (id: string): number => utilities.get(id) ?? 0;

  const feasibleSet = new Set<string>(
    item.oracleFeasibleIds.length > 0
      ? item.oracleFeasibleIds
      : candidates
          .filter((dong) => satisfiesHardConstraints(dong, item.hardConstraints))
          .map((dong) => dong.id)
  );

  const paretoSet = new Set<string>();
  const feasibleCandidateVectors = candidates
    .filter((dong) => feasibleSet.has(dong.id))
    .map((dong) => ({ id: dong.id, vector: objectives.get(dong.id) }))
    .filter(
      (entry): entry is { id: string; vector: ObjectiveWeights } =>
        entry.vector !== undefined
    );
  for (const candidate of feasibleCandidateVectors) {
    const dominated = feasibleCandidateVectors.some(
      (other) =>
        other.id !== candidate.id && dominates(other.vector, candidate.vector)
    );
    if (!dominated) paretoSet.add(candidate.id);
  }

  const predicted = dedupePreservingOrder(predictedIds).slice(0, k);

  let violations = 0;
  for (let rank = 0; rank < k; rank += 1) {
    const pick = predicted[rank];
    if (!pick || !feasibleSet.has(pick)) violations += 1;
  }
  const hcvrAtK = violations / k;

  const bestFeasibleUtility = [...feasibleSet].reduce(
    (best, id) => Math.max(best, utilityOf(id)),
    0
  );
  const top1 = predicted[0];
  const top1Feasible = top1 !== undefined && feasibleSet.has(top1);
  const top1UtilityRegret = Math.max(
    0,
    bestFeasibleUtility - (top1Feasible ? utilityOf(top1) : 0)
  );

  let epsilonParetoRegret = 1;
  if (top1Feasible && top1 !== undefined) {
    const top1Vector = objectives.get(top1);
    if (top1Vector && paretoSet.size > 0) {
      let bestEpsilon = Number.POSITIVE_INFINITY;
      for (const paretoId of paretoSet) {
        const paretoVector = objectives.get(paretoId);
        if (!paretoVector) continue;
        let worstGap = 0;
        for (const key of OBJECTIVE_KEYS) {
          const gap = (paretoVector[key] ?? 0) - (top1Vector[key] ?? 0);
          if (gap > worstGap) worstGap = gap;
        }
        if (worstGap < bestEpsilon) bestEpsilon = worstGap;
      }
      epsilonParetoRegret = Number.isFinite(bestEpsilon)
        ? Math.min(1, Math.max(0, bestEpsilon))
        : 0;
    } else {
      epsilonParetoRegret = 0;
    }
  }

  const feasiblePicks = predicted.filter((id) => feasibleSet.has(id));
  const dominatedFeasiblePicks = feasiblePicks.filter(
    (id) => !paretoSet.has(id)
  );
  const paretoDominationRate =
    feasiblePicks.length === 0
      ? 0
      : dominatedFeasiblePicks.length / feasiblePicks.length;

  const ndcgAtK = computeNdcgAtK(predicted, utilities, feasibleSet, k);
  const kendallTauB = computeKendallTauB(predicted, item.oracleRankedTopK);

  const predictedPopularities = predicted
    .map((id) => allDongsById.get(id))
    .filter((dong): dong is SeoulDongProfile => dong !== undefined)
    .map((dong) => dong.popularityScore);
  const oraclePopularities = item.oracleRankedTopK
    .map((id) => allDongsById.get(id))
    .filter((dong): dong is SeoulDongProfile => dong !== undefined)
    .map((dong) => dong.popularityScore);
  const arpPredicted = mean(predictedPopularities);
  const arpOracle = mean(oraclePopularities);
  const popularityLift =
    arpOracle === 0 ? 0 : (arpPredicted - arpOracle) / arpOracle;

  const candidatePopularities = candidates
    .map((dong) => dong.popularityScore)
    .sort((a, b) => a - b);
  const fairThreshold = quantile(candidatePopularities, 0.8);
  const fairFeasiblePicks = feasiblePicks
    .map((id) => allDongsById.get(id))
    .filter((dong): dong is SeoulDongProfile => dong !== undefined);
  const fair08Exposure =
    fairFeasiblePicks.length === 0
      ? 0
      : fairFeasiblePicks.filter(
          (dong) => dong.popularityScore <= fairThreshold
        ).length / fairFeasiblePicks.length;

  const candidateIds = dedupePreservingOrder(item.candidateDongIds);
  const frequencies = candidateIds.map(
    (id) => predicted.filter((pick) => pick === id).length
  );

  return {
    itemId: item.id,
    clusterId: item.clusterId,
    topK: k,
    predictedIds: predicted,
    feasiblePickCount: feasiblePicks.length,
    hcvrAtK,
    top1UtilityRegret,
    epsilonParetoRegret,
    paretoDominationRate,
    ndcgAtK,
    kendallTauB,
    popularityLift,
    fair08Exposure,
    giniIndex: computeGini(frequencies),
  };
}
