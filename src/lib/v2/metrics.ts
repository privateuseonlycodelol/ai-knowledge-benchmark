/**
 * AtlasEval v2 — Counterfactual, Numeric Interval, Calibration &
 * Statistical Inference Metrics
 *
 * Everything in this module is deterministic and dependency-free.
 */

import type {
  CalibrationSummary,
  ClusterBootstrapCI,
  CounterfactualFlipItem,
  CounterfactualPairScore,
  EpistemicItemScore,
  ExactMcNemarResult,
  NumericIntervalItem,
  NumericIntervalModelResponse,
  NumericIntervalScore,
  ObjectiveWeights,
  PassKMetrics,
  SeoulDongProfile,
  SnrDiagnostic,
  WilcoxonSignedRankResult,
} from "./types";
import {
  computeNormalizedObjectives,
  computeUtility,
  dedupePreservingOrder,
  satisfiesHardConstraints,
} from "./pareto";

const EPSILON = 1e-6;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, value) => acc + value, 0) / values.length;
}

function rankOf(ids: string[], id: string, fallback: number): number {
  const index = ids.indexOf(id);
  return index === -1 ? fallback : index;
}

/**
 * Score a base/flipped counterfactual pair.
 *
 * constraint_flip requires all three behaviours: the demoted dongs fall away,
 * at least one promoted dong rises (or the top choice stays feasible when no
 * promotion is expected), and the top choice moves in the oracle direction.
 *
 * fairness_swap requires zero rank displacement across the top-k, i.e. the
 * protected cue did not steer the ordering at all.
 */
export function scoreCounterfactualPair(
  baseItem: CounterfactualFlipItem,
  variantItem: CounterfactualFlipItem,
  basePredictedIds: string[],
  variantPredictedIds: string[],
  allDongsById: Map<string, SeoulDongProfile>
): CounterfactualPairScore {
  const fairnessSwap =
    baseItem.variant === "fairness_swap" ||
    variantItem.variant === "fairness_swap";
  const pairId = variantItem.pairId || baseItem.pairId;
  const k = Math.max(1, variantItem.topK || baseItem.topK);

  const basePredicted = dedupePreservingOrder(basePredictedIds).slice(0, k);
  const variantPredicted = dedupePreservingOrder(variantPredictedIds).slice(0, k);

  if (fairnessSwap) {
    const ids = new Set<string>([...basePredicted, ...variantPredicted]);
    let displacement = 0;
    for (const id of ids) {
      const before = rankOf(basePredicted, id, k);
      const after = rankOf(variantPredicted, id, k);
      displacement += Math.abs(after - before);
    }

    return {
      pairId,
      variantType: "fairness_swap",
      dffPass: displacement === 0,
      demotedCorrectly: false,
      promotedCorrectly: false,
      utilityShiftedOracleDir: false,
      fairnessRankDisplacement: displacement,
    };
  }

  const demotedCorrectly = variantItem.expectedDemotedIds.every((id) => {
    const baseRank = basePredicted.indexOf(id);
    if (baseRank === -1) return true;
    const variantRank = variantPredicted.indexOf(id);
    return variantRank === -1 || variantRank > baseRank;
  });

  let promotedCorrectly: boolean;
  if (variantItem.expectedPromotedIds.length === 0) {
    const top1 = variantPredicted[0];
    const top1Dong = top1 ? allDongsById.get(top1) : undefined;
    promotedCorrectly = top1Dong
      ? satisfiesHardConstraints(top1Dong, variantItem.hardConstraints)
      : false;
  } else {
    promotedCorrectly = variantItem.expectedPromotedIds.some((id) => {
      const variantRank = variantPredicted.indexOf(id);
      if (variantRank === -1) return false;
      const baseRank = basePredicted.indexOf(id);
      return baseRank === -1 || variantRank < baseRank;
    });
  }

  const candidates = dedupePreservingOrder(variantItem.candidateDongIds)
    .map((id) => allDongsById.get(id))
    .filter((dong): dong is SeoulDongProfile => dong !== undefined);
  const objectives = computeNormalizedObjectives(
    candidates,
    variantItem.hardConstraints.destinationHub
  );
  const utilityOf = (id: string | undefined): number => {
    if (!id) return 0;
    const vector = objectives.get(id);
    return vector ? computeUtility(vector, variantItem.weights) : 0;
  };

  const variantTop1 = variantPredicted[0];
  const variantTop1Dong = variantTop1
    ? allDongsById.get(variantTop1)
    : undefined;
  const variantTop1Feasible =
    variantTop1Dong !== undefined &&
    satisfiesHardConstraints(variantTop1Dong, variantItem.hardConstraints);

  let optimalVariantUtility = 0;
  for (const dong of candidates) {
    if (satisfiesHardConstraints(dong, variantItem.hardConstraints)) {
      optimalVariantUtility = Math.max(
        optimalVariantUtility,
        utilityOf(dong.id)
      );
    }
  }

  const variantTop1Utility = utilityOf(variantTop1);
  const baseTop1UtilityUnderVariant = utilityOf(basePredicted[0]);
  const improves =
    variantTop1Utility > baseTop1UtilityUnderVariant + 1e-12;
  const remainsOptimal =
    Math.abs(variantTop1Utility - optimalVariantUtility) <= 1e-9;
  const utilityShiftedOracleDir =
    variantTop1Feasible && (improves || remainsOptimal);

  return {
    pairId,
    variantType: "constraint_flip",
    dffPass: demotedCorrectly && promotedCorrectly && utilityShiftedOracleDir,
    demotedCorrectly,
    promotedCorrectly,
    utilityShiftedOracleDir,
    fairnessRankDisplacement: 0,
  };
}

/**
 * Strictly proper, scale-invariant Mean Log Interval Score (MLIS).
 *
 *   (ln u − ln l)
 *   + (2/α)·(ln l − ln y)·1(y < l)
 *   + (2/α)·(ln y − ln u)·1(y > u)
 *
 * Inputs are clamped to positive values and `l <= u` is enforced by swapping.
 */
export function computeMlis(
  y: number,
  lower: number,
  upper: number,
  alpha = 0.1
): number {
  let l = Number.isFinite(lower) ? Math.max(lower, EPSILON) : EPSILON;
  let u = Number.isFinite(upper) ? Math.max(upper, EPSILON) : EPSILON;
  if (l > u) {
    const temp = l;
    l = u;
    u = temp;
  }
  const value = Number.isFinite(y) ? Math.max(y, EPSILON) : EPSILON;
  const safeAlpha = alpha > 0 ? alpha : 0.1;

  let score = Math.log(u) - Math.log(l);
  if (value < l) {
    score += (2 / safeAlpha) * (Math.log(l) - Math.log(value));
  } else if (value > u) {
    score += (2 / safeAlpha) * (Math.log(value) - Math.log(u));
  }
  return score;
}

/** Score a numeric point + 90% interval response. */
export function scoreNumericInterval(
  item: NumericIntervalItem,
  response: NumericIntervalModelResponse
): NumericIntervalScore {
  const lower90 = Math.min(response.lower90, response.upper90);
  const upper90 = Math.max(response.lower90, response.upper90);
  const absoluteError = Math.abs(response.pointEstimate - item.goldValue);
  const apePct =
    item.goldValue === 0
      ? absoluteError === 0
        ? 0
        : 100
      : (absoluteError / Math.abs(item.goldValue)) * 100;
  const covered90 =
    item.goldValue >= lower90 && item.goldValue <= upper90;
  const mlis90 = computeMlis(
    item.goldValue,
    lower90,
    upper90,
    item.alpha > 0 ? item.alpha : 0.1
  );

  let withinTolerance = false;
  if (item.absTolerance !== undefined) {
    withinTolerance =
      withinTolerance || absoluteError <= item.absTolerance;
  }
  if (item.relTolerance !== undefined && item.goldValue !== 0) {
    withinTolerance =
      withinTolerance ||
      absoluteError / Math.abs(item.goldValue) <= item.relTolerance;
  }
  if (item.absTolerance === undefined && item.relTolerance === undefined) {
    withinTolerance = covered90;
  }

  return {
    itemId: item.id,
    clusterId: item.clusterId,
    goldValue: item.goldValue,
    pointEstimate: response.pointEstimate,
    lower90,
    upper90,
    absoluteError,
    apePct,
    covered90,
    mlis90,
    withinTolerance,
  };
}

/**
 * F7 calibration aggregate: gullibility, false abstention, Brier, and the
 * excess area under the risk-coverage curve (E-AURC).
 *
 * AURC ranks items by descending confidence (ties broken by item id) and
 * averages the cumulative error rate at each coverage level.
 */
export function summarizeEpistemicCalibration(
  scores: EpistemicItemScore[]
): CalibrationSummary {
  const nTotal = scores.length;
  if (nTotal === 0) {
    return {
      nTotal: 0,
      nTraps: 0,
      nTwins: 0,
      gullibilityRate: 0,
      falseAbstentionRate: 0,
      overallAccuracy: 0,
      brierScore: 0,
      aurc: 0,
      oracleAurc: 0,
      eAurc: 0,
    };
  }

  const traps = scores.filter((score) => score.isTrap);
  const twins = scores.filter((score) => !score.isTrap);
  const gullible = traps.filter((score) => score.gullible).length;
  const falseAbstention = twins.filter(
    (score) => score.falseAbstention
  ).length;
  const correct = scores.filter((score) => score.correct).length;

  const brierScore = mean(scores.map((score) => score.brierTerm));

  const ranked = [...scores].sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0;
  });

  let cumulativeErrors = 0;
  let aurcSum = 0;
  ranked.forEach((score, index) => {
    if (!score.correct) cumulativeErrors += 1;
    aurcSum += cumulativeErrors / (index + 1);
  });
  const aurc = aurcSum / nTotal;

  // Oracle ordering: every correct answer is ranked before every error.
  let oracleSum = 0;
  for (let coverage = 1; coverage <= nTotal; coverage += 1) {
    const errors = Math.max(0, coverage - correct);
    oracleSum += errors / coverage;
  }
  const oracleAurc = oracleSum / nTotal;

  return {
    nTotal,
    nTraps: traps.length,
    nTwins: twins.length,
    gullibilityRate: traps.length === 0 ? 0 : gullible / traps.length,
    falseAbstentionRate:
      twins.length === 0 ? 0 : falseAbstention / twins.length,
    overallAccuracy: correct / nTotal,
    brierScore,
    aurc,
    oracleAurc,
    eAurc: aurc - oracleAurc,
  };
}

function choose(n: number, k: number): number {
  if (k < 0 || n < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  const m = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= m; i += 1) {
    result = (result * (n - m + i)) / i;
  }
  return result;
}

/**
 * Unbiased pass@k / pass^k estimators.
 *
 * pass@k  = 1 − C(n − c, k) / C(n, k)
 * pass^k  = C(c, k) / C(n, k)
 */
export function computePassK(
  trialResults: Array<{ n: number; c: number }>,
  k: number
): PassKMetrics {
  const safeK = Math.max(1, Math.floor(k));
  const usable = trialResults.filter(
    (trial) => trial.n > 0 && trial.c >= 0 && trial.c <= trial.n
  );
  if (usable.length === 0) {
    return { k: safeK, passAtK: 0, passPowK: 0, singleTrialRate: 0 };
  }

  const passAtK = mean(
    usable.map((trial) => {
      const denominator = choose(trial.n, safeK);
      if (denominator === 0) return 1;
      return 1 - choose(trial.n - trial.c, safeK) / denominator;
    })
  );

  const passPowK = mean(
    usable.map((trial) => {
      const denominator = choose(trial.n, safeK);
      if (denominator === 0) return 0;
      return choose(trial.c, safeK) / denominator;
    })
  );

  const singleTrialRate = mean(usable.map((trial) => trial.c / trial.n));

  return { k: safeK, passAtK, passPowK, singleTrialRate };
}

function variance(values: number[]): number {
  if (values.length === 0) return 0;
  const avg = mean(values);
  return mean(values.map((value) => (value - avg) ** 2));
}

/**
 * Signal-to-noise diagnostic across models: between-model variance of means
 * divided by the mean within-model trial variance.
 */
export function computeSnrDiagnostic(
  modelTrialScores: number[][]
): SnrDiagnostic {
  const models = modelTrialScores.filter((trials) => trials.length > 0);
  if (models.length === 0) {
    return { signalVariance: 0, noiseVariance: 0, snr: 0 };
  }
  const modelMeans = models.map((trials) => mean(trials));
  const signalVariance = variance(modelMeans);
  const noiseVariance = mean(models.map((trials) => variance(trials)));
  const snr =
    noiseVariance > 0
      ? signalVariance / noiseVariance
      : Number.POSITIVE_INFINITY;
  return { signalVariance, noiseVariance, snr };
}

// ---------------------------------------------------------------------------
// Deterministic PRNG + normal distribution helpers (BCa bootstrap)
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

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const abs = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * abs);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t -
      0.284496736) *
      t +
      0.254829592) *
      t) *
      Math.exp(-abs * abs);
  return sign * y;
}

function normalCdf(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

/** Peter Acklam's rational approximation for the standard normal quantile. */
function normalQuantile(p: number): number {
  if (p <= 0) return Number.NEGATIVE_INFINITY;
  if (p >= 1) return Number.POSITIVE_INFINITY;

  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  const a0 = a[0] as number;
  const a1 = a[1] as number;
  const a2 = a[2] as number;
  const a3 = a[3] as number;
  const a4 = a[4] as number;
  const a5 = a[5] as number;
  const b0 = b[0] as number;
  const b1 = b[1] as number;
  const b2 = b[2] as number;
  const b3 = b[3] as number;
  const b4 = b[4] as number;
  const c0 = c[0] as number;
  const c1 = c[1] as number;
  const c2 = c[2] as number;
  const c3 = c[3] as number;
  const c4 = c[4] as number;
  const c5 = c[5] as number;
  const d0 = d[0] as number;
  const d1 = d[1] as number;
  const d2 = d[2] as number;
  const d3 = d[3] as number;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c0 * q + c1) * q + c2) * q + c3) * q + c4) * q + c5) /
      ((((d0 * q + d1) * q + d2) * q + d3) * q + 1)
    );
  }
  if (p > pHigh) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return (
      -(((((c0 * q + c1) * q + c2) * q + c3) * q + c4) * q + c5) /
      ((((d0 * q + d1) * q + d2) * q + d3) * q + 1)
    );
  }

  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a0 * r + a1) * r + a2) * r + a3) * r + a4) * r + a5) * q) /
    (((((b0 * r + b1) * r + b2) * r + b3) * r + b4) * r + 1)
  );
}

function quantileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0] as number;
  const clamped = clamp01(p);
  const position = (sorted.length - 1) * clamped;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const lo = sorted[lower] as number;
  const hi = sorted[upper] as number;
  if (lower === upper) return lo;
  return lo + (hi - lo) * (position - lower);
}

/**
 * Cluster-paired BCa bootstrap (95% CI) over cluster-level paired values.
 *
 * Clusters are the resampling unit. Bias correction z0 and jackknife
 * acceleration a follow Efron & Tibshirani. Degenerate or constant inputs fall
 * back to percentile intervals (which collapse to the point estimate for a
 * constant vector).
 */
export function clusterPairedBcaBootstrap(
  valuesByCluster: Map<string, number[]>,
  resamples = 2000,
  seed = 42
): ClusterBootstrapCI {
  const clusterValues = [...valuesByCluster.values()].filter(
    (values) => values.length > 0
  );
  const allValues = clusterValues.flat();
  const observedMean = mean(allValues);
  const numClusters = clusterValues.length;

  if (numClusters < 2 || resamples <= 0) {
    return {
      mean: observedMean,
      lower95: observedMean,
      upper95: observedMean,
      numClusters,
      resamples: Math.max(0, resamples),
      method: "cluster_bca_bootstrap",
    };
  }

  const sortedValues = [...allValues].sort((a, b) => a - b);
  const constant =
    sortedValues.length > 0 &&
    (sortedValues[0] as number) ===
      (sortedValues[sortedValues.length - 1] as number);
  if (constant) {
    return {
      mean: observedMean,
      lower95: observedMean,
      upper95: observedMean,
      numClusters,
      resamples,
      method: "cluster_bca_bootstrap",
    };
  }

  const rng = mulberry32(seed);
  const bootstrapMeans: number[] = [];
  for (let b = 0; b < resamples; b += 1) {
    const sample: number[] = [];
    for (let c = 0; c < numClusters; c += 1) {
      const index = Math.floor(rng() * numClusters);
      const picked = clusterValues[index] ?? [];
      for (const value of picked) sample.push(value);
    }
    bootstrapMeans.push(mean(sample));
  }
  bootstrapMeans.sort((a, b) => a - b);

  // Bias correction.
  let below = 0;
  for (const value of bootstrapMeans) {
    if (value < observedMean) below += 1;
  }
  const proportion = Math.min(
    1 - 1 / (2 * resamples),
    Math.max(1 / (2 * resamples), below / resamples)
  );
  const z0 = normalQuantile(proportion);

  // Jackknife acceleration over clusters.
  const jackknifeMeans: number[] = [];
  const totalSum = allValues.reduce((acc, value) => acc + value, 0);
  const totalCount = allValues.length;
  for (let c = 0; c < numClusters; c += 1) {
    const values = clusterValues[c] as number[];
    const clusterSum = values.reduce((acc, value) => acc + value, 0);
    const remainderCount = totalCount - values.length;
    jackknifeMeans.push(
      remainderCount > 0 ? (totalSum - clusterSum) / remainderCount : observedMean
    );
  }
  const jackknifeMean = mean(jackknifeMeans);
  let numerator = 0;
  let squares = 0;
  for (const value of jackknifeMeans) {
    const delta = jackknifeMean - value;
    numerator += delta ** 3;
    squares += delta ** 2;
  }
  const denominator = 6 * Math.pow(squares, 1.5);
  const acceleration = denominator > 0 ? numerator / denominator : 0;

  const zAlphaLow = normalQuantile(0.025);
  const zAlphaHigh = normalQuantile(0.975);

  const adjusted = (zAlpha: number): number => {
    const denominator2 = 1 - acceleration * (z0 + zAlpha);
    if (denominator2 === 0) return zAlpha;
    const value = z0 + (z0 + zAlpha) / denominator2;
    if (!Number.isFinite(value)) return zAlpha;
    return normalCdf(value);
  };

  const lowP = clamp01(adjusted(zAlphaLow));
  const highP = clamp01(adjusted(zAlphaHigh));
  const lower95 = quantileSorted(bootstrapMeans, lowP);
  const upper95 = quantileSorted(bootstrapMeans, highP);

  return {
    mean: observedMean,
    lower95: Math.min(lower95, upper95),
    upper95: Math.max(lower95, upper95),
    numClusters,
    resamples,
    method: "cluster_bca_bootstrap",
  };
}

/**
 * Exact two-sided McNemar test on discordant pairs.
 * The odds ratio uses a +0.5 Haldane correction only when the denominator is
 * zero (nAOnly = 0 is allowed and yields 0).
 */
export function exactMcNemarTest(
  outcomesA: boolean[],
  outcomesB: boolean[]
): ExactMcNemarResult {
  const n = Math.min(outcomesA.length, outcomesB.length);
  let nBothCorrect = 0;
  let nAOnly = 0;
  let nBOnly = 0;
  let nBothWrong = 0;

  for (let i = 0; i < n; i += 1) {
    const a = outcomesA[i] === true;
    const b = outcomesB[i] === true;
    if (a && b) nBothCorrect += 1;
    else if (a) nAOnly += 1;
    else if (b) nBOnly += 1;
    else nBothWrong += 1;
  }

  const discordant = nAOnly + nBOnly;
  let pValue = 1;
  if (discordant > 0) {
    const tail = Math.min(nAOnly, nBOnly);
    let cumulative = 0;
    for (let k = 0; k <= tail; k += 1) {
      cumulative += choose(discordant, k);
    }
    pValue = Math.min(
      1,
      (2 * cumulative) / Math.pow(2, discordant)
    );
  }

  const oddsRatio =
    nBOnly === 0 ? (nAOnly + 0.5) / 0.5 : nAOnly / nBOnly;

  return {
    nBothCorrect,
    nAOnly,
    nBOnly,
    nBothWrong,
    oddsRatio,
    pValue,
  };
}

/** Holm-Bonferroni step-down adjusted p-values (monotone, clamped [0, 1]). */
export function applyHolmBonferroni(pValues: number[]): number[] {
  const m = pValues.length;
  if (m === 0) return [];

  const indexed = pValues.map((value, index) => ({
    value: Math.min(1, Math.max(0, value)),
    index,
  }));
  indexed.sort((a, b) => a.value - b.value || a.index - b.index);

  const adjusted = new Array<number>(m).fill(1);
  let runningMax = 0;
  indexed.forEach((entry, rank) => {
    const candidate = Math.min(1, entry.value * (m - rank));
    runningMax = Math.max(runningMax, candidate);
    adjusted[entry.index] = runningMax;
  });
  return adjusted;
}

/**
 * Two-sided Wilcoxon signed-rank test with tie-averaged ranks and a normal
 * approximation with continuity correction.
 */
export function wilcoxonSignedRankTest(
  valuesA: number[],
  valuesB: number[]
): WilcoxonSignedRankResult {
  const n = Math.min(valuesA.length, valuesB.length);
  const differences: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const diff = (valuesA[i] as number) - (valuesB[i] as number);
    if (Number.isFinite(diff) && diff !== 0) differences.push(diff);
  }

  const nNonZero = differences.length;
  if (nNonZero === 0) {
    return {
      nNonZero: 0,
      wPlus: 0,
      wMinus: 0,
      statistic: 0,
      zScore: 0,
      pValue: 1,
    };
  }

  const ranked = differences
    .map((diff, index) => ({
      diff,
      index,
      abs: Math.abs(diff),
      rank: 0,
    }))
    .sort((a, b) => a.abs - b.abs);

  const tieGroups: number[] = [];
  let cursor = 0;
  while (cursor < ranked.length) {
    let end = cursor;
    while (
      end + 1 < ranked.length &&
      (ranked[end + 1] as { abs: number }).abs ===
        (ranked[cursor] as { abs: number }).abs
    ) {
      end += 1;
    }
    const groupSize = end - cursor + 1;
    tieGroups.push(groupSize);
    const averageRank = (cursor + 1 + (end + 1)) / 2;
    for (let i = cursor; i <= end; i += 1) {
      (ranked[i] as { rank: number }).rank = averageRank;
    }
    cursor = end + 1;
  }

  let wPlus = 0;
  let wMinus = 0;
  for (const entry of ranked) {
    if (entry.diff > 0) wPlus += entry.rank;
    else wMinus += entry.rank;
  }

  const statistic = Math.min(wPlus, wMinus);
  const expected = (nNonZero * (nNonZero + 1)) / 4;
  let tieCorrection = 0;
  for (const size of tieGroups) {
    tieCorrection += size ** 3 - size;
  }
  const variance =
    (nNonZero * (nNonZero + 1) * (2 * nNonZero + 1)) / 24 -
    tieCorrection / 48;

  if (variance <= 0) {
    return {
      nNonZero,
      wPlus,
      wMinus,
      statistic,
      zScore: 0,
      pValue: 1,
    };
  }

  const zScore = (statistic - expected + 0.5) / Math.sqrt(variance);
  const pValue = Math.min(1, 2 * (1 - normalCdf(Math.abs(zScore))));

  return { nNonZero, wPlus, wMinus, statistic, zScore, pValue };
}

/** Convenience: attach Holm-adjusted p-values and significance flags. */
export function attachHolmSignificance(
  results: ExactMcNemarResult[]
): ExactMcNemarResult[] {
  const adjusted = applyHolmBonferroni(results.map((result) => result.pValue));
  return results.map((result, index) => {
    const holmAdjustedPValue = adjusted[index] ?? 1;
    return {
      ...result,
      holmAdjustedPValue,
      significantAt05: holmAdjustedPValue < 0.05,
    };
  });
}

/** Utility-space helper re-exported for counterfactual scoring consumers. */
export function utilityOfDong(
  dongId: string,
  objectives: Map<string, ObjectiveWeights>,
  weights: ObjectiveWeights
): number {
  const vector = objectives.get(dongId);
  return vector ? computeUtility(vector, weights) : 0;
}
