export type BenchmarkSlug =
  | "mmlu-pro"
  | "simpleqa-verified"
  | "hle"
  | "triviaqa"
  | "gpqa-diamond";

export type EvaluationCategory =
  | "science-and-technology"
  | "mathematics"
  | "history"
  | "geography"
  | "politics-and-government"
  | "economics-and-finance"
  | "arts-and-literature"
  | "philosophy"
  | "religion-and-mythology"
  | "medicine-and-biology"
  | "computer-science"
  | "sports"
  | "entertainment-and-popular-culture"
  | "current-affairs"
  | "general-trivia";

export type ProviderId =
  | "openai"
  | "anthropic"
  | "gemini"
  | "xai"
  | "deepseek"
  | "meta-llama"
  | "mistral"
  | "custom";

export type QuestionFormat = "mcq" | "short-answer" | "open-ended";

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

export interface BenchmarkDefinition {
  slug: BenchmarkSlug;
  name: string;
  shortName: string;
  weight: number; // 0..1, sums to 1.0 across all 5 benchmarks
  description: string;
  format: QuestionFormat;
  chanceBaseline: number; // e.g., 0.10 for 10-option MMLU-Pro, 0.25 for 4-option GPQA, 0 for free-response
  officialSource: string;
  huggingFaceDataset?: {
    dataset: string;
    config: string;
    split: string;
    gated: boolean;
  };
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
  options: string[] | null; // null for free-response
  goldAnswer: string;
  goldAliases: string[];
  category: EvaluationCategory;
  rawSubject: string;
  format: QuestionFormat;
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
  failurePatterns: FailurePattern[];
  peerComparison: {
    rankAmongVerified: number | null;
    totalVerifiedModels: number;
    deltaFromMeanPct: number | null;
  };
  sampleResults: EvaluationResultRecord[];
}
