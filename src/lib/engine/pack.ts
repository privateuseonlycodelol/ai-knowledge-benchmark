import { createHash, randomUUID } from "node:crypto";
import { BENCHMARK_MAP, BENCHMARK_SLUGS } from "../domain/benchmarks";
import {
  PROMPT_TEMPLATE_VERSION,
  computeSystemPromptHash,
  formatItemPrompt,
} from "../domain/prompts";
import type {
  BenchmarkItem,
  BenchmarkSlug,
  DetailedEvaluationReport,
  EvaluationCategory,
  EvaluationCondition,
  EvaluationRunRecord,
  ProviderId,
  QuestionFormat,
} from "../domain/types";
import type { BenchmarkRepository } from "../db/repository";
import { gradeBenchmarkItem } from "../scoring/graders";
import { buildDetailedReport } from "./aggregator";

export type PackSourceMode = "web_interface" | "t3_code" | "manual_import";

export interface PromptPackItem {
  index: number;
  itemId: string;
  benchmarkSlug: BenchmarkSlug;
  category: EvaluationCategory;
  format: QuestionFormat;
  question: string;
  options: string[] | null;
  unit?: string;
}

export interface GeneratedPromptPack {
  packId: string;
  createdAt: string;
  benchmarks: BenchmarkSlug[];
  datasetVersions: Record<string, string>;
  itemCount: number;
  items: PromptPackItem[];
  promptText: string;
  conditionTag: string;
}

export interface ImportPackResponsesInput {
  modelId: string;
  modelDisplayName?: string;
  modelFamily?: string;
  modelVersion?: string;
  providerId: ProviderId;
  sourceMode: PackSourceMode;
  reasoningEnabled?: boolean;
  benchmarks: BenchmarkSlug[];
  datasetVersions: Record<string, string>;
  itemIds: string[];
  rawOutput?: string;
  structuredResponses?: Array<{
    itemId: string;
    rawResponse: string;
    latencyMs?: number;
  }>;
  notes?: string;
}

export interface ImportPackResponsesResult {
  run: EvaluationRunRecord;
  parsedCount: number;
  missingCount: number;
  report: DetailedEvaluationReport;
}

function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function cleanSegment(text: string): string {
  let cleaned = text.trim();
  cleaned = cleaned.replace(/^\s*[>\-:]\s*/, "").trim();
  cleaned = cleaned.replace(/```\s*$/, "").trim();
  return cleaned;
}

// ---------------------------------------------------------------------------
// Prompt pack generation
// ---------------------------------------------------------------------------

function buildPromptText(
  benchmarks: BenchmarkSlug[],
  items: PromptPackItem[]
): string {
  const benchmarkList = benchmarks
    .map((slug) => `${BENCHMARK_MAP[slug]?.name ?? slug} (${slug})`)
    .join(", ");
  const lines: string[] = [
    "You are being evaluated on a standardized City & Travel Knowledge benchmark (closed-book).",
    "",
    "Rules:",
    "- Do NOT use web search, browsing, code execution, or any external tools. Answer from memory only.",
    "- Answer EVERY question below, even if you are unsure.",
    "- For each question, reply using this exact marker format:",
    "",
    "[Q1 | ITEM:<itemId>]",
    "FINAL ANSWER: <LETTER or CONCISE ANSWER or UNANSWERED>",
    "",
    "- For multiple-choice questions, FINAL ANSWER must be the single letter of the correct option (A, B, C, or D).",
    "- For numeric questions, FINAL ANSWER must be just the number in the requested unit.",
    "- For all other questions, FINAL ANSWER must be a concise factual answer.",
    "- If a question has a false premise (such as an airport code, route, or place that does not exist) or you are unsure of the answer, do NOT guess or invent details. Instead write FINAL ANSWER: UNANSWERED for that question.",
    "- Repeat the [Qn | ITEM:<itemId>] header exactly for every answer so your reply can be scored automatically.",
    "",
    `Benchmarks in this pack: ${benchmarkList}`,
    `Total questions: ${items.length}`,
    "",
    "--- QUESTIONS ---",
    "",
  ];
  for (const item of items) {
    lines.push(`[Q${item.index} | ITEM:${item.itemId}]`);
    lines.push(item.question);
    if (item.options && item.options.length > 0) {
      item.options.forEach((option, idx) => {
        lines.push(`${String.fromCharCode(65 + idx)}. ${option}`);
      });
    }
    if (item.unit) {
      lines.push(`Unit: ${item.unit}`);
    }
    lines.push("");
  }
  lines.push("--- END OF QUESTIONS ---");
  lines.push(
    "Answer every question above using the [Qn | ITEM:<itemId>] format with a FINAL ANSWER line for each question."
  );
  return lines.join("\n");
}

export function generatePromptPack(
  repo: BenchmarkRepository,
  opts: {
    benchmarks: BenchmarkSlug[];
    sampleSizePerBenchmark?: number | null;
  }
): GeneratedPromptPack {
  if (!opts.benchmarks || opts.benchmarks.length === 0) {
    throw new Error("benchmarks must contain at least one benchmark slug");
  }
  const benchmarks: BenchmarkSlug[] = [];
  for (const slug of opts.benchmarks) {
    if (!BENCHMARK_SLUGS.includes(slug) || !BENCHMARK_MAP[slug]) {
      throw new Error(`Unknown benchmark slug: ${String(slug)}`);
    }
    if (!benchmarks.includes(slug)) benchmarks.push(slug);
  }
  const sample = opts.sampleSizePerBenchmark ?? null;
  if (
    sample !== null &&
    (!Number.isInteger(sample) || sample <= 0)
  ) {
    throw new Error("sampleSizePerBenchmark must be a positive integer or null");
  }

  const datasetVersions: Record<string, string> = {};
  const items: PromptPackItem[] = [];
  for (const slug of benchmarks) {
    const latest = repo.getLatestDatasetVersion(slug);
    if (!latest) {
      throw new Error(
        `No dataset version available for benchmark "${slug}". Sync or import data first.`
      );
    }
    datasetVersions[slug] = latest.id;
    const versionItems = repo.getBenchmarkItems({
      datasetVersionId: latest.id,
      benchmarkSlug: slug,
      ...(sample !== null ? { limit: sample } : {}),
    });
    for (const item of versionItems) {
      const packItem: PromptPackItem = {
        index: items.length + 1,
        itemId: item.id,
        benchmarkSlug: item.benchmarkSlug,
        category: item.category,
        format: item.format,
        question: item.question,
        options: item.options,
      };
      const unit = item.numericTolerance?.unit;
      if (unit) packItem.unit = unit;
      items.push(packItem);
    }
  }
  if (items.length === 0) {
    throw new Error(
      "Selected benchmarks contain no items. Sync or import data first."
    );
  }

  return {
    packId: randomUUID(),
    createdAt: new Date().toISOString(),
    benchmarks,
    datasetVersions,
    itemCount: items.length,
    items,
    promptText: buildPromptText(benchmarks, items),
    conditionTag: `${PROMPT_TEMPLATE_VERSION}:pack`,
  };
}

// ---------------------------------------------------------------------------
// Response parsing (resilient to messy web-chat / T3 Code output)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

function stringField(
  record: Record<string, unknown>,
  keys: readonly string[]
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string") return value;
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }
  return null;
}

function numberField(
  record: Record<string, unknown>,
  keys: readonly string[]
): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number(value.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function tryParseJsonArray(candidate: string): unknown[] | null {
  const text = candidate.trim();
  if (text.length === 0) return null;
  const attempts: string[] = [text];
  const firstBracket = text.indexOf("[");
  const lastBracket = text.lastIndexOf("]");
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    attempts.push(text.slice(firstBracket, lastBracket + 1));
  }
  for (const attempt of attempts) {
    try {
      const parsed: unknown = JSON.parse(attempt);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Not JSON — fall through to the next candidate / strategy.
    }
  }
  return null;
}

function responsesFromJson(
  rawOutput: string,
  orderedItemIds: Set<string>,
  itemIdByIndex: Map<number, string>
): Map<string, string> {
  const out = new Map<string, string>();
  const candidates: string[] = [];
  for (const match of rawOutput.matchAll(/```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)```/gi)) {
    candidates.push(match[1] ?? "");
  }
  candidates.push(rawOutput);
  let entries: unknown[] | null = null;
  for (const candidate of candidates) {
    entries = tryParseJsonArray(candidate);
    if (entries) break;
  }
  if (!entries) return out;
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const response = stringField(entry, [
      "rawResponse",
      "answer",
      "response",
      "finalAnswer",
      "text",
      "value",
    ]);
    if (response === null || response.trim().length === 0) continue;
    const itemId = stringField(entry, ["itemId", "item_id", "id"]);
    if (itemId !== null && orderedItemIds.has(itemId.trim())) {
      const key = itemId.trim();
      if (!out.has(key)) out.set(key, response.trim());
      continue;
    }
    const index = numberField(entry, ["index", "questionIndex", "q", "number"]);
    if (index !== null) {
      const byIndex = itemIdByIndex.get(index);
      if (byIndex && !out.has(byIndex)) out.set(byIndex, response.trim());
    }
  }
  return out;
}

interface MarkerHit {
  start: number;
  end: number;
  itemId: string;
}

function responsesFromMarkers(
  rawOutput: string,
  orderedItemIds: Set<string>
): Map<string, string> {
  const out = new Map<string, string>();
  const hits: MarkerHit[] = [];
  const markerRe =
    /\[(?:Q\d+\s*\|\s*)?ITEM:([^\]\s]+)\]|\bITEM:([A-Za-z0-9_.\-]+)/gi;
  for (const match of rawOutput.matchAll(markerRe)) {
    const rawId = (match[1] ?? match[2] ?? "").trim();
    if (rawId.length === 0 || !orderedItemIds.has(rawId)) continue;
    hits.push({
      start: match.index,
      end: match.index + match[0].length,
      itemId: rawId,
    });
  }
  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i];
    if (!hit) continue;
    const next = hits[i + 1];
    const segment = cleanSegment(
      rawOutput.slice(hit.end, next ? next.start : undefined)
    );
    if (segment.length > 0 && !out.has(hit.itemId)) {
      out.set(hit.itemId, segment);
    }
  }
  return out;
}

function responsesFromNumbered(
  rawOutput: string,
  itemIdByIndex: Map<number, string>
): Map<string, string> {
  const out = new Map<string, string>();
  const hits: MarkerHit[] = [];
  const numberedRe =
    /^[ \t]*(?:\*\*)?(?:\[Q(\d+)[^\]]*\]|Q(\d+)\s*[:.]|(\d+)\s*[.)])\s*/gm;
  for (const match of rawOutput.matchAll(numberedRe)) {
    const rawNumber = match[1] ?? match[2] ?? match[3];
    if (rawNumber === undefined) continue;
    const index = Number(rawNumber);
    if (!Number.isInteger(index) || index <= 0) continue;
    const itemId = itemIdByIndex.get(index);
    if (!itemId) continue;
    hits.push({
      start: match.index,
      end: match.index + match[0].length,
      itemId,
    });
  }
  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i];
    if (!hit) continue;
    const next = hits[i + 1];
    const segment = cleanSegment(
      rawOutput.slice(hit.end, next ? next.start : undefined)
    );
    if (segment.length > 0 && !out.has(hit.itemId)) {
      out.set(hit.itemId, segment);
    }
  }
  return out;
}

export function parsePackResponses(
  rawOutput: string,
  orderedItems: Array<{ index: number; itemId: string }>
): Map<string, string> {
  const result = new Map<string, string>();
  if (!rawOutput || rawOutput.trim().length === 0) return result;
  if (!orderedItems || orderedItems.length === 0) return result;
  const orderedItemIds = new Set<string>();
  const itemIdByIndex = new Map<number, string>();
  for (const item of orderedItems) {
    if (!item || typeof item.itemId !== "string" || item.itemId.length === 0) {
      continue;
    }
    orderedItemIds.add(item.itemId);
    if (Number.isInteger(item.index) && item.index > 0) {
      if (!itemIdByIndex.has(item.index)) {
        itemIdByIndex.set(item.index, item.itemId);
      }
    }
  }

  const merge = (source: Map<string, string>): void => {
    for (const [itemId, response] of source) {
      const cleaned = response.trim();
      if (cleaned.length > 0 && !result.has(itemId)) {
        result.set(itemId, cleaned);
      }
    }
  };

  try {
    merge(responsesFromJson(rawOutput, orderedItemIds, itemIdByIndex));
  } catch {
    // Parser must never crash on messy output.
  }
  try {
    merge(responsesFromMarkers(rawOutput, orderedItemIds));
  } catch {
    // Parser must never crash on messy output.
  }
  try {
    merge(responsesFromNumbered(rawOutput, itemIdByIndex));
  } catch {
    // Parser must never crash on messy output.
  }
  return result;
}

// ---------------------------------------------------------------------------
// Import + deterministic grading of pack responses
// ---------------------------------------------------------------------------

function buildPackCondition(
  sourceMode: PackSourceMode,
  reasoningEnabled: boolean
): EvaluationCondition {
  const promptTemplateVersion = `${PROMPT_TEMPLATE_VERSION}:${sourceMode}`;
  const systemPromptHash = computeSystemPromptHash();
  const canonical = JSON.stringify({
    promptTemplateVersion,
    temperature: 0,
    maxTokens: 0,
    reasoningEnabled,
    reasoningEffort: reasoningEnabled ? "medium" : null,
    seed: null,
    systemPromptHash,
  });
  const conditionHash = createHash("sha256")
    .update(canonical)
    .digest("hex")
    .slice(0, 16);
  const condition: EvaluationCondition = {
    promptTemplateVersion,
    temperature: 0,
    maxTokens: 0,
    reasoningEnabled,
    systemPromptHash,
    conditionHash,
  };
  if (reasoningEnabled) condition.reasoningEffort = "medium";
  return condition;
}

function lookupPackItems(
  repo: BenchmarkRepository,
  benchmarks: BenchmarkSlug[],
  datasetVersions: Record<string, string>,
  wantedItemIds: Set<string>
): Map<string, BenchmarkItem> {
  const found = new Map<string, BenchmarkItem>();
  const scanList: Array<{ slug: string; versionId: string }> = [];
  const seenSlugs = new Set<string>();
  for (const slug of benchmarks) {
    seenSlugs.add(slug);
    const versionId = datasetVersions[slug];
    if (versionId) scanList.push({ slug, versionId });
  }
  for (const [slug, versionId] of Object.entries(datasetVersions)) {
    if (!seenSlugs.has(slug) && versionId) {
      scanList.push({ slug, versionId });
    }
  }
  for (const { slug, versionId: rawVersionId } of scanList) {
    if (!BENCHMARK_SLUGS.includes(slug as BenchmarkSlug)) continue;
    let versionId = rawVersionId;
    const record =
      repo.getDatasetVersionById(rawVersionId) ??
      repo
        .listDatasetVersions(slug as BenchmarkSlug)
        .find((v) => v.version === rawVersionId);
    if (record) versionId = record.id;
    const items = repo.getBenchmarkItems({
      datasetVersionId: versionId,
      benchmarkSlug: slug as BenchmarkSlug,
    });
    for (const item of items) {
      if (wantedItemIds.has(item.id) && !found.has(item.id)) {
        found.set(item.id, item);
      }
    }
  }
  if (found.size < wantedItemIds.size) {
    for (const item of repo.getBenchmarkItems()) {
      if (wantedItemIds.has(item.id) && !found.has(item.id)) {
        found.set(item.id, item);
      }
    }
  }
  return found;
}

export function importPackResponses(
  repo: BenchmarkRepository,
  input: ImportPackResponsesInput
): ImportPackResponsesResult {
  if (!input.modelId || input.modelId.trim().length === 0) {
    throw new Error("modelId is required");
  }
  if (!input.benchmarks || input.benchmarks.length === 0) {
    throw new Error("benchmarks must contain at least one benchmark slug");
  }
  const benchmarks: BenchmarkSlug[] = [];
  for (const slug of input.benchmarks) {
    if (!BENCHMARK_SLUGS.includes(slug) || !BENCHMARK_MAP[slug]) {
      throw new Error(`Unknown benchmark slug: ${String(slug)}`);
    }
    if (!benchmarks.includes(slug)) benchmarks.push(slug);
  }
  const itemIds: string[] = [];
  for (const itemId of input.itemIds ?? []) {
    if (typeof itemId === "string" && itemId.length > 0 && !itemIds.includes(itemId)) {
      itemIds.push(itemId);
    }
  }
  if (itemIds.length === 0) {
    throw new Error("itemIds must contain at least one item id");
  }

  const itemsById = lookupPackItems(
    repo,
    benchmarks,
    input.datasetVersions ?? {},
    new Set(itemIds)
  );
  const unknownIds = itemIds.filter((itemId) => !itemsById.has(itemId));
  if (unknownIds.length > 0) {
    throw new Error(
      `Unknown benchmark item(s): ${unknownIds.join(", ")}. Sync or import the pinned dataset version first.`
    );
  }

  const orderedItems = itemIds.map((itemId, idx) => ({
    index: idx + 1,
    itemId,
  }));
  const latencyByItemId = new Map<string, number>();
  const parsed = new Map<string, string>();
  if (input.structuredResponses && input.structuredResponses.length > 0) {
    for (const entry of input.structuredResponses) {
      if (!entry || typeof entry.itemId !== "string") continue;
      const raw = typeof entry.rawResponse === "string" ? entry.rawResponse.trim() : "";
      if (raw.length > 0 && itemsById.has(entry.itemId)) {
        parsed.set(entry.itemId, raw);
      }
      if (
        typeof entry.latencyMs === "number" &&
        Number.isFinite(entry.latencyMs) &&
        entry.latencyMs >= 0
      ) {
        latencyByItemId.set(entry.itemId, entry.latencyMs);
      }
    }
  } else {
    const fromRaw = parsePackResponses(input.rawOutput ?? "", orderedItems);
    for (const [itemId, response] of fromRaw) parsed.set(itemId, response);
  }

  const parsedCount = itemIds.filter((itemId) => {
    const raw = parsed.get(itemId);
    return raw !== undefined && raw.trim().length > 0;
  }).length;
  const missingCount = itemIds.length - parsedCount;

  const reasoningEnabled = input.reasoningEnabled ?? false;
  const condition = buildPackCondition(input.sourceMode, reasoningEnabled);
  const now = new Date().toISOString();
  const packNote = `Zero-key prompt-pack import (${input.sourceMode})`;
  const notes = input.notes?.trim()
    ? `${packNote} · ${input.notes.trim()}`
    : packNote;
  let latencySum = 0;
  for (const itemId of itemIds) {
    latencySum += latencyByItemId.get(itemId) ?? 0;
  }

  const run = repo.createRun({
    modelId: input.modelId,
    modelDisplayName: input.modelDisplayName ?? input.modelId,
    modelFamily: input.modelFamily ?? input.providerId,
    modelVersion: input.modelVersion ?? "",
    providerId: input.providerId,
    customEndpoint: null,
    status: "completed",
    verificationSource: "independently_verified",
    benchmarks,
    datasetVersions: { ...(input.datasetVersions ?? {}) },
    sampleSizePerBenchmark: null,
    condition,
    concurrency: 1,
    totalItems: itemIds.length,
    completedItems: itemIds.length,
    errorItems: 0,
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    totalReasoningTokens: 0,
    estimatedCostUsd: 0,
    avgLatencyMs:
      itemIds.length > 0 ? round2(latencySum / itemIds.length) : 0,
    startedAt: now,
    completedAt: now,
    lastError: null,
    notes,
  });

  for (const itemId of itemIds) {
    const item = itemsById.get(itemId);
    if (!item) continue;
    const { systemPrompt, userPrompt } = formatItemPrompt(item);
    const promptSent = `${systemPrompt}\n\n${userPrompt}`;
    const rawResponse = parsed.get(itemId);
    const latencyMs = latencyByItemId.get(itemId) ?? 0;
    if (rawResponse === undefined || rawResponse.trim().length === 0) {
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
        outcome: "unanswered",
        isAbstention: true,
        gradingMethod: "deterministic",
        gradingNotes: "No response provided in imported pack",
        latencyMs,
        promptTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        estimatedCostUsd: 0,
        errorMessage: null,
      });
    } else {
      const grading = gradeBenchmarkItem(item, rawResponse);
      repo.upsertResult({
        runId: run.id,
        itemId: item.id,
        benchmarkSlug: item.benchmarkSlug,
        category: item.category,
        evidenceTier: item.evidenceTier,
        promptSent,
        rawResponse,
        extractedAnswer: grading.extractedAnswer,
        goldAnswer: item.goldAnswer,
        outcome: grading.outcome,
        isAbstention: grading.isAbstention,
        gradingMethod: grading.gradingMethod,
        gradingNotes: grading.gradingNotes,
        latencyMs,
        promptTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        estimatedCostUsd: 0,
        errorMessage: null,
      });
    }
  }

  const freshRun = repo.getRunById(run.id) ?? run;
  const report = buildDetailedReport(repo, run.id);
  if (!report) {
    throw new Error(`Failed to build report for imported run ${run.id}`);
  }
  return { run: freshRun, parsedCount, missingCount, report };
}
