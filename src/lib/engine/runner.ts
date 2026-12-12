import { BENCHMARK_MAP, BENCHMARK_SLUGS } from "../domain/benchmarks";
import { buildEvaluationCondition, formatItemPrompt } from "../domain/prompts";
import type {
  BenchmarkItem,
  BenchmarkSlug,
  EvaluationRunRecord,
  ProviderId,
} from "../domain/types";
import type { BenchmarkRepository } from "../db/repository";
import {
  createProviderAdapter,
  estimateCostUsd,
} from "../providers/registry";
import type { ModelProvider } from "../providers/types";
import { gradeBenchmarkItem } from "../scoring/graders";

export interface StartEvaluationParams {
  providerId: ProviderId;
  modelId: string;
  modelDisplayName?: string;
  modelFamily?: string;
  modelVersion?: string;
  customEndpoint?: string;
  benchmarks: BenchmarkSlug[];
  sampleSizePerBenchmark?: number | null;
  temperature?: number;
  maxTokens?: number;
  reasoningEnabled?: boolean;
  reasoningEffort?: "low" | "medium" | "high";
  seed?: number;
  concurrency?: number;
  /** One-time key held in memory only for the active job. Never persisted. */
  apiKey?: string;
  notes?: string;
}

export interface RunExecutionOptions {
  providerOverride?: ModelProvider;
  /** When false, start/resume returns immediately while the run continues. */
  wait?: boolean;
  /** Base backoff delay in ms between retries (doubles each attempt). */
  backoffMs?: number;
  /** Total attempts per item, including the first. Clamped to 1..5. */
  maxAttempts?: number;
}

interface ActiveJob {
  runId: string;
  paused: boolean;
  cancelled: boolean;
  abortController: AbortController;
  apiKey?: string;
  provider?: ModelProvider;
  backoffMs: number;
  maxAttempts: number;
  promise?: Promise<void>;
}

const BASE_URL_ENV: Record<ProviderId, string> = {
  openai: "OPENAI_BASE_URL",
  anthropic: "ANTHROPIC_BASE_URL",
  gemini: "GEMINI_BASE_URL",
  xai: "XAI_BASE_URL",
  deepseek: "DEEPSEEK_BASE_URL",
  "meta-llama": "META_LLAMA_BASE_URL",
  mistral: "MISTRAL_BASE_URL",
  custom: "CUSTOM_BASE_URL",
};

export function clampConcurrency(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 3;
  return Math.min(10, Math.max(1, Math.floor(value)));
}

function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function round6(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return rounded === 0 ? 0 : rounded;
}

/** Remove a one-time API key (and bearer secrets) from any persisted text. */
export function scrubSecret(text: string, secret?: string): string {
  let cleaned = text;
  if (secret && secret.length > 0) {
    cleaned = cleaned.split(secret).join("[redacted]");
  }
  return cleaned;
}

export function isTransientProviderError(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = error.status;
    if (typeof status === "number" && Number.isFinite(status)) {
      if (status === 408 || status === 425 || status === 429 || status >= 500) {
        return true;
      }
      if (status >= 400) return false;
    }
  }
  const message =
    error instanceof Error ? error.message : String(error ?? "");
  return /429|rate[\s-]?limit|too many requests|5\d\d|timeout|timed\s*out|econnreset|etimedout|econnrefused|fetch failed|network|socket hang up/i.test(
    message
  );
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function baseUrlFor(
  providerId: ProviderId,
  customEndpoint?: string | null
): string | undefined {
  if (customEndpoint && customEndpoint.length > 0) return customEndpoint;
  const fromEnv = process.env[BASE_URL_ENV[providerId]];
  return fromEnv && fromEnv.length > 0 ? fromEnv : undefined;
}

function resolveProvider(
  run: Pick<EvaluationRunRecord, "providerId" | "customEndpoint">,
  opts: { apiKey?: string; providerOverride?: ModelProvider }
): ModelProvider {
  if (opts.providerOverride) return opts.providerOverride;
  return createProviderAdapter(run.providerId, {
    ...(opts.apiKey !== undefined ? { apiKey: opts.apiKey } : {}),
    baseUrl: baseUrlFor(run.providerId, run.customEndpoint),
  });
}

/**
 * Recompute run progress counters from the checkpointed result rows.
 * completedItems counts every checkpointed result (including errors);
 * errorItems is the subset with outcome "error".
 */
function syncRunCounters(repo: BenchmarkRepository, runId: string): void {
  const results = repo.getResultsByRunId(runId);
  let errorItems = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let cost = 0;
  let latencySum = 0;
  for (const result of results) {
    if (result.outcome === "error") errorItems += 1;
    promptTokens += result.promptTokens;
    completionTokens += result.completionTokens;
    reasoningTokens += result.reasoningTokens;
    cost += result.estimatedCostUsd;
    latencySum += result.latencyMs;
  }
  repo.updateRun(runId, {
    completedItems: results.length,
    errorItems,
    totalPromptTokens: promptTokens,
    totalCompletionTokens: completionTokens,
    totalReasoningTokens: reasoningTokens,
    estimatedCostUsd: round6(cost),
    avgLatencyMs: results.length > 0 ? round2(latencySum / results.length) : 0,
  });
}

function collectRunItems(
  repo: BenchmarkRepository,
  run: EvaluationRunRecord
): BenchmarkItem[] {
  const items: BenchmarkItem[] = [];
  for (const slug of run.benchmarks) {
    const versionId = run.datasetVersions[slug];
    if (!versionId) continue;
    const versionItems = repo.getBenchmarkItems({
      datasetVersionId: versionId,
      benchmarkSlug: slug,
    });
    const limit = run.sampleSizePerBenchmark;
    items.push(
      ...(limit === null || limit === undefined
        ? versionItems
        : versionItems.slice(0, limit))
    );
  }
  return items;
}

export class EvaluationOrchestrator {
  private readonly jobs = new Map<string, ActiveJob>();
  private readonly defaultBackoffMs: number;
  private readonly defaultMaxAttempts: number;

  constructor(opts?: { backoffMs?: number; maxAttempts?: number }) {
    this.defaultBackoffMs = opts?.backoffMs ?? 250;
    this.defaultMaxAttempts = opts?.maxAttempts ?? 3;
  }

  async startEvaluation(
    repo: BenchmarkRepository,
    params: StartEvaluationParams,
    opts?: RunExecutionOptions
  ): Promise<EvaluationRunRecord> {
    if (!params.modelId || params.modelId.trim().length === 0) {
      throw new Error("modelId is required");
    }
    if (!params.benchmarks || params.benchmarks.length === 0) {
      throw new Error("benchmarks must contain at least one benchmark slug");
    }
    for (const slug of params.benchmarks) {
      if (!BENCHMARK_SLUGS.includes(slug) || !BENCHMARK_MAP[slug]) {
        throw new Error(`Unknown benchmark slug: ${String(slug)}`);
      }
    }
    if (
      params.sampleSizePerBenchmark !== undefined &&
      params.sampleSizePerBenchmark !== null &&
      (!Number.isInteger(params.sampleSizePerBenchmark) ||
        params.sampleSizePerBenchmark <= 0)
    ) {
      throw new Error("sampleSizePerBenchmark must be a positive integer or null");
    }

    const datasetVersions: Record<string, string> = {};
    let totalItems = 0;
    for (const slug of params.benchmarks) {
      const latest = repo.getLatestDatasetVersion(slug);
      if (!latest) {
        throw new Error(
          `No dataset version available for benchmark "${slug}". Sync or import data first.`
        );
      }
      datasetVersions[slug] = latest.id;
      const count = repo.countBenchmarkItems({
        datasetVersionId: latest.id,
        benchmarkSlug: slug,
      });
      const sample = params.sampleSizePerBenchmark ?? null;
      totalItems += sample === null ? count : Math.min(sample, count);
    }
    if (totalItems <= 0) {
      throw new Error("Selected benchmarks contain no items to evaluate");
    }

    const condition = buildEvaluationCondition({
      temperature: params.temperature ?? 0,
      maxTokens: params.maxTokens ?? 1024,
      reasoningEnabled: params.reasoningEnabled ?? false,
      reasoningEffort: params.reasoningEffort,
      seed: params.seed,
    });
    const concurrency = clampConcurrency(params.concurrency);

    const provider = resolveProvider(
      {
        providerId: params.providerId,
        customEndpoint: params.customEndpoint ?? null,
      },
      { apiKey: params.apiKey, providerOverride: opts?.providerOverride }
    );
    if (!opts?.providerOverride && !provider.isConfigured()) {
      throw new Error(
        `Provider "${params.providerId}" is not configured. Pass an apiKey for this run or set the provider API key in the server environment.`
      );
    }

    const run = repo.createRun({
      modelId: params.modelId,
      modelDisplayName: params.modelDisplayName ?? params.modelId,
      modelFamily: params.modelFamily ?? params.providerId,
      modelVersion: params.modelVersion ?? "",
      providerId: params.providerId,
      customEndpoint: params.customEndpoint ?? null,
      status: "queued",
      verificationSource: "independently_verified",
      benchmarks: [...params.benchmarks],
      datasetVersions,
      sampleSizePerBenchmark: params.sampleSizePerBenchmark ?? null,
      condition,
      concurrency,
      totalItems,
      completedItems: 0,
      errorItems: 0,
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      totalReasoningTokens: 0,
      estimatedCostUsd: 0,
      avgLatencyMs: 0,
      startedAt: null,
      completedAt: null,
      lastError: null,
      notes: params.notes ?? null,
    });

    const job = this.registerJob(run.id, params.apiKey, provider, opts);
    this.launch(repo, job, run);
    if (opts?.wait === false) {
      return repo.getRunById(run.id) ?? run;
    }
    await job.promise;
    return repo.getRunById(run.id) ?? run;
  }

  /**
   * Pause an active run. Workers stop after their in-flight item, which is
   * still checkpointed. The in-memory API key is cleared immediately.
   * Returns null when the run does not exist.
   */
  async pauseEvaluation(
    repo: BenchmarkRepository,
    runId: string
  ): Promise<EvaluationRunRecord | null> {
    const run = repo.getRunById(runId);
    if (!run) return null;
    const job = this.jobs.get(runId);
    if (job) {
      job.paused = true;
      job.apiKey = undefined;
    }
    if (run.status === "running" || run.status === "queued") {
      repo.updateRun(runId, { status: "paused" });
    }
    return repo.getRunById(runId);
  }

  /**
   * Resume a paused/queued/failed run, skipping every item that already has
   * a non-error result checkpointed (zero duplicate work).
   */
  async resumeEvaluation(
    repo: BenchmarkRepository,
    runId: string,
    opts?: RunExecutionOptions & { apiKey?: string }
  ): Promise<EvaluationRunRecord> {
    const run = repo.getRunById(runId);
    if (!run) {
      throw new Error(`Evaluation run ${runId} not found`);
    }
    if (run.status === "completed") return run;
    if (run.status === "cancelled") {
      throw new Error(`Cannot resume a cancelled evaluation run (${runId})`);
    }
    const active = this.jobs.get(runId);
    if (active && !active.paused && !active.cancelled) {
      if (opts?.wait === false) return run;
      await active.promise;
      return repo.getRunById(runId) ?? run;
    }

    const provider = resolveProvider(run, {
      apiKey: opts?.apiKey,
      providerOverride: opts?.providerOverride,
    });
    if (!opts?.providerOverride && !provider.isConfigured()) {
      throw new Error(
        `Provider "${run.providerId}" is not configured. Pass an apiKey for this run or set the provider API key in the server environment.`
      );
    }
    const job = this.registerJob(runId, opts?.apiKey, provider, opts);
    this.launch(repo, job, run);
    if (opts?.wait === false) {
      return repo.getRunById(runId) ?? run;
    }
    await job.promise;
    return repo.getRunById(runId) ?? run;
  }

  /**
   * Cancel an active run. In-flight provider calls are aborted; already
   * checkpointed results are kept. The in-memory API key is cleared.
   * Returns null when the run does not exist.
   */
  async cancelEvaluation(
    repo: BenchmarkRepository,
    runId: string
  ): Promise<EvaluationRunRecord | null> {
    const run = repo.getRunById(runId);
    if (!run) return null;
    const job = this.jobs.get(runId);
    if (job) {
      job.cancelled = true;
      job.apiKey = undefined;
      job.abortController.abort();
    }
    if (
      run.status === "running" ||
      run.status === "queued" ||
      run.status === "paused"
    ) {
      repo.updateRun(runId, { status: "cancelled" });
    }
    return repo.getRunById(runId);
  }

  /** Await the active job for a run (no-op when no job is active). */
  async waitForCompletion(
    repo: BenchmarkRepository,
    runId: string
  ): Promise<EvaluationRunRecord | null> {
    const job = this.jobs.get(runId);
    if (job?.promise) await job.promise;
    return repo.getRunById(runId);
  }

  private registerJob(
    runId: string,
    apiKey: string | undefined,
    provider: ModelProvider,
    opts?: RunExecutionOptions
  ): ActiveJob {
    const maxAttemptsRaw = opts?.maxAttempts ?? this.defaultMaxAttempts;
    const job: ActiveJob = {
      runId,
      paused: false,
      cancelled: false,
      abortController: new AbortController(),
      apiKey,
      provider,
      backoffMs: Math.max(0, opts?.backoffMs ?? this.defaultBackoffMs),
      maxAttempts: Math.min(5, Math.max(1, Math.floor(maxAttemptsRaw) || 1)),
    };
    this.jobs.set(runId, job);
    return job;
  }

  private launch(
    repo: BenchmarkRepository,
    job: ActiveJob,
    runSnapshot: EvaluationRunRecord
  ): void {
    const execution = this.execute(repo, job, runSnapshot);
    job.promise = execution.catch((error: unknown) => {
      const message = scrubSecret(
        error instanceof Error ? error.message : String(error),
        job.apiKey
      );
      try {
        const fresh = repo.getRunById(job.runId);
        if (fresh && fresh.status !== "cancelled" && fresh.status !== "completed") {
          repo.updateRun(job.runId, { status: "failed", lastError: message });
        }
      } catch {
        // Repository may already be closed during shutdown; nothing to persist.
      }
    });
  }

  private async execute(
    repo: BenchmarkRepository,
    job: ActiveJob,
    runSnapshot: EvaluationRunRecord
  ): Promise<void> {
    try {
      const run = repo.getRunById(job.runId) ?? runSnapshot;
      repo.updateRun(job.runId, {
        status: "running",
        startedAt: run.startedAt ?? new Date().toISOString(),
        lastError: null,
      });
      syncRunCounters(repo, job.runId);

      const alreadyDone = new Set(repo.getCompletedItemIds(job.runId));
      const items = collectRunItems(repo, run);
      const pending = items.filter((item) => !alreadyDone.has(item.id));

      let nextIndex = 0;
      const worker = async (): Promise<void> => {
        for (;;) {
          if (job.paused || job.cancelled) return;
          const current = nextIndex;
          nextIndex += 1;
          if (current >= pending.length) return;
          const item = pending[current];
          if (!item) return;
          await this.processItem(repo, job, run, item);
        }
      };
      const workerCount = Math.min(
        clampConcurrency(run.concurrency),
        Math.max(1, pending.length)
      );
      await Promise.all(
        Array.from({ length: workerCount }, () => worker())
      );

      const fresh = repo.getRunById(job.runId);
      if (!fresh) return;
      syncRunCounters(repo, job.runId);
      if (job.cancelled || fresh.status === "cancelled") {
        if (fresh.status !== "cancelled") {
          repo.updateRun(job.runId, { status: "cancelled" });
        }
      } else if (job.paused || fresh.status === "paused") {
        if (fresh.status !== "paused") {
          repo.updateRun(job.runId, { status: "paused" });
        }
      } else {
        repo.updateRun(job.runId, {
          status: "completed",
          completedAt: new Date().toISOString(),
        });
      }
    } finally {
      job.apiKey = undefined;
      job.provider = undefined;
      if (this.jobs.get(job.runId) === job) {
        this.jobs.delete(job.runId);
      }
    }
  }

  private async processItem(
    repo: BenchmarkRepository,
    job: ActiveJob,
    run: EvaluationRunRecord,
    item: BenchmarkItem
  ): Promise<void> {
    const provider = job.provider;
    if (!provider) return;
    const { systemPrompt, userPrompt } = formatItemPrompt(item);
    const promptSent = `${systemPrompt}\n\n${userPrompt}`;
    const startedAt = Date.now();
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= job.maxAttempts; attempt += 1) {
      if (job.cancelled || job.abortController.signal.aborted) return;
      if (job.paused && attempt > 1) return;
      try {
        const response = await provider.callModel({
          modelId: run.modelId,
          systemPrompt,
          userPrompt,
          temperature: run.condition.temperature,
          maxTokens: run.condition.maxTokens,
          reasoningEnabled: run.condition.reasoningEnabled,
          reasoningEffort: run.condition.reasoningEffort,
          seed: run.condition.seed,
          signal: job.abortController.signal,
        });
        if (job.cancelled) return;
        const grading = gradeBenchmarkItem(item, response.text);
        const estimatedCostUsd = estimateCostUsd(
          run.providerId,
          run.modelId,
          response.promptTokens,
          response.completionTokens
        );
        repo.upsertResult({
          runId: run.id,
          itemId: item.id,
          benchmarkSlug: item.benchmarkSlug,
          category: item.category,
          evidenceTier: item.evidenceTier,
          promptSent,
          rawResponse: response.text,
          extractedAnswer: grading.extractedAnswer,
          goldAnswer: item.goldAnswer,
          outcome: grading.outcome,
          isAbstention: grading.isAbstention,
          gradingMethod: grading.gradingMethod,
          gradingNotes: grading.gradingNotes,
          latencyMs:
            typeof response.latencyMs === "number" &&
            Number.isFinite(response.latencyMs)
              ? response.latencyMs
              : Date.now() - startedAt,
          promptTokens: response.promptTokens,
          completionTokens: response.completionTokens,
          reasoningTokens: response.reasoningTokens,
          estimatedCostUsd,
          errorMessage: null,
        });
        syncRunCounters(repo, run.id);
        return;
      } catch (error) {
        if (job.cancelled || job.abortController.signal.aborted) return;
        lastError = error;
        const attemptsLeft = attempt < job.maxAttempts;
        if (!attemptsLeft || !isTransientProviderError(error)) break;
        const delay = job.backoffMs * 2 ** (attempt - 1);
        await sleep(delay);
        if (job.cancelled || job.paused) return;
      }
    }

    if (job.cancelled) return;
    const rawMessage =
      lastError instanceof Error ? lastError.message : String(lastError ?? "Provider call failed");
    const errorMessage = scrubSecret(rawMessage, job.apiKey);
    repo.upsertResult({
      runId: run.id,
      itemId: item.id,
      benchmarkSlug: item.benchmarkSlug,
      category: item.category,
      evidenceTier: item.evidenceTier,
      promptSent,
      rawResponse: "",
      extractedAnswer: null,
      goldAnswer: item.goldAnswer,
      outcome: "error",
      isAbstention: false,
      gradingMethod: "deterministic",
      gradingNotes: `Provider error: ${errorMessage}`,
      latencyMs: Date.now() - startedAt,
      promptTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      estimatedCostUsd: 0,
      errorMessage,
    });
    syncRunCounters(repo, run.id);
  }
}

let defaultOrchestrator: EvaluationOrchestrator | null = null;

export function getOrchestrator(): EvaluationOrchestrator {
  if (!defaultOrchestrator) {
    defaultOrchestrator = new EvaluationOrchestrator();
  }
  return defaultOrchestrator;
}

export function startEvaluation(
  repo: BenchmarkRepository,
  params: StartEvaluationParams,
  opts?: RunExecutionOptions
): Promise<EvaluationRunRecord> {
  return getOrchestrator().startEvaluation(repo, params, opts);
}

export function pauseEvaluation(
  repo: BenchmarkRepository,
  runId: string
): Promise<EvaluationRunRecord | null> {
  return getOrchestrator().pauseEvaluation(repo, runId);
}

export function resumeEvaluation(
  repo: BenchmarkRepository,
  runId: string,
  opts?: RunExecutionOptions & { apiKey?: string }
): Promise<EvaluationRunRecord> {
  return getOrchestrator().resumeEvaluation(repo, runId, opts);
}

export function cancelEvaluation(
  repo: BenchmarkRepository,
  runId: string
): Promise<EvaluationRunRecord | null> {
  return getOrchestrator().cancelEvaluation(repo, runId);
}
