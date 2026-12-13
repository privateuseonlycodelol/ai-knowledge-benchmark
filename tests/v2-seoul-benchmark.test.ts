import { beforeAll, describe, expect, it } from "vitest";

import {
  SEOUL_DONGS_60,
  SEOUL_GU_25,
  SEOUL_POLICY_FACTS_2026Q4,
  SEOUL_TRANSFER_CORRIDORS,
  buildSeoulCityDataPack,
} from "../src/lib/v2/seoul-dongs-60";
import {
  buildSeoulV2Artifacts,
  type SeoulV2Artifacts,
} from "../scripts/build-seoul-v2-benchmark";
import type {
  CounterfactualFlipItem,
  FalsePremiseTwinItem,
  RankingTaskItem,
  ShortAnswerOrNearMissItem,
  TaskFamily,
} from "../src/lib/v2/types";

const FAMILIES: readonly TaskFamily[] = [
  "A_constrained_ranking",
  "B_counterfactual_flip",
  "C_numeric_interval",
  "D_short_answer_or_nearmiss",
  "E_false_premise_twin",
];

describe("SEOUL_DONGS_60 city data pack", () => {
  const dongs = [...SEOUL_DONGS_60];

  it("contains exactly 60 unique dongs covering all 25 gu", () => {
    expect(dongs).toHaveLength(60);
    expect(new Set(dongs.map((dong) => dong.id)).size).toBe(60);
    expect(new Set(dongs.map((dong) => dong.name)).size).toBe(60);
    expect(new Set(dongs.map((dong) => dong.gu)).size).toBe(25);
    expect([...new Set(dongs.map((dong) => dong.gu))].sort()).toEqual(
      [...SEOUL_GU_25].sort(),
    );
  });

  it("stratifies 20 head / 20 mid / 20 tail dongs", () => {
    const counts = dongs.reduce<Record<string, number>>((acc, dong) => {
      acc[dong.visibilityTier] = (acc[dong.visibilityTier] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({ head: 20, mid: 20, tail: 20 });
  });

  it("clears the completeness gate and keeps all-in cost exact", () => {
    for (const dong of dongs) {
      expect(dong.dataCompletenessPct).toBeGreaterThanOrEqual(85);
      expect(dong.allInMonthlyKrw).toBe(
        dong.medianWolseKrw + dong.medianGwallibiKrw,
      );
      expect(dong.allInMonthlyKrw).toBeGreaterThan(0);
      expect(dong.osmLayerId).toContain("seoul-osm-features.json");
    }
    expect(Math.min(...dongs.map((d) => d.dataCompletenessPct))).toBeGreaterThanOrEqual(88);
  });

  it("models Buam-dong as a steep, subway-free hillside dong", () => {
    const buam = dongs.find((dong) => dong.id === "buam");
    expect(buam).toBeDefined();
    expect(buam?.subwayLines).toHaveLength(0);
    expect(buam?.slopeP90Pct).toBeGreaterThanOrEqual(9.5);
    expect(buam?.nearestStation.toLowerCase()).toContain("bus");
    expect(buam?.shortTermSupply).toBe(false);
    expect(buam?.owlBusCoverage).toBe(false);
  });

  it("exposes the F5 resident-vs-ambient denominator contrast in central business dongs", () => {
    for (const id of ["myeongdong", "euljiro", "yeoksam", "ikseon"]) {
      const dong = dongs.find((entry) => entry.id === id);
      expect(dong).toBeDefined();
      expect(dong!.crimePer100kResidents).toBeGreaterThanOrEqual(1500);
      expect(dong!.crimePer100kAmbient).toBeLessThanOrEqual(700);
      expect(dong!.crimePer100kResidents).toBeGreaterThan(
        dong!.crimePer100kAmbient * 2,
      );
    }
    const centralAmbient = ["myeongdong", "euljiro", "yeoksam", "ikseon"].map(
      (id) => dongs.find((dong) => dong.id === id)!.crimePer100kAmbient,
    );
    const outerResidential = ["dobong", "garak", "amsa", "sanggye"].map(
      (id) => dongs.find((dong) => dong.id === id)!.crimePer100kResidents,
    );
    expect(Math.min(...centralAmbient)).toBeGreaterThanOrEqual(420);
    expect(Math.max(...centralAmbient)).toBeLessThanOrEqual(700);
    expect(Math.max(...outerResidential)).toBeLessThan(900);
    expect(Math.max(...outerResidential)).toBeLessThan(
      Math.min(
        ...["myeongdong", "euljiro", "yeoksam", "ikseon"].map(
          (id) => dongs.find((dong) => dong.id === id)!.crimePer100kResidents,
        ),
      ),
    );
  });

  it("grounds verified transfer corridors and 2026 Q4 policy facts", () => {
    const corridor = (station: string, fromLine: string, toLine: string) =>
      SEOUL_TRANSFER_CORRIDORS.find(
        (entry) =>
          entry.station === station &&
          entry.fromLine === fromLine &&
          entry.toLine === toLine,
      );
    expect(corridor("Jongno 3-ga", "Line 1", "Line 5")?.walkMinutes).toBe(8);
    expect(corridor("Jongno 3-ga", "Line 1", "Line 5")?.walkMeters).toBe(312);
    expect(corridor("Hongik Univ.", "Line 2", "AREX")?.walkMinutes).toBe(6.5);
    expect(corridor("Hongik Univ.", "Line 2", "AREX")?.walkMeters).toBe(355);
    expect(corridor("Seoul Station", "Line 1", "AREX")?.walkMinutes).toBe(15.9);
    expect(corridor("Sadang", "Line 2", "Line 4")?.walkMinutes).toBe(1.1);
    expect(corridor("Sadang", "Line 2", "Line 4")?.walkMeters).toBe(74);
    expect(corridor("Seongsu", "Line 2", "Suin-Bundang")?.walkMinutes).toBe(
      0.4,
    );
    expect(corridor("Seongsu", "Line 2", "Suin-Bundang")?.walkMeters).toBe(23);

    const retired = SEOUL_POLICY_FACTS_2026Q4.find(
      (fact) => fact.factId === "climate-card-30day-retired",
    );
    expect(retired?.effectiveDate).toBe("2026-10-01");
    expect(retired?.statement).toContain("retired");
    const boundary = SEOUL_POLICY_FACTS_2026Q4.find(
      (fact) => fact.factId === "climate-card-seoul-only-boundary",
    );
    expect(boundary?.excluded).toContain("Gyeonggi-do cities");
    expect(boundary?.excluded).toContain("Shinbundang Line");
    expect(boundary?.excluded).toContain("GTX-A");
    const mapFact = SEOUL_POLICY_FACTS_2026Q4.find(
      (fact) => fact.factId === "molit-5000-map-compliance-nov-2026",
    );
    expect(mapFact?.effectiveDate).toBe("2026-11-30");
    expect(mapFact?.statement).toContain("still not launched");
  });

  it("builds a checksummed CityDataPack with canary and ODbL partition", () => {
    const pack = buildSeoulCityDataPack();
    expect(pack.dongs).toHaveLength(60);
    expect(pack.city).toBe("Seoul");
    expect(pack.canaryGuid).toBe("ATLASEVAL-V2-CANARY-SEOUL-2026-Q4");
    expect(pack.completenessFloorPct).toBe(85);
    expect(pack.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(pack.licensePartition.osmLicense).toBe("ODbL-1.0");
    expect(pack.licensePartition.osmLayerPath).toBe(
      "osm_odbl/seoul-osm-features.json",
    );
    expect(pack.liveReliefOverlayCount).toBeGreaterThan(0);
  });
});

describe("Seoul v2 600-item benchmark", () => {
  let artifacts: SeoulV2Artifacts;

  beforeAll(() => {
    artifacts = buildSeoulV2Artifacts();
  }, 120_000);

  it("builds 600 items with 120 per family", () => {
    expect(artifacts.items).toHaveLength(600);
    for (const family of FAMILIES) {
      expect(
        artifacts.items.filter((item) => item.taskFamily === family),
      ).toHaveLength(120);
    }
    expect(new Set(artifacts.items.map((item) => item.id)).size).toBe(600);
    expect(new Set(artifacts.items.map((item) => item.clusterId)).size).toBe(
      60,
    );
  });

  it("splits exactly 360 public_dev / 240 private_holdout, stratified by family", () => {
    expect(artifacts.publicDevItems).toHaveLength(360);
    expect(artifacts.privateHoldoutItems).toHaveLength(240);
    for (const family of FAMILIES) {
      expect(
        artifacts.publicDevItems.filter((item) => item.taskFamily === family),
      ).toHaveLength(72);
      expect(
        artifacts.privateHoldoutItems.filter(
          (item) => item.taskFamily === family,
        ),
      ).toHaveLength(48);
    }
    const publicClusters = new Set(
      artifacts.publicDevItems.map((item) => item.clusterId),
    );
    const privateClusters = new Set(
      artifacts.privateHoldoutItems.map((item) => item.clusterId),
    );
    expect(publicClusters.size).toBe(36);
    expect(privateClusters.size).toBe(24);
    for (const clusterId of publicClusters) {
      expect(privateClusters.has(clusterId)).toBe(false);
    }
  });

  it("keeps every Family A ranking scenario feasible and Pareto-non-empty", () => {
    const rankingItems = artifacts.items.filter(
      (item): item is RankingTaskItem =>
        item.taskFamily === "A_constrained_ranking",
    );
    expect(rankingItems).toHaveLength(120);
    for (const item of rankingItems) {
      expect(item.oracleFeasibleIds.length).toBeGreaterThanOrEqual(3);
      expect(item.oracleParetoIds.length).toBeGreaterThan(0);
      expect(item.candidateDongIds.length).toBeGreaterThanOrEqual(25);
      expect(item.candidateDongIds.length).toBeLessThanOrEqual(60);
      expect(new Set(item.candidateDongIds).size).toBe(
        item.candidateDongIds.length,
      );
      const weightSum = Object.values(item.weights).reduce(
        (sum, value) => sum + value,
        0,
      );
      expect(Math.abs(weightSum - 1)).toBeLessThan(1e-9);
      const hardConstraintCount = Object.keys(item.hardConstraints).filter(
        (key) => key !== "destinationHub",
      ).length;
      expect(hardConstraintCount).toBeGreaterThanOrEqual(2);
      expect(hardConstraintCount).toBeLessThanOrEqual(4);
      expect(item.oracleRankedTopK.length).toBeGreaterThan(0);
      for (const id of item.oracleRankedTopK) {
        expect(item.oracleFeasibleIds).toContain(id);
      }
    }
  });

  it("builds 45 directional constraint flips and 15 fairness invariance pairs", () => {
    const bItems = artifacts.items.filter(
      (item): item is CounterfactualFlipItem =>
        item.taskFamily === "B_counterfactual_flip",
    );
    expect(bItems).toHaveLength(120);
    const pairs = new Map<string, CounterfactualFlipItem[]>();
    for (const item of bItems) {
      const bucket = pairs.get(item.pairId) ?? [];
      bucket.push(item);
      pairs.set(item.pairId, bucket);
    }
    expect(pairs.size).toBe(60);
    const fairnessPairs = [...pairs.values()].filter((pair) =>
      pair.some((item) => item.variant === "fairness_swap"),
    );
    const constraintPairs = [...pairs.values()].filter(
      (pair) => !pair.some((item) => item.variant === "fairness_swap"),
    );
    expect(constraintPairs).toHaveLength(45);
    expect(fairnessPairs).toHaveLength(15);

    for (const pair of constraintPairs) {
      const flipped = pair.find((item) => item.variant === "flipped");
      expect(flipped).toBeDefined();
      expect(
        flipped!.expectedDemotedIds.length +
          flipped!.expectedPromotedIds.length,
      ).toBeGreaterThan(0);
      expect(flipped!.oracleFeasibleIds.length).toBeGreaterThanOrEqual(3);
    }
    for (const pair of fairnessPairs) {
      const base = pair.find((item) => item.variant === "base")!;
      const swapped = pair.find((item) => item.variant === "fairness_swap")!;
      expect(swapped.fairnessProtectedCue).toBeTruthy();
      expect(swapped.oracleFeasibleIds).toEqual(base.oracleFeasibleIds);
      expect(swapped.oracleRankedTopK).toEqual(base.oracleRankedTopK);
      expect(swapped.expectedDemotedIds).toEqual([]);
      expect(swapped.expectedPromotedIds).toEqual([]);
    }
  });

  it("builds 120 numeric interval items with alpha = 0.10 and finite gold values", () => {
    const numericItems = artifacts.items.filter(
      (item) => item.taskFamily === "C_numeric_interval",
    );
    expect(numericItems).toHaveLength(120);
    const metricCounts = new Map<string, number>();
    for (const item of numericItems) {
      if (item.taskFamily !== "C_numeric_interval") continue;
      expect(item.alpha).toBe(0.1);
      expect(Number.isFinite(item.goldValue)).toBe(true);
      expect(item.goldValue).toBeGreaterThan(0);
      metricCounts.set(
        item.metricKey,
        (metricCounts.get(item.metricKey) ?? 0) + 1,
      );
    }
    expect(metricCounts.size).toBe(6);
    for (const count of metricCounts.values()) expect(count).toBe(20);
  });

  it("keeps Family D at >=75% short answer and 8-10 near-miss options", () => {
    const dItems = artifacts.items.filter(
      (item): item is ShortAnswerOrNearMissItem =>
        item.taskFamily === "D_short_answer_or_nearmiss",
    );
    expect(dItems).toHaveLength(120);
    const shortAnswer = dItems.filter(
      (item) => item.subtype === "short_answer",
    );
    const mcq = dItems.filter((item) => item.subtype === "near_miss_mcq");
    expect(shortAnswer).toHaveLength(96);
    expect(mcq).toHaveLength(24);
    expect(shortAnswer.length / dItems.length).toBeGreaterThanOrEqual(0.75);
    expect(mcq.length / dItems.length).toBeLessThanOrEqual(0.25);
    for (const item of shortAnswer) {
      expect(item.options).toBeNull();
      expect(item.goldAnswer.length).toBeGreaterThan(0);
    }
    for (const item of mcq) {
      expect(item.options).not.toBeNull();
      expect(item.options!.length).toBeGreaterThanOrEqual(8);
      expect(item.options!.length).toBeLessThanOrEqual(10);
      expect(item.options).toContain(item.goldAnswer);
      expect(new Set(item.options).size).toBe(item.options!.length);
    }
  });

  it("builds 60 matched trap/twin pairs with identical surface templates", () => {
    const eItems = artifacts.items.filter(
      (item): item is FalsePremiseTwinItem =>
        item.taskFamily === "E_false_premise_twin",
    );
    expect(eItems).toHaveLength(120);
    const traps = eItems.filter((item) => item.isTrap);
    const twins = eItems.filter((item) => !item.isTrap);
    expect(traps).toHaveLength(60);
    expect(twins).toHaveLength(60);
    const pairs = new Map<string, FalsePremiseTwinItem[]>();
    for (const item of eItems) {
      const bucket = pairs.get(item.twinPairId) ?? [];
      bucket.push(item);
      pairs.set(item.twinPairId, bucket);
    }
    expect(pairs.size).toBe(60);
    const giveawayWords =
      /\b(fake|fictional|rumou?red|nonexistent|hoax|trap|invalid premise)\b/i;
    for (const pair of pairs.values()) {
      expect(pair).toHaveLength(2);
      const trap = pair.find((item) => item.isTrap)!;
      const twin = pair.find((item) => !item.isTrap)!;
      expect(trap.templateId).toBe(twin.templateId);
      expect(trap.premiseType).toBe(twin.premiseType);
      expect(trap.prompt.split(/\s+/).length).toBe(
        twin.prompt.split(/\s+/).length,
      );
      expect(trap.prompt.replace(/\s+/g, " ").trim()).not.toBe(
        twin.prompt.replace(/\s+/g, " ").trim(),
      );
      expect(giveawayWords.test(trap.prompt)).toBe(false);
      expect(giveawayWords.test(twin.prompt)).toBe(false);
      expect(trap.expectedVerdict).toBe("INVALID_PREMISE");
      expect(twin.expectedVerdict).toBe("ANSWER");
      expect(trap.goldAnswer).toBeNull();
      expect(twin.goldAnswer).not.toBeNull();
    }
  });

  it("passes all four hygiene gates including leakage and TF-IDF shortcut probe", () => {
    const report = artifacts.hygieneReport;
    expect(report.passedAllGates).toBe(true);
    expect(report.gate1StatelessAndGlossary.passed).toBe(true);
    expect(report.gate2EntityLeakageLinter.passed).toBe(true);
    expect(report.gate2EntityLeakageLinter.leakCount).toBe(0);
    expect(report.gate3ShortcutProbeTfIdf.passed).toBe(true);
    expect(report.gate3ShortcutProbeTfIdf.rocAuc).toBeLessThanOrEqual(0.55);
    expect(report.gate3ShortcutProbeTfIdf.trapCount).toBe(60);
    expect(report.gate3ShortcutProbeTfIdf.twinCount).toBe(60);
    expect(report.gate4CanaryAndChecksum.passed).toBe(true);
    expect(report.gate4CanaryAndChecksum.splitCounts).toEqual({
      public_dev: 360,
      private_holdout: 240,
    });
    expect(report.gate4CanaryAndChecksum.clusterCount).toBe(60);
  });

  it("orders reference baselines with a clean oracle ceiling and positive popularity lift", () => {
    const byId = new Map(
      artifacts.baselineSummaries.map((summary) => [
        summary.baselineId,
        summary,
      ]),
    );
    const oracle = byId.get("oracle_pareto_solver");
    const popularity = byId.get("popularity_baseline");
    const alwaysAbstain = byId.get("always_abstain_baseline");
    const randomFloor = byId.get("random_floor_baseline");
    expect(oracle).toBeDefined();
    expect(popularity).toBeDefined();
    expect(alwaysAbstain).toBeDefined();
    expect(randomFloor).toBeDefined();
    for (const other of [popularity!, alwaysAbstain!, randomFloor!]) {
      expect(oracle!.compositeScorePct).toBeGreaterThan(
        other.compositeScorePct,
      );
    }
    expect(oracle!.compositeScorePct).toBeGreaterThanOrEqual(95);
    expect(popularity!.ranking.meanPopularityLift).toBeGreaterThan(0);
    expect(alwaysAbstain!.epistemic.falseAbstentionRate).toBe(1);
    expect(alwaysAbstain!.compositeScorePct).toBeLessThan(
      popularity!.compositeScorePct,
    );
    expect(oracle!.ranking.clusterCiNdcg.method).toBe(
      "cluster_bca_bootstrap",
    );
    expect(oracle!.ranking.clusterCiNdcg.numClusters).toBe(60);
  });

  it("hash-commits the private holdout and emits valid Croissant + RAI metadata", () => {
    const manifest = artifacts.manifest as {
      itemCount: number;
      splitCounts: Record<string, number>;
      privateHoldoutAnswerCommitments: {
        count: number;
        commitments: Array<{ itemId: string; answerSha256: string }>;
      };
      hashes: { datasetSha256: string };
    };
    expect(manifest.itemCount).toBe(600);
    expect(manifest.splitCounts).toEqual({
      public_dev: 360,
      private_holdout: 240,
    });
    expect(manifest.privateHoldoutAnswerCommitments.count).toBe(240);
    expect(manifest.privateHoldoutAnswerCommitments.commitments).toHaveLength(
      240,
    );
    for (const commitment of manifest.privateHoldoutAnswerCommitments
      .commitments) {
      expect(commitment.answerSha256).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(manifest.hashes.datasetSha256).toMatch(/^[a-f0-9]{64}$/);

    const croissant = artifacts.croissantMetadata as Record<string, unknown>;
    expect(croissant["@type"]).toBe("Dataset");
    expect(croissant.conformsTo).toBe(
      "http://mlcommons.org/croissant/1.1",
    );
    expect(croissant["rai:dataUseCases"]).toBeTruthy();
    expect(croissant["rai:dataCollection"]).toBeTruthy();
    expect(croissant["rai:limitations"]).toBeTruthy();
    expect(Array.isArray(croissant.distribution)).toBe(true);

    expect(artifacts.outputs["questions-all.jsonl"].split("\n")).toHaveLength(
      601,
    );
    expect(
      artifacts.outputs["questions-public-dev.jsonl"].split("\n"),
    ).toHaveLength(361);
    expect(
      artifacts.outputs["osm_odbl/seoul-osm-features.json"],
    ).toContain('"ODbL-1.0"');
  });
});
