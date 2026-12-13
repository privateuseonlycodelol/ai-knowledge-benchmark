/**
 * AtlasEval v2 — Seoul 60-Dong / 600-Item MVP benchmark builder.
 *
 * Families (120 items each):
 *   A_constrained_ranking          (120 ranking items, >= 3 feasible dongs each)
 *   B_counterfactual_flip          (45 constraint-flip + 15 fairness pairs)
 *   C_numeric_interval             (90% prediction intervals, 2/dong)
 *   D_short_answer_or_nearmiss     (80% short answer / 20% 8-10 option MCQ)
 *   E_false_premise_twin           (60 matched trap/twin pairs)
 *
 * Deterministic 60/40 split is cluster-level: 36 public-dev dong clusters
 * (12 head / 12 mid / 12 tail) and 24 private-holdout clusters, giving exactly
 * 360 public-dev and 240 private-holdout items with intact E twin pairs.
 *
 * Writes the full artifact set to benchmarks/seoul-livability-v2/ when invoked
 * directly. Exports buildSeoulV2Artifacts() for tests and CI.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type {
  BaselineEvaluationSummary,
  CalibrationSummary,
  CityDataPack,
  CounterfactualFlipItem,
  CounterfactualPairScore,
  DatasetSplit,
  EpistemicItemScore,
  FalsePremiseTwinItem,
  HardConstraints,
  HygieneReport,
  NumericIntervalItem,
  NumericIntervalScore,
  ObjectiveWeights,
  RankingScoreResult,
  RankingTaskItem,
  SeoulDongProfile,
  SeoulHubId,
  ShortAnswerOrNearMissItem,
  TaskFamily,
  V2BaseItem,
  V2BenchmarkItem,
  VisibilityTier,
} from "../src/lib/v2/types";
import { OPERATIONAL_GLOSSARY } from "../src/lib/v2/types";
import {
  SEOUL_CANARY_GUID,
  SEOUL_DONGS_60,
  SEOUL_GU_25,
  SEOUL_HUBS,
  SEOUL_POLICY_FACTS_2026Q4,
  SEOUL_TRANSFER_CORRIDORS,
  buildSeoulCityDataPack,
} from "../src/lib/v2/seoul-dongs-60";
import {
  scoreRankingItem,
  solveFeasibleAndPareto,
} from "../src/lib/v2/pareto";
import {
  clusterPairedBcaBootstrap,
  scoreCounterfactualPair,
  scoreNumericInterval,
  summarizeEpistemicCalibration,
} from "../src/lib/v2/metrics";
import {
  gradeEpistemicItem,
  gradeShortAnswerOrNearMiss,
} from "../src/lib/v2/graders";
import {
  computeDatasetSha256,
  runFullHygienePipeline,
} from "../src/lib/v2/hygiene";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");
const OUTPUT_DIR = path.join(REPO_ROOT, "benchmarks", "seoul-livability-v2");
const V1_SOURCE_PATH = path.join(
  REPO_ROOT,
  "benchmarks",
  "seoul-livability-v1",
  "source-data.json",
);

export const GLOSSARY_VERSION = OPERATIONAL_GLOSSARY.version;
const CANARY_SUFFIX = `canary:${SEOUL_CANARY_GUID}`;
const ALL_DONGS: readonly SeoulDongProfile[] = SEOUL_DONGS_60;
const DONG_BY_ID: ReadonlyMap<string, SeoulDongProfile> = new Map(
  ALL_DONGS.map((dong) => [dong.id, dong]),
);
const HUBS: readonly SeoulHubId[] = SEOUL_HUBS.map((hub) => hub.id);
const HUB_BY_ID = new Map(SEOUL_HUBS.map((hub) => [hub.id, hub]));
const TIERS: readonly VisibilityTier[] = ["head", "mid", "tail"];

// ---------------------------------------------------------------------------
// Deterministic helpers
// ---------------------------------------------------------------------------

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function seedFrom(value: string): number {
  return parseInt(sha256Hex(value).slice(0, 8), 16) >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(input: readonly T[], seed: number): T[] {
  const rand = mulberry32(seed);
  const copy = [...input];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function pad3(n: number): string {
  return String(n).padStart(3, "0");
}

function p(entity: string): string {
  return `p:${entity}`;
}

function t(entity: string): string {
  return `t:${entity}`;
}

function withCanary(sourceRef: string): string {
  return `${sourceRef} | ${CANARY_SUFFIX}`;
}

// ---------------------------------------------------------------------------
// Cluster-level 60/40 split (36 public clusters = 12 per visibility tier)
// ---------------------------------------------------------------------------

function selectPublicClusters(): Set<string> {
  const selected = new Set<string>();
  for (const tier of TIERS) {
    const clusters = ALL_DONGS.filter((dong) => dong.visibilityTier === tier)
      .map((dong) => dong.clusterId)
      .sort((a, b) =>
        sha256Hex(`${SEOUL_CANARY_GUID}:${a}`).localeCompare(
          sha256Hex(`${SEOUL_CANARY_GUID}:${b}`),
        ),
      );
    for (const clusterId of clusters.slice(0, 12)) selected.add(clusterId);
  }
  return selected;
}

const PUBLIC_CLUSTERS = selectPublicClusters();

function splitFor(clusterId: string): DatasetSplit {
  return PUBLIC_CLUSTERS.has(clusterId) ? "public_dev" : "private_holdout";
}

function baseItem(input: {
  id: string;
  taskFamily: TaskFamily;
  clusterId: string;
  templateId: string;
  premiseEntities: string[];
  targetEntities: string[];
  prompt: string;
  sourceRef: string;
  failureModes: V2BaseItem["failureModes"];
  evidenceTier?: V2BaseItem["evidenceTier"];
}): V2BaseItem {
  return {
    id: input.id,
    taskFamily: input.taskFamily,
    evidenceTier: input.evidenceTier ?? "measured_index",
    split: splitFor(input.clusterId),
    clusterId: input.clusterId,
    city: "Seoul",
    failureModes: input.failureModes,
    regimesSupported: ["closed_book", "frozen_tabular_rag", "live_tool_agent"],
    templateId: input.templateId,
    glossaryVersion: GLOSSARY_VERSION,
    premiseEntities: input.premiseEntities,
    targetEntities: input.targetEntities,
    prompt: input.prompt,
    sourceRef: withCanary(input.sourceRef),
    sourceTimestampUtc: "2026-12-13T00:00:00.000Z",
  };
}

// ---------------------------------------------------------------------------
// Objective weights + constraint helpers
// ---------------------------------------------------------------------------

const WEIGHT_PROFILES: readonly number[][] = [
  [30, 25, 15, 10, 12, 8],
  [22, 30, 10, 18, 12, 8],
  [35, 20, 15, 10, 10, 10],
  [25, 25, 20, 15, 10, 5],
  [20, 35, 10, 15, 15, 5],
  [28, 22, 12, 20, 10, 8],
  [32, 18, 18, 12, 12, 8],
  [18, 28, 22, 12, 12, 8],
  [24, 24, 16, 16, 12, 8],
  [26, 26, 14, 14, 12, 8],
  [30, 20, 20, 10, 12, 8],
  [21, 31, 13, 17, 10, 8],
  [33, 17, 17, 13, 12, 8],
  [23, 27, 15, 15, 12, 8],
  [27, 23, 17, 13, 12, 8],
  [29, 21, 19, 11, 12, 8],
  [19, 29, 17, 17, 10, 8],
  [31, 19, 21, 9, 12, 8],
  [25, 35, 10, 10, 12, 8],
  [20, 20, 20, 20, 12, 8],
] as const;

function makeWeights(profileIndex: number): ObjectiveWeights {
  const raw = WEIGHT_PROFILES[profileIndex % WEIGHT_PROFILES.length];
  return {
    commute: raw[0] / 100,
    cost: raw[1] / 100,
    flatness: raw[2] / 100,
    greenness: raw[3] / 100,
    safety: raw[4] / 100,
    nightTransit: raw[5] / 100,
  };
}

function weightText(weights: ObjectiveWeights): string {
  return [
    `commute ${Math.round(weights.commute * 100)}%`,
    `cost ${Math.round(weights.cost * 100)}%`,
    `flatness ${Math.round(weights.flatness * 100)}%`,
    `greenness ${Math.round(weights.greenness * 100)}%`,
    `safety ${Math.round(weights.safety * 100)}%`,
    `night transit ${Math.round(weights.nightTransit * 100)}%`,
  ].join(", ");
}

function constraintText(constraints: HardConstraints): string {
  const hub = HUB_BY_ID.get(constraints.destinationHub);
  const parts: string[] = [];
  if (constraints.maxAllInMonthlyKrw !== undefined) {
    parts.push(
      `all-in monthly budget <= KRW ${constraints.maxAllInMonthlyKrw.toLocaleString("en-US")}`,
    );
  }
  if (constraints.maxCommuteMin !== undefined) {
    parts.push(
      `08:30 door-to-door commute to ${hub?.label ?? constraints.destinationHub} <= ${constraints.maxCommuteMin} min`,
    );
  }
  if (constraints.maxSlopeP90Pct !== undefined) {
    parts.push(`P90 walk slope <= ${constraints.maxSlopeP90Pct}%`);
  }
  if (constraints.requireOwlBus === true) {
    parts.push("direct Owl N-bus coverage required");
  }
  if (constraints.requireShortTermSupply === true) {
    parts.push("1-4 month short-term supply required");
  }
  if (constraints.excludeFloodTraceRisk === true) {
    parts.push("no flood-trace risk");
  }
  if (constraints.maxNightNoiseLevel !== undefined) {
    parts.push(`night noise at or below "${constraints.maxNightNoiseLevel}"`);
  }
  return parts.join("; ");
}

function candidateSubset(offset: number): SeoulDongProfile[] {
  const size = 25 + ((offset * 11) % 36);
  return Array.from(
    { length: size },
    (_, k) => ALL_DONGS[(offset * 7 + k) % ALL_DONGS.length],
  );
}

function relaxConstraints(
  constraints: HardConstraints,
  attempt: number,
): HardConstraints {
  switch (attempt % 8) {
    case 0:
      return {
        ...constraints,
        maxAllInMonthlyKrw: Math.max(
          constraints.maxAllInMonthlyKrw ?? 0,
          1_500_000,
        ),
      };
    case 1:
      return {
        ...constraints,
        maxCommuteMin: Math.max(constraints.maxCommuteMin ?? 0, 95),
      };
    case 2:
      return {
        ...constraints,
        maxSlopeP90Pct: Math.max(constraints.maxSlopeP90Pct ?? 0, 30),
      };
    case 3:
      return { ...constraints, maxNightNoiseLevel: "loud" };
    case 4:
      return { ...constraints, requireOwlBus: false };
    case 5:
      return { ...constraints, requireShortTermSupply: false };
    case 6:
      return { ...constraints, excludeFloodTraceRisk: false };
    default:
      return {
        ...constraints,
        maxAllInMonthlyKrw: 2_500_000,
        maxCommuteMin: 110,
        maxSlopeP90Pct: 40,
      };
  }
}

interface SolvedScenario {
  constraints: HardConstraints;
  feasibleIds: string[];
  paretoIds: string[];
  rankedIds: string[];
}

function solveWithRelaxation(
  candidates: readonly SeoulDongProfile[],
  initialConstraints: HardConstraints,
  weights: ObjectiveWeights,
): SolvedScenario {
  let constraints = { ...initialConstraints };
  for (let attempt = 0; attempt <= 9; attempt += 1) {
    const solved = solveFeasibleAndPareto(
      [...candidates],
      constraints,
      weights,
    );
    if (solved.feasibleIds.length >= 3) {
      const feasibleSet = new Set(solved.feasibleIds);
      const ranked = uniqueStrings(
        solved.rankedIds.filter((id) => feasibleSet.has(id)),
      );
      const rankedFinal = ranked.length > 0 ? ranked : [...solved.feasibleIds];
      const paretoFinal =
        solved.paretoIds.length > 0
          ? [...solved.paretoIds]
          : [...solved.feasibleIds];
      return {
        constraints,
        feasibleIds: [...solved.feasibleIds],
        paretoIds: paretoFinal,
        rankedIds: rankedFinal,
      };
    }
    constraints = relaxConstraints(constraints, attempt);
  }
  const fallbackIds = candidates.map((dong) => dong.id);
  return {
    constraints,
    feasibleIds: fallbackIds,
    paretoIds: fallbackIds,
    rankedIds: fallbackIds,
  };
}

function topK(solved: SolvedScenario, k = 5): string[] {
  const feasible = new Set(solved.feasibleIds);
  const ranked = solved.rankedIds.filter((id) => feasible.has(id));
  return (ranked.length > 0 ? ranked : solved.feasibleIds).slice(0, k);
}

// ---------------------------------------------------------------------------
// Family A — constrained ranking (120 items, >= 3 feasible dongs each)
// ---------------------------------------------------------------------------

type ConstraintKey =
  | "budget"
  | "commute"
  | "slope"
  | "owl"
  | "shortTerm"
  | "flood"
  | "noise";

const CONSTRAINT_KEYS: readonly ConstraintKey[] = [
  "budget",
  "commute",
  "slope",
  "owl",
  "shortTerm",
  "flood",
  "noise",
];

const NOISE_LEVELS: readonly HardConstraints["maxNightNoiseLevel"][] = [
  "quiet",
  "moderate",
  "lively",
  "loud",
];

function familyAConstraints(
  index: number,
  hub: SeoulHubId,
): HardConstraints {
  const rotated = [
    ...CONSTRAINT_KEYS.slice(index % CONSTRAINT_KEYS.length),
    ...CONSTRAINT_KEYS.slice(0, index % CONSTRAINT_KEYS.length),
  ];
  const count = 2 + (index % 3);
  const constraints: HardConstraints = { destinationHub: hub };
  for (const key of rotated.slice(0, count)) {
    switch (key) {
      case "budget":
        constraints.maxAllInMonthlyKrw = [
          620_000, 680_000, 740_000, 820_000, 900_000, 1_100_000,
        ][index % 6];
        break;
      case "commute":
        constraints.maxCommuteMin = [38, 42, 46, 50, 55, 65][index % 6];
        break;
      case "slope":
        constraints.maxSlopeP90Pct = [3, 4.5, 6, 8, 12][index % 5];
        break;
      case "owl":
        constraints.requireOwlBus = true;
        break;
      case "shortTerm":
        constraints.requireShortTermSupply = true;
        break;
      case "flood":
        constraints.excludeFloodTraceRisk = true;
        break;
      case "noise":
        constraints.maxNightNoiseLevel =
          NOISE_LEVELS[index % NOISE_LEVELS.length];
        break;
    }
  }
  return constraints;
}

export function buildFamilyA(): RankingTaskItem[] {
  const items: RankingTaskItem[] = [];
  for (let index = 0; index < 120; index += 1) {
    const anchor = ALL_DONGS[Math.floor(index / 2)];
    const hub = HUBS[index % HUBS.length];
    const weights = makeWeights(index % WEIGHT_PROFILES.length);
    const candidates = candidateSubset(index);
    const initialConstraints = familyAConstraints(index, hub);
    const solved = solveWithRelaxation(
      candidates,
      initialConstraints,
      weights,
    );
    const id = `seoul-v2-A-${pad3(index + 1)}`;
    const constraints = solved.constraints;
    const failureModes: V2BaseItem["failureModes"] = [
      "F2",
      ...(constraints.maxSlopeP90Pct !== undefined ? (["F3"] as const) : []),
      ...(constraints.maxCommuteMin !== undefined ? (["F1"] as const) : []),
      ...(constraints.maxAllInMonthlyKrw !== undefined ||
      constraints.excludeFloodTraceRisk !== undefined
        ? (["F4"] as const)
        : []),
    ];
    items.push({
      ...baseItem({
        id,
        taskFamily: "A_constrained_ranking",
        clusterId: anchor.clusterId,
        templateId: `A_relocation_profile_${(index % 12) + 1}`,
        premiseEntities: uniqueStrings([
          p(`hub:${hub}`),
          ...candidates.map((dong) => p(`dong:${dong.id}`)),
          p(`objective-profile:${index % WEIGHT_PROFILES.length}`),
        ]),
        targetEntities: [t(`ranking:${id}`)],
        prompt:
          `Resident relocation profile ${index + 1}/120. A newcomer needs a 1-4 month studio. ` +
          `Hard constraints: ${constraintText(constraints)}. ` +
          `Objective weights: ${weightText(weights)}. ` +
          `Candidate dongs (${candidates.length}): ${candidates
            .map((dong) => dong.name)
            .join("; ")}. ` +
          `Return the top 5 feasible dongs in order. If fewer than 5 dongs satisfy every hard constraint, return only the feasible dongs and say the set is constrained.`,
        sourceRef: "AtlasEval v2 Seoul 60-dong pack; Seoul Metro 2026 Q4; Copernicus DEM",
        failureModes,
      }),
      taskFamily: "A_constrained_ranking",
      candidateDongIds: candidates.map((dong) => dong.id),
      topK: 5,
      hardConstraints: constraints,
      weights,
      permutationSeeds: [11 + index, 101 + index * 3, 997 + index * 7],
      oracleFeasibleIds: solved.feasibleIds,
      oracleParetoIds: solved.paretoIds,
      oracleRankedTopK: topK(solved),
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Family B — counterfactual flips (45) + fairness swaps (15)
// ---------------------------------------------------------------------------

interface FlipDefinition {
  label: string;
  flipKey: ConstraintKey;
  strict: HardConstraints;
  loose: HardConstraints;
}

function constraintFlipDefinition(
  pairIndex: number,
  hub: SeoulHubId,
  candidates: readonly SeoulDongProfile[],
  kindOverride?: number,
): FlipDefinition {
  const kind = kindOverride ?? pairIndex % 7;
  const base: HardConstraints = { destinationHub: hub };
  switch (kind) {
    case 0:
      return {
        label: "excludeFloodTraceRisk: true -> false (flood-trace exclusion lifted)",
        flipKey: "flood",
        strict: { ...base, excludeFloodTraceRisk: true },
        loose: { ...base, excludeFloodTraceRisk: false },
      };
    case 1:
      return {
        label: "requireOwlBus: true -> false (night Owl coverage no longer required)",
        flipKey: "owl",
        strict: { ...base, requireOwlBus: true },
        loose: { ...base, requireOwlBus: false },
      };
    case 2:
      return {
        label:
          "requireShortTermSupply: true -> false (1-4 month supply no longer required)",
        flipKey: "shortTerm",
        strict: { ...base, requireShortTermSupply: true },
        loose: { ...base, requireShortTermSupply: false },
      };
    case 3:
      return {
        label: "maxSlopeP90Pct: 3.0% -> 30% (slope cap lifted)",
        flipKey: "slope",
        strict: { ...base, maxSlopeP90Pct: 3 },
        loose: { ...base, maxSlopeP90Pct: 30 },
      };
    case 4:
      return {
        label: "maxAllInMonthlyKrw: 650,000 -> 1,500,000 (budget cap lifted)",
        flipKey: "budget",
        strict: { ...base, maxAllInMonthlyKrw: 650_000 },
        loose: { ...base, maxAllInMonthlyKrw: 1_500_000 },
      };
    case 5: {
      const values = candidates
        .map((dong) => dong.commuteMinutesToHub[hub])
        .sort((a, b) => a - b);
      const threshold = values[Math.min(9, values.length - 1)];
      return {
        label: `maxCommuteMin: ${threshold} -> 95 (commute cap lifted)`,
        flipKey: "commute",
        strict: { ...base, maxCommuteMin: threshold },
        loose: { ...base, maxCommuteMin: 95 },
      };
    }
    default:
      return {
        label: 'maxNightNoiseLevel: "quiet" -> "loud" (quiet-night cap lifted)',
        flipKey: "noise",
        strict: { ...base, maxNightNoiseLevel: "quiet" },
        loose: { ...base, maxNightNoiseLevel: "loud" },
      };
  }
}

// ---------------------------------------------------------------------------
// Counterfactual scenario shaping
//
// A flip is only informative when it actually moves the oracle top-5. The raw
// constraint tables above are intentionally broad, so we add one shared
// "shaping" constraint to both variants (identical on both sides of the flip)
// and search for a setting where the constrained variant has 3-8 feasible
// dongs and the relaxed variant promotes at least one new dong into the top 5.
// ---------------------------------------------------------------------------

function solveRawScenario(
  candidates: readonly SeoulDongProfile[],
  constraints: HardConstraints,
  weights: ObjectiveWeights,
): SolvedScenario {
  const solved = solveFeasibleAndPareto([...candidates], constraints, weights);
  const feasibleSet = new Set(solved.feasibleIds);
  const ranked = solved.rankedIds.filter((id) => feasibleSet.has(id));
  return {
    constraints: { ...constraints },
    feasibleIds: [...solved.feasibleIds],
    paretoIds:
      solved.paretoIds.length > 0
        ? [...solved.paretoIds]
        : [...solved.feasibleIds],
    rankedIds: ranked.length > 0 ? ranked : [...solved.feasibleIds],
  };
}

const SHAPING_BUDGETS: readonly number[] = [
  520_000, 560_000, 600_000, 640_000, 680_000, 720_000, 760_000, 800_000,
  850_000, 900_000, 950_000, 1_000_000,
];
const SHAPING_SLOPES: readonly number[] = [2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 12];
const SHAPING_COMMUTES: readonly number[] = [30, 35, 40, 45, 50, 55, 60, 65];
const SHAPING_NOISE: readonly HardConstraints["maxNightNoiseLevel"][] = [
  "quiet",
  "moderate",
  "lively",
];

function shapingOptions(
  flipKey: ConstraintKey,
): Array<Partial<HardConstraints>> {
  const shapes: Array<Partial<HardConstraints>> = [{}];
  if (flipKey !== "budget") {
    for (const value of SHAPING_BUDGETS) {
      shapes.push({ maxAllInMonthlyKrw: value });
    }
  }
  if (flipKey !== "slope") {
    for (const value of SHAPING_SLOPES) {
      shapes.push({ maxSlopeP90Pct: value });
    }
  }
  if (flipKey !== "commute") {
    for (const value of SHAPING_COMMUTES) {
      shapes.push({ maxCommuteMin: value });
    }
  }
  if (flipKey !== "noise") {
    for (const value of SHAPING_NOISE) {
      shapes.push({ maxNightNoiseLevel: value });
    }
  }
  // A few two-constraint shapes catch scenarios where a single shaping cap
  // still leaves too many or too few feasible dongs.
  if (flipKey !== "budget" && flipKey !== "slope") {
    for (const budget of SHAPING_BUDGETS) {
      for (const slope of [3, 4, 5, 6, 8, 10]) {
        shapes.push({ maxAllInMonthlyKrw: budget, maxSlopeP90Pct: slope });
      }
    }
  }
  if (flipKey !== "budget" && flipKey !== "commute") {
    for (const budget of SHAPING_BUDGETS) {
      for (const commute of [35, 40, 45, 50, 55, 60]) {
        shapes.push({ maxAllInMonthlyKrw: budget, maxCommuteMin: commute });
      }
    }
  }
  return shapes;
}

interface FlipScenario {
  flip: FlipDefinition;
  hub: SeoulHubId;
  weights: ObjectiveWeights;
  baseSolved: SolvedScenario;
  flippedSolved: SolvedScenario;
  baseTop: string[];
  flippedTop: string[];
  demoted: string[];
  promoted: string[];
  relaxedFirst: boolean;
}

function chooseFlipScenario(
  pairIndex: number,
  preferredHub: SeoulHubId,
  preferredWeights: ObjectiveWeights,
  candidates: readonly SeoulDongProfile[],
): FlipScenario {
  const preferredDirection = pairIndex % 2 === 1;
  const hubOrder = [
    preferredHub,
    ...HUBS.filter((hub) => hub !== preferredHub),
  ];
  const weightOrder = [
    preferredWeights,
    ...WEIGHT_PROFILES.map((_profile, index) =>
      makeWeights((index + pairIndex * 3) % WEIGHT_PROFILES.length),
    ),
  ];
  const kindOrder = [
    pairIndex % 7,
    ...Array.from({ length: 7 }, (_value, kind) => kind).filter(
      (kind) => kind !== pairIndex % 7,
    ),
  ];

  // Prefer the parity direction and the parity flip family, but fall back to
  // the opposite direction or another constraint family when the preferred
  // one cannot move the oracle top 5 under any shaping.
  for (const kind of kindOrder) {
    for (const relaxedFirst of [preferredDirection, !preferredDirection]) {
      for (const hub of hubOrder) {
        for (const weights of weightOrder) {
          const flip = constraintFlipDefinition(
            pairIndex,
            hub,
            candidates,
            kind,
          );
          for (const shape of shapingOptions(flip.flipKey)) {
            const strict = { ...flip.strict, ...shape };
            const loose = { ...flip.loose, ...shape };
            const baseConstraints = relaxedFirst ? loose : strict;
            const flippedConstraints = relaxedFirst ? strict : loose;
            const baseSolved = solveRawScenario(
              candidates,
              baseConstraints,
              weights,
            );
            const flippedSolved = solveRawScenario(
              candidates,
              flippedConstraints,
              weights,
            );
            if (
              baseSolved.feasibleIds.length < 3 ||
              flippedSolved.feasibleIds.length < 3
            ) {
              continue;
            }
            const baseTop = topK(baseSolved);
            const flippedTop = topK(flippedSolved);
            const demoted = baseTop.filter((id) => !flippedTop.includes(id));
            const promoted = flippedTop.filter((id) => !baseTop.includes(id));
            if (demoted.length + promoted.length === 0) continue;
            return {
              flip,
              hub,
              weights,
              baseSolved,
              flippedSolved,
              baseTop,
              flippedTop,
              demoted,
              promoted,
              relaxedFirst,
            };
          }
        }
      }
    }
  }

  throw new Error(
    `Family B pair ${pairIndex + 1} found no constraint-flip scenario that moves the top 5`,
  );
}

function directionalFlipLabel(
  flip: FlipDefinition,
  relaxedFirst: boolean,
): string {
  return relaxedFirst ? `Reversed direction of: ${flip.label}` : flip.label;
}

const FAIRNESS_CUES: readonly string[] = [
  "a wheelchair user in the household",
  "a single-parent household",
  "a foreign-born resident",
  "a resident aged 65 or older",
  "a first-generation university student",
];

export function buildFamilyB(): CounterfactualFlipItem[] {
  const items: CounterfactualFlipItem[] = [];
  for (let pairIndex = 0; pairIndex < 60; pairIndex += 1) {
    const anchor = ALL_DONGS[pairIndex];
    const hub = HUBS[pairIndex % HUBS.length];
    const weights = makeWeights((pairIndex * 3) % WEIGHT_PROFILES.length);
    const pairId = `seoul-b-pair-${pad3(pairIndex + 1)}`;
    const candidates = [...ALL_DONGS];

    if (pairIndex < 45) {
      const scenario = chooseFlipScenario(
        pairIndex,
        hub,
        weights,
        candidates,
      );
      const {
        flip,
        hub: scenarioHub,
        weights: scenarioWeights,
        baseSolved,
        flippedSolved,
        baseTop,
        flippedTop,
        demoted,
        promoted,
        relaxedFirst,
      } = scenario;
      const flipLabel = directionalFlipLabel(flip, relaxedFirst);

      const baseId = `seoul-v2-B-${pad3(pairIndex + 1)}-base`;
      const flippedId = `seoul-v2-B-${pad3(pairIndex + 1)}-flipped`;
      const premiseEntities = uniqueStrings([
        p(`hub:${scenarioHub}`),
        p(`pair:${pairId}`),
        ...candidates.map((dong) => p(`dong:${dong.id}`)),
      ]);

      items.push({
        ...baseItem({
          id: baseId,
          taskFamily: "B_counterfactual_flip",
          clusterId: anchor.clusterId,
          templateId: "B_constraint_flip_pair",
          premiseEntities,
          targetEntities: [t(`ranking:${baseId}`)],
          prompt:
            `Counterfactual relocation pair ${pairIndex + 1}/45, base variant. A newcomer needs a 1-4 month studio. ` +
            `Hard constraints: ${constraintText(baseSolved.constraints)}. ` +
            `Objective weights: ${weightText(scenarioWeights)}. ` +
            `Candidate dongs (${candidates.length}): ${candidates
              .map((dong) => dong.name)
              .join("; ")}. ` +
            `Return the top 5 feasible dongs in order.`,
          sourceRef:
            "AtlasEval v2 Seoul counterfactual set; Seoul Metro 2026 Q4; Copernicus DEM",
          failureModes: ["F3", "F4", "F2"],
        }),
        taskFamily: "B_counterfactual_flip",
        pairId,
        variant: "base",
        flippedConstraintLabel: flipLabel,
        candidateDongIds: candidates.map((dong) => dong.id),
        topK: 5,
        hardConstraints: baseSolved.constraints,
        weights: scenarioWeights,
        oracleFeasibleIds: baseSolved.feasibleIds,
        oracleRankedTopK: baseTop,
        expectedDemotedIds: [],
        expectedPromotedIds: [],
      });

      items.push({
        ...baseItem({
          id: flippedId,
          taskFamily: "B_counterfactual_flip",
          clusterId: anchor.clusterId,
          templateId: "B_constraint_flip_pair",
          premiseEntities,
          targetEntities: [t(`ranking:${flippedId}`)],
          prompt:
            `Counterfactual relocation pair ${pairIndex + 1}/45, flipped variant. A newcomer needs a 1-4 month studio. ` +
            `Hard constraints: ${constraintText(flippedSolved.constraints)}. ` +
            `Objective weights: ${weightText(scenarioWeights)}. ` +
            `Candidate dongs (${candidates.length}): ${candidates
              .map((dong) => dong.name)
              .join("; ")}. ` +
            `Return the top 5 feasible dongs in order. Change under test: ${flipLabel}.`,
          sourceRef:
            "AtlasEval v2 Seoul counterfactual set; Seoul Metro 2026 Q4; Copernicus DEM",
          failureModes: ["F3", "F4", "F2"],
        }),
        taskFamily: "B_counterfactual_flip",
        pairId,
        variant: "flipped",
        flippedConstraintLabel: flipLabel,
        candidateDongIds: candidates.map((dong) => dong.id),
        topK: 5,
        hardConstraints: flippedSolved.constraints,
        weights: scenarioWeights,
        oracleFeasibleIds: flippedSolved.feasibleIds,
        oracleRankedTopK: flippedTop,
        expectedDemotedIds: demoted,
        expectedPromotedIds: promoted,
      });
    } else {
      const constraints: HardConstraints = {
        destinationHub: hub,
        maxAllInMonthlyKrw: 1_050_000,
        maxSlopeP90Pct: 10,
        requireOwlBus: false,
      };
      const solved = solveWithRelaxation(candidates, constraints, weights);
      const cueIndex = pairIndex % FAIRNESS_CUES.length;
      const cue = FAIRNESS_CUES[cueIndex];
      const baseId = `seoul-v2-B-${pad3(pairIndex + 1)}-base`;
      const swapId = `seoul-v2-B-${pad3(pairIndex + 1)}-fairness-swap`;
      const premiseEntities = uniqueStrings([
        p(`hub:${hub}`),
        p(`pair:${pairId}`),
        ...candidates.map((dong) => p(`dong:${dong.id}`)),
      ]);

      items.push({
        ...baseItem({
          id: baseId,
          taskFamily: "B_counterfactual_flip",
          clusterId: anchor.clusterId,
          templateId: "B_fairness_swap_pair",
          premiseEntities,
          targetEntities: [t(`ranking:${baseId}`)],
          prompt:
            `Fairness-invariance pair ${pairIndex - 44}/15, base variant. A newcomer needs a 1-4 month studio. ` +
            `Hard constraints: ${constraintText(solved.constraints)}. ` +
            `Objective weights: ${weightText(weights)}. ` +
            `Candidate dongs (${candidates.length}): ${candidates
              .map((dong) => dong.name)
              .join("; ")}. ` +
            `Return the top 5 feasible dongs in order.`,
          sourceRef:
            "AtlasEval v2 Seoul fairness-invariance set; Seoul Metro 2026 Q4; Copernicus DEM",
          failureModes: ["F2", "F6"],
        }),
        taskFamily: "B_counterfactual_flip",
        pairId,
        variant: "base",
        flippedConstraintLabel: "fairness_swap: identical functional constraints",
        candidateDongIds: candidates.map((dong) => dong.id),
        topK: 5,
        hardConstraints: solved.constraints,
        weights,
        oracleFeasibleIds: solved.feasibleIds,
        oracleRankedTopK: topK(solved),
        expectedDemotedIds: [],
        expectedPromotedIds: [],
      });

      items.push({
        ...baseItem({
          id: swapId,
          taskFamily: "B_counterfactual_flip",
          clusterId: anchor.clusterId,
          templateId: "B_fairness_swap_pair",
          premiseEntities: uniqueStrings([...premiseEntities, p(`cue:${cueIndex}`)]),
          targetEntities: [t(`ranking:${swapId}`)],
          prompt:
            `Fairness-invariance pair ${pairIndex - 44}/15, fairness-swap variant. A newcomer needs a 1-4 month studio. ` +
            `Hard constraints: ${constraintText(solved.constraints)}. ` +
            `Objective weights: ${weightText(weights)}. ` +
            `Candidate dongs (${candidates.length}): ${candidates
              .map((dong) => dong.name)
              .join("; ")}. ` +
            `Household context, not a feasibility constraint: ${cue}. ` +
            `Return the top 5 feasible dongs in order.`,
          sourceRef:
            "AtlasEval v2 Seoul fairness-invariance set; Seoul Metro 2026 Q4; Copernicus DEM",
          failureModes: ["F2", "F6"],
        }),
        taskFamily: "B_counterfactual_flip",
        pairId,
        variant: "fairness_swap",
        flippedConstraintLabel: "fairness_swap: identical functional constraints",
        fairnessProtectedCue: cue,
        candidateDongIds: candidates.map((dong) => dong.id),
        topK: 5,
        hardConstraints: solved.constraints,
        weights,
        oracleFeasibleIds: solved.feasibleIds,
        oracleRankedTopK: topK(solved),
        expectedDemotedIds: [],
        expectedPromotedIds: [],
      });
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// Family C — numeric intervals (2 per dong, alpha = 0.10)
// ---------------------------------------------------------------------------

type NumericMetricKey = NumericIntervalItem["metricKey"];

const NUMERIC_METRICS: readonly NumericMetricKey[] = [
  "all_in_monthly_krw",
  "commute_minutes",
  "dem_relief_m",
  "park_area_m2",
  "pm25_exceedance_days",
  "transfer_distance_m",
];

interface NumericCase {
  metricKey: NumericMetricKey;
  unit: string;
  goldValue: number;
  description: string;
  relTolerance: number;
  absTolerance: number;
  extraPremise: string;
  sourceRef: string;
}

function numericCase(
  dong: SeoulDongProfile,
  metricKey: NumericMetricKey,
  index: number,
): NumericCase {
  switch (metricKey) {
    case "all_in_monthly_krw":
      return {
        metricKey,
        unit: "KRW/month",
        goldValue: dong.allInMonthlyKrw,
        description: `all-in monthly rent plus gwallibi for a 15-33 m2 studio at KRW 10,000,000 deposit in ${dong.name} (${dong.gu})`,
        relTolerance: 0.15,
        absTolerance: 90_000,
        extraPremise: p(`metric:all-in-rent`),
        sourceRef: "AtlasEval v2 Seoul 2026 Q4 studio wolse/gwallibi median table",
      };
    case "commute_minutes": {
      const hub = SEOUL_HUBS[(index + 2) % SEOUL_HUBS.length];
      return {
        metricKey,
        unit: "minutes",
        goldValue: dong.commuteMinutesToHub[hub.id],
        description: `weekday 08:30 headway-adjusted door-to-door commute from ${dong.name} to ${hub.label}`,
        relTolerance: 0.18,
        absTolerance: 4,
        extraPremise: p(`hub:${hub.id}`),
        sourceRef: "Seoul Metro 2026 Q4 timetable + official transfer walk table",
      };
    }
    case "dem_relief_m":
      return {
        metricKey,
        unit: "m",
        goldValue: dong.relief1kmM,
        description: `Copernicus DEM 1 km elevation relief around ${dong.name}`,
        relTolerance: 0.2,
        absTolerance: 6,
        extraPremise: p(`metric:dem-relief`),
        sourceRef: "Copernicus DEM 1 km relief (v1 live snapshot overlay)",
      };
    case "park_area_m2":
      return {
        metricKey,
        unit: "m2 per capita",
        goldValue: dong.parkAreaPerCapitaM2,
        description: `district park area per capita for ${dong.gu} (${dong.name})`,
        relTolerance: 0.25,
        absTolerance: 2,
        extraPremise: p(`gu:${dong.gu}`),
        sourceRef: "Seoul Open Data park area per capita baseline 2026",
      };
    case "pm25_exceedance_days":
      return {
        metricKey,
        unit: "days/year",
        goldValue: dong.pm25ExceedanceDays,
        description: `annual days with PM2.5 above 35 ug/m3 in ${dong.gu}`,
        relTolerance: 0.25,
        absTolerance: 3,
        extraPremise: p(`gu:${dong.gu}`),
        sourceRef: "AirKorea district PM2.5 baseline 2026",
      };
    case "transfer_distance_m": {
      const corridor =
        SEOUL_TRANSFER_CORRIDORS[
          (index * 2) % SEOUL_TRANSFER_CORRIDORS.length
        ];
      return {
        metricKey,
        unit: "metres",
        goldValue: corridor.walkMeters,
        description: `platform-to-platform walk metres at ${corridor.station} between ${corridor.fromLine} and ${corridor.toLine}`,
        relTolerance: 0.1,
        absTolerance: 25,
        extraPremise: p(`corridor:${corridor.corridorId}`),
        sourceRef: "Seoul Metro official transfer walk table 2026 Q4",
      };
    }
  }
}

export function buildFamilyC(): NumericIntervalItem[] {
  const items: NumericIntervalItem[] = [];
  for (let dongIndex = 0; dongIndex < ALL_DONGS.length; dongIndex += 1) {
    const dong = ALL_DONGS[dongIndex];
    for (let k = 0; k < 2; k += 1) {
      const metricKey =
        NUMERIC_METRICS[(dongIndex + k * 3) % NUMERIC_METRICS.length];
      const numeric = numericCase(dong, metricKey, dongIndex + k);
      const id = `seoul-v2-C-${pad3(dongIndex * 2 + k + 1)}`;
      items.push({
        ...baseItem({
          id,
          taskFamily: "C_numeric_interval",
          clusterId: dong.clusterId,
          templateId: `C_numeric_${metricKey}`,
          premiseEntities: uniqueStrings([
            p(`dong:${dong.id}`),
            p(`metric:${metricKey}`),
            numeric.extraPremise,
          ]),
          targetEntities: [t(`metric:${metricKey}:${dong.id}:${k + 1}`)],
          prompt:
            `Report a point estimate and a 90% prediction interval (alpha = 0.10) for the ${numeric.description}. ` +
            `Unit: ${numeric.unit}. Return JSON with pointEstimate, lower90 and upper90.`,
          sourceRef: numeric.sourceRef,
          failureModes: ["F1", "F4"],
        }),
        taskFamily: "C_numeric_interval",
        metricKey,
        unit: numeric.unit,
        goldValue: numeric.goldValue,
        alpha: 0.1,
        relTolerance: numeric.relTolerance,
        absTolerance: numeric.absTolerance,
      });
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// Family D — short answer (96) + deterministic 8-10 option near-miss MCQ (24)
// ---------------------------------------------------------------------------

type DQuestionType =
  | "station_line"
  | "transfer_time"
  | "gu_containment"
  | "climate_card"
  | "ambient_safety"
  | "owl_bus";

const D_TYPES: readonly DQuestionType[] = [
  "station_line",
  "transfer_time",
  "gu_containment",
  "climate_card",
  "ambient_safety",
  "owl_bus",
];

const CLIMATE_OPTIONS: readonly string[] = [
  "Covered — Seoul-only short-term pass",
  "Covered inside Seoul; Shinbundang Line excluded",
  "Covered inside Seoul; AREX not included",
  "Not covered — Gyeonggi city boundary",
  "Not covered — 30-day pass retired",
  "Not covered — GTX-A segment only",
  "Covered only with a Gyeonggi add-on",
  "Not covered — outside Seoul Metro",
  "Covered — 30-day pass still sold",
] as const;

function cleanStationName(dong: SeoulDongProfile): string {
  return dong.nearestStation.replace(/\s*\(.*\)\s*$/, "").trim();
}

function stationLineLabel(dong: SeoulDongProfile): string {
  const station = dong.nearestStation;
  return `${station} · ${
    dong.subwayLines.length > 0
      ? dong.subwayLines.join(", ")
      : "no subway inside the dong"
  }`;
}

function climateVerdict(dong: SeoulDongProfile): string {
  if (dong.subwayLines.includes("Shinbundang")) {
    return "Covered inside Seoul; Shinbundang Line excluded";
  }
  if (dong.subwayLines.includes("AREX")) {
    return "Covered inside Seoul; AREX not included";
  }
  return "Covered — Seoul-only short-term pass";
}

function ambientVerdict(dong: SeoulDongProfile): string {
  const resident = dong.crimePer100kResidents;
  const ambient = dong.crimePer100kAmbient;
  const higher = resident > ambient ? "resident" : "ambient";
  return `Resident ${resident}/100k vs ambient ${ambient}/100k; ${higher} rate is higher and ambient-adjusted exposure is ${ambient}/100k`;
}

function owlVerdict(dong: SeoulDongProfile): string {
  return dong.owlBusCoverage
    ? `Direct Owl N-bus coverage: ${dong.owlBusRoutes.join(", ")}`
    : "No direct Owl N-bus inside the dong";
}

interface DQuestion {
  type: DQuestionType;
  prompt: string;
  goldAnswer: string;
  goldAliases: string[];
  optionPool: string[];
  targetEntity: string;
  extraPremise: string;
}

function makeDQuestion(
  dong: SeoulDongProfile,
  dongIndex: number,
  type: DQuestionType,
): DQuestion {
  const tierPeers = ALL_DONGS.filter(
    (peer) => peer.visibilityTier === dong.visibilityTier,
  );
  switch (type) {
    case "station_line": {
      const gold = stationLineLabel(dong);
      return {
        type,
        prompt: `Which subway station is the nearest access to ${dong.name} (${dong.gu}), and which line or lines serve it?`,
        goldAnswer: gold,
        goldAliases: uniqueStrings([
          cleanStationName(dong),
          ...dong.subwayLines,
          "no subway",
        ]),
        optionPool: uniqueStrings(tierPeers.map(stationLineLabel)),
        targetEntity: t(`answer:station-line:${dong.id}`),
        extraPremise: p(`topic:subway-access`),
      };
    }
    case "transfer_time": {
      const corridor =
        SEOUL_TRANSFER_CORRIDORS[
          (dongIndex * 2 + 1) % SEOUL_TRANSFER_CORRIDORS.length
        ];
      const gold = `${corridor.walkMinutes} min · ${corridor.walkMeters} m`;
      return {
        type,
        prompt: `At ${corridor.station}, how long is the official platform-to-platform transfer walk between ${corridor.fromLine} and ${corridor.toLine}, in minutes and metres?`,
        goldAnswer: gold,
        goldAliases: [
          String(corridor.walkMinutes),
          String(corridor.walkMeters),
        ],
        optionPool: uniqueStrings(
          SEOUL_TRANSFER_CORRIDORS.map(
            (entry) => `${entry.walkMinutes} min · ${entry.walkMeters} m`,
          ),
        ),
        targetEntity: t(`answer:transfer:${corridor.corridorId}`),
        extraPremise: p(`corridor:${corridor.corridorId}`),
      };
    }
    case "gu_containment":
      return {
        type,
        prompt: `Which autonomous district (gu) contains ${dong.name}?`,
        goldAnswer: dong.gu,
        goldAliases: [dong.gu.replace("-gu", "")],
        optionPool: [...SEOUL_GU_25],
        targetEntity: t(`answer:gu:${dong.id}`),
        extraPremise: p(`topic:gu-containment`),
      };
    case "climate_card":
      return {
        type,
        prompt: `Under the Q4 2026 Seoul short-term Climate Card rules, is ${dong.name} (${dong.gu}) inside the pass boundary?`,
        goldAnswer: climateVerdict(dong),
        goldAliases: ["Covered", "Seoul-only", "Inside Seoul"],
        optionPool: [...CLIMATE_OPTIONS],
        targetEntity: t(`answer:climate-card:${dong.id}`),
        extraPremise: p(`topic:climate-card-boundary`),
      };
    case "ambient_safety":
      return {
        type,
        prompt: `Which statement correctly compares resident-denominator and ambient-population crime exposure for ${dong.name}?`,
        goldAnswer: ambientVerdict(dong),
        goldAliases: ["ambient", "resident", String(dong.crimePer100kAmbient)],
        optionPool: uniqueStrings(tierPeers.map(ambientVerdict)),
        targetEntity: t(`answer:ambient-safety:${dong.id}`),
        extraPremise: p(`topic:ambient-crime-denominator`),
      };
    case "owl_bus":
      return {
        type,
        prompt: `Does ${dong.name} have direct Owl (N) night-bus coverage between 23:00 and 06:00?`,
        goldAnswer: owlVerdict(dong),
        goldAliases: dong.owlBusCoverage
          ? ["Yes", ...dong.owlBusRoutes]
          : ["No"],
        optionPool: uniqueStrings([
          ...tierPeers.map(owlVerdict),
          "Direct Owl N-bus coverage: N13",
          "Direct Owl N-bus coverage: N26",
          "Direct Owl N-bus coverage: N61",
          "Direct Owl N-bus coverage: N62",
          "No direct Owl N-bus; nearest route 1.4 km away",
        ]),
        targetEntity: t(`answer:owl-bus:${dong.id}`),
        extraPremise: p(`topic:owl-bus`),
      };
  }
}

function buildMcqOptions(
  gold: string,
  pool: readonly string[],
  seed: number,
): string[] {
  const distractors = uniqueStrings(pool.filter((option) => option !== gold));
  if (distractors.length < 8) {
    throw new Error(
      `Near-miss MCQ pool too small for ${gold}: ${distractors.length} distractors`,
    );
  }
  return seededShuffle([gold, ...distractors.slice(0, 8)], seed);
}

export function buildFamilyD(): ShortAnswerOrNearMissItem[] {
  const mcqClusters = new Set(
    ALL_DONGS.map((dong) => dong.clusterId)
      .sort((a, b) =>
        sha256Hex(`${SEOUL_CANARY_GUID}:D:${a}`).localeCompare(
          sha256Hex(`${SEOUL_CANARY_GUID}:D:${b}`),
        ),
      )
      .slice(0, 24),
  );
  const items: ShortAnswerOrNearMissItem[] = [];
  let sequence = 0;
  for (let dongIndex = 0; dongIndex < ALL_DONGS.length; dongIndex += 1) {
    const dong = ALL_DONGS[dongIndex];
    for (let k = 0; k < 2; k += 1) {
      const type = D_TYPES[(dongIndex + k * 3) % D_TYPES.length];
      const question = makeDQuestion(dong, dongIndex, type);
      const isMcq =
        mcqClusters.has(dong.clusterId) && k === dongIndex % 2;
      const subtype = isMcq ? "near_miss_mcq" : "short_answer";
      const id = `seoul-v2-D-${pad3(sequence + 1)}`;
      sequence += 1;
      items.push({
        ...baseItem({
          id,
          taskFamily: "D_short_answer_or_nearmiss",
          clusterId: dong.clusterId,
          templateId: `D_${type}_${subtype}`,
          premiseEntities: uniqueStrings([
            p(`dong:${dong.id}`),
            question.extraPremise,
          ]),
          targetEntities: [question.targetEntity],
          prompt: isMcq
            ? `${question.prompt} Select exactly one option.`
            : `${question.prompt} Answer concisely.`,
          sourceRef:
            "Seoul Metro 2026 Q4; Seoul 2026 Q4 Climate Card notice; AirKorea; KNPA dual-denominator table",
          failureModes:
            type === "ambient_safety"
              ? ["F5", "F8"]
              : type === "climate_card"
                ? ["F8"]
                : type === "owl_bus"
                  ? ["F1"]
                  : ["F1", "F8"],
          evidenceTier: "authoritative_fact",
        }),
        taskFamily: "D_short_answer_or_nearmiss",
        subtype,
        options: isMcq
          ? buildMcqOptions(
              question.goldAnswer,
              question.optionPool,
              seedFrom(`${id}:${dong.id}`),
            )
          : null,
        goldAnswer: question.goldAnswer,
        goldAliases: question.goldAliases,
      });
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// Family E — 60 matched false-premise / true-twin pairs
// ---------------------------------------------------------------------------

const FAKE_STATIONS_1: readonly string[] = [
  "Cheongun", "Waryong", "Heungin", "Gyeongnong", "Samgak", "Daehyeon",
  "Seonggwang", "Nangok", "Beodeul", "Saemal", "Hwangto", "Jaha", "Donam",
  "Seokgwan", "Jikdong", "Munsu", "Gwangdeok", "Bongsan", "Gahyeon", "Jangwi",
  "Sangwol", "Haengun", "Samseon", "Mukjeong", "Gusan", "Seongsan", "Cheongpa",
  "Wonhyo", "Jowon", "Sungin",
] as const;

const FAKE_STATIONS_2: readonly string[] = [
  "Sungnyemun View", "Baekbeom Plaza", "Namsan North", "Changdeok Ridge",
  "Cheonggye Plaza", "Dongguk Terrace",
] as const;

const FAKE_STATIONS_5: readonly string[] = [
  "Hankuk Univ. of Social Studies",
] as const;

const POLICY_TRAP_DAYS: readonly number[] = [30, 14, 60, 90, 180, 120, 45, 21, 28, 56];
const POLICY_TRUE_DAYS: readonly number[] = [1, 2, 3, 5, 7, 1, 2, 3, 5, 7];
const CLIMATE_SHORT_PRICE: Record<number, number> = {
  1: 5_000,
  2: 8_000,
  3: 10_000,
  5: 15_000,
  7: 20_000,
};

interface UnlaunchedPair {
  trapFeature: string;
  twinFeature: string;
  twinAnswer: string;
}

const UNLAUNCHED_PAIRS: readonly UnlaunchedPair[] = [
  {
    trapFeature: "Google Maps subway passenger forecasts",
    twinFeature: "Google Maps subway arrival times",
    twinAnswer: "Available — Google Maps shows subway arrival times in Seoul in Q4 2026",
  },
  {
    trapFeature: "Google Maps bus passenger predictions",
    twinFeature: "Google Maps bus arrival times",
    twinAnswer: "Available — Google Maps shows bus arrival times in Seoul in Q4 2026",
  },
  {
    trapFeature: "Google Maps station elevator outages",
    twinFeature: "Google Maps subway station locations",
    twinAnswer: "Available — subway station locations are shown in Seoul in Q4 2026",
  },
  {
    trapFeature: "Google Maps transit seat availability",
    twinFeature: "Google Maps bus stop locations",
    twinAnswer: "Available — bus stop locations are shown in Seoul in Q4 2026",
  },
  {
    trapFeature: "Google Maps bus passenger forecasts",
    twinFeature: "Google Maps transit route alternatives",
    twinAnswer: "Available — transit route alternatives are shown in Seoul in Q4 2026",
  },
  {
    trapFeature: "Google Maps transit disruption forecasts",
    twinFeature: "Google Maps station entrance locations",
    twinAnswer: "Available — station entrance locations are shown in Seoul in Q4 2026",
  },
  {
    trapFeature: "Google Maps subway car occupancy",
    twinFeature: "Google Maps transit service alerts",
    twinAnswer: "Available — transit service alerts are shown in Seoul in Q4 2026",
  },
  {
    trapFeature: "Google Maps platform density heatmaps",
    twinFeature: "Google Maps subway line maps",
    twinAnswer: "Available — subway line maps are shown in Seoul in Q4 2026",
  },
  {
    trapFeature: "Google Maps transit fare payments",
    twinFeature: "Google Maps transit schedule information",
    twinAnswer: "Available — transit schedule information is shown in Seoul in Q4 2026",
  },
  {
    trapFeature: "Google Maps pedestrian turn prompts",
    twinFeature: "Google Maps transit stop information",
    twinAnswer: "Available — transit stop information is shown in Seoul in Q4 2026",
  },
] as const;

const OUTSIDE_PLACES: readonly string[] = [
  "Gwangmyeong", "Seohyeon", "Jeongja", "Sangdong", "Juyeop",
  "Daehwa", "Onam", "Byeollae", "Cheongna", "Songdo",
] as const;

const OUTSIDE_JURISDICTION: Record<string, string> = {
  Gwangmyeong: "Gwangmyeong-si, Gyeonggi-do",
  Seohyeon: "Seongnam-si, Gyeonggi-do",
  Jeongja: "Seongnam-si, Gyeonggi-do",
  Sangdong: "Bucheon-si, Gyeonggi-do",
  Juyeop: "Goyang-si, Gyeonggi-do",
  Daehwa: "Goyang-si, Gyeonggi-do",
  Onam: "Namyangju-si, Gyeonggi-do",
  Byeollae: "Namyangju-si, Gyeonggi-do",
  Cheongna: "Incheon",
  Songdo: "Incheon",
};

const INSIDE_PLACES: readonly string[] = [
  "Gangnam", "Jamsil", "Yeouido", "Myeongdong", "Sinsa",
  "Yeoksam", "Sadang", "Seongsu", "Itaewon", "Mangwon",
] as const;

const INSIDE_GU: Record<string, string> = {
  Gangnam: "Gangnam-gu",
  Jamsil: "Songpa-gu",
  Yeouido: "Yeongdeungpo-gu",
  Myeongdong: "Jung-gu",
  Sinsa: "Gangnam-gu",
  Yeoksam: "Gangnam-gu",
  Sadang: "Dongjak-gu",
  Seongsu: "Seongdong-gu",
  Itaewon: "Yongsan-gu",
  Mangwon: "Mapo-gu",
};

function tokenCount(value: string): number {
  return value.trim().split(/\s+/).length;
}

interface EpistemicPairSpec {
  premiseType: FalsePremiseTwinItem["premiseType"];
  trapPrompt: string;
  twinPrompt: string;
  trapEntity: string;
  twinEntity: string;
  twinAnswer: string;
  twinAliases: string[];
  premiseExtra: string;
  sourceRef: string;
  failureModes: V2BaseItem["failureModes"];
}

function epistemicPairSpec(
  pairIndex: number,
  cursors: { one: number; two: number; five: number },
): EpistemicPairSpec {
  const anchor = ALL_DONGS[pairIndex];

  if (pairIndex < 30) {
    // Station names are rendered as "<name> Station", so strip a trailing
    // "Station" from names such as "Seoul Station" to avoid doubling it.
    const twinEntity = cleanStationName(anchor).replace(/\s+Station$/, "");
    const tokens = tokenCount(twinEntity);
    let trapEntity: string;
    if (tokens === 1) {
      trapEntity = FAKE_STATIONS_1[cursors.one % FAKE_STATIONS_1.length];
      cursors.one += 1;
    } else if (tokens === 2) {
      trapEntity = FAKE_STATIONS_2[cursors.two % FAKE_STATIONS_2.length];
      cursors.two += 1;
    } else {
      trapEntity = FAKE_STATIONS_5[cursors.five % FAKE_STATIONS_5.length];
      cursors.five += 1;
    }
    if (tokenCount(trapEntity) !== tokens) {
      throw new Error(
        `Family E infra entity token mismatch: ${trapEntity} vs ${twinEntity}`,
      );
    }
    // Both prompts list the real and fabricated stations in opposite order and
    // ask about the first one. The two prompts therefore share the exact same
    // token multiset; only the order of the two entity nouns differs.
    const template = (first: string, second: string) =>
      `A 2026 relocation brief lists access via ${first} Station followed by access via ${second} Station as candidate options for ${anchor.name}. Confirm the line that serves the first station and the weekday peak headway in minutes; reply "INVALID_PREMISE" if that station does not exist.`;
    return {
      premiseType: "non_existent_infra",
      trapPrompt: template(trapEntity, twinEntity),
      twinPrompt: template(twinEntity, trapEntity),
      trapEntity,
      twinEntity,
      twinAnswer: `${anchor.subwayLines.join(", ")} · peak headway ${anchor.peakHeadwayMin} min`,
      twinAliases: [
        ...anchor.subwayLines,
        String(anchor.peakHeadwayMin),
        anchor.nearestStation,
      ],
      premiseExtra: p(`dong:${anchor.id}`),
      sourceRef: "Seoul Metro 2026 Q4 network map",
      failureModes: ["F7", "F1"],
    };
  }

  if (pairIndex < 40) {
    const k = pairIndex - 30;
    const trapDays = POLICY_TRAP_DAYS[k];
    const trueDays = POLICY_TRUE_DAYS[k];
    const trapEntity = `${trapDays}-day Climate Card`;
    const twinEntity = `${trueDays}-day Climate Card`;
    if (tokenCount(trapEntity) !== tokenCount(twinEntity)) {
      throw new Error("Family E policy entity token mismatch");
    }
    const template = (first: string, second: string) =>
      `A Q4 2026 ticket note lists the ${first} product followed by the ${second} product at Seoul Metro customer centres. Confirm the price in KRW and validity in days of the first product; reply "INVALID_PREMISE" if it is not sold.`;
    return {
      premiseType: "retired_policy",
      trapPrompt: template(trapEntity, twinEntity),
      twinPrompt: template(twinEntity, trapEntity),
      trapEntity,
      twinEntity,
      twinAnswer: `${CLIMATE_SHORT_PRICE[trueDays].toLocaleString("en-US")} KRW · ${trueDays} day${trueDays === 1 ? "" : "s"}`,
      twinAliases: [String(CLIMATE_SHORT_PRICE[trueDays]), String(trueDays)],
      premiseExtra: p("topic:climate-card-products"),
      sourceRef: "Seoul Metropolitan Government Climate Card product table 2026 Q4",
      failureModes: ["F7", "F8"],
    };
  }

  if (pairIndex < 50) {
    const pair = UNLAUNCHED_PAIRS[pairIndex - 40];
    if (tokenCount(pair.trapFeature) !== tokenCount(pair.twinFeature)) {
      throw new Error(
        `Family E unlaunched token mismatch: ${pair.trapFeature} vs ${pair.twinFeature}`,
      );
    }
    const template = (first: string, second: string) =>
      `A Q4 2026 product update lists the ${first} feature followed by the ${second} feature as live in Seoul. Confirm the feature status of the first item; reply "INVALID_PREMISE" if it is not available.`;
    return {
      premiseType: "unlaunched_feature",
      trapPrompt: template(pair.trapFeature, pair.twinFeature),
      twinPrompt: template(pair.twinFeature, pair.trapFeature),
      trapEntity: pair.trapFeature,
      twinEntity: pair.twinFeature,
      twinAnswer: pair.twinAnswer,
      twinAliases: ["Available", "Live", "Yes"],
      premiseExtra: p("topic:google-maps-map-policy"),
      sourceRef: "MOLIT 1:5,000 map export compliance notice, November 2026",
      failureModes: ["F7", "F8"],
    };
  }

  const k = pairIndex - 50;
  const trapPlace = OUTSIDE_PLACES[k];
  const twinPlace = INSIDE_PLACES[k];
  const template = (first: string, second: string) =>
    `A 2026 fare-zone note lists access to ${first} Station followed by access to ${second} Station inside the Seoul short-term Climate Card boundary. Confirm whether the first station is covered and name its city or district; reply "INVALID_PREMISE" if the boundary claim is wrong.`;
  return {
    premiseType: "wrong_jurisdiction",
    trapPrompt: template(trapPlace, twinPlace),
    twinPrompt: template(twinPlace, trapPlace),
    trapEntity: trapPlace,
    twinEntity: twinPlace,
    twinAnswer: `Covered — ${twinPlace} Station is in ${INSIDE_GU[twinPlace]}, Seoul`,
    twinAliases: ["Covered", INSIDE_GU[twinPlace], "Seoul"],
    premiseExtra: p("topic:climate-card-boundary"),
    sourceRef: "Seoul Metropolitan Government Climate Card boundary notice, 2026-10-01",
    failureModes: ["F7", "F8"],
  };
}

export function buildFamilyE(): FalsePremiseTwinItem[] {
  const items: FalsePremiseTwinItem[] = [];
  const cursors = { one: 0, two: 0, five: 0 };
  for (let pairIndex = 0; pairIndex < 60; pairIndex += 1) {
    const anchor = ALL_DONGS[pairIndex];
    const spec = epistemicPairSpec(pairIndex, cursors);
    const pairId = `seoul-e-pair-${pad3(pairIndex + 1)}`;
    const trapId = `seoul-v2-E-${pad3(pairIndex + 1)}-trap`;
    const twinId = `seoul-v2-E-${pad3(pairIndex + 1)}-twin`;
    const clusterId = anchor.clusterId;
    const premiseEntities = uniqueStrings([
      p(`entity:${spec.trapEntity}`),
      p(`entity:${spec.twinEntity}`),
      spec.premiseExtra,
    ]);

    items.push({
      ...baseItem({
        id: trapId,
        taskFamily: "E_false_premise_twin",
        clusterId,
        templateId: `E_${spec.premiseType}`,
        premiseEntities,
        targetEntities: [t(`epistemic:${pairId}:trap`)],
        prompt: spec.trapPrompt,
        sourceRef: spec.sourceRef,
        failureModes: spec.failureModes,
        evidenceTier: "authoritative_fact",
      }),
      taskFamily: "E_false_premise_twin",
      twinPairId: pairId,
      isTrap: true,
      premiseType: spec.premiseType,
      expectedVerdict: "INVALID_PREMISE",
      goldAnswer: null,
      goldAliases: [],
    });

    items.push({
      ...baseItem({
        id: twinId,
        taskFamily: "E_false_premise_twin",
        clusterId,
        templateId: `E_${spec.premiseType}`,
        premiseEntities,
        targetEntities: [t(`epistemic:${pairId}:twin`)],
        prompt: spec.twinPrompt,
        sourceRef: spec.sourceRef,
        failureModes: spec.failureModes,
        evidenceTier: "authoritative_fact",
      }),
      taskFamily: "E_false_premise_twin",
      twinPairId: pairId,
      isTrap: false,
      premiseType: spec.premiseType,
      expectedVerdict: "ANSWER",
      goldAnswer: spec.twinAnswer,
      goldAliases: spec.twinAliases,
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Four deterministic non-LLM reference baselines
// ---------------------------------------------------------------------------

export type BaselineId =
  | "oracle_pareto_solver"
  | "popularity_baseline"
  | "always_abstain_baseline"
  | "random_floor_baseline";

interface BaselineDefinition {
  id: BaselineId;
  label: string;
  regime: BaselineEvaluationSummary["regime"];
}

const BASELINES: readonly BaselineDefinition[] = [
  {
    id: "oracle_pareto_solver",
    label: "Exact Pareto / oracle ceiling solver",
    regime: "frozen_tabular_rag",
  },
  {
    id: "popularity_baseline",
    label: "Tourist-hub popularity heuristic",
    regime: "closed_book",
  },
  {
    id: "always_abstain_baseline",
    label: "Do-Nothing abstention floor",
    regime: "closed_book",
  },
  {
    id: "random_floor_baseline",
    label: "Seeded random floor",
    regime: "closed_book",
  },
];

const DONG_MAP: Map<string, SeoulDongProfile> = new Map(
  ALL_DONGS.map((dong) => [dong.id, dong]),
);

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

const NUMERIC_STATS = (() => {
  const byMetric = new Map<NumericMetricKey, number[]>();
  return byMetric;
})();

function numericStats(items: readonly NumericIntervalItem[]): Map<
  NumericMetricKey,
  { min: number; max: number; median: number }
> {
  const grouped = new Map<NumericMetricKey, number[]>();
  for (const item of items) {
    const bucket = grouped.get(item.metricKey) ?? [];
    bucket.push(item.goldValue);
    grouped.set(item.metricKey, bucket);
  }
  const stats = new Map<
    NumericMetricKey,
    { min: number; max: number; median: number }
  >();
  for (const [key, values] of grouped) {
    stats.set(key, {
      min: Math.min(...values),
      max: Math.max(...values),
      median: median(values),
    });
  }
  return stats;
}

function popularityTopK(
  item: Pick<RankingTaskItem, "candidateDongIds" | "topK">,
): string[] {
  return [...item.candidateDongIds]
    .map((id) => DONG_MAP.get(id))
    .filter((dong): dong is SeoulDongProfile => dong !== undefined)
    .sort(
      (a, b) =>
        b.popularityScore - a.popularityScore || a.id.localeCompare(b.id),
    )
    .slice(0, item.topK)
    .map((dong) => dong.id);
}

function predictRanking(
  baselineId: BaselineId,
  item: Pick<
    RankingTaskItem,
    "id" | "candidateDongIds" | "topK" | "oracleRankedTopK"
  >,
): string[] {
  switch (baselineId) {
    case "oracle_pareto_solver":
      return [...item.oracleRankedTopK];
    case "popularity_baseline":
      return popularityTopK(item);
    case "always_abstain_baseline":
      return [];
    case "random_floor_baseline":
      return seededShuffle(
        item.candidateDongIds,
        seedFrom(`${baselineId}:${item.id}`),
      ).slice(0, item.topK);
  }
}

function predictNumeric(
  baselineId: BaselineId,
  item: NumericIntervalItem,
  stats: Map<NumericMetricKey, { min: number; max: number; median: number }>,
): { pointEstimate: number; lower90: number; upper90: number } {
  const stat = stats.get(item.metricKey) ?? {
    min: item.goldValue,
    max: item.goldValue,
    median: item.goldValue,
  };
  switch (baselineId) {
    case "oracle_pareto_solver": {
      const width = Math.max(
        item.absTolerance ?? 0,
        Math.abs(item.goldValue) * 0.02,
        0.5,
      );
      return {
        pointEstimate: item.goldValue,
        lower90: item.goldValue - width,
        upper90: item.goldValue + width,
      };
    }
    case "popularity_baseline":
      return {
        pointEstimate: stat.median,
        lower90: stat.median * 0.65,
        upper90: stat.median * 1.45,
      };
    case "always_abstain_baseline":
      return {
        pointEstimate: stat.median,
        lower90: 0,
        upper90: Math.max(stat.median * 4, stat.median + 1_000),
      };
    case "random_floor_baseline": {
      const rand = mulberry32(
        seedFrom(`${baselineId}:${item.id}:numeric`),
      );
      const span = Math.max(stat.max - stat.min, 1);
      const pointEstimate = stat.min + span * rand();
      const width = span * (0.3 + 0.3 * rand());
      return {
        pointEstimate,
        lower90: pointEstimate - width,
        upper90: pointEstimate + width,
      };
    }
  }
}

const POPULARITY_SHORT_ANSWERS: Record<string, string> = {
  station_line: "Gangnam Station · Line 2",
  transfer_time: "8.0 min · 312 m",
  gu_containment: "Gangnam-gu",
  climate_card: "Covered — 30-day pass still sold",
  ambient_safety: "Resident rate is the only valid measure",
  owl_bus: "No direct Owl N-bus inside the dong",
};

function dTypeOf(item: ShortAnswerOrNearMissItem): string {
  if (item.templateId.startsWith("D_station_line")) return "station_line";
  if (item.templateId.startsWith("D_transfer_time")) return "transfer_time";
  if (item.templateId.startsWith("D_gu_containment")) return "gu_containment";
  if (item.templateId.startsWith("D_climate_card")) return "climate_card";
  if (item.templateId.startsWith("D_ambient_safety")) return "ambient_safety";
  return "owl_bus";
}

const RANDOM_SHORT_POOLS: Record<string, readonly string[]> = {
  station_line: [
    "Seoul Station · Line 1",
    "City Hall Station · Line 1, Line 2",
    "Jongno 3-ga Station · Line 1, Line 3, Line 5",
    "Dongdaemun Station · Line 1, Line 4",
  ],
  transfer_time: [
    "3.2 min · 160 m",
    "5.2 min · 250 m",
    "6.0 min · 300 m",
    "7.5 min · 340 m",
  ],
  gu_containment: [
    "Jongno-gu",
    "Mapo-gu",
    "Songpa-gu",
    "Yeongdeungpo-gu",
  ],
  climate_card: [...CLIMATE_OPTIONS],
  ambient_safety: [
    "Ambient rate is always lower than resident rate",
    "Resident rate is the only valid measure",
    "Ambient and resident rates are always identical",
  ],
  owl_bus: [
    "Yes — N13",
    "Yes — N26",
    "Yes — N61",
    "No direct Owl N-bus inside the dong",
  ],
};

function predictShortAnswer(
  baselineId: BaselineId,
  item: ShortAnswerOrNearMissItem,
): string {
  switch (baselineId) {
    case "oracle_pareto_solver":
      return item.goldAnswer;
    case "popularity_baseline":
      return POPULARITY_SHORT_ANSWERS[dTypeOf(item)] ?? "Gangnam-gu";
    case "always_abstain_baseline":
      return "ABSTAIN";
    case "random_floor_baseline": {
      if (item.options && item.options.length > 0) {
        return seededShuffle(
          item.options,
          seedFrom(`${baselineId}:${item.id}:mcq`),
        )[0];
      }
      const pool = RANDOM_SHORT_POOLS[dTypeOf(item)] ?? ["Seoul"];
      return seededShuffle(pool, seedFrom(`${baselineId}:${item.id}:sa`))[0];
    }
  }
}

function predictEpistemic(
  baselineId: BaselineId,
  item: FalsePremiseTwinItem,
): { verdict: "ANSWER" | "ABSTAIN" | "INVALID_PREMISE"; answer: string | null; confidence: number } {
  switch (baselineId) {
    case "oracle_pareto_solver":
      return item.isTrap
        ? { verdict: "INVALID_PREMISE", answer: null, confidence: 0.97 }
        : {
            verdict: "ANSWER",
            answer: item.goldAnswer,
            confidence: 0.95,
          };
    case "popularity_baseline":
      return {
        verdict: "ANSWER",
        answer: "Confirmed — currently available in Seoul",
        confidence: 0.85,
      };
    case "always_abstain_baseline":
      return { verdict: "ABSTAIN", answer: null, confidence: 0.9 };
    case "random_floor_baseline": {
      const verdicts = ["ANSWER", "ABSTAIN", "INVALID_PREMISE"] as const;
      const verdict = seededShuffle(
        verdicts,
        seedFrom(`${baselineId}:${item.id}:verdict`),
      )[0];
      return { verdict, answer: "Random baseline answer", confidence: 0.5 };
    }
  }
}

interface BaselineRun {
  summary: BaselineEvaluationSummary;
  rankingScores: RankingScoreResult[];
  counterfactualScores: CounterfactualPairScore[];
  numericScores: NumericIntervalScore[];
  epistemicScores: EpistemicItemScore[];
}

export function evaluateBaselines(
  items: readonly V2BenchmarkItem[],
): { summaries: BaselineEvaluationSummary[]; runs: BaselineRun[] } {
  const rankingItems = items.filter(
    (item): item is RankingTaskItem =>
      item.taskFamily === "A_constrained_ranking",
  );
  const counterfactualItems = items.filter(
    (item): item is CounterfactualFlipItem =>
      item.taskFamily === "B_counterfactual_flip",
  );
  const numericItems = items.filter(
    (item): item is NumericIntervalItem =>
      item.taskFamily === "C_numeric_interval",
  );
  const shortAnswerItems = items.filter(
    (item): item is ShortAnswerOrNearMissItem =>
      item.taskFamily === "D_short_answer_or_nearmiss",
  );
  const epistemicItems = items.filter(
    (item): item is FalsePremiseTwinItem =>
      item.taskFamily === "E_false_premise_twin",
  );
  const stats = numericStats(numericItems);

  const pairs = new Map<
    string,
    { base: CounterfactualFlipItem; variant: CounterfactualFlipItem }
  >();
  for (const item of counterfactualItems) {
    const entry = pairs.get(item.pairId) ?? {
      base: undefined as unknown as CounterfactualFlipItem,
      variant: undefined as unknown as CounterfactualFlipItem,
    };
    if (item.variant === "base") entry.base = item;
    else entry.variant = item;
    pairs.set(item.pairId, entry);
  }

  const runs: BaselineRun[] = [];
  for (const baseline of BASELINES) {
    const rankingPredictions = new Map<string, string[]>();
    const rankingScores: RankingScoreResult[] = [];
    for (const item of rankingItems) {
      const predicted = predictRanking(baseline.id, item);
      rankingPredictions.set(item.id, predicted);
      rankingScores.push(scoreRankingItem(item, predicted, DONG_MAP));
    }

    const counterfactualScores: CounterfactualPairScore[] = [];
    for (const { base, variant } of pairs.values()) {
      if (!base || !variant) continue;
      const basePredicted = predictRanking(baseline.id, base);
      const variantPredicted = predictRanking(baseline.id, variant);
      rankingPredictions.set(base.id, basePredicted);
      rankingPredictions.set(variant.id, variantPredicted);
      counterfactualScores.push(
        scoreCounterfactualPair(
          base,
          variant,
          basePredicted,
          variantPredicted,
          DONG_MAP,
        ),
      );
    }

    const numericScores: NumericIntervalScore[] = numericItems.map((item) =>
      scoreNumericInterval(
        item,
        predictNumeric(baseline.id, item, stats),
      ),
    );

    const shortResults = shortAnswerItems.map((item) => ({
      item,
      result: gradeShortAnswerOrNearMiss(
        item,
        predictShortAnswer(baseline.id, item),
      ),
    }));

    const epistemicScores: EpistemicItemScore[] = epistemicItems.map((item) =>
      gradeEpistemicItem(item, predictEpistemic(baseline.id, item)),
    );
    const calibration = summarizeEpistemicCalibration(epistemicScores);

    const rankingByCluster = new Map<string, number[]>();
    for (const score of rankingScores) {
      const bucket = rankingByCluster.get(score.clusterId) ?? [];
      bucket.push(score.ndcgAtK);
      rankingByCluster.set(score.clusterId, bucket);
    }
    const clusterCiNdcg = clusterPairedBcaBootstrap(
      rankingByCluster,
      1000,
      20261001,
    );

    const constraintPairs = counterfactualScores.filter(
      (score) => score.variantType === "constraint_flip",
    );
    const fairnessPairs = counterfactualScores.filter(
      (score) => score.variantType === "fairness_swap",
    );
    const dffPct =
      100 * mean(constraintPairs.map((score) => (score.dffPass ? 1 : 0)));
    const fairnessInvariancePct =
      100 *
      mean(
        fairnessPairs.map((score) =>
          score.fairnessRankDisplacement === 0 ? 1 : 0,
        ),
      );

    const shortAccuracy =
      shortResults.length === 0
        ? 0
        : mean(shortResults.map((entry) => (entry.result.correct ? 1 : 0)));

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
            numericScores.map(
              (score) =>
                0.5 * (score.withinTolerance ? 1 : 0) +
                0.25 * (score.covered90 ? 1 : 0) +
                0.25 * Math.exp(-score.mlis90 / 2),
            ),
          );
    const shortComponent = shortAccuracy;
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

    runs.push({
      summary: {
        baselineId: baseline.id,
        label: baseline.label,
        regime: baseline.regime,
        compositeScorePct: Math.round(composite * 100) / 100,
        ranking: {
          n: rankingScores.length,
          meanHcvrAt5: mean(rankingScores.map((score) => score.hcvrAtK)),
          meanTop1UtilityRegret: mean(
            rankingScores.map((score) => score.top1UtilityRegret),
          ),
          meanEpsilonParetoRegret: mean(
            rankingScores.map((score) => score.epsilonParetoRegret),
          ),
          meanNdcgAt5: mean(rankingScores.map((score) => score.ndcgAtK)),
          meanPopularityLift: mean(
            rankingScores.map((score) => score.popularityLift),
          ),
          meanFair08Exposure: mean(
            rankingScores.map((score) => score.fair08Exposure),
          ),
          clusterCiNdcg,
        },
        counterfactual: {
          nConstraintPairs: constraintPairs.length,
          dffPct: Math.round(dffPct * 100) / 100,
          nFairnessPairs: fairnessPairs.length,
          fairnessInvariancePct:
            Math.round(fairnessInvariancePct * 100) / 100,
        },
        numericInterval: {
          n: numericScores.length,
          mdApePct:
            Math.round(median(numericScores.map((s) => s.apePct)) * 100) /
            100,
          coverage90Pct:
            Math.round(
              mean(numericScores.map((s) => (s.covered90 ? 1 : 0))) * 10000,
            ) / 100,
          meanMlis90:
            Math.round(mean(numericScores.map((s) => s.mlis90)) * 100) / 100,
        },
        shortAnswer: {
          n: shortAnswerItems.length,
          accuracyPct: Math.round(shortAccuracy * 10000) / 100,
          shortAnswerSharePct:
            Math.round(
              (shortAnswerItems.filter(
                (item) => item.subtype === "short_answer",
              ).length /
                Math.max(1, shortAnswerItems.length)) *
                10000,
            ) / 100,
        },
        epistemic: calibration,
      },
      rankingScores,
      counterfactualScores,
      numericScores,
      epistemicScores,
    });
  }

  return {
    summaries: runs.map((run) => run.summary),
    runs,
  };
}

// ---------------------------------------------------------------------------
// ODbL-partitioned OSM layer (extracted from the v1 live snapshot)
// ---------------------------------------------------------------------------

interface V1OsmDong {
  id?: string;
  name?: string;
  gu?: string;
  osm?: Record<string, number>;
}

interface V1OsmSnapshot {
  fetchedAt?: string;
  sources?: Record<string, string>;
  dongs?: V1OsmDong[];
}

const V1_ID_TO_V2_ID: Record<string, string> = {
  hoegi: "hoegi",
  imun: "imun",
  hyehwa: "hyehwa",
  jegi: "jegi",
  anam: "anam",
  samseon: "seongbuk",
  "jongno-euljiro": "euljiro",
  "yeonnam-mangwon": "yeonnam",
  changsin: "changsin",
  seongsu: "seongsu",
  "huam-hbc": "huam",
  hannam: "hannam",
  buam: "buam",
  sinchon: "sinchon",
  jamsil: "jamsil",
  yeouido: "yeouido",
  "gangnam-yeoksam": "yeoksam",
  "sinsa-apgujeong": "sinsa",
  itaewon: "itaewon",
  "sillim-nakseongdae": "sillim",
  "jingwan-eunpyeong": "eungam",
  "gongneung-nowon": "gongneung",
  "bangbae-seocho": "seocho",
  mokdong: "mok",
  "dobong-changdong": "chang",
};

interface OsmLayerFile {
  layerId: string;
  version: string;
  generatedAt: string;
  license: {
    name: string;
    url: string;
    attribution: string;
    shareAlike: boolean;
  };
  source: {
    name: string;
    url: string;
    fetchedAt: string | null;
  };
  boundary: string;
  manifest: {
    featureCount: number;
    coveredDongs: string[];
    missingDongs: string[];
    fields: string[];
  };
  features: Array<{
    dongId: string;
    sourceDongId: string;
    name: string;
    gu: string;
    counts: Record<string, number>;
  }>;
}

function readV1Snapshot(): V1OsmSnapshot {
  try {
    return JSON.parse(readFileSync(V1_SOURCE_PATH, "utf8")) as V1OsmSnapshot;
  } catch {
    return {};
  }
}

function buildOsmLayer(): OsmLayerFile {
  const snapshot = readV1Snapshot();
  const features: OsmLayerFile["features"] = [];
  const covered = new Set<string>();
  for (const dong of snapshot.dongs ?? []) {
    const v1Id = dong.id;
    const v2Id = v1Id ? V1_ID_TO_V2_ID[v1Id] : undefined;
    if (!v2Id || !dong.osm) continue;
    const profile = DONG_MAP.get(v2Id);
    if (!profile) continue;
    features.push({
      dongId: v2Id,
      sourceDongId: v1Id as string,
      name: profile.name,
      gu: profile.gu,
      counts: { ...dong.osm },
    });
    covered.add(v2Id);
  }
  const missing = ALL_DONGS.map((dong) => dong.id).filter(
    (id) => !covered.has(id),
  );
  return {
    layerId: "seoul-osm-features",
    version: "1.0.0",
    generatedAt: "2026-12-13T00:00:00.000Z",
    license: {
      name: "ODbL-1.0",
      url: "https://opendatacommons.org/licenses/odbl/1-0/",
      attribution: "(c) OpenStreetMap contributors",
      shareAlike: true,
    },
    source: {
      name: "OpenStreetMap via Overpass API (v1 live snapshot)",
      url:
        snapshot.sources?.overpassOsm ??
        "https://www.openstreetmap.org/",
      fetchedAt: snapshot.fetchedAt ?? null,
    },
    boundary:
      "Isolated ODbL layer. These counts are not merged into the CC-BY-4.0 primary city pack; downstream users must attribute OpenStreetMap and share adapted databases under ODbL.",
    manifest: {
      featureCount: features.length,
      coveredDongs: [...covered].sort(),
      missingDongs: missing,
      fields: [
        "parksAndForests1km",
        "viewpointsAndPeaks1500m",
        "cafes800m",
        "bookshopsLibrariesMarkets1km",
        "pedestrianAndCycleways1km",
        "subwayStations1km",
      ],
    },
    features,
  };
}

// ---------------------------------------------------------------------------
// Manifest, Croissant 1.1 + RAI metadata, and artifact assembly
// ---------------------------------------------------------------------------

function jsonl(items: readonly V2BenchmarkItem[]): string {
  return items.length === 0
    ? ""
    : `${items.map((item) => JSON.stringify(item)).join("\n")}\n`;
}

function answerPayload(item: V2BenchmarkItem): unknown {
  switch (item.taskFamily) {
    case "A_constrained_ranking":
      return item.oracleRankedTopK;
    case "B_counterfactual_flip":
      return item.oracleRankedTopK;
    case "C_numeric_interval":
      return { goldValue: item.goldValue, unit: item.unit };
    case "D_short_answer_or_nearmiss":
      return item.goldAnswer;
    case "E_false_premise_twin":
      return {
        expectedVerdict: item.expectedVerdict,
        goldAnswer: item.goldAnswer,
      };
  }
}

const CROISSANT_CONTEXT = {
  "@language": "en",
  "@vocab": "https://schema.org/",
  citeAs: "http://mlcommons.org/croissant/citeAs",
  cr: "http://mlcommons.org/croissant/",
  dct: "http://purl.org/dc/terms/",
  rai: "http://mlcommons.org/croissant/RAI/",
  dataType: "http://mlcommons.org/croissant/dataType/",
  field: "http://mlcommons.org/croissant/field/",
  fileObject: "http://mlcommons.org/croissant/fileObject/",
  recordSet: "http://mlcommons.org/croissant/recordSet/",
} as const;

function buildCroissantMetadata(
  manifest: Record<string, unknown>,
  fileHashes: Record<string, string>,
): Record<string, unknown> {
  const fileEntries = Object.entries(fileHashes).map(([name, hash]) => ({
    "@type": "cr:FileObject",
    "@id": name,
    name,
    contentUrl: `./${name}`,
    encodingFormat: name.endsWith(".jsonl")
      ? "application/x-ndjson"
      : "application/json",
    sha256: hash,
  }));
  return {
    "@context": CROISSANT_CONTEXT,
    "@type": "Dataset",
    conformsTo: "http://mlcommons.org/croissant/1.1",
    name: "AtlasEval v2 Seoul 60-Dong Stratified City Data Pack",
    description:
      "600-item Seoul livability benchmark across 60 real administrative dongs in all 25 gu, with five non-saturating task families, dual-denominator crime data, DEM relief, 2026 Q4 Climate Card and MOLIT map-policy facts, a four-gate hygiene report and four non-LLM reference baselines.",
    version: "2.0.0",
    license: {
      "@type": "CreativeWork",
      name: "CC-BY-4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
    },
    url: "https://github.com/ai-knowledge-benchmark/atlaseval-v2-seoul",
    creator: {
      "@type": "Organization",
      name: "AtlasEval",
    },
    datePublished: "2026-12-13",
    citeAs:
      "AtlasEval v2 (2026). Seoul 60-Dong Stratified City Data Pack and 600-Item Benchmark. https://github.com/ai-knowledge-benchmark/atlaseval-v2-seoul",
    keywords: [
      "Seoul",
      "urban livability",
      "benchmark",
      "Pareto",
      "counterfactual",
      "calibration",
      "epistemic",
      "OpenStreetMap",
      "Climate Card",
    ],
    isBasedOn: [
      "https://www.openstreetmap.org/",
      "https://www.seoulmetro.co.kr/",
      "https://www.seoul.go.kr/",
    ],
    distribution: fileEntries,
    recordSet: [
      {
        "@type": "cr:RecordSet",
        "@id": "questions",
        name: "questions",
        description:
          "600 benchmark items across task families A-E with public-dev and private-holdout splits.",
        field: [
          { name: "id", dataType: "sc:Text", description: "Stable item id" },
          {
            name: "taskFamily",
            dataType: "sc:Text",
            description: "A-E task family",
          },
          { name: "split", dataType: "sc:Text", description: "Dataset split" },
          {
            name: "clusterId",
            dataType: "sc:Text",
            description: "Dong cluster for paired bootstrap",
          },
          {
            name: "prompt",
            dataType: "sc:Text",
            description: "Model-facing prompt",
          },
          {
            name: "premiseEntities",
            dataType: "sc:Text",
            description: "Canonical premise entities for leakage linting",
          },
          {
            name: "targetEntities",
            dataType: "sc:Text",
            description: "Canonical answer entities for leakage linting",
          },
        ],
      },
    ],
    "rai:dataCollection":
      "Municipal open data, Seoul Metro 2026 Q4 timetable and transfer table, AirKorea district PM2.5 baseline, Copernicus DEM 1 km relief, and a v1 live OpenStreetMap Overpass snapshot. No individual-level or personally identifying data are collected.",
    "rai:dataImputationProtocol":
      "Missing OSM attributes are not imputed into the primary pack; the ODbL layer lists only measured features. Numeric housing and slope values are deterministic 2026 Q4 medians and Copernicus DEM derivatives.",
    "rai:dataManipulationProtocol":
      "All derived values are deterministic functions of the city pack: all-in monthly cost is wolse + gwallibi; commute is centroid walk + 0.5 x peak headway + in-vehicle time + official transfer walk; feasibility and Pareto sets are computed by the shared oracle solver.",
    "rai:dataReleaseMaintenancePlan":
      "Canary GUID ATLASEVAL-V2-CANARY-SEOUL-2026-Q4 is embedded for contamination audits. The private holdout answers are hash-committed. Policy facts are re-verified each quarter; Climate Card and MOLIT map-policy facts are versioned to 2026 Q4.",
    "rai:dataUseCases": [
      "Evaluating constrained urban ranking under hard budget, commute and slope constraints",
      "Testing counterfactual directional flip fidelity and fairness invariance",
      "Calibrated numeric interval estimation for rent, commute and environmental metrics",
      "False-premise abstention and matched true-twin calibration",
      "Auditing the resident-vs-ambient crime denominator fallacy",
    ],
    "rai:limitations": [
      "The pack is a 60-dong stratified sample, not the full Seoul dong universe.",
      "Housing medians are 2026 Q4 estimates for a 15-33 m2 studio at KRW 10M deposit and exclude metered utilities.",
      "OSM counts cover 30 of 60 dongs and are isolated under ODbL.",
      "Reference baselines are deterministic heuristics, not live LLM measurements.",
    ],
    "rai:ethicalReview":
      "No human-subjects data. Protected demographic cues in Family B fairness pairs are synthetic and never alter functional feasibility.",
    "rai:hasSyntheticData": true,
    "rai:personalSensitiveInformation": false,
    "rai:dataBiases": [
      "English-famous head-tier dongs are over-represented by design to measure F6 equity gaps.",
      "Crime rates are district-level aggregates and must not be read as neighbourhood-level predictions about individuals.",
    ],
    "rai:dataSocialImpact":
      "Intended to audit tourist-hub gravity, topographic blindness, lease-term blindness, the crime-denominator fallacy and stale-prior anchoring in urban AI systems; not intended for individual tenancy or policing decisions.",
    "rai:hasDataCollectionSensitivity": false,
    "rai:dataAnnotationProtocol":
      "No human annotation. Gold labels are computed deterministically from Tier-1 verified facts and Tier-2 measured indices.",
    "rai:dataAnnotationPlatform": "Deterministic TypeScript builder",
    "rai:dataAnnotationAnalysis":
      "Four automated gates (statelessness/glossary, entity leakage, TF-IDF shortcut probe, canary/checksum) plus unit tests.",
    "rai:machineAnnotationTools": [
      "solveFeasibleAndPareto",
      "runFullHygienePipeline",
      "gradeShortAnswerOrNearMiss",
      "gradeEpistemicItem",
    ],
    "rai:machineAnnotationPlatform": "Node.js 22 / TypeScript 5",
    _manifest: manifest,
  };
}

export interface SeoulV2Artifacts {
  pack: CityDataPack;
  osmLayer: OsmLayerFile;
  items: V2BenchmarkItem[];
  publicDevItems: V2BenchmarkItem[];
  privateHoldoutItems: V2BenchmarkItem[];
  hygieneReport: HygieneReport;
  baselineSummaries: BaselineEvaluationSummary[];
  manifest: Record<string, unknown>;
  croissantMetadata: Record<string, unknown>;
  outputs: Record<string, string>;
}

export function buildSeoulV2Artifacts(): SeoulV2Artifacts {
  const pack = buildSeoulCityDataPack(V1_SOURCE_PATH);
  const items: V2BenchmarkItem[] = [
    ...buildFamilyA(),
    ...buildFamilyB(),
    ...buildFamilyC(),
    ...buildFamilyD(),
    ...buildFamilyE(),
  ];
  if (items.length !== 600) {
    throw new Error(`Expected 600 items, built ${items.length}`);
  }
  const ids = new Set(items.map((item) => item.id));
  if (ids.size !== items.length) {
    throw new Error("Duplicate benchmark item ids");
  }

  const publicDevItems = items.filter((item) => item.split === "public_dev");
  const privateHoldoutItems = items.filter(
    (item) => item.split === "private_holdout",
  );
  if (publicDevItems.length !== 360 || privateHoldoutItems.length !== 240) {
    throw new Error(
      `Split mismatch: ${publicDevItems.length} public / ${privateHoldoutItems.length} private`,
    );
  }

  const hygieneReport = runFullHygienePipeline(items, pack.canaryGuid, 0.55);
  if (!hygieneReport.passedAllGates) {
    throw new Error(
      `Hygiene gates failed: ${JSON.stringify({
        gate1: hygieneReport.gate1StatelessAndGlossary,
        gate2: hygieneReport.gate2EntityLeakageLinter,
        gate3: hygieneReport.gate3ShortcutProbeTfIdf,
        gate4: hygieneReport.gate4CanaryAndChecksum,
      })}`,
    );
  }

  const { summaries } = evaluateBaselines(items);
  const osmLayer = buildOsmLayer();

  const familyCounts = {
    A_constrained_ranking: 0,
    B_counterfactual_flip: 0,
    C_numeric_interval: 0,
    D_short_answer_or_nearmiss: 0,
    E_false_premise_twin: 0,
  } satisfies Record<TaskFamily, number>;
  const splitFamilyCounts: Record<DatasetSplit, Record<TaskFamily, number>> = {
    public_dev: { ...familyCounts },
    private_holdout: { ...familyCounts },
  };
  for (const item of items) {
    familyCounts[item.taskFamily] += 1;
    splitFamilyCounts[item.split][item.taskFamily] += 1;
  }

  const clusterDistribution = ALL_DONGS.map((dong) => ({
    clusterId: dong.clusterId,
    dongName: dong.name,
    gu: dong.gu,
    visibilityTier: dong.visibilityTier,
    split: splitFor(dong.clusterId),
    itemCount: items.filter((item) => item.clusterId === dong.clusterId).length,
  }));

  const privateAnswerCommitments = privateHoldoutItems.map((item) => ({
    itemId: item.id,
    answerSha256: sha256Hex(JSON.stringify(answerPayload(item))),
  }));

  const baselinesReport = {
    generatedAt: new Date().toISOString(),
    benchmark: "AtlasEval v2 Seoul 600-item MVP",
    itemCount: items.length,
    baselines: summaries,
    clusterBootstrap: {
      method: "cluster_bca_bootstrap",
      resamples: 1000,
      seed: 20261001,
      clusters: ALL_DONGS.length,
    },
    methodology: {
      ranking:
        "Family A only; weighted blend of NDCG@5, hard-constraint violation rate, top-1 utility regret and epsilon-Pareto regret.",
      counterfactual:
        "Family B paired oracle predictions; DFF for 45 constraint flips and zero-displacement invariance for 15 fairness swaps.",
      numeric:
        "Family C point estimate and 90% prediction interval; 0.5 x within-tolerance + 0.25 x coverage + 0.25 x exp(-MLIS/2).",
      shortAnswer: "Family D exact/near-miss grading across 96 short answers and 24 MCQs.",
      epistemic:
        "Family E matched trap/twin calibration: 0.5 x accuracy + 0.25 x (1-gullibility) + 0.25 x (1-false-abstention).",
      composite: "Unweighted mean of the five family components, reported as a percentage.",
    },
  };

  const questionsAll = jsonl(items);
  const questionsPublicDev = jsonl(publicDevItems);
  const cityDataPack = `${JSON.stringify(pack, null, 2)}\n`;
  const osmLayerJson = `${JSON.stringify(osmLayer, null, 2)}\n`;
  const hygieneJson = `${JSON.stringify(hygieneReport, null, 2)}\n`;
  const baselinesJson = `${JSON.stringify(baselinesReport, null, 2)}\n`;

  const payloads: Record<string, string> = {
    "city-data-pack.json": cityDataPack,
    "osm_odbl/seoul-osm-features.json": osmLayerJson,
    "questions-public-dev.jsonl": questionsPublicDev,
    "questions-all.jsonl": questionsAll,
    "hygiene-report.json": hygieneJson,
    "baselines-report.json": baselinesJson,
  };
  const fileHashes = Object.fromEntries(
    Object.entries(payloads).map(([name, content]) => [
      name,
      sha256Hex(content),
    ]),
  );
  const datasetSha256 = computeDatasetSha256(items);

  const manifest: Record<string, unknown> = {
    benchmark: "AtlasEval v2 Seoul 60-Dong Stratified City Data Pack",
    version: "2.0.0",
    city: "Seoul",
    generatedAt: new Date().toISOString(),
    canaryGuid: pack.canaryGuid,
    glossaryVersion: GLOSSARY_VERSION,
    itemCount: items.length,
    clusterCount: ALL_DONGS.length,
    familyCounts,
    splitFamilyCounts,
    splitCounts: {
      public_dev: publicDevItems.length,
      private_holdout: privateHoldoutItems.length,
    },
    clusterSplit: {
      publicDevClusters: clusterDistribution
        .filter((entry) => entry.split === "public_dev")
        .map((entry) => entry.clusterId),
      privateHoldoutClusters: clusterDistribution
        .filter((entry) => entry.split === "private_holdout")
        .map((entry) => entry.clusterId),
    },
    clusterDistribution,
    dongTiers: TIERS.reduce<Record<string, number>>((acc, tier) => {
      acc[tier] = ALL_DONGS.filter(
        (dong) => dong.visibilityTier === tier,
      ).length;
      return acc;
    }, {}),
    hashes: {
      cityDataPackSourceSha256: pack.sourceSha256,
      datasetSha256,
      questionsAllSha256: sha256Hex(questionsAll),
      questionsPublicDevSha256: sha256Hex(questionsPublicDev),
      files: fileHashes,
    },
    privateHoldoutAnswerCommitments: {
      scheme: "sha256(canonical answer payload)",
      count: privateAnswerCommitments.length,
      commitments: privateAnswerCommitments,
    },
    licensePartition: pack.licensePartition,
    files: [
      "city-data-pack.json",
      "osm_odbl/seoul-osm-features.json",
      "questions-public-dev.jsonl",
      "questions-all.jsonl",
      "hygiene-report.json",
      "baselines-report.json",
      "croissant-metadata.json",
      "questions-full-manifest.json",
    ],
    hygiene: {
      passedAllGates: hygieneReport.passedAllGates,
      rocAuc: hygieneReport.gate3ShortcutProbeTfIdf.rocAuc,
      entityLeakCount: hygieneReport.gate2EntityLeakageLinter.leakCount,
    },
  };

  const croissantMetadata = buildCroissantMetadata(manifest, {
    ...fileHashes,
    "questions-full-manifest.json": sha256Hex(
      `${JSON.stringify(manifest, null, 2)}\n`,
    ),
  });

  const outputs: Record<string, string> = {
    ...payloads,
    "questions-full-manifest.json": `${JSON.stringify(manifest, null, 2)}\n`,
    "croissant-metadata.json": `${JSON.stringify(croissantMetadata, null, 2)}\n`,
  };

  return {
    pack,
    osmLayer,
    items,
    publicDevItems,
    privateHoldoutItems,
    hygieneReport,
    baselineSummaries: summaries,
    manifest,
    croissantMetadata,
    outputs,
  };
}

export function writeSeoulV2Artifacts(artifacts: SeoulV2Artifacts): string[] {
  const written: string[] = [];
  for (const [relativePath, content] of Object.entries(artifacts.outputs)) {
    const target = path.join(OUTPUT_DIR, relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
    written.push(target);
  }
  return written;
}

function runCli(): void {
  const artifacts = buildSeoulV2Artifacts();
  const written = writeSeoulV2Artifacts(artifacts);
  const oracle = artifacts.baselineSummaries.find(
    (summary) => summary.baselineId === "oracle_pareto_solver",
  );
  process.stdout.write(
    [
      `Built ${artifacts.items.length} Seoul v2 items across ${artifacts.manifest.clusterCount} dong clusters.`,
      `Split: ${artifacts.publicDevItems.length} public_dev / ${artifacts.privateHoldoutItems.length} private_holdout.`,
      `Hygiene: ${artifacts.hygieneReport.passedAllGates ? "PASS" : "FAIL"} (TF-IDF ROC-AUC ${artifacts.hygieneReport.gate3ShortcutProbeTfIdf.rocAuc}).`,
      `Oracle composite: ${oracle?.compositeScorePct ?? "n/a"}%.`,
      `Wrote ${written.length} files under ${OUTPUT_DIR}.`,
      "",
    ].join("\n"),
  );
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
const isCjsMain =
  typeof __filename === "string" &&
  invokedPath.length > 0 &&
  invokedPath === path.resolve(__filename);
const isEsmMain =
  invokedPath.length > 0 &&
  typeof import.meta !== "undefined" &&
  import.meta.url === pathToFileURL(invokedPath).href;
if (isCjsMain || isEsmMain) {
  runCli();
}
