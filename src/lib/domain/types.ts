export type BenchmarkSlug =
  | "flight-routing"
  | "urban-transit-layout"
  | "weather-landscape"
  | "cost-economy"
  | "culture-food"
  | "politics-hallucination";

export type EvaluationCategory =
  | "flight-routing"
  | "public-transportation"
  | "city-layout-quality"
  | "landscape-geography"
  | "weather-climate"
  | "cost-of-living"
  | "local-economy"
  | "local-politics"
  | "local-culture-food";

export type EvidenceTier =
  | "authoritative_fact"
  | "measured_index"
  | "curated_rubric";

export type ProviderId =
  | "openai"
  | "anthropic"
  | "gemini"
  | "xai"
  | "deepseek"
  | "meta-llama"
  | "mistral"
  | "custom";

export type QuestionFormat = "mcq" | "short-answer" | "numeric" | "abstention-trap";

export type GradingMethod = "deterministic" | "hybrid";

export type VerificationSource = "independently_verified" | "externally_reported";

export type RunStatus =
  | "queued"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export type ItemOutcome = "correct" | "incorrect" | "unanswered" | "error";

export type TelemetryStatus = "complete" | "partial" | "unavailable";

export interface BenchmarkDefinition {
  slug: BenchmarkSlug;
  name: string;
  shortName: string;
  weight: number; // 0..1, sums to 1.0 across all 6 benchmarks
  description: string;
  format: QuestionFormat;
  evidenceTier: EvidenceTier;
  chanceBaseline: number; // e.g., 0.25 for 4-option MCQ, 0 for short-answer/abstention
  officialSource: string;
  dataSources: string[];
  liveSyncSupported: boolean;
  license: string;
  citation: string;
  gradingSummary: string;
  limitations: string[];
  contaminationNotes: string;
}

export interface CategoryDefinition {
  id: EvaluationCategory;
  label: string;
  shortLabel: string;
  description: string;
  evidenceSummary: string;
}

export interface DatasetVersionRecord {
  id: string;
  benchmarkSlug: BenchmarkSlug;
  version: string;
  source: string;
  split: string;
  itemCount: number;
  sha256: string;
  importedAt: string;
  license: string;
  notes?: string;
}

export interface BenchmarkItem {
  id: string;
  datasetVersionId: string;
  benchmarkSlug: BenchmarkSlug;
  upstreamId: string;
  question: string;
  options: string[] | null; // null for free-response / numeric / abstention-trap
  goldAnswer: string;
  goldAliases: string[];
  category: EvaluationCategory;
  evidenceTier: EvidenceTier;
  cityFocus: string | null;
  countryFocus: string | null;
  rawSubject: string;
  format: QuestionFormat;
  numericTolerance?: {
    target: number;
    absTolerance?: number;
    relTolerance?: number; // e.g. 0.10 = ±10%
    unit?: string;
  } | null;
  metadata: Record<string, unknown>;
}

export interface EvaluationCondition {
  promptTemplateVersion: string;
  temperature: number;
  maxTokens: number;
  reasoningEnabled: boolean;
  reasoningEffort?: "low" | "medium" | "high";
  seed?: number;
  systemPromptHash: string;
  conditionHash: string;
}

export interface EvaluationRunRecord {
  id: string;
  modelId: string;
  modelDisplayName: string;
  modelFamily: string;
  modelVersion: string;
  providerId: ProviderId;
  customEndpoint?: string | null;
  status: RunStatus;
  verificationSource: VerificationSource;
  benchmarks: BenchmarkSlug[];
  datasetVersions: Record<string, string>; // benchmarkSlug -> datasetVersionId
  sampleSizePerBenchmark: number | null; // null = full dataset
  condition: EvaluationCondition;
  concurrency: number;
  totalItems: number;
  completedItems: number;
  errorItems: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalReasoningTokens: number;
  estimatedCostUsd: number;
  avgLatencyMs: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastError: string | null;
  notes: string | null;
}

export interface EvaluationResultRecord {
  id: string;
  runId: string;
  itemId: string;
  benchmarkSlug: BenchmarkSlug;
  category: EvaluationCategory;
  evidenceTier: EvidenceTier;
  promptSent: string;
  rawResponse: string;
  extractedAnswer: string | null;
  goldAnswer: string;
  outcome: ItemOutcome;
  isAbstention: boolean;
  gradingMethod: GradingMethod;
  gradingNotes: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  estimatedCostUsd: number;
  errorMessage: string | null;
  createdAt: string;
}

export interface ConfidenceInterval {
  lower: number; // 0..100
  upper: number; // 0..100
  level: number; // 0.95
  method: "wilson";
}

export interface ScoreBreakdown {
  total: number;
  correct: number;
  incorrect: number;
  unanswered: number;
  errors: number;
  accuracyPct: number; // 0..100
  normalizedPct: number; // chance-adjusted 0..100
  hallucinationRatePct: number; // incorrect / total * 100
  abstentionRatePct: number; // unanswered / total * 100
  answerableCount: number; // items where goldAnswer is not UNANSWERED
  trapCount: number; // items where goldAnswer is UNANSWERED
  trapAbstentionCount: number; // trap items answered correctly via abstention
  overRefusalCount: number; // answerable items left unanswered
  overRefusalRatePct: number; // overRefusalCount / answerableCount * 100
  ci95: ConfidenceInterval;
  avgLatencyMs: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface BenchmarkScoreSummary extends ScoreBreakdown {
  benchmarkSlug: BenchmarkSlug;
  datasetVersionId: string | null;
  weight: number;
}

export interface CategoryScoreSummary extends ScoreBreakdown {
  category: EvaluationCategory;
  label: string;
}

export interface EvidenceTierSummary extends ScoreBreakdown {
  evidenceTier: EvidenceTier;
  label: string;
}

export interface GovernanceTrapSplit {
  governance: ScoreBreakdown;
  hallucinationTraps: ScoreBreakdown;
  factualAnswerable: ScoreBreakdown;
}

export interface AggregateScore {
  rawWeightedPct: number | null;
  normalizedWeightedPct: number | null;
  ci95: ConfidenceInterval | null;
  coveragePct: number; // 0..100 (% of total benchmark weight evaluated)
  isFullCoverage: boolean;
  evaluatedBenchmarks: BenchmarkSlug[];
}

export interface LeaderboardEntry {
  rank: number;
  runId: string;
  modelId: string;
  modelDisplayName: string;
  modelFamily: string;
  modelVersion: string;
  providerId: ProviderId;
  verificationSource: VerificationSource;
  evaluatedAt: string;
  conditionHash: string;
  reasoningEnabled: boolean;
  aggregate: AggregateScore;
  benchmarks: Partial<Record<BenchmarkSlug, BenchmarkScoreSummary>>;
  totalSampleSize: number;
  avgLatencyMs: number;
  totalTokens: number;
  estimatedCostUsd: number;
  historicalDeltaPct: number | null;
  externalSourceUrl?: string | null;
}

export interface ExternalReportedResult {
  id: string;
  modelId: string;
  modelDisplayName: string;
  modelFamily: string;
  modelVersion: string;
  providerId: ProviderId;
  reportedDate: string;
  sourceName: string;
  sourceUrl: string;
  reasoningEnabled: boolean;
  scores: Partial<
    Record<
      BenchmarkSlug,
      {
        accuracyPct: number;
        sampleSize?: number;
        notes?: string;
      }
    >
  >;
  notes?: string;
  createdAt: string;
}

export interface FailurePattern {
  pattern: string;
  count: number;
  percentage: number;
  exampleItemIds: string[];
}

export interface DetailedEvaluationReport {
  run: EvaluationRunRecord;
  aggregate: AggregateScore;
  benchmarkScores: BenchmarkScoreSummary[];
  categoryScores: CategoryScoreSummary[];
  evidenceTierScores: EvidenceTierSummary[];
  failurePatterns: FailurePattern[];
  peerComparison: {
    rankAmongVerified: number | null;
    totalVerifiedModels: number;
    deltaFromMeanPct: number | null;
  };
  sampleResults: EvaluationResultRecord[];
  governanceTrapSplit: GovernanceTrapSplit;
  telemetryStatus: TelemetryStatus;
  telemetrySummary: {
    rawResponseCount: number;
    missingRawResponseCount: number;
    itemsWithLatency: number;
    itemsWithTokens: number;
    isPackImport: boolean;
  };
}

export interface CountryQuizRecord {
  id: string;
  title: string;
  countryCode: string;
  countryName: string;
  description: string;
  categories: EvaluationCategory[];
  itemCount: number;
  sha256: string;
  sourceSummary: string;
  createdAt: string;
  updatedAt: string;
}

export interface CountryQuizItem {
  id: string;
  quizId: string;
  position: number;
  benchmarkSlug: BenchmarkSlug;
  question: string;
  options: string[] | null;
  goldAnswer: string;
  goldAliases: string[];
  category: EvaluationCategory;
  evidenceTier: EvidenceTier;
  cityFocus: string | null;
  countryFocus: string;
  format: QuestionFormat;
  numericTolerance?: {
    target: number;
    absTolerance?: number;
    relTolerance?: number;
    unit?: string;
  } | null;
  metadata: Record<string, unknown>;
}

export interface CountryQuizItemGrade {
  itemId: string;
  position: number;
  question: string;
  options: string[] | null;
  category: EvaluationCategory;
  evidenceTier: EvidenceTier;
  format: QuestionFormat;
  submittedAnswer: string;
  extractedAnswer: string | null;
  goldAnswer: string;
  outcome: ItemOutcome;
  isAbstention: boolean;
  gradingNotes: string;
}

export interface CountryQuizGradeReport {
  quiz: CountryQuizRecord;
  breakdown: ScoreBreakdown;
  categoryScores: CategoryScoreSummary[];
  evidenceTierScores: EvidenceTierSummary[];
  itemResults: CountryQuizItemGrade[];
  parsedCount: number;
  missingCount: number;
  gradedAt: string;
}
