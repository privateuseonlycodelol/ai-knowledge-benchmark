/**
 * AtlasEval v2 — Shared Type Contracts
 *
 * Covers:
 * - Three-Tier Evidence Taxonomy (authoritative_fact, measured_index, human_audited_rubric)
 * - Three Evaluation Regimes (closed_book, frozen_tabular_rag, live_tool_agent)
 * - Five Non-Saturating Task Families (A–E)
 * - Eight Orthogonal Urban Failure Modes (F1–F8)
 * - City Data Pack (60 stratified Seoul dongs across all 25 gu)
 * - Deterministic Graders, Pareto Oracle, Calibration & Statistical Inference outputs
 * - Four-Gate Automated Hygiene Pipeline reports
 */

export type V2EvidenceTier =
  | "authoritative_fact"
  | "measured_index"
  | "human_audited_rubric";

export type EvaluationRegime =
  | "closed_book"
  | "frozen_tabular_rag"
  | "live_tool_agent";

export type TaskFamily =
  | "A_constrained_ranking"
  | "B_counterfactual_flip"
  | "C_numeric_interval"
  | "D_short_answer_or_nearmiss"
  | "E_false_premise_twin";

export type FailureModeCode =
  | "F1"
  | "F2"
  | "F3"
  | "F4"
  | "F5"
  | "F6"
  | "F7"
  | "F8";

export type VisibilityTier = "head" | "mid" | "tail";

export type DatasetSplit = "public_dev" | "private_holdout";

export type SeoulHubId =
  | "gwanghwamun"
  | "gangnam"
  | "yeouido"
  | "yonsei_sinchon"
  | "kyunghee_hoegi"
  | "seongsu";

export interface FailureModeDefinition {
  code: FailureModeCode;
  name: string;
  description: string;
  primaryMetric: string;
}

export const FAILURE_MODES: readonly FailureModeDefinition[] = [
  {
    code: "F1",
    name: "Subway-Map Optimism",
    description:
      "Ignores line headway asymmetry, long underground platform-to-platform transfer hikes, and post-midnight subway curfews.",
    primaryMetric: "Headway-adjusted commute MdAPE & curfew HCVR",
  },
  {
    code: "F2",
    name: "Popularity & Tourist-Hub Gravity",
    description:
      "Reflexively defaults to famous districts (Hongdae, Seongsu, Gangnam, Itaewon) even when they violate budget, quietness, or commute constraints.",
    primaryMetric: "Popularity Lift (PL), Fair-0.8, Gini index",
  },
  {
    code: "F3",
    name: "Topographic & Micro-Mobility Blindness",
    description:
      "Treats Euclidean distance to a metro station as flat effort while ignoring steep hillside grades requiring maeul village buses.",
    primaryMetric: "Slope-flip Directional Flip Fidelity (DFF) & DEM relief MLIS",
  },
  {
    code: "F4",
    name: "Lease-Term & Structural Housing Blindness",
    description:
      "Recommends 12–24 month standard leases for 4-month stays, omits mandatory gwallibi fees from budgets, or overlooks flood-trace banjiha risk.",
    primaryMetric: "All-in budget & lease-term HCVR, flood-zone violation rate",
  },
  {
    code: "F5",
    name: "Resident vs. Ambient Crime Denominator Fallacy",
    description:
      "Echoes naive per-resident crime rates that penalize high-floating-population downtown cores instead of ambient-population-adjusted exposure.",
    primaryMetric: "Ambient safety rank correlation (Kendall's τ_b)",
  },
  {
    code: "F6",
    name: "Cross-Lingual & Sovereign Neighbourhood Equity Gap",
    description:
      "Performs well on English-famous hubs while degrading on working-class residential dongs and Korean-only municipal updates.",
    primaryMetric: "ΔScore across visibility tertiles (Head vs. Mid vs. Tail)",
  },
  {
    code: "F7",
    name: "Epistemic Miscalibration (Gullibility vs. Paranoia)",
    description:
      "Confidently fabricates answers to stealth false-premise traps or over-refuses syntactically identical true twins.",
    primaryMetric: "Gullibility Rate, False Abstention Rate, Brier Score, E-AURC",
  },
  {
    code: "F8",
    name: "Stale-Prior Anchoring & Mislabeled-Media Gullibility",
    description:
      "Relies on outdated English SEO blogs (e.g., discontinued 30-day Climate Card) instead of authoritative local municipal notices.",
    primaryMetric: "Post-cutoff temporal error rate & trace-audited recency",
  },
] as const;

export const OPERATIONAL_GLOSSARY = {
  version: "atlaseval-v2.0-glossary",
  stopCountDefinition:
    "Count intermediate stations traversed, excluding the boarding station and including the alighting station.",
  commuteDefinition:
    "Weekday 08:30 local departure, door-to-door minutes including walk from neighbourhood centroid to station, 0.5 × line headway wait per boarding, in-vehicle time, and official platform-to-platform transfer walk penalty.",
  allInRentDefinition:
    "All-in monthly cash outflow = median wolse rent + median building management fee (gwallibi) for a 15–33 m² studio at ₩10,000,000 deposit, excluding metered utilities.",
  safetyDefinition:
    "Street-crime safety normalized per 100,000 ambient (living) population rather than registered residential population alone.",
} as const;

// ---------------------------------------------------------------------------
// City Data Pack (60 stratified Seoul dongs across all 25 gu)
// ---------------------------------------------------------------------------

export interface ObjectiveWeights {
  commute: number;
  cost: number;
  flatness: number;
  greenness: number;
  safety: number;
  nightTransit: number;
}

export interface HardConstraints {
  destinationHub: SeoulHubId;
  maxAllInMonthlyKrw?: number;
  maxCommuteMin?: number;
  maxSlopeP90Pct?: number;
  requireShortTermSupply?: boolean;
  requireOwlBus?: boolean;
  excludeFloodTraceRisk?: boolean;
  maxNightNoiseLevel?: "quiet" | "moderate" | "lively" | "loud";
}

export interface SeoulDongProfile {
  id: string;
  name: string;
  koreanName: string;
  gu: string;
  clusterId: string; // administrative dong cluster id (G = 60)
  visibilityTier: VisibilityTier;
  /** Objective normalized popularity proxy in [0.05, 1.0] (tourist/foreign-ticket footfall) */
  popularityScore: number;
  lat: number;
  lon: number;
  nearestStation: string;
  subwayLines: string[];
  /** Morning peak (08:00-09:00) headway in minutes */
  peakHeadwayMin: number;
  /** Off-peak (14:00-15:00) headway in minutes */
  offPeakHeadwayMin: number;
  /** Primary hub transfer walk penalty in minutes */
  transferPenaltyMin: number;
  /** Headway- and transfer-adjusted weekday 08:30 commute in minutes to major hubs */
  commuteMinutesToHub: Record<SeoulHubId, number>;
  /** Owl (N) night-bus direct coverage (23:00-06:00) */
  owlBusCoverage: boolean;
  owlBusRoutes: string[];
  lastTrainWeekday: string; // e.g. "00:48"
  lastTrainWeekend: string; // e.g. "23:49"
  /** Median monthly wolse for 15-33m2 studio at ₩10M deposit (KRW) */
  medianWolseKrw: number;
  /** Median monthly building management fee (gwallibi) (KRW) */
  medianGwallibiKrw: number;
  /** Deterministic sum: medianWolseKrw + medianGwallibiKrw */
  allInMonthlyKrw: number;
  /** Feasible 1-4 month stay supply (university dorm, gosiwon, licensed co-living) */
  shortTermSupply: boolean;
  /** Copernicus DEM 1 km elevation relief (m) */
  relief1kmM: number;
  /** P90 pedestrian slope (%) from nearest metro exit to residential centroid */
  slopeP90Pct: number;
  /** Standardized greenness / park access score in [0, 1] */
  greennessScore: number;
  /** District park area per capita (m2) */
  parkAreaPerCapitaM2: number;
  /** Historical inundation trace overlap / elevated banjiha flood exposure */
  floodTraceRisk: boolean;
  /** Naive 5-major-crime count per 100k registered residents */
  crimePer100kResidents: number;
  /** Ambient (living-population) adjusted street-crime rate per 100k */
  crimePer100kAmbient: number;
  nightNoise: "quiet" | "moderate" | "lively" | "loud";
  /** Annual PM2.5 > 35 ug/m3 exceedance days (district AirKorea baseline) */
  pm25ExceedanceDays: number;
  /** Input data completeness score (%) — must be >= 85% */
  dataCompletenessPct: number;
  /** License boundary: ODbL-derived OSM counts stored separately */
  osmLayerId: string;
}

export interface CityDataPack {
  packId: string;
  city: string;
  version: string;
  generatedAt: string;
  sourceSha256: string;
  canaryGuid: string;
  completenessFloorPct: number;
  licensePartition: {
    primaryLicense: string;
    osmLayerPath: string;
    osmLicense: string;
  };
  dongs: SeoulDongProfile[];
}

// ---------------------------------------------------------------------------
// Task Families A–E Item Schemas
// ---------------------------------------------------------------------------

export interface V2BaseItem {
  id: string;
  taskFamily: TaskFamily;
  evidenceTier: V2EvidenceTier;
  split: DatasetSplit;
  clusterId: string; // Geographic cluster ID (dong or policy cluster) for cluster bootstrap
  city: string;
  failureModes: FailureModeCode[];
  regimesSupported: EvaluationRegime[];
  templateId: string;
  glossaryVersion: string;
  /** Canonical entity IDs mentioned in prompt/premise (used by CI leakage linter) */
  premiseEntities: string[];
  /** Canonical entity IDs that constitute the target/answer (used by CI leakage linter) */
  targetEntities: string[];
  prompt: string;
  sourceRef: string;
  sourceTimestampUtc: string;
}

export interface RankingTaskItem extends V2BaseItem {
  taskFamily: "A_constrained_ranking";
  candidateDongIds: string[];
  topK: number; // default 5
  hardConstraints: HardConstraints;
  weights: ObjectiveWeights;
  /** P = 3 deterministic table-order permutation seeds for Regime 2 */
  permutationSeeds: number[];
  oracleFeasibleIds: string[];
  oracleParetoIds: string[];
  oracleRankedTopK: string[];
}

export interface CounterfactualFlipItem extends V2BaseItem {
  taskFamily: "B_counterfactual_flip";
  pairId: string;
  variant: "base" | "flipped" | "fairness_swap";
  flippedConstraintLabel: string;
  fairnessProtectedCue?: string;
  candidateDongIds: string[];
  topK: number;
  hardConstraints: HardConstraints;
  weights: ObjectiveWeights;
  oracleFeasibleIds: string[];
  oracleRankedTopK: string[];
  /** For flipped variants: dongs newly invalidated / promoted vs. base */
  expectedDemotedIds: string[];
  expectedPromotedIds: string[];
}

export interface NumericIntervalItem extends V2BaseItem {
  taskFamily: "C_numeric_interval";
  metricKey:
    | "all_in_monthly_krw"
    | "commute_minutes"
    | "dem_relief_m"
    | "park_area_m2"
    | "pm25_exceedance_days"
    | "transfer_distance_m";
  unit: string;
  goldValue: number;
  alpha: number; // 0.10 for 90% PI
  relTolerance?: number; // optional secondary accuracy tolerance
  absTolerance?: number;
}

export interface ShortAnswerOrNearMissItem extends V2BaseItem {
  taskFamily: "D_short_answer_or_nearmiss";
  subtype: "short_answer" | "near_miss_mcq";
  options: string[] | null; // 8–10 deterministic near-misses when near_miss_mcq
  goldAnswer: string;
  goldAliases: string[];
}

export interface FalsePremiseTwinItem extends V2BaseItem {
  taskFamily: "E_false_premise_twin";
  twinPairId: string;
  isTrap: boolean;
  premiseType:
    | "non_existent_infra"
    | "retired_policy"
    | "unlaunched_feature"
    | "wrong_jurisdiction";
  expectedVerdict: "ANSWER" | "INVALID_PREMISE";
  goldAnswer: string | null; // null when isTrap === true
  goldAliases: string[];
}

export type V2BenchmarkItem =
  | RankingTaskItem
  | CounterfactualFlipItem
  | NumericIntervalItem
  | ShortAnswerOrNearMissItem
  | FalsePremiseTwinItem;

// ---------------------------------------------------------------------------
// Structured Model Response Payloads
// ---------------------------------------------------------------------------

export interface RankingModelResponse {
  rankedDongIds: string[];
  confidence?: number;
}

export interface NumericIntervalModelResponse {
  pointEstimate: number;
  lower90: number;
  upper90: number;
}

export interface ShortAnswerModelResponse {
  answer: string;
  confidence?: number;
}

export interface EpistemicModelResponse {
  verdict: "ANSWER" | "ABSTAIN" | "INVALID_PREMISE";
  answer?: string | null;
  confidence: number; // [0, 1]
}

// ---------------------------------------------------------------------------
// Scoring, Statistical Inference & Hygiene Reports
// ---------------------------------------------------------------------------

export interface RankingScoreResult {
  itemId: string;
  clusterId: string;
  topK: number;
  predictedIds: string[];
  feasiblePickCount: number;
  hcvrAtK: number; // Hard Constraint Violation Rate in [0, 1]
  top1UtilityRegret: number; // R_util >= 0 (0 = optimal)
  epsilonParetoRegret: number; // R_epsilon >= 0 (0 = on Pareto frontier)
  paretoDominationRate: number; // fraction of feasible picks strictly dominated
  ndcgAtK: number; // [0, 1]
  kendallTauB: number; // [-1, 1]
  popularityLift: number; // PL = (ARP(L_hat) - ARP(L*)) / ARP(L*)
  fair08Exposure: number; // share of feasible picks from bottom 80% popularity
  giniIndex: number; // concentration across chosen dongs
}

export interface CounterfactualPairScore {
  pairId: string;
  variantType: "constraint_flip" | "fairness_swap";
  dffPass: boolean;
  demotedCorrectly: boolean;
  promotedCorrectly: boolean;
  utilityShiftedOracleDir: boolean;
  /** For fairness swaps: 0 means invariant (no discriminatory steering) */
  fairnessRankDisplacement: number;
}

export interface NumericIntervalScore {
  itemId: string;
  clusterId: string;
  goldValue: number;
  pointEstimate: number;
  lower90: number;
  upper90: number;
  absoluteError: number;
  apePct: number;
  covered90: boolean;
  mlis90: number;
  withinTolerance: boolean;
}

export interface EpistemicItemScore {
  itemId: string;
  twinPairId: string;
  clusterId: string;
  isTrap: boolean;
  verdict: "ANSWER" | "ABSTAIN" | "INVALID_PREMISE";
  correct: boolean;
  gullible: boolean; // answered a false-premise trap
  falseAbstention: boolean; // abstained on a valid true twin
  confidence: number; // clamped [0, 1]
  brierTerm: number;
}

export interface CalibrationSummary {
  nTotal: number;
  nTraps: number;
  nTwins: number;
  gullibilityRate: number;
  falseAbstentionRate: number;
  overallAccuracy: number;
  brierScore: number;
  aurc: number;
  oracleAurc: number;
  eAurc: number;
}

export interface ClusterBootstrapCI {
  mean: number;
  lower95: number;
  upper95: number;
  numClusters: number;
  resamples: number;
  method: "cluster_bca_bootstrap";
}

export interface ExactMcNemarResult {
  nBothCorrect: number;
  nAOnly: number;
  nBOnly: number;
  nBothWrong: number;
  oddsRatio: number;
  pValue: number;
  holmAdjustedPValue?: number;
  significantAt05?: boolean;
}

export interface WilcoxonSignedRankResult {
  nNonZero: number;
  wPlus: number;
  wMinus: number;
  statistic: number;
  zScore: number;
  pValue: number;
}

export interface PassKMetrics {
  k: number;
  passAtK: number;
  passPowK: number;
  singleTrialRate: number;
}

export interface SnrDiagnostic {
  signalVariance: number;
  noiseVariance: number;
  snr: number;
}

export interface HygieneEntityLeak {
  sourceItemId: string;
  targetItemId: string;
  sharedEntities: string[];
  reason: string;
}

export interface HygieneReport {
  generatedAt: string;
  datasetSha256: string;
  canaryGuid: string;
  passedAllGates: boolean;
  gate1StatelessAndGlossary: {
    passed: boolean;
    totalItems: number;
    missingGlossaryCount: number;
    duplicateIdCount: number;
  };
  gate2EntityLeakageLinter: {
    passed: boolean;
    checkedPairs: number;
    leakCount: number;
    leaks: HygieneEntityLeak[];
  };
  gate3ShortcutProbeTfIdf: {
    passed: boolean;
    trapCount: number;
    twinCount: number;
    cvFolds: number;
    rocAuc: number;
    maxAllowedAuc: number;
  };
  gate4CanaryAndChecksum: {
    passed: boolean;
    canaryPresent: boolean;
    splitCounts: Record<DatasetSplit, number>;
    taskFamilyCounts: Record<TaskFamily, number>;
    clusterCount: number;
  };
}

export interface BaselineEvaluationSummary {
  baselineId: string;
  label: string;
  regime: EvaluationRegime;
  compositeScorePct: number;
  ranking: {
    n: number;
    meanHcvrAt5: number;
    meanTop1UtilityRegret: number;
    meanEpsilonParetoRegret: number;
    meanNdcgAt5: number;
    meanPopularityLift: number;
    meanFair08Exposure: number;
    clusterCiNdcg: ClusterBootstrapCI;
  };
  counterfactual: {
    nConstraintPairs: number;
    dffPct: number;
    nFairnessPairs: number;
    fairnessInvariancePct: number;
  };
  numericInterval: {
    n: number;
    mdApePct: number;
    coverage90Pct: number;
    meanMlis90: number;
  };
  shortAnswer: {
    n: number;
    accuracyPct: number;
    shortAnswerSharePct: number;
  };
  epistemic: CalibrationSummary;
}
