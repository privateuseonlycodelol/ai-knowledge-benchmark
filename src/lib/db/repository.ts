import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  BenchmarkItem,
  BenchmarkSlug,
  CountryQuizItem,
  CountryQuizRecord,
  DatasetVersionRecord,
  EvaluationCategory,
  EvaluationCondition,
  EvaluationResultRecord,
  EvaluationRunRecord,
  EvidenceTier,
  ExternalReportedResult,
  ItemOutcome,
  ProviderId,
  RunStatus,
} from "../domain/types";
import { SQLITE_SCHEMA_SQL } from "./schema";

type SqlValue = string | number | null;
type SqlRow = Record<string, string | number | bigint | null | Uint8Array>;

export type CreateDatasetVersionInput = Omit<
  DatasetVersionRecord,
  "id" | "importedAt"
> &
  Partial<Pick<DatasetVersionRecord, "id" | "importedAt">>;

export type CreateRunInput = Omit<
  EvaluationRunRecord,
  "id" | "createdAt" | "updatedAt"
> &
  Partial<Pick<EvaluationRunRecord, "id" | "createdAt" | "updatedAt">>;

export type UpsertResultInput = Omit<
  EvaluationResultRecord,
  "id" | "createdAt"
> &
  Partial<Pick<EvaluationResultRecord, "id" | "createdAt">>;

export type CreateExternalResultInput = Omit<
  ExternalReportedResult,
  "id" | "createdAt"
> &
  Partial<Pick<ExternalReportedResult, "id" | "createdAt">>;

export type CreateCountryQuizInput = Omit<
  CountryQuizRecord,
  "id" | "createdAt" | "updatedAt"
> &
  Partial<Pick<CountryQuizRecord, "id" | "createdAt" | "updatedAt">>;

export type CreateCountryQuizItemInput = Omit<CountryQuizItem, "id"> &
  Partial<Pick<CountryQuizItem, "id">>;

export interface BenchmarkItemsQueryOptions {
  datasetVersionId?: string;
  benchmarkSlug?: BenchmarkSlug;
  category?: EvaluationCategory;
  evidenceTier?: EvidenceTier;
  cityFocus?: string;
  countryFocus?: string;
  limit?: number;
  offset?: number;
}

export interface ResultsQueryOptions {
  benchmarkSlug?: BenchmarkSlug;
  outcome?: ItemOutcome;
  category?: EvaluationCategory;
  evidenceTier?: EvidenceTier;
  limit?: number;
  offset?: number;
}

export interface ListRunsOptions {
  status?: RunStatus;
  providerId?: ProviderId;
  benchmarkSlug?: BenchmarkSlug;
  limit?: number;
  offset?: number;
}

export interface ListExternalResultsOptions {
  modelId?: string;
  providerId?: ProviderId;
  limit?: number;
  offset?: number;
}

export function getDefaultDbPath(): string {
  return (
    process.env.SQLITE_DB_PATH ||
    path.join(process.cwd(), "data", "benchmark.sqlite")
  );
}

function rowString(row: SqlRow, key: string): string {
  const value = row[key];
  if (value === null || value === undefined) return "";
  return String(value);
}

function rowNullableString(row: SqlRow, key: string): string | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  return String(value);
}

function rowNumber(row: SqlRow, key: string, fallback = 0): number {
  const value = row[key];
  if (value === null || value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function rowNullableNumber(row: SqlRow, key: string): number | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseJsonText(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function parseStringArray(text: string | null): string[] {
  const parsed = parseJsonText(text);
  if (!Array.isArray(parsed)) return [];
  const out: string[] = [];
  for (const entry of parsed) {
    if (typeof entry === "string") out.push(entry);
  }
  return out;
}

function parseRecord(text: string | null): Record<string, unknown> {
  const parsed = parseJsonText(text);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return {};
}

function parseCondition(text: string | null): EvaluationCondition {
  const raw = parseRecord(text);
  const textField = (key: string, fallback: string): string => {
    const value = raw[key];
    return typeof value === "string" && value.length > 0 ? value : fallback;
  };
  const numField = (key: string, fallback: number): number => {
    const value = raw[key];
    return typeof value === "number" && Number.isFinite(value)
      ? value
      : fallback;
  };
  const effortRaw = raw["reasoningEffort"];
  const effort =
    effortRaw === "low" || effortRaw === "medium" || effortRaw === "high"
      ? effortRaw
      : undefined;
  const seedRaw = raw["seed"];
  const condition: EvaluationCondition = {
    promptTemplateVersion: textField("promptTemplateVersion", "unknown"),
    temperature: numField("temperature", 0),
    maxTokens: numField("maxTokens", 0),
    reasoningEnabled: raw["reasoningEnabled"] === true,
    systemPromptHash: textField("systemPromptHash", ""),
    conditionHash: textField("conditionHash", ""),
  };
  if (effort !== undefined) condition.reasoningEffort = effort;
  if (typeof seedRaw === "number" && Number.isFinite(seedRaw)) {
    condition.seed = seedRaw;
  }
  return condition;
}

function normalizePagination(
  limit: number | undefined,
  offset: number | undefined
): { limit: number; offset: number } {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new RangeError(`limit must be a non-negative integer, got ${limit}`);
  }
  if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) {
    throw new RangeError(
      `offset must be a non-negative integer, got ${offset}`
    );
  }
  return { limit: limit ?? -1, offset: offset ?? 0 };
}

function datasetVersionFromRow(row: SqlRow): DatasetVersionRecord {
  const record: DatasetVersionRecord = {
    id: rowString(row, "id"),
    benchmarkSlug: rowString(row, "benchmark_slug") as BenchmarkSlug,
    version: rowString(row, "version"),
    source: rowString(row, "source"),
    split: rowString(row, "split") || "live",
    itemCount: rowNumber(row, "item_count"),
    sha256: rowString(row, "sha256"),
    importedAt: rowString(row, "imported_at"),
    license: rowString(row, "license"),
  };
  const notes = rowNullableString(row, "notes");
  if (notes !== null) record.notes = notes;
  return record;
}

function benchmarkItemFromRow(row: SqlRow): BenchmarkItem {
  const optionsText = rowNullableString(row, "options_json");
  const toleranceRaw = parseJsonText(
    rowNullableString(row, "numeric_tolerance_json")
  );
  let numericTolerance: BenchmarkItem["numericTolerance"] = null;
  if (
    toleranceRaw &&
    typeof toleranceRaw === "object" &&
    !Array.isArray(toleranceRaw)
  ) {
    numericTolerance = toleranceRaw as NonNullable<
      BenchmarkItem["numericTolerance"]
    >;
  }
  return {
    id: rowString(row, "id"),
    datasetVersionId: rowString(row, "dataset_version_id"),
    benchmarkSlug: rowString(row, "benchmark_slug") as BenchmarkSlug,
    upstreamId: rowString(row, "upstream_id"),
    question: rowString(row, "question"),
    options: optionsText ? parseStringArray(optionsText) : null,
    goldAnswer: rowString(row, "gold_answer"),
    goldAliases: parseStringArray(
      rowNullableString(row, "gold_aliases_json")
    ),
    category: rowString(row, "category") as EvaluationCategory,
    evidenceTier: rowString(row, "evidence_tier") as EvidenceTier,
    cityFocus: rowNullableString(row, "city_focus"),
    countryFocus: rowNullableString(row, "country_focus"),
    rawSubject: rowString(row, "raw_subject"),
    format: rowString(row, "format") as BenchmarkItem["format"],
    numericTolerance,
    metadata: parseRecord(rowNullableString(row, "metadata_json")),
  };
}

function runFromRow(row: SqlRow): EvaluationRunRecord {
  const benchmarksRaw = parseJsonText(
    rowNullableString(row, "benchmarks_json")
  );
  const benchmarks: BenchmarkSlug[] = [];
  if (Array.isArray(benchmarksRaw)) {
    for (const entry of benchmarksRaw) {
      if (typeof entry === "string") benchmarks.push(entry as BenchmarkSlug);
    }
  }
  const datasetVersionsRaw = parseRecord(
    rowNullableString(row, "dataset_versions_json")
  );
  const datasetVersions: Record<string, string> = {};
  for (const [key, value] of Object.entries(datasetVersionsRaw)) {
    if (typeof value === "string") datasetVersions[key] = value;
  }
  return {
    id: rowString(row, "id"),
    modelId: rowString(row, "model_id"),
    modelDisplayName: rowString(row, "model_display_name"),
    modelFamily: rowString(row, "model_family"),
    modelVersion: rowString(row, "model_version"),
    providerId: rowString(row, "provider_id") as ProviderId,
    customEndpoint: rowNullableString(row, "custom_endpoint"),
    status: rowString(row, "status") as RunStatus,
    verificationSource: rowString(
      row,
      "verification_source"
    ) as EvaluationRunRecord["verificationSource"],
    benchmarks,
    datasetVersions,
    sampleSizePerBenchmark: rowNullableNumber(
      row,
      "sample_size_per_benchmark"
    ),
    condition: parseCondition(rowNullableString(row, "condition_json")),
    concurrency: rowNumber(row, "concurrency", 1),
    totalItems: rowNumber(row, "total_items"),
    completedItems: rowNumber(row, "completed_items"),
    errorItems: rowNumber(row, "error_items"),
    totalPromptTokens: rowNumber(row, "total_prompt_tokens"),
    totalCompletionTokens: rowNumber(row, "total_completion_tokens"),
    totalReasoningTokens: rowNumber(row, "total_reasoning_tokens"),
    estimatedCostUsd: rowNumber(row, "estimated_cost_usd"),
    avgLatencyMs: rowNumber(row, "avg_latency_ms"),
    startedAt: rowNullableString(row, "started_at"),
    completedAt: rowNullableString(row, "completed_at"),
    createdAt: rowString(row, "created_at"),
    updatedAt: rowString(row, "updated_at"),
    lastError: rowNullableString(row, "last_error"),
    notes: rowNullableString(row, "notes"),
  };
}

function resultFromRow(row: SqlRow): EvaluationResultRecord {
  return {
    id: rowString(row, "id"),
    runId: rowString(row, "run_id"),
    itemId: rowString(row, "item_id"),
    benchmarkSlug: rowString(row, "benchmark_slug") as BenchmarkSlug,
    category: rowString(row, "category") as EvaluationCategory,
    evidenceTier: rowString(row, "evidence_tier") as EvidenceTier,
    promptSent: rowString(row, "prompt_sent"),
    rawResponse: rowString(row, "raw_response"),
    extractedAnswer: rowNullableString(row, "extracted_answer"),
    goldAnswer: rowString(row, "gold_answer"),
    outcome: rowString(row, "outcome") as ItemOutcome,
    isAbstention: rowNumber(row, "is_abstention") !== 0,
    gradingMethod: rowString(
      row,
      "grading_method"
    ) as EvaluationResultRecord["gradingMethod"],
    gradingNotes: rowString(row, "grading_notes"),
    latencyMs: rowNumber(row, "latency_ms"),
    promptTokens: rowNumber(row, "prompt_tokens"),
    completionTokens: rowNumber(row, "completion_tokens"),
    reasoningTokens: rowNumber(row, "reasoning_tokens"),
    estimatedCostUsd: rowNumber(row, "estimated_cost_usd"),
    errorMessage: rowNullableString(row, "error_message"),
    createdAt: rowString(row, "created_at"),
  };
}

function externalResultFromRow(row: SqlRow): ExternalReportedResult {
  const scoresRaw = parseRecord(rowNullableString(row, "scores_json"));
  const scores: ExternalReportedResult["scores"] = {};
  for (const [key, value] of Object.entries(scoresRaw)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      scores[key as BenchmarkSlug] = value as {
        accuracyPct: number;
        sampleSize?: number;
        notes?: string;
      };
    }
  }
  const record: ExternalReportedResult = {
    id: rowString(row, "id"),
    modelId: rowString(row, "model_id"),
    modelDisplayName: rowString(row, "model_display_name"),
    modelFamily: rowString(row, "model_family"),
    modelVersion: rowString(row, "model_version"),
    providerId: rowString(row, "provider_id") as ProviderId,
    reportedDate: rowString(row, "reported_date"),
    sourceName: rowString(row, "source_name"),
    sourceUrl: rowString(row, "source_url"),
    reasoningEnabled: rowNumber(row, "reasoning_enabled") !== 0,
    scores,
    createdAt: rowString(row, "created_at"),
  };
  const notes = rowNullableString(row, "notes");
  if (notes !== null) record.notes = notes;
  return record;
}

export class BenchmarkRepository {
  private readonly db: DatabaseSync;
  private closedFlag = false;

  constructor(dbPath: string = getDefaultDbPath()) {
    if (dbPath !== ":memory:") {
      mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec(SQLITE_SCHEMA_SQL);
  }

  close(): void {
    if (!this.closedFlag) {
      this.closedFlag = true;
      this.db.close();
    }
  }

  // -- Dataset versions ----------------------------------------------------

  createDatasetVersion(input: CreateDatasetVersionInput): DatasetVersionRecord {
    const existing = this.db
      .prepare(
        `SELECT * FROM dataset_versions
         WHERE benchmark_slug = ? AND version = ? AND split = ?`
      )
      .get(input.benchmarkSlug, input.version, input.split) as
      | SqlRow
      | undefined;
    if (existing) {
      const mapped = datasetVersionFromRow(existing);
      if (mapped.sha256 !== input.sha256) {
        throw new Error(
          `Dataset version ${input.benchmarkSlug}@${input.version} (${input.split}) already exists with a different sha256`
        );
      }
      return mapped;
    }
    const record: DatasetVersionRecord = {
      id: input.id ?? randomUUID(),
      benchmarkSlug: input.benchmarkSlug,
      version: input.version,
      source: input.source,
      split: input.split,
      itemCount: input.itemCount,
      sha256: input.sha256,
      importedAt: input.importedAt ?? new Date().toISOString(),
      license: input.license,
    };
    if (input.notes !== undefined) record.notes = input.notes;
    this.db
      .prepare(
        `INSERT INTO dataset_versions
           (id, benchmark_slug, version, source, split, item_count, sha256,
            imported_at, license, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.benchmarkSlug,
        record.version,
        record.source,
        record.split,
        record.itemCount,
        record.sha256,
        record.importedAt,
        record.license,
        record.notes ?? null
      );
    return record;
  }

  listDatasetVersions(benchmarkSlug?: BenchmarkSlug): DatasetVersionRecord[] {
    const rows = (
      benchmarkSlug
        ? this.db
            .prepare(
              `SELECT * FROM dataset_versions WHERE benchmark_slug = ?
               ORDER BY imported_at DESC, rowid DESC`
            )
            .all(benchmarkSlug)
        : this.db
            .prepare(
              `SELECT * FROM dataset_versions
               ORDER BY imported_at DESC, rowid DESC`
            )
            .all()
    ) as SqlRow[];
    return rows.map(datasetVersionFromRow);
  }

  getLatestDatasetVersion(
    benchmarkSlug: BenchmarkSlug
  ): DatasetVersionRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM dataset_versions WHERE benchmark_slug = ?
         ORDER BY imported_at DESC, rowid DESC LIMIT 1`
      )
      .get(benchmarkSlug) as SqlRow | undefined;
    return row ? datasetVersionFromRow(row) : null;
  }

  getDatasetVersionById(id: string): DatasetVersionRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM dataset_versions WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? datasetVersionFromRow(row) : null;
  }

  deleteDatasetVersion(id: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM dataset_versions WHERE id = ?`)
      .run(id);
    return Number(result.changes) > 0;
  }

  // -- Benchmark items -----------------------------------------------------

  insertBenchmarkItems(items: BenchmarkItem[]): void {
    if (items.length === 0) return;
    const stmt = this.db.prepare(
      // INSERT OR REPLACE (not ON CONFLICT DO UPDATE): item ids are stable
      // across dataset versions, and an in-place UPDATE would keep the row's
      // original rowid, so ORDER BY rowid would surface archaeological
      // first-sync items instead of the newest version's interleaved order.
      // REPLACE deletes and re-inserts, giving fresh rowids in input order.
      `INSERT OR REPLACE INTO benchmark_items
         (id, dataset_version_id, benchmark_slug, upstream_id, question,
          options_json, gold_answer, gold_aliases_json, category,
          evidence_tier, city_focus, country_focus, raw_subject, format,
          numeric_tolerance_json, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const item of items) {
        stmt.run(
          item.id,
          item.datasetVersionId,
          item.benchmarkSlug,
          item.upstreamId,
          item.question,
          item.options ? JSON.stringify(item.options) : null,
          item.goldAnswer,
          JSON.stringify(item.goldAliases),
          item.category,
          item.evidenceTier,
          item.cityFocus,
          item.countryFocus,
          item.rawSubject,
          item.format,
          item.numericTolerance ? JSON.stringify(item.numericTolerance) : null,
          JSON.stringify(item.metadata)
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private resolveItemsQuery(
    a?: string | BenchmarkItemsQueryOptions,
    b?: BenchmarkItemsQueryOptions
  ): BenchmarkItemsQueryOptions {
    if (typeof a === "string") return { ...b, datasetVersionId: a };
    return { ...a, ...b };
  }

  getBenchmarkItems(
    datasetVersionId: string,
    opts?: Omit<BenchmarkItemsQueryOptions, "datasetVersionId">
  ): BenchmarkItem[];
  getBenchmarkItems(opts?: BenchmarkItemsQueryOptions): BenchmarkItem[];
  getBenchmarkItems(
    a?: string | BenchmarkItemsQueryOptions,
    b?: BenchmarkItemsQueryOptions
  ): BenchmarkItem[] {
    const opts = this.resolveItemsQuery(a, b);
    const { limit, offset } = normalizePagination(opts.limit, opts.offset);
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (opts.datasetVersionId) {
      clauses.push("dataset_version_id = ?");
      params.push(opts.datasetVersionId);
    }
    if (opts.benchmarkSlug) {
      clauses.push("benchmark_slug = ?");
      params.push(opts.benchmarkSlug);
    }
    if (opts.category) {
      clauses.push("category = ?");
      params.push(opts.category);
    }
    if (opts.evidenceTier) {
      clauses.push("evidence_tier = ?");
      params.push(opts.evidenceTier);
    }
    if (opts.cityFocus) {
      clauses.push("city_focus = ?");
      params.push(opts.cityFocus);
    }
    if (opts.countryFocus) {
      clauses.push("country_focus = ?");
      params.push(opts.countryFocus);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT * FROM benchmark_items ${where}
         ORDER BY rowid ASC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as SqlRow[];
    return rows.map(benchmarkItemFromRow);
  }

  countBenchmarkItems(
    datasetVersionId: string,
    opts?: Omit<
      BenchmarkItemsQueryOptions,
      "datasetVersionId" | "limit" | "offset"
    >
  ): number;
  countBenchmarkItems(opts?: BenchmarkItemsQueryOptions): number;
  countBenchmarkItems(
    a?: string | BenchmarkItemsQueryOptions,
    b?: BenchmarkItemsQueryOptions
  ): number {
    const opts = this.resolveItemsQuery(a, b);
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (opts.datasetVersionId) {
      clauses.push("dataset_version_id = ?");
      params.push(opts.datasetVersionId);
    }
    if (opts.benchmarkSlug) {
      clauses.push("benchmark_slug = ?");
      params.push(opts.benchmarkSlug);
    }
    if (opts.category) {
      clauses.push("category = ?");
      params.push(opts.category);
    }
    if (opts.evidenceTier) {
      clauses.push("evidence_tier = ?");
      params.push(opts.evidenceTier);
    }
    if (opts.cityFocus) {
      clauses.push("city_focus = ?");
      params.push(opts.cityFocus);
    }
    if (opts.countryFocus) {
      clauses.push("country_focus = ?");
      params.push(opts.countryFocus);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM benchmark_items ${where}`)
      .get(...params) as SqlRow | undefined;
    return row ? rowNumber(row, "n") : 0;
  }

  // -- Evaluation runs -----------------------------------------------------

  createRun(input: CreateRunInput): EvaluationRunRecord {
    const now = new Date().toISOString();
    const record: EvaluationRunRecord = {
      ...input,
      id: input.id ?? randomUUID(),
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    if (this.getRunById(record.id)) {
      throw new Error(`Evaluation run ${record.id} already exists`);
    }
    this.db
      .prepare(
        `INSERT INTO evaluation_runs
           (id, model_id, model_display_name, model_family, model_version,
            provider_id, custom_endpoint, status, verification_source,
            benchmarks_json, dataset_versions_json,
            sample_size_per_benchmark, condition_json, concurrency,
            total_items, completed_items, error_items, total_prompt_tokens,
            total_completion_tokens, total_reasoning_tokens,
            estimated_cost_usd, avg_latency_ms, started_at, completed_at,
            created_at, updated_at, last_error, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.modelId,
        record.modelDisplayName,
        record.modelFamily,
        record.modelVersion,
        record.providerId,
        record.customEndpoint ?? null,
        record.status,
        record.verificationSource,
        JSON.stringify(record.benchmarks),
        JSON.stringify(record.datasetVersions),
        record.sampleSizePerBenchmark,
        JSON.stringify(record.condition),
        record.concurrency,
        record.totalItems,
        record.completedItems,
        record.errorItems,
        record.totalPromptTokens,
        record.totalCompletionTokens,
        record.totalReasoningTokens,
        record.estimatedCostUsd,
        record.avgLatencyMs,
        record.startedAt,
        record.completedAt,
        record.createdAt,
        record.updatedAt,
        record.lastError,
        record.notes
      );
    return record;
  }

  updateRun(
    id: string,
    patch: Partial<EvaluationRunRecord>
  ): EvaluationRunRecord | null {
    const existing = this.getRunById(id);
    if (!existing) return null;
    const updated: EvaluationRunRecord = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: patch.updatedAt ?? new Date().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE evaluation_runs SET
           model_id = ?, model_display_name = ?, model_family = ?,
           model_version = ?, provider_id = ?, custom_endpoint = ?,
           status = ?, verification_source = ?, benchmarks_json = ?,
           dataset_versions_json = ?, sample_size_per_benchmark = ?,
           condition_json = ?, concurrency = ?, total_items = ?,
           completed_items = ?, error_items = ?, total_prompt_tokens = ?,
           total_completion_tokens = ?, total_reasoning_tokens = ?,
           estimated_cost_usd = ?, avg_latency_ms = ?, started_at = ?,
           completed_at = ?, updated_at = ?, last_error = ?, notes = ?
         WHERE id = ?`
      )
      .run(
        updated.modelId,
        updated.modelDisplayName,
        updated.modelFamily,
        updated.modelVersion,
        updated.providerId,
        updated.customEndpoint ?? null,
        updated.status,
        updated.verificationSource,
        JSON.stringify(updated.benchmarks),
        JSON.stringify(updated.datasetVersions),
        updated.sampleSizePerBenchmark,
        JSON.stringify(updated.condition),
        updated.concurrency,
        updated.totalItems,
        updated.completedItems,
        updated.errorItems,
        updated.totalPromptTokens,
        updated.totalCompletionTokens,
        updated.totalReasoningTokens,
        updated.estimatedCostUsd,
        updated.avgLatencyMs,
        updated.startedAt,
        updated.completedAt,
        updated.updatedAt,
        updated.lastError,
        updated.notes,
        updated.id
      );
    return updated;
  }

  getRunById(id: string): EvaluationRunRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM evaluation_runs WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? runFromRow(row) : null;
  }

  listRuns(opts?: ListRunsOptions): EvaluationRunRecord[] {
    const { limit, offset } = normalizePagination(opts?.limit, opts?.offset);
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (opts?.status) {
      clauses.push("status = ?");
      params.push(opts.status);
    }
    if (opts?.providerId) {
      clauses.push("provider_id = ?");
      params.push(opts.providerId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT * FROM evaluation_runs ${where}
         ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as SqlRow[];
    const runs = rows.map(runFromRow);
    if (opts?.benchmarkSlug) {
      return runs.filter((run) => run.benchmarks.includes(opts.benchmarkSlug as BenchmarkSlug));
    }
    return runs;
  }

  deleteRun(id: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM evaluation_runs WHERE id = ?`)
      .run(id);
    return Number(result.changes) > 0;
  }

  // -- Evaluation results --------------------------------------------------

  upsertResult(input: UpsertResultInput): EvaluationResultRecord {
    const record: EvaluationResultRecord = {
      ...input,
      id: input.id ?? randomUUID(),
      createdAt: input.createdAt ?? new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO evaluation_results
           (id, run_id, item_id, benchmark_slug, category, evidence_tier,
            prompt_sent, raw_response, extracted_answer, gold_answer, outcome,
            is_abstention, grading_method, grading_notes, latency_ms,
            prompt_tokens, completion_tokens, reasoning_tokens,
            estimated_cost_usd, error_message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id, item_id) DO UPDATE SET
           benchmark_slug = excluded.benchmark_slug,
           category = excluded.category,
           evidence_tier = excluded.evidence_tier,
           prompt_sent = excluded.prompt_sent,
           raw_response = excluded.raw_response,
           extracted_answer = excluded.extracted_answer,
           gold_answer = excluded.gold_answer,
           outcome = excluded.outcome,
           is_abstention = excluded.is_abstention,
           grading_method = excluded.grading_method,
           grading_notes = excluded.grading_notes,
           latency_ms = excluded.latency_ms,
           prompt_tokens = excluded.prompt_tokens,
           completion_tokens = excluded.completion_tokens,
           reasoning_tokens = excluded.reasoning_tokens,
           estimated_cost_usd = excluded.estimated_cost_usd,
           error_message = excluded.error_message`
      )
      .run(
        record.id,
        record.runId,
        record.itemId,
        record.benchmarkSlug,
        record.category,
        record.evidenceTier,
        record.promptSent,
        record.rawResponse,
        record.extractedAnswer,
        record.goldAnswer,
        record.outcome,
        record.isAbstention ? 1 : 0,
        record.gradingMethod,
        record.gradingNotes,
        record.latencyMs,
        record.promptTokens,
        record.completionTokens,
        record.reasoningTokens,
        record.estimatedCostUsd,
        record.errorMessage,
        record.createdAt
      );
    const row = this.db
      .prepare(
        `SELECT * FROM evaluation_results WHERE run_id = ? AND item_id = ?`
      )
      .get(record.runId, record.itemId) as SqlRow | undefined;
    return row ? resultFromRow(row) : record;
  }

  getResultsByRunId(
    runId: string,
    opts?: ResultsQueryOptions
  ): EvaluationResultRecord[] {
    const { limit, offset } = normalizePagination(opts?.limit, opts?.offset);
    const clauses: string[] = ["run_id = ?"];
    const params: SqlValue[] = [runId];
    if (opts?.benchmarkSlug) {
      clauses.push("benchmark_slug = ?");
      params.push(opts.benchmarkSlug);
    }
    if (opts?.outcome) {
      clauses.push("outcome = ?");
      params.push(opts.outcome);
    }
    if (opts?.category) {
      clauses.push("category = ?");
      params.push(opts.category);
    }
    if (opts?.evidenceTier) {
      clauses.push("evidence_tier = ?");
      params.push(opts.evidenceTier);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM evaluation_results WHERE ${clauses.join(" AND ")}
         ORDER BY created_at ASC, item_id ASC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as SqlRow[];
    return rows.map(resultFromRow);
  }

  getCompletedItemIds(runId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT item_id FROM evaluation_results
         WHERE run_id = ? AND outcome != 'error'
         ORDER BY created_at ASC, item_id ASC`
      )
      .all(runId) as SqlRow[];
    return rows.map((row) => rowString(row, "item_id"));
  }

  // -- External reported results -------------------------------------------

  createExternalResult(
    input: CreateExternalResultInput
  ): ExternalReportedResult {
    const record: ExternalReportedResult = {
      ...input,
      id: input.id ?? randomUUID(),
      createdAt: input.createdAt ?? new Date().toISOString(),
    };
    if (
      this.db
        .prepare(`SELECT id FROM external_reported_results WHERE id = ?`)
        .get(record.id)
    ) {
      throw new Error(`External reported result ${record.id} already exists`);
    }
    this.db
      .prepare(
        `INSERT INTO external_reported_results
           (id, model_id, model_display_name, model_family, model_version,
            provider_id, reported_date, source_name, source_url,
            reasoning_enabled, scores_json, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.modelId,
        record.modelDisplayName,
        record.modelFamily,
        record.modelVersion,
        record.providerId,
        record.reportedDate,
        record.sourceName,
        record.sourceUrl,
        record.reasoningEnabled ? 1 : 0,
        JSON.stringify(record.scores),
        record.notes ?? null,
        record.createdAt
      );
    return record;
  }

  listExternalResults(
    opts?: ListExternalResultsOptions
  ): ExternalReportedResult[] {
    const { limit, offset } = normalizePagination(opts?.limit, opts?.offset);
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (opts?.modelId) {
      clauses.push("model_id = ?");
      params.push(opts.modelId);
    }
    if (opts?.providerId) {
      clauses.push("provider_id = ?");
      params.push(opts.providerId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT * FROM external_reported_results ${where}
         ORDER BY reported_date DESC, created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as SqlRow[];
    return rows.map(externalResultFromRow);
  }

  deleteExternalResult(id: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM external_reported_results WHERE id = ?`)
      .run(id);
    return Number(result.changes) > 0;
  }

  // -- Country quizzes -----------------------------------------------------

  createCountryQuiz(
    quizInput: CreateCountryQuizInput,
    itemsInput: Array<Omit<CreateCountryQuizItemInput, "quizId">>
  ): { quiz: CountryQuizRecord; items: CountryQuizItem[] } {
    const now = new Date().toISOString();
    const quiz: CountryQuizRecord = {
      ...quizInput,
      id: quizInput.id ?? randomUUID(),
      itemCount: itemsInput.length,
      createdAt: quizInput.createdAt ?? now,
      updatedAt: quizInput.updatedAt ?? now,
    };

    const insertQuiz = this.db.prepare(
      `INSERT INTO country_quizzes
         (id, title, country_code, country_name, description, categories_json,
          item_count, sha256, source_summary, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertItem = this.db.prepare(
      `INSERT INTO country_quiz_items
         (id, quiz_id, position, benchmark_slug, question, options_json,
          gold_answer, gold_aliases_json, category, evidence_tier,
          city_focus, country_focus, format, numeric_tolerance_json, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const savedItems: CountryQuizItem[] = [];
    this.db.exec("BEGIN");
    try {
      insertQuiz.run(
        quiz.id,
        quiz.title,
        quiz.countryCode,
        quiz.countryName,
        quiz.description,
        JSON.stringify(quiz.categories),
        quiz.itemCount,
        quiz.sha256,
        quiz.sourceSummary,
        quiz.createdAt,
        quiz.updatedAt
      );
      for (let i = 0; i < itemsInput.length; i += 1) {
        const raw = itemsInput[i]!;
        const item: CountryQuizItem = {
          ...raw,
          id: raw.id ?? randomUUID(),
          quizId: quiz.id,
          position: raw.position ?? i + 1,
        };
        insertItem.run(
          item.id,
          item.quizId,
          item.position,
          item.benchmarkSlug,
          item.question,
          item.options ? JSON.stringify(item.options) : null,
          item.goldAnswer,
          JSON.stringify(item.goldAliases),
          item.category,
          item.evidenceTier,
          item.cityFocus ?? null,
          item.countryFocus,
          item.format,
          item.numericTolerance ? JSON.stringify(item.numericTolerance) : null,
          JSON.stringify(item.metadata ?? {})
        );
        savedItems.push(item);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return { quiz, items: savedItems };
  }

  listCountryQuizzes(opts?: {
    countryCode?: string;
    limit?: number;
    offset?: number;
  }): CountryQuizRecord[] {
    const { limit, offset } = normalizePagination(opts?.limit, opts?.offset);
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (opts?.countryCode) {
      clauses.push("UPPER(country_code) = UPPER(?)");
      params.push(opts.countryCode);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT * FROM country_quizzes ${where}
         ORDER BY created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as SqlRow[];
    return rows.map((row) => ({
      id: rowString(row, "id"),
      title: rowString(row, "title"),
      countryCode: rowString(row, "country_code"),
      countryName: rowString(row, "country_name"),
      description: rowString(row, "description"),
      categories: parseStringArray(
        rowNullableString(row, "categories_json")
      ) as EvaluationCategory[],
      itemCount: rowNumber(row, "item_count"),
      sha256: rowString(row, "sha256"),
      sourceSummary: rowString(row, "source_summary"),
      createdAt: rowString(row, "created_at"),
      updatedAt: rowString(row, "updated_at"),
    }));
  }

  getCountryQuizById(id: string): CountryQuizRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM country_quizzes WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    if (!row) return null;
    return {
      id: rowString(row, "id"),
      title: rowString(row, "title"),
      countryCode: rowString(row, "country_code"),
      countryName: rowString(row, "country_name"),
      description: rowString(row, "description"),
      categories: parseStringArray(
        rowNullableString(row, "categories_json")
      ) as EvaluationCategory[],
      itemCount: rowNumber(row, "item_count"),
      sha256: rowString(row, "sha256"),
      sourceSummary: rowString(row, "source_summary"),
      createdAt: rowString(row, "created_at"),
      updatedAt: rowString(row, "updated_at"),
    };
  }

  getCountryQuizItems(quizId: string): CountryQuizItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM country_quiz_items WHERE quiz_id = ? ORDER BY position ASC`
      )
      .all(quizId) as SqlRow[];
    return rows.map((row) => {
      const optionsText = rowNullableString(row, "options_json");
      const toleranceRaw = parseJsonText(
        rowNullableString(row, "numeric_tolerance_json")
      );
      let numericTolerance: CountryQuizItem["numericTolerance"] = null;
      if (
        toleranceRaw &&
        typeof toleranceRaw === "object" &&
        !Array.isArray(toleranceRaw)
      ) {
        numericTolerance = toleranceRaw as NonNullable<
          CountryQuizItem["numericTolerance"]
        >;
      }
      return {
        id: rowString(row, "id"),
        quizId: rowString(row, "quiz_id"),
        position: rowNumber(row, "position"),
        benchmarkSlug: rowString(row, "benchmark_slug") as BenchmarkSlug,
        question: rowString(row, "question"),
        options: optionsText ? parseStringArray(optionsText) : null,
        goldAnswer: rowString(row, "gold_answer"),
        goldAliases: parseStringArray(
          rowNullableString(row, "gold_aliases_json")
        ),
        category: rowString(row, "category") as EvaluationCategory,
        evidenceTier: rowString(row, "evidence_tier") as EvidenceTier,
        cityFocus: rowNullableString(row, "city_focus"),
        countryFocus: rowString(row, "country_focus"),
        format: rowString(row, "format") as CountryQuizItem["format"],
        numericTolerance,
        metadata: parseRecord(rowNullableString(row, "metadata_json")),
      };
    });
  }

  deleteCountryQuiz(id: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM country_quizzes WHERE id = ?`)
      .run(id);
    return Number(result.changes) > 0;
  }

  listSyncedCountries(): Array<{ country: string; itemCount: number }> {
    const rows = this.db
      .prepare(
        `SELECT bi.country_focus AS country, COUNT(*) AS item_count
         FROM benchmark_items bi
         INNER JOIN (
           SELECT benchmark_slug, MAX(imported_at) AS max_imported
           FROM dataset_versions
           GROUP BY benchmark_slug
         ) latest ON latest.benchmark_slug = bi.benchmark_slug
         INNER JOIN dataset_versions dv
           ON dv.id = bi.dataset_version_id
           AND dv.benchmark_slug = latest.benchmark_slug
           AND dv.imported_at = latest.max_imported
         WHERE bi.country_focus IS NOT NULL AND TRIM(bi.country_focus) != ''
         GROUP BY bi.country_focus
         ORDER BY item_count DESC, country ASC`
      )
      .all() as SqlRow[];
    return rows.map((row) => ({
      country: rowString(row, "country"),
      itemCount: rowNumber(row, "item_count"),
    }));
  }
}

let defaultRepository: BenchmarkRepository | null = null;

export function getRepository(): BenchmarkRepository {
  if (!defaultRepository) {
    defaultRepository = new BenchmarkRepository(getDefaultDbPath());
  }
  return defaultRepository;
}

export function createRepository(dbPath: string): BenchmarkRepository {
  return new BenchmarkRepository(dbPath);
}

