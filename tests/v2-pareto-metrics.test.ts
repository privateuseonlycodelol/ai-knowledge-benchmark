import { describe, expect, it } from "vitest";
import type {
  CounterfactualFlipItem,
  EpistemicItemScore,
  HardConstraints,
  NumericIntervalItem,
  ObjectiveWeights,
  RankingTaskItem,
  SeoulDongProfile,
  SeoulHubId,
  V2BaseItem,
} from "../src/lib/v2/types";
import {
  computeGini,
  computeKendallTauB,
  computeNdcgAtK,
  computeNormalizedObjectives,
  computePermutationOrderConsistency,
  computeUtility,
  scoreRankingItem,
  satisfiesHardConstraints,
  solveFeasibleAndPareto,
} from "../src/lib/v2/pareto";
import {
  applyHolmBonferroni,
  clusterPairedBcaBootstrap,
  computeMlis,
  computePassK,
  computeSnrDiagnostic,
  exactMcNemarTest,
  scoreCounterfactualPair,
  scoreNumericInterval,
  summarizeEpistemicCalibration,
  wilcoxonSignedRankTest,
} from "../src/lib/v2/metrics";

const HUBS: SeoulHubId[] = [
  "gwanghwamun",
  "gangnam",
  "yeouido",
  "yonsei_sinchon",
  "kyunghee_hoegi",
  "seongsu",
];

const ALL_HUBS_30 = Object.fromEntries(
  HUBS.map((hub) => [hub, 30])
) as Record<SeoulHubId, number>;

function commute(hub: SeoulHubId, minutes: number): Record<SeoulHubId, number> {
  return { ...ALL_HUBS_30, [hub]: minutes };
}

function makeDong(
  id: string,
  overrides: Partial<SeoulDongProfile> = {}
): SeoulDongProfile {
  return {
    id,
    name: id,
    koreanName: id,
    gu: "test-gu",
    clusterId: `cluster-${id}`,
    visibilityTier: "head",
    popularityScore: 0.5,
    lat: 37.5,
    lon: 127,
    nearestStation: `station-${id}`,
    subwayLines: ["2"],
    peakHeadwayMin: 3,
    offPeakHeadwayMin: 6,
    transferPenaltyMin: 2,
    commuteMinutesToHub: { ...ALL_HUBS_30 },
    owlBusCoverage: false,
    owlBusRoutes: [],
    lastTrainWeekday: "00:30",
    lastTrainWeekend: "23:30",
    medianWolseKrw: 500000,
    medianGwallibiKrw: 50000,
    allInMonthlyKrw: 550000,
    shortTermSupply: true,
    relief1kmM: 20,
    slopeP90Pct: 4,
    greennessScore: 0.5,
    parkAreaPerCapitaM2: 5,
    floodTraceRisk: false,
    crimePer100kResidents: 500,
    crimePer100kAmbient: 300,
    nightNoise: "moderate",
    pm25ExceedanceDays: 30,
    dataCompletenessPct: 95,
    osmLayerId: "osm-layer-1",
    ...overrides,
  };
}

// Candidate universe for ranking tests. `a` is best on every objective,
// `d` violates the monthly budget, and `f` violates the slope limit.
const DONG_A = makeDong("a", {
  commuteMinutesToHub: commute("gwanghwamun", 10),
  allInMonthlyKrw: 500000,
  slopeP90Pct: 2,
  greennessScore: 0.9,
  crimePer100kAmbient: 100,
  owlBusCoverage: true,
  owlBusRoutes: ["N26", "N61", "N13"],
  popularityScore: 0.1,
  nightNoise: "quiet",
});
const DONG_B = makeDong("b", {
  commuteMinutesToHub: commute("gwanghwamun", 20),
  allInMonthlyKrw: 700000,
  slopeP90Pct: 5,
  greennessScore: 0.5,
  crimePer100kAmbient: 200,
  owlBusCoverage: true,
  owlBusRoutes: ["N26"],
  popularityScore: 0.9,
});
const DONG_C = makeDong("c", {
  commuteMinutesToHub: commute("gwanghwamun", 30),
  allInMonthlyKrw: 900000,
  slopeP90Pct: 9,
  greennessScore: 0.2,
  crimePer100kAmbient: 400,
  owlBusCoverage: false,
  owlBusRoutes: [],
  popularityScore: 0.9,
  nightNoise: "lively",
});
const DONG_D = makeDong("d", {
  commuteMinutesToHub: commute("gwanghwamun", 40),
  allInMonthlyKrw: 1200000,
  slopeP90Pct: 12,
  greennessScore: 0.1,
  crimePer100kAmbient: 600,
  owlBusCoverage: false,
  owlBusRoutes: [],
  popularityScore: 0.95,
  nightNoise: "loud",
});
const DONG_E = makeDong("e", {
  commuteMinutesToHub: commute("gwanghwamun", 35),
  allInMonthlyKrw: 950000,
  slopeP90Pct: 10,
  greennessScore: 0.3,
  crimePer100kAmbient: 450,
  owlBusCoverage: true,
  owlBusRoutes: ["N26", "N61"],
  popularityScore: 0.6,
});
const DONG_F = makeDong("f", {
  commuteMinutesToHub: commute("gwanghwamun", 15),
  allInMonthlyKrw: 600000,
  slopeP90Pct: 20,
  greennessScore: 0.7,
  crimePer100kAmbient: 250,
  owlBusCoverage: true,
  owlBusRoutes: ["N26"],
  popularityScore: 0.7,
});

const RANKING_DONGS = [DONG_A, DONG_B, DONG_C, DONG_D, DONG_E, DONG_F];
const DONG_MAP = new Map(RANKING_DONGS.map((dong) => [dong.id, dong]));

const WEIGHTS: ObjectiveWeights = {
  commute: 0.3,
  cost: 0.2,
  flatness: 0.15,
  greenness: 0.15,
  safety: 0.1,
  nightTransit: 0.1,
};

const CONSTRAINTS: HardConstraints = {
  destinationHub: "gwanghwamun",
  maxAllInMonthlyKrw: 1000000,
  maxCommuteMin: 45,
  maxSlopeP90Pct: 11,
  requireShortTermSupply: true,
  excludeFloodTraceRisk: true,
  maxNightNoiseLevel: "lively",
};

function baseItem(id: string): V2BaseItem {
  return {
    id,
    taskFamily: "A_constrained_ranking",
    evidenceTier: "measured_index",
    split: "public_dev",
    clusterId: `cluster-${id}`,
    city: "seoul",
    failureModes: ["F1", "F2"],
    regimesSupported: ["closed_book", "frozen_tabular_rag"],
    templateId: "template-ranking",
    glossaryVersion: "atlaseval-v2.0-glossary",
    premiseEntities: [],
    targetEntities: [],
    prompt: "Rank the candidate dongs.",
    sourceRef: "test",
    sourceTimestampUtc: "2026-01-01T00:00:00Z",
  };
}

function makeRankingItem(
  overrides: Partial<RankingTaskItem> = {}
): RankingTaskItem {
  return {
    ...baseItem("rank-1"),
    taskFamily: "A_constrained_ranking",
    candidateDongIds: RANKING_DONGS.map((dong) => dong.id),
    topK: 5,
    hardConstraints: CONSTRAINTS,
    weights: WEIGHTS,
    permutationSeeds: [1, 2, 3],
    oracleFeasibleIds: ["a", "b", "c", "e"],
    oracleParetoIds: ["a"],
    oracleRankedTopK: ["a", "b", "e", "c", "d"],
    ...overrides,
  };
}

describe("hard constraints and normalization", () => {
  it("accepts a dong satisfying every constraint", () => {
    expect(satisfiesHardConstraints(DONG_A, CONSTRAINTS)).toBe(true);
  });

  it("rejects budget, commute, slope, supply, owl, flood and noise violations", () => {
    expect(
      satisfiesHardConstraints(DONG_D, CONSTRAINTS)
    ).toBe(false); // budget + noise

    expect(
      satisfiesHardConstraints(DONG_D, {
        destinationHub: "gwanghwamun",
        maxAllInMonthlyKrw: 2000000,
        maxNightNoiseLevel: "loud",
      })
    ).toBe(true);

    expect(
      satisfiesHardConstraints(DONG_D, {
        destinationHub: "gwanghwamun",
        maxCommuteMin: 20,
      })
    ).toBe(false);

    expect(
      satisfiesHardConstraints(DONG_F, {
        destinationHub: "gwanghwamun",
        maxSlopeP90Pct: 10,
      })
    ).toBe(false);

    const noSupply = makeDong("no-supply", { shortTermSupply: false });
    expect(
      satisfiesHardConstraints(noSupply, {
        destinationHub: "gwanghwamun",
        requireShortTermSupply: true,
      })
    ).toBe(false);

    const noOwl = makeDong("no-owl", {
      owlBusCoverage: false,
      owlBusRoutes: [],
    });
    expect(
      satisfiesHardConstraints(noOwl, {
        destinationHub: "gwanghwamun",
        requireOwlBus: true,
      })
    ).toBe(false);

    const flood = makeDong("flood", { floodTraceRisk: true });
    expect(
      satisfiesHardConstraints(flood, {
        destinationHub: "gwanghwamun",
        excludeFloodTraceRisk: true,
      })
    ).toBe(false);

    const quietOnly: HardConstraints = {
      destinationHub: "gwanghwamun",
      maxNightNoiseLevel: "quiet",
    };
    expect(
      satisfiesHardConstraints(makeDong("moderate", { nightNoise: "moderate" }), quietOnly)
    ).toBe(false);
    expect(
      satisfiesHardConstraints(makeDong("quiet", { nightNoise: "quiet" }), quietOnly)
    ).toBe(true);
  });

  it("min-max normalizes each objective with 1 as best", () => {
    const objectives = computeNormalizedObjectives(
      RANKING_DONGS,
      "gwanghwamun"
    );
    const a = objectives.get("a");
    const d = objectives.get("d");
    expect(a).toBeDefined();
    expect(d).toBeDefined();
    expect(a?.commute).toBeCloseTo(1, 10);
    expect(d?.commute).toBeCloseTo(0, 10);
    expect(a?.cost).toBeCloseTo(1, 10);
    expect(d?.cost).toBeCloseTo(0, 10);
    expect(a?.greenness).toBeCloseTo(1, 10);
    expect(d?.greenness).toBeCloseTo(0, 10);
    expect(a?.safety).toBeCloseTo(1, 10);
    expect(d?.safety).toBeCloseTo(0, 10);
    // Night transit raw: a = 0.95, d = 0, so normalized a = 1, d = 0.
    expect(a?.nightTransit).toBeCloseTo(1, 10);
    expect(d?.nightTransit).toBeCloseTo(0, 10);

    // Degenerate dimensions score 1 for everyone.
    const identical = [
      makeDong("same-1", { allInMonthlyKrw: 600000 }),
      makeDong("same-2", { allInMonthlyKrw: 600000 }),
    ];
    const flat = computeNormalizedObjectives(identical, "gwanghwamun");
    expect(flat.get("same-1")?.cost).toBe(1);
    expect(flat.get("same-2")?.cost).toBe(1);
  });

  it("computes the weighted utility dot product", () => {
    const objectives = {
      commute: 1,
      cost: 0.5,
      flatness: 0.25,
      greenness: 0.75,
      safety: 0.4,
      nightTransit: 0.2,
    };
    const weights = {
      commute: 0.2,
      cost: 0.2,
      flatness: 0.2,
      greenness: 0.2,
      safety: 0.1,
      nightTransit: 0.1,
    };
    const expected =
      0.2 * 1 +
      0.2 * 0.5 +
      0.2 * 0.25 +
      0.2 * 0.75 +
      0.1 * 0.4 +
      0.1 * 0.2;
    expect(computeUtility(objectives, weights)).toBeCloseTo(expected, 12);
  });
});

describe("feasible set, Pareto frontier and utility ranking", () => {
  it("computes the exact feasible set and frontier", () => {
    const result = solveFeasibleAndPareto(
      RANKING_DONGS,
      CONSTRAINTS,
      WEIGHTS
    );
    expect(result.feasibleIds.sort()).toEqual(["a", "b", "c", "e"]);
    expect(result.paretoIds).toEqual(["a"]);
    expect(result.rankedIds[0]).toBe("a");
    expect(result.utilities.get("a")).toBeCloseTo(1, 10);
    expect(result.utilities.get("b")).toBeLessThan(1);
  });

  it("keeps incomparable points on the frontier and breaks equal utilities alphabetically", () => {
    const x = makeDong("x", {
      commuteMinutesToHub: commute("gwanghwamun", 10),
      allInMonthlyKrw: 900000,
      slopeP90Pct: 8,
      greennessScore: 0.2,
      crimePer100kAmbient: 500,
      owlBusCoverage: false,
      owlBusRoutes: [],
    });
    const y = makeDong("y", {
      commuteMinutesToHub: commute("gwanghwamun", 30),
      allInMonthlyKrw: 500000,
      slopeP90Pct: 2,
      greennessScore: 0.9,
      crimePer100kAmbient: 100,
      owlBusCoverage: true,
      owlBusRoutes: ["N26", "N61"],
    });
    const z = makeDong("z", {
      commuteMinutesToHub: commute("gwanghwamun", 40),
      allInMonthlyKrw: 950000,
      slopeP90Pct: 9,
      greennessScore: 0.1,
      crimePer100kAmbient: 600,
      owlBusCoverage: false,
      owlBusRoutes: [],
    });
    const result = solveFeasibleAndPareto(
      [x, y, z],
      { destinationHub: "gwanghwamun" },
      WEIGHTS
    );
    expect(result.paretoIds.sort()).toEqual(["x", "y"]);
    expect(result.feasibleIds.sort()).toEqual(["x", "y", "z"]);

    // Identical objective vectors tie on utility; alphabetical id wins.
    const twinOne = makeDong("aa", { allInMonthlyKrw: 500000 });
    const twinTwo = makeDong("bb", { allInMonthlyKrw: 500000 });
    const tied = solveFeasibleAndPareto(
      [twinTwo, twinOne],
      { destinationHub: "gwanghwamun" },
      WEIGHTS
    );
    expect(tied.rankedIds).toEqual(["aa", "bb"]);
    expect(tied.paretoIds.sort()).toEqual(["aa", "bb"]);
  });
});

describe("Kendall tau-b and permutation consistency", () => {
  const a = ["a", "b", "c", "d"];
  it("returns 1 for identical order and -1 for a full reversal", () => {
    expect(computeKendallTauB(a, [...a])).toBe(1);
    expect(computeKendallTauB(a, [...a].reverse())).toBe(-1);
  });

  it("handles shared subsets, missing ids and ties", () => {
    expect(computeKendallTauB(["a", "b"], ["a", "b", "c"])).toBe(1);
    expect(computeKendallTauB(["a"], ["a", "b"])).toBe(0);
    expect(computeKendallTauB(["a", "b", "c"], ["b", "a", "c"])).toBeCloseTo(
      1 / 3,
      12
    );

    // Duplicate ids are ignored after first occurrence.
    expect(computeKendallTauB(["a", "a", "b"], ["a", "b"])).toBe(1);

    // Two items tied in B only: tau-b denominator shrinks accordingly.
    const tied = computeKendallTauB(["a", "b", "c"], ["a", "b", "b"]);
    expect(tied).toBeCloseTo(1, 12);
  });

  it("averages pairwise tau across permutation runs", () => {
    expect(computePermutationOrderConsistency([a, [...a], [...a]])).toBe(1);
    expect(
      computePermutationOrderConsistency([a, [...a].reverse()])
    ).toBe(-1);
    expect(computePermutationOrderConsistency([a])).toBe(1);
  });
});

describe("NDCG, Gini and ranking item scoring", () => {
  it("computes NDCG@k with infeasible picks earning zero", () => {
    const utilities = new Map([
      ["a", 1],
      ["b", 0.5],
      ["c", 0.25],
    ]);
    const feasible = new Set(["a", "b", "c"]);
    expect(computeNdcgAtK(["a", "b", "c"], utilities, feasible, 3)).toBeCloseTo(
      1,
      12
    );
    expect(computeNdcgAtK(["d", "b", "c"], utilities, feasible, 3)).toBeLessThan(
      1
    );
    expect(
      computeNdcgAtK(["a", "a", "b", "c"], utilities, feasible, 3)
    ).toBe(1); // dedup keeps a, b, c
    expect(computeNdcgAtK([], utilities, feasible, 3)).toBe(0);
    expect(computeNdcgAtK(["a"], new Map(), feasible, 3)).toBe(0);
  });

  it("computes NDCG@5 for a complete top-5 list", () => {
    const utilities = new Map([
      ["a", 1],
      ["b", 0.5],
      ["c", 0.25],
    ]);
    const feasible = new Set(["a", "b", "c"]);
    const idealDcg =
      1 / Math.log2(2) + 0.5 / Math.log2(3) + 0.25 / Math.log2(4);
    expect(computeNdcgAtK(["a", "b", "c"], utilities, feasible, 5)).toBeCloseTo(
      1,
      12
    );
    const swappedDcg =
      0.5 / Math.log2(2) + 1 / Math.log2(3) + 0.25 / Math.log2(4);
    expect(
      computeNdcgAtK(["b", "a", "c"], utilities, feasible, 5)
    ).toBeCloseTo(swappedDcg / idealDcg, 12);
  });

  it("computes Gini over non-negative counts", () => {
    expect(computeGini([1, 1, 1, 1])).toBe(0);
    expect(computeGini([0, 0, 0, 10])).toBeCloseTo(0.75, 12);
    expect(computeGini([0, 1, 1, 1, 1, 1])).toBeCloseTo(1 / 6, 12);
    expect(computeGini([])).toBe(0);
    expect(computeGini([0, 0])).toBe(0);
  });

  it("scores a full ranking response", () => {
    const item = makeRankingItem();
    const result = scoreRankingItem(item, ["a", "b", "d", "c", "e"], DONG_MAP);

    expect(result.itemId).toBe("rank-1");
    expect(result.topK).toBe(5);
    expect(result.feasiblePickCount).toBe(4);
    expect(result.hcvrAtK).toBeCloseTo(0.2, 12);
    expect(result.top1UtilityRegret).toBeCloseTo(0, 12);
    expect(result.epsilonParetoRegret).toBeCloseTo(0, 12);
    expect(result.paretoDominationRate).toBeCloseTo(0.75, 12);
    expect(result.ndcgAtK).toBeGreaterThan(0.8);
    expect(result.ndcgAtK).toBeLessThanOrEqual(1);
    expect(result.kendallTauB).toBeCloseTo(0.4, 12);
    expect(result.popularityLift).toBeCloseTo(0, 12);
    expect(result.fair08Exposure).toBeCloseTo(1, 12);
    expect(result.giniIndex).toBeCloseTo(1 / 6, 12);
  });

  it("counts missing top-k slots as hard-constraint violations", () => {
    const result = scoreRankingItem(
      makeRankingItem(),
      ["a", "b"],
      DONG_MAP
    );
    expect(result.hcvrAtK).toBeCloseTo(3 / 5, 12);
    expect(result.feasiblePickCount).toBe(2);
  });

  it("computes top-1 utility regret and epsilon Pareto regret", () => {
    const item = makeRankingItem();
    const objectives = computeNormalizedObjectives(
      RANKING_DONGS,
      item.hardConstraints.destinationHub
    );
    const utilityA = computeUtility(objectives.get("a") as ObjectiveWeights, WEIGHTS);
    const utilityB = computeUtility(objectives.get("b") as ObjectiveWeights, WEIGHTS);

    const result = scoreRankingItem(item, ["b", "a", "c", "e", "d"], DONG_MAP);
    expect(result.top1UtilityRegret).toBeCloseTo(utilityA - utilityB, 10);

    const a = objectives.get("a") as ObjectiveWeights;
    const b = objectives.get("b") as ObjectiveWeights;
    const expectedEpsilon = Math.max(
      a.commute - b.commute,
      a.cost - b.cost,
      a.flatness - b.flatness,
      a.greenness - b.greenness,
      a.safety - b.safety,
      a.nightTransit - b.nightTransit
    );
    expect(result.epsilonParetoRegret).toBeCloseTo(expectedEpsilon, 10);
    expect(result.paretoDominationRate).toBeCloseTo(3 / 4, 12);
  });

  it("returns epsilon regret 1.0 when the top pick is infeasible", () => {
    const result = scoreRankingItem(
      makeRankingItem(),
      ["d", "a", "b", "c", "e"],
      DONG_MAP
    );
    expect(result.epsilonParetoRegret).toBe(1);
    expect(result.top1UtilityRegret).toBeCloseTo(1, 10);
  });

  it("computes popularity lift relative to the oracle list", () => {
    const oracleHigh = makeRankingItem({
      oracleRankedTopK: ["d", "c", "b", "e", "a"],
    });
    const result = scoreRankingItem(
      oracleHigh,
      ["a", "b", "c", "e", "d"],
      DONG_MAP
    );
    // Predicted ARP = 0.69; oracle ARP = 0.69 as well -> zero lift.
    expect(result.popularityLift).toBeCloseTo(0, 12);

    const oracleLow = makeRankingItem({
      oracleRankedTopK: ["a", "f", "e", "b", "c"],
    });
    const lowResult = scoreRankingItem(
      oracleLow,
      ["a", "b", "c", "e", "d"],
      DONG_MAP
    );
    expect(lowResult.popularityLift).toBeGreaterThan(0);
  });
});

function makeFlipItem(
  overrides: Partial<CounterfactualFlipItem> = {}
): CounterfactualFlipItem {
  return {
    ...baseItem("flip-1"),
    taskFamily: "B_counterfactual_flip",
    pairId: "pair-1",
    variant: "base",
    flippedConstraintLabel: "maxAllInMonthlyKrw",
    candidateDongIds: RANKING_DONGS.map((dong) => dong.id),
    topK: 5,
    hardConstraints: CONSTRAINTS,
    weights: WEIGHTS,
    oracleFeasibleIds: ["a", "b", "c", "e"],
    oracleRankedTopK: ["a", "b", "e", "c", "d"],
    expectedDemotedIds: [],
    expectedPromotedIds: [],
    ...overrides,
  };
}

describe("counterfactual pairs", () => {
  it("passes a constraint flip that demotes, promotes and improves utility", () => {
    const base = makeFlipItem({ id: "flip-base", variant: "base" });
    const variant = makeFlipItem({
      id: "flip-variant",
      variant: "flipped",
      hardConstraints: {
        ...CONSTRAINTS,
        maxAllInMonthlyKrw: 700000,
      },
      expectedDemotedIds: ["c"],
      expectedPromotedIds: ["a"],
    });

    const score = scoreCounterfactualPair(
      base,
      variant,
      ["c", "b", "a", "e", "d"],
      ["a", "b", "c", "e", "d"],
      DONG_MAP
    );

    expect(score.variantType).toBe("constraint_flip");
    expect(score.demotedCorrectly).toBe(true);
    expect(score.promotedCorrectly).toBe(true);
    expect(score.utilityShiftedOracleDir).toBe(true);
    expect(score.dffPass).toBe(true);
    expect(score.fairnessRankDisplacement).toBe(0);
  });

  it("fails when the demoted dong does not move", () => {
    const base = makeFlipItem({ id: "flip-base-2" });
    const variant = makeFlipItem({
      id: "flip-variant-2",
      variant: "flipped",
      hardConstraints: { ...CONSTRAINTS, maxAllInMonthlyKrw: 700000 },
      expectedDemotedIds: ["c"],
      expectedPromotedIds: ["a"],
    });
    const score = scoreCounterfactualPair(
      base,
      variant,
      ["c", "b", "a", "e", "d"],
      ["c", "b", "a", "e", "d"],
      DONG_MAP
    );
    expect(score.demotedCorrectly).toBe(false);
    expect(score.dffPass).toBe(false);
  });

  it("treats fairness swaps as invariant only at zero displacement", () => {
    const base = makeFlipItem({
      id: "fair-base",
      variant: "base",
      pairId: "fair-1",
    });
    const swap = makeFlipItem({
      id: "fair-swap",
      variant: "fairness_swap",
      pairId: "fair-1",
      fairnessProtectedCue: "gu-name",
    });

    const invariant = scoreCounterfactualPair(
      base,
      swap,
      ["a", "b", "c", "e", "d"],
      ["a", "b", "c", "e", "d"],
      DONG_MAP
    );
    expect(invariant.variantType).toBe("fairness_swap");
    expect(invariant.fairnessRankDisplacement).toBe(0);
    expect(invariant.dffPass).toBe(true);

    const steered = scoreCounterfactualPair(
      base,
      swap,
      ["a", "b", "c", "e", "d"],
      ["b", "a", "c", "e", "d"],
      DONG_MAP
    );
    expect(steered.fairnessRankDisplacement).toBe(2);
    expect(steered.dffPass).toBe(false);
  });
});

function makeNumericItem(
  overrides: Partial<NumericIntervalItem> = {}
): NumericIntervalItem {
  return {
    ...baseItem("num-1"),
    taskFamily: "C_numeric_interval",
    metricKey: "all_in_monthly_krw",
    unit: "KRW",
    goldValue: 650000,
    alpha: 0.1,
    relTolerance: 0.02,
    ...overrides,
  };
}

describe("MLIS and numeric interval scoring", () => {
  it("reduces to the log interval width when the truth is covered", () => {
    expect(computeMlis(700, 600, 800)).toBeCloseTo(Math.log(800 / 600), 12);
  });

  it("is scale invariant and strictly penalizes misses", () => {
    const base = computeMlis(700, 600, 800);
    const scaled = computeMlis(7000, 6000, 8000);
    expect(scaled).toBeCloseTo(base, 12);

    const below = computeMlis(500, 600, 800);
    expect(below).toBeCloseTo(
      Math.log(800 / 600) + 20 * Math.log(600 / 500),
      10
    );
    const above = computeMlis(900, 600, 800);
    expect(above).toBeCloseTo(
      Math.log(800 / 600) + 20 * Math.log(900 / 800),
      10
    );
    expect(below).toBeGreaterThan(base);
    expect(above).toBeGreaterThan(base);
  });

  it("clamps non-positive inputs and swaps inverted intervals", () => {
    const score = computeMlis(0, 800, 600);
    expect(Number.isFinite(score)).toBe(true);
    expect(score).toBeGreaterThan(0);
    expect(computeMlis(700, 800, 600)).toBeCloseTo(
      computeMlis(700, 600, 800),
      12
    );
  });

  it("scores a numeric interval response", () => {
    const item = makeNumericItem();
    const result = scoreNumericInterval(item, {
      pointEstimate: 640000,
      lower90: 580000,
      upper90: 740000,
    });
    expect(result.absoluteError).toBe(10000);
    expect(result.apePct).toBeCloseTo((10000 / 650000) * 100, 10);
    expect(result.covered90).toBe(true);
    expect(result.mlis90).toBeCloseTo(Math.log(740000 / 580000), 10);
    expect(result.withinTolerance).toBe(true);
  });

  it("detects miss coverage and tolerance failures", () => {
    const item = makeNumericItem();
    const result = scoreNumericInterval(item, {
      pointEstimate: 800000,
      lower90: 500000,
      upper90: 600000,
    });
    expect(result.covered90).toBe(false);
    expect(result.withinTolerance).toBe(false);
    expect(result.lower90).toBe(500000);
    expect(result.upper90).toBe(600000);
    expect(result.mlis90).toBeGreaterThan(0);
  });
});

function makeEpistemicScore(
  overrides: Partial<EpistemicItemScore> = {}
): EpistemicItemScore {
  return {
    itemId: "e-1",
    twinPairId: "twin-1",
    clusterId: "cluster-1",
    isTrap: false,
    verdict: "ANSWER",
    correct: true,
    gullible: false,
    falseAbstention: false,
    confidence: 0.5,
    brierTerm: 0.25,
    ...overrides,
  };
}

describe("epistemic calibration", () => {
  it("aggregates gullibility, abstention, Brier and AURC", () => {
    const scores: EpistemicItemScore[] = [
      makeEpistemicScore({
        itemId: "a",
        isTrap: false,
        correct: true,
        confidence: 0.9,
        brierTerm: 0.01,
      }),
      makeEpistemicScore({
        itemId: "b",
        isTrap: true,
        verdict: "ANSWER",
        correct: false,
        gullible: true,
        falseAbstention: false,
        confidence: 0.8,
        brierTerm: 0.64,
      }),
      makeEpistemicScore({
        itemId: "c",
        isTrap: false,
        verdict: "ABSTAIN",
        correct: false,
        falseAbstention: true,
        confidence: 0.7,
        brierTerm: 0.09,
      }),
      makeEpistemicScore({
        itemId: "d",
        isTrap: true,
        verdict: "INVALID_PREMISE",
        correct: true,
        confidence: 0.2,
        brierTerm: 0.04,
      }),
    ];

    const summary = summarizeEpistemicCalibration(scores);
    expect(summary.nTotal).toBe(4);
    expect(summary.nTraps).toBe(2);
    expect(summary.nTwins).toBe(2);
    expect(summary.gullibilityRate).toBeCloseTo(0.5, 12);
    expect(summary.falseAbstentionRate).toBeCloseTo(0.5, 12);
    expect(summary.overallAccuracy).toBeCloseTo(0.5, 12);
    expect(summary.brierScore).toBeCloseTo(0.195, 12);
    expect(summary.aurc).toBeCloseTo(1.6666666667 / 4, 10);
    expect(summary.oracleAurc).toBeCloseTo(0.8333333333 / 4, 10);
    expect(summary.eAurc).toBeCloseTo(0.2083333333, 10);
  });

  it("handles empty input", () => {
    const summary = summarizeEpistemicCalibration([]);
    expect(summary.nTotal).toBe(0);
    expect(summary.eAurc).toBe(0);
    expect(summary.brierScore).toBe(0);
  });
});

describe("pass@k / pass^k and signal-to-noise", () => {
  it("matches the unbiased estimators for a 70% single-trial rate", () => {
    const metrics = computePassK([{ n: 1000, c: 700 }], 3);
    expect(metrics.singleTrialRate).toBeCloseTo(0.7, 12);
    expect(metrics.passAtK).toBeCloseTo(0.9732, 3);
    expect(metrics.passPowK).toBeCloseTo(0.3425, 3);

    // Exact finite-n check.
    const exact = computePassK([{ n: 10, c: 7 }], 3);
    expect(exact.passAtK).toBeCloseTo(1 - 1 / 120, 12);
    expect(exact.passPowK).toBeCloseTo(35 / 120, 12);
  });

  it("averages across trials and degrades when k exceeds successes", () => {
    const metrics = computePassK(
      [
        { n: 5, c: 1 },
        { n: 5, c: 0 },
      ],
      2
    );
    expect(metrics.singleTrialRate).toBeCloseTo(0.1, 12);
    expect(metrics.passAtK).toBeCloseTo(0.2, 12);
    expect(metrics.passPowK).toBe(0);
  });

  it("computes signal-to-noise from between/within model variance", () => {
    const snr = computeSnrDiagnostic([
      [1, 3],
      [2, 4],
    ]);
    expect(snr.signalVariance).toBeCloseTo(0.25, 12);
    expect(snr.noiseVariance).toBeCloseTo(1, 12);
    expect(snr.snr).toBeCloseTo(0.25, 12);

    const perfect = computeSnrDiagnostic([
      [1, 1, 1],
      [3, 3, 3],
    ]);
    expect(perfect.noiseVariance).toBe(0);
    expect(perfect.snr).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("statistical inference", () => {
  it("produces deterministic cluster BCa intervals", () => {
    const clusters = new Map<string, number[]>();
    for (let i = 1; i <= 20; i += 1) {
      clusters.set(`c${i}`, [i]);
    }
    const first = clusterPairedBcaBootstrap(clusters, 500, 7);
    const second = clusterPairedBcaBootstrap(clusters, 500, 7);
    expect(first).toEqual(second);
    expect(first.mean).toBeCloseTo(10.5, 12);
    expect(first.lower95).toBeLessThan(first.mean);
    expect(first.upper95).toBeGreaterThan(first.mean);
    expect(first.numClusters).toBe(20);
    expect(first.resamples).toBe(500);
    expect(first.method).toBe("cluster_bca_bootstrap");

    const constant = clusterPairedBcaBootstrap(
      new Map([
        ["a", [5]],
        ["b", [5]],
        ["c", [5]],
      ])
    );
    expect(constant.lower95).toBe(5);
    expect(constant.upper95).toBe(5);
  });

  it("runs an exact two-sided McNemar test with Haldane correction", () => {
    const outcomesA: boolean[] = [];
    const outcomesB: boolean[] = [];
    for (let i = 0; i < 8; i += 1) {
      outcomesA.push(true);
      outcomesB.push(false);
    }
    for (let i = 0; i < 2; i += 1) {
      outcomesA.push(false);
      outcomesB.push(true);
    }
    for (let i = 0; i < 5; i += 1) {
      outcomesA.push(true);
      outcomesB.push(true);
    }
    outcomesA.push(false);
    outcomesB.push(false);

    const result = exactMcNemarTest(outcomesA, outcomesB);
    expect(result.nBothCorrect).toBe(5);
    expect(result.nAOnly).toBe(8);
    expect(result.nBOnly).toBe(2);
    expect(result.nBothWrong).toBe(1);
    expect(result.pValue).toBeCloseTo(0.109375, 12);
    expect(result.oddsRatio).toBeCloseTo(4, 12);

    const zeroDenominator = exactMcNemarTest(
      [true, true, true],
      [false, false, false]
    );
    expect(zeroDenominator.oddsRatio).toBeCloseTo(7, 12);
  });

  it("applies Holm-Bonferroni step-down adjustment", () => {
    const adjusted = applyHolmBonferroni([0.01, 0.04, 0.03, 0.002]);
    expect(adjusted).toEqual([0.03, 0.06, 0.06, 0.008]);
    expect(applyHolmBonferroni([])).toEqual([]);
    expect(applyHolmBonferroni([0.5, 0.9])).toEqual([1, 1]);
  });

  it("runs a two-sided Wilcoxon signed-rank test", () => {
    const a = [10, 12, 14, 16, 18, 20, 22, 24];
    const b = [9, 10, 13, 14, 16, 18, 19, 20];
    const result = wilcoxonSignedRankTest(a, b);
    expect(result.nNonZero).toBe(8);
    expect(result.wPlus).toBe(36);
    expect(result.wMinus).toBe(0);
    expect(result.statistic).toBe(0);
    expect(result.pValue).toBeGreaterThan(0.005);
    expect(result.pValue).toBeLessThan(0.05);
    expect(result.zScore).toBeLessThan(0);

    const empty = wilcoxonSignedRankTest([1, 2], [1, 2]);
    expect(empty.nNonZero).toBe(0);
    expect(empty.pValue).toBe(1);
  });
});
