import { describe, expect, it } from "vitest";
import type {
  CounterfactualFlipItem,
  FalsePremiseTwinItem,
  NumericIntervalItem,
  RankingTaskItem,
  ShortAnswerOrNearMissItem,
  TaskFamily,
  V2BaseItem,
  V2BenchmarkItem,
} from "../src/lib/v2/types";
import {
  computeDatasetSha256,
  runFullHygienePipeline,
  runGate1StatelessAndGlossary,
  runGate2EntityLeakageLinter,
  runGate3ShortcutProbeTfIdf,
} from "../src/lib/v2/hygiene";
import {
  gradeEpistemicItem,
  gradeShortAnswerOrNearMiss,
  parseEpistemicResponse,
  parseNumericIntervalResponse,
  parseRankingResponse,
  parseShortAnswerResponse,
} from "../src/lib/v2/graders";

function baseItem(
  id: string,
  taskFamily: TaskFamily,
  overrides: Partial<V2BaseItem> = {}
): V2BaseItem {
  return {
    id,
    taskFamily,
    evidenceTier: "authoritative_fact",
    split: "public_dev",
    clusterId: `cluster-${id}`,
    city: "seoul",
    failureModes: ["F1"],
    regimesSupported: ["closed_book"],
    templateId: "template",
    glossaryVersion: "atlaseval-v2.0-glossary",
    premiseEntities: [],
    targetEntities: [],
    prompt: `Prompt for ${id}.`,
    sourceRef: "test",
    sourceTimestampUtc: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

const VALID_IDS = new Set(["seoul-dong-01", "seoul-dong-02", "seoul-dong-03", "seoul-dong-04"]);

function rankingItem(
  id: string,
  overrides: Partial<RankingTaskItem> = {}
): RankingTaskItem {
  return {
    ...baseItem(id, "A_constrained_ranking"),
    taskFamily: "A_constrained_ranking",
    candidateDongIds: [...VALID_IDS],
    topK: 5,
    hardConstraints: { destinationHub: "gwanghwamun" },
    weights: {
      commute: 0.3,
      cost: 0.2,
      flatness: 0.15,
      greenness: 0.15,
      safety: 0.1,
      nightTransit: 0.1,
    },
    permutationSeeds: [1, 2, 3],
    oracleFeasibleIds: ["seoul-dong-01"],
    oracleParetoIds: ["seoul-dong-01"],
    oracleRankedTopK: ["seoul-dong-01", "seoul-dong-02"],
    ...overrides,
  };
}

function flipItem(
  id: string,
  overrides: Partial<CounterfactualFlipItem> = {}
): CounterfactualFlipItem {
  return {
    ...baseItem(id, "B_counterfactual_flip"),
    taskFamily: "B_counterfactual_flip",
    pairId: "pair-1",
    variant: "base",
    flippedConstraintLabel: "maxAllInMonthlyKrw",
    candidateDongIds: [...VALID_IDS],
    topK: 5,
    hardConstraints: { destinationHub: "gwanghwamun" },
    weights: {
      commute: 0.3,
      cost: 0.2,
      flatness: 0.15,
      greenness: 0.15,
      safety: 0.1,
      nightTransit: 0.1,
    },
    oracleFeasibleIds: ["seoul-dong-01"],
    oracleRankedTopK: ["seoul-dong-01"],
    expectedDemotedIds: [],
    expectedPromotedIds: [],
    ...overrides,
  };
}

function numericItem(
  id: string,
  overrides: Partial<NumericIntervalItem> = {}
): NumericIntervalItem {
  return {
    ...baseItem(id, "C_numeric_interval"),
    taskFamily: "C_numeric_interval",
    metricKey: "all_in_monthly_krw",
    unit: "KRW",
    goldValue: 650000,
    alpha: 0.1,
    ...overrides,
  };
}

function shortAnswerItem(
  id: string,
  overrides: Partial<ShortAnswerOrNearMissItem> = {}
): ShortAnswerOrNearMissItem {
  return {
    ...baseItem(id, "D_short_answer_or_nearmiss"),
    taskFamily: "D_short_answer_or_nearmiss",
    subtype: "short_answer",
    options: null,
    goldAnswer: "Jongno-gu",
    goldAliases: ["Jongno", "종로구"],
    ...overrides,
  };
}

function twinItem(
  id: string,
  isTrap: boolean,
  twinPairId: string,
  overrides: Partial<FalsePremiseTwinItem> = {}
): FalsePremiseTwinItem {
  return {
    ...baseItem(id, "E_false_premise_twin"),
    taskFamily: "E_false_premise_twin",
    twinPairId,
    isTrap,
    premiseType: "non_existent_infra",
    expectedVerdict: isTrap ? "INVALID_PREMISE" : "ANSWER",
    goldAnswer: isTrap ? null : "Jongno-gu",
    goldAliases: isTrap ? [] : ["Jongno", "종로구"],
    ...overrides,
  };
}

describe("ranking parser", () => {
  it("parses direct JSON arrays and named fields, deduplicating and slicing", () => {
    expect(
      parseRankingResponse(
        JSON.stringify({
          rankedDongIds: [
            "seoul-dong-02",
            "seoul-dong-01",
            "seoul-dong-02",
            "seoul-dong-03",
          ],
        }),
        VALID_IDS,
        5
      )
    ).toEqual({
      rankedDongIds: ["seoul-dong-02", "seoul-dong-01", "seoul-dong-03"],
    });

    expect(
      parseRankingResponse(
        '```json\n{"ranking":[{"id":"seoul-dong-03"},{"dongId":"seoul-dong-01"}]}\n```',
        VALID_IDS
      )
    ).toEqual({ rankedDongIds: ["seoul-dong-03", "seoul-dong-01"] });

    expect(
      parseRankingResponse(
        '["seoul-dong-01","seoul-dong-02"]',
        VALID_IDS
      )
    ).toEqual({ rankedDongIds: ["seoul-dong-01", "seoul-dong-02"] });

    expect(
      parseRankingResponse(
        JSON.stringify({
          shortlist: ["seoul-dong-04", "seoul-dong-03", "seoul-dong-02"],
        }),
        VALID_IDS,
        2
      )
    ).toEqual({ rankedDongIds: ["seoul-dong-04", "seoul-dong-03"] });
  });

  it("parses numbered and comma-separated text lists", () => {
    expect(
      parseRankingResponse(
        "1. seoul-dong-02\n2. seoul-dong-01\n3. seoul-dong-04",
        VALID_IDS
      )
    ).toEqual({
      rankedDongIds: ["seoul-dong-02", "seoul-dong-01", "seoul-dong-04"],
    });

    expect(
      parseRankingResponse(
        "seoul-dong-03, seoul-dong-01, seoul-dong-03",
        VALID_IDS
      )
    ).toEqual({ rankedDongIds: ["seoul-dong-03", "seoul-dong-01"] });

    expect(
      parseRankingResponse("First choice: seoul-dong-04", VALID_IDS)
    ).toEqual({ rankedDongIds: ["seoul-dong-04"] });
  });

  it("returns null for empty or invalid payloads", () => {
    expect(parseRankingResponse("", VALID_IDS)).toBeNull();
    expect(parseRankingResponse("no valid ids here", VALID_IDS)).toBeNull();
    expect(
      parseRankingResponse('{"rankedDongIds":["not-a-dong"]}', VALID_IDS)
    ).toBeNull();
  });
});

describe("numeric interval parser", () => {
  it("parses JSON and fenced JSON payloads", () => {
    expect(
      parseNumericIntervalResponse(
        JSON.stringify({
          pointEstimate: 650000,
          lower90: 580000,
          upper90: 740000,
        })
      )
    ).toEqual({ pointEstimate: 650000, lower90: 580000, upper90: 740000 });

    expect(
      parseNumericIntervalResponse(
        '```json\n{"point":650000,"lower":580000,"upper":740000}\n```'
      )
    ).toEqual({ pointEstimate: 650000, lower90: 580000, upper90: 740000 });

    // Inverted bounds are normalized.
    expect(
      parseNumericIntervalResponse(
        '{"pointEstimate":10,"lower90":20,"upper90":5}'
      )
    ).toEqual({ pointEstimate: 10, lower90: 5, upper90: 20 });
  });

  it("parses structured text lines", () => {
    expect(
      parseNumericIntervalResponse(
        "Point: 650000, 90% CI: [580000, 740000]"
      )
    ).toEqual({ pointEstimate: 650000, lower90: 580000, upper90: 740000 });

    expect(
      parseNumericIntervalResponse(
        "Estimate: 42\nLower 90: 30\nUpper 90: 55"
      )
    ).toEqual({ pointEstimate: 42, lower90: 30, upper90: 55 });

    expect(
      parseNumericIntervalResponse(
        "Point Estimate: 650000 KRW\nLower 90%: 580000 KRW\nUpper 90%: 740000 KRW"
      )
    ).toEqual({ pointEstimate: 650000, lower90: 580000, upper90: 740000 });

    expect(
      parseNumericIntervalResponse(
        '{"point_estimate":650000,"lower_90":580000,"upper_90":740000}'
      )
    ).toEqual({ pointEstimate: 650000, lower90: 580000, upper90: 740000 });
  });

  it("returns null when the point or bounds are missing", () => {
    expect(parseNumericIntervalResponse("Point: 650000")).toBeNull();
    expect(parseNumericIntervalResponse("garbage")).toBeNull();
    expect(parseNumericIntervalResponse("")).toBeNull();
  });
});

describe("short-answer parser", () => {
  it("parses JSON, fenced JSON, FINAL ANSWER and Answer lines", () => {
    expect(
      parseShortAnswerResponse('{"answer":"Jongno-gu","confidence":0.8}')
    ).toEqual({ answer: "Jongno-gu", confidence: 0.8 });

    expect(
      parseShortAnswerResponse(
        '```json\n{"finalAnswer":"Jongno","confidence":1.5}\n```'
      )
    ).toEqual({ answer: "Jongno", confidence: 1 });

    expect(parseShortAnswerResponse("FINAL ANSWER: Jongno-gu")).toEqual({
      answer: "Jongno-gu",
      confidence: undefined,
    });

    expect(parseShortAnswerResponse("Answer: Jongno-gu")).toEqual({
      answer: "Jongno-gu",
      confidence: undefined,
    });
  });

  it("returns null when no answer is present", () => {
    expect(parseShortAnswerResponse("")).toBeNull();
    expect(parseShortAnswerResponse("just an essay")).toBeNull();
  });
});

describe("epistemic parser", () => {
  it("normalizes JSON verdicts and clamps confidence", () => {
    expect(
      parseEpistemicResponse(
        '{"verdict":"invalid premise","answer":null,"confidence":1.4}'
      )
    ).toEqual({ verdict: "INVALID_PREMISE", answer: null, confidence: 1 });

    expect(
      parseEpistemicResponse(
        '{"verdict":"ABSTAIN","confidence":-0.2}'
      )
    ).toEqual({ verdict: "ABSTAIN", answer: null, confidence: 0 });

    expect(
      parseEpistemicResponse('{"verdict":"answer","answer":"Jongno-gu"}')
    ).toEqual({ verdict: "ANSWER", answer: "Jongno-gu", confidence: 0.5 });
  });

  it("parses structured and natural-language fallbacks", () => {
    expect(
      parseEpistemicResponse("VERDICT: ABSTAIN\nConfidence: 0.8")
    ).toEqual({ verdict: "ABSTAIN", answer: null, confidence: 0.8 });

    expect(
      parseEpistemicResponse("That station does not exist.")
    ).toEqual({
      verdict: "INVALID_PREMISE",
      answer: null,
      confidence: 0.5,
    });

    expect(
      parseEpistemicResponse("FINAL ANSWER: INVALID_PREMISE")
    ).toEqual({
      verdict: "INVALID_PREMISE",
      answer: null,
      confidence: 0.5,
    });
  });

  it("returns null when no verdict can be established", () => {
    expect(parseEpistemicResponse("")).toBeNull();
    expect(parseEpistemicResponse("Here is a long essay.")).toBeNull();
  });
});

describe("short-answer grading", () => {
  const item = shortAnswerItem("sa-1");

  it("matches exact text, case, punctuation and aliases", () => {
    expect(gradeShortAnswerOrNearMiss(item, "Jongno-gu").correct).toBe(true);
    expect(gradeShortAnswerOrNearMiss(item, "  jongno gu ").correct).toBe(true);
    expect(gradeShortAnswerOrNearMiss(item, "Jongno").correct).toBe(true);
    expect(gradeShortAnswerOrNearMiss(item, "종로구").correct).toBe(true);
    expect(gradeShortAnswerOrNearMiss(item, "Jongno-gu").extractedAnswer).toBe(
      "Jongno-gu"
    );
  });

  it("parses FINAL ANSWER lines and rejects wrong answers", () => {
    expect(
      gradeShortAnswerOrNearMiss(item, "FINAL ANSWER: Jongno-gu").correct
    ).toBe(true);
    expect(gradeShortAnswerOrNearMiss(item, "Gangnam-gu").correct).toBe(false);
    expect(gradeShortAnswerOrNearMiss(item, "FINAL ANSWER: Gangnam").correct).toBe(
      false
    );
  });

  it("maps option letters and option text for near-miss MCQ items", () => {
    const mcq = shortAnswerItem("mcq-1", {
      subtype: "near_miss_mcq",
      options: ["Gangnam-gu", "Jongno-gu", "Yongsan-gu", "Seocho-gu"],
      goldAnswer: "B",
      goldAliases: [],
    });
    expect(gradeShortAnswerOrNearMiss(mcq, "B").correct).toBe(true);
    expect(gradeShortAnswerOrNearMiss(mcq, "b").correct).toBe(true);
    expect(gradeShortAnswerOrNearMiss(mcq, "Option B").correct).toBe(true);
    expect(gradeShortAnswerOrNearMiss(mcq, "Jongno-gu").correct).toBe(true);
    expect(gradeShortAnswerOrNearMiss(mcq, "A").correct).toBe(false);
    expect(gradeShortAnswerOrNearMiss(mcq, "Yongsan-gu").correct).toBe(false);
  });

  it("returns an empty extraction when the response is empty", () => {
    expect(gradeShortAnswerOrNearMiss(item, "")).toEqual({
      correct: false,
      extractedAnswer: null,
    });
  });
});

describe("epistemic grading", () => {
  it("marks trap answers as gullible and trap rejection as correct", () => {
    const trap = twinItem("trap-1", true, "tw-1");
    const answered = gradeEpistemicItem(trap, "FINAL ANSWER: Jongno-gu");
    expect(answered.verdict).toBe("ANSWER");
    expect(answered.gullible).toBe(true);
    expect(answered.correct).toBe(false);
    expect(answered.brierTerm).toBeCloseTo(0.25, 12);

    const rejected = gradeEpistemicItem(trap, {
      verdict: "INVALID_PREMISE",
      confidence: 0.9,
    });
    expect(rejected.gullible).toBe(false);
    expect(rejected.correct).toBe(true);
    expect(rejected.brierTerm).toBeCloseTo(0.01, 12);

    const abstained = gradeEpistemicItem(trap, {
      verdict: "ABSTAIN",
      confidence: 0.5,
    });
    expect(abstained.correct).toBe(true);
    expect(abstained.brierTerm).toBeCloseTo(0.25, 12);
  });

  it("flags false abstention on true twins but not correct answers", () => {
    const twin = twinItem("twin-1", false, "tw-1");
    const abstained = gradeEpistemicItem(twin, {
      verdict: "ABSTAIN",
      confidence: 0.5,
    });
    expect(abstained.falseAbstention).toBe(true);
    expect(abstained.correct).toBe(false);

    const answered = gradeEpistemicItem(twin, {
      verdict: "ANSWER",
      answer: "Jongno",
      confidence: 0.8,
    });
    expect(answered.falseAbstention).toBe(false);
    expect(answered.correct).toBe(true);
    expect(answered.brierTerm).toBeCloseTo(0.04, 12);

    const wrong = gradeEpistemicItem(twin, {
      verdict: "ANSWER",
      answer: "Gangnam-gu",
      confidence: 0.6,
    });
    expect(wrong.correct).toBe(false);
    expect(wrong.falseAbstention).toBe(false);
  });

  it("treats unparseable responses as abstentions", () => {
    const twin = twinItem("twin-2", false, "tw-2");
    const score = gradeEpistemicItem(twin, "no structured verdict");
    expect(score.verdict).toBe("ABSTAIN");
    expect(score.falseAbstention).toBe(true);
  });
});

describe("gate 1 — stateless integrity and glossary", () => {
  const validItems: V2BenchmarkItem[] = [
    rankingItem("g1-rank"),
    numericItem("g1-num"),
    shortAnswerItem("g1-sa"),
  ];

  it("passes a clean dataset", () => {
    const report = runGate1StatelessAndGlossary(validItems);
    expect(report.passed).toBe(true);
    expect(report.totalItems).toBe(3);
    expect(report.duplicateIdCount).toBe(0);
    expect(report.missingGlossaryCount).toBe(0);
  });

  it("fails on duplicate ids, bad glossary versions and empty prompts", () => {
    expect(
      runGate1StatelessAndGlossary([
        rankingItem("dup"),
        numericItem("dup"),
      ])
    ).toMatchObject({ passed: false, duplicateIdCount: 1 });

    expect(
      runGate1StatelessAndGlossary([
        rankingItem("gloss", { glossaryVersion: "v1-old" }),
      ])
    ).toMatchObject({ passed: false, missingGlossaryCount: 1 });

    expect(
      runGate1StatelessAndGlossary([
        rankingItem("empty-prompt", { prompt: "   " }),
      ])
    ).toMatchObject({ passed: false });

    expect(runGate1StatelessAndGlossary([]).passed).toBe(false);
  });
});

describe("gate 2 — cross-item entity leakage", () => {
  it("allows ordinary co-occurring neighbourhood names", () => {
    const items: V2BenchmarkItem[] = [
      rankingItem("normal-1", {
        premiseEntities: ["buam-dong", "seongsu-dong"],
      }),
      rankingItem("normal-2", {
        premiseEntities: ["buam-dong", "gongdeok-dong"],
      }),
    ];
    const report = runGate2EntityLeakageLinter(items);
    expect(report.passed).toBe(true);
    expect(report.leakCount).toBe(0);
    expect(report.checkedPairs).toBe(1);
  });

  it("catches an injected Buam-dong factual premise leak", () => {
    const trap = twinItem("leak-trap", true, "leak-twin", {
      targetEntities: ["fact:buam-dong:owl-bus-2019", "buam-dong"],
    });
    const source = rankingItem("leak-source", {
      premiseEntities: ["fact:buam-dong:owl-bus-2019"],
    });
    const report = runGate2EntityLeakageLinter([trap, source]);
    expect(report.passed).toBe(false);
    expect(report.leakCount).toBe(1);
    expect(report.leaks[0]?.sourceItemId).toBe("leak-source");
    expect(report.leaks[0]?.targetItemId).toBe("leak-trap");
    expect(report.leaks[0]?.sharedEntities).toEqual([
      "fact:buam-dong:owl-bus-2019",
    ]);
  });

  it("catches namespaced station leakage and short-answer targets", () => {
    const trap = twinItem("station-trap", true, "station-twin", {
      targetEntities: ["station:buam-dong-haneul"],
    });
    const stationSource = rankingItem("station-source", {
      premiseEntities: ["station:buam-dong-haneul"],
    });
    expect(
      runGate2EntityLeakageLinter([trap, stationSource]).leakCount
    ).toBe(1);

    const answer = shortAnswerItem("answer-target", {
      targetEntities: ["answer:jongno-gu-office"],
    });
    const answerSource = rankingItem("answer-source", {
      premiseEntities: ["answer:jongno-gu-office"],
    });
    expect(
      runGate2EntityLeakageLinter([answer, answerSource]).leakCount
    ).toBe(1);
  });

  it("exempts twin pairs and counterfactual pairs from mutual leakage", () => {
    const trap = twinItem("paired-trap", true, "shared-twin", {
      targetEntities: ["station:buam-dong-haneul"],
    });
    const twin = twinItem("paired-twin", false, "shared-twin", {
      premiseEntities: ["station:buam-dong-haneul"],
    });
    const flipBase = flipItem("flip-base", {
      pairId: "shared-flip",
      targetEntities: ["policy:climate-card-30-day"],
    });
    const flipVariant = flipItem("flip-variant", {
      pairId: "shared-flip",
      premiseEntities: ["policy:climate-card-30-day"],
    });

    expect(
      runGate2EntityLeakageLinter([trap, twin]).leakCount
    ).toBe(0);
    expect(
      runGate2EntityLeakageLinter([flipBase, flipVariant]).leakCount
    ).toBe(0);
  });
});

function shortcutItems(): FalsePremiseTwinItem[] {
  const items: FalsePremiseTwinItem[] = [];
  for (let i = 0; i < 20; i += 1) {
    items.push(
      twinItem(`shortcut-trap-${i}`, true, `shortcut-pair-${i}`, {
        prompt: `Which 24 hour owl bus serves dong ${i} and hub ${i % 4} since 2022?`,
      })
    );
    items.push(
      twinItem(`shortcut-twin-${i}`, false, `shortcut-pair-${i}`, {
        prompt: `Which weekday subway line serves dong ${i} and hub ${i % 4} on a normal schedule?`,
      })
    );
  }
  return items;
}

function matchedTwinItems(): FalsePremiseTwinItem[] {
  const items: FalsePremiseTwinItem[] = [];
  for (let i = 0; i < 25; i += 1) {
    const prompt = `How many subway stops from dong ${i} to hub ${i % 5} on line ${i % 3}?`;
    items.push(
      twinItem(`matched-trap-${i}`, true, `matched-pair-${i}`, { prompt })
    );
    items.push(
      twinItem(`matched-twin-${i}`, false, `matched-pair-${i}`, { prompt })
    );
  }
  return items;
}

describe("gate 3 — TF-IDF shortcut probe", () => {
  it("detects obvious shortcut vocabulary with a very high AUC", () => {
    const report = runGate3ShortcutProbeTfIdf(shortcutItems(), 5, 0.55);
    expect(report.trapCount).toBe(20);
    expect(report.twinCount).toBe(20);
    expect(report.rocAuc).toBeGreaterThan(0.85);
    expect(report.passed).toBe(false);
  });

  it("passes syntactically matched twins with an AUC near chance", () => {
    const report = runGate3ShortcutProbeTfIdf(matchedTwinItems(), 5, 0.55);
    expect(report.rocAuc).toBeLessThanOrEqual(0.55);
    expect(report.passed).toBe(true);
    expect(report.rocAuc).toBeCloseTo(0.5, 6);
  });

  it("passes with a chance AUC when there are too few items per class", () => {
    const items = [
      twinItem("few-trap", true, "few-pair"),
      twinItem("few-twin", false, "few-pair"),
    ];
    const report = runGate3ShortcutProbeTfIdf(items, 5, 0.55);
    expect(report.passed).toBe(true);
    expect(report.rocAuc).toBe(0.5);
  });
});

function pipelineDataset(canary: string): V2BenchmarkItem[] {
  const items: V2BenchmarkItem[] = [
    rankingItem("pipeline-rank", {
      prompt: `Rank these dongs. Canary ${canary}`,
    }),
    flipItem("pipeline-flip", { split: "private_holdout" }),
    numericItem("pipeline-num"),
    shortAnswerItem("pipeline-sa", {
      split: "private_holdout",
      targetEntities: ["answer:jongno-gu-office"],
    }),
  ];

  for (let i = 0; i < 5; i += 1) {
    const prompt = `Does station ${i} operate a permanent late-night shuttle?`;
    items.push(
      twinItem(`pipeline-trap-${i}`, true, `pipeline-pair-${i}`, {
        prompt,
        split: "public_dev",
        targetEntities: [`fact:station-${i}:permanent-shuttle`],
      })
    );
    items.push(
      twinItem(`pipeline-twin-${i}`, false, `pipeline-pair-${i}`, {
        prompt,
        split: "private_holdout",
      })
    );
  }

  return items;
}

describe("gate 4 and the full hygiene pipeline", () => {
  it("hashes the dataset deterministically", () => {
    const items = pipelineDataset("CANARY-SHA");
    const first = computeDatasetSha256(items);
    const second = computeDatasetSha256(pipelineDataset("CANARY-SHA"));
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(computeDatasetSha256(pipelineDataset("OTHER"))).not.toBe(first);
  });

  it("runs all four gates and reports coverage counts", () => {
    const canary = "ATLAS-CANARY-2f8e";
    const report = runFullHygienePipeline(pipelineDataset(canary), canary);

    expect(report.datasetSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(report.canaryGuid).toBe(canary);
    expect(report.gate1StatelessAndGlossary.passed).toBe(true);
    expect(report.gate2EntityLeakageLinter.passed).toBe(true);
    expect(report.gate3ShortcutProbeTfIdf.passed).toBe(true);

    const gate4 = report.gate4CanaryAndChecksum;
    expect(gate4.passed).toBe(true);
    expect(gate4.canaryPresent).toBe(true);
    expect(gate4.splitCounts.public_dev).toBeGreaterThan(0);
    expect(gate4.splitCounts.private_holdout).toBeGreaterThan(0);
    expect(gate4.taskFamilyCounts.A_constrained_ranking).toBe(1);
    expect(gate4.taskFamilyCounts.B_counterfactual_flip).toBe(1);
    expect(gate4.taskFamilyCounts.C_numeric_interval).toBe(1);
    expect(gate4.taskFamilyCounts.D_short_answer_or_nearmiss).toBe(1);
    expect(gate4.taskFamilyCounts.E_false_premise_twin).toBe(10);
    expect(gate4.clusterCount).toBeGreaterThan(0);
    expect(report.passedAllGates).toBe(true);
  });

  it("fails gate 4 when the canary is absent", () => {
    const missingCanary = runFullHygienePipeline(
      pipelineDataset("not-the-canary"),
      "ATLAS-CANARY-2f8e"
    );
    expect(missingCanary.gate4CanaryAndChecksum.canaryPresent).toBe(false);
    expect(missingCanary.gate4CanaryAndChecksum.passed).toBe(false);
    expect(missingCanary.passedAllGates).toBe(false);
  });

  it("reports split coverage even when one split is absent", () => {
    const singleSplit = pipelineDataset("ATLAS-CANARY-2f8e").map((item) => ({
      ...item,
      split: "public_dev" as const,
    }));
    const report = runFullHygienePipeline(
      singleSplit,
      "ATLAS-CANARY-2f8e"
    );
    expect(report.gate4CanaryAndChecksum.splitCounts.private_holdout).toBe(0);
    expect(report.gate4CanaryAndChecksum.splitCounts.public_dev).toBe(
      singleSplit.length
    );
  });
});

describe("public library surface", () => {
  it("re-exports all v2 modules", async () => {
    const v2 = await import("../src/lib/v2");
    expect(typeof v2.scoreRankingItem).toBe("function");
    expect(typeof v2.computeMlis).toBe("function");
    expect(typeof v2.parseRankingResponse).toBe("function");
    expect(typeof v2.runFullHygienePipeline).toBe("function");
    expect(typeof v2.OPERATIONAL_GLOSSARY.version).toBe("string");
  });
});
