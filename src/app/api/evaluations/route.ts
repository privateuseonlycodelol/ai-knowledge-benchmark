import { NextResponse } from "next/server";
import { z } from "zod";
import { getRepository } from "@/lib/db/repository";
import type { ProviderId, RunStatus } from "@/lib/domain/types";
import { getOrchestrator } from "@/lib/engine/runner";
import { PROVIDER_IDS } from "@/lib/providers/types";

export const dynamic = "force-dynamic";

const RUN_STATUSES: RunStatus[] = [
  "queued",
  "running",
  "paused",
  "completed",
  "failed",
  "cancelled",
];

const createEvaluationSchema = z.object({
  providerId: z.enum([
    "openai",
    "anthropic",
    "gemini",
    "xai",
    "deepseek",
    "meta-llama",
    "mistral",
    "custom",
  ]),
  modelId: z.string().min(1),
  modelDisplayName: z.string().min(1).optional(),
  modelFamily: z.string().min(1).optional(),
  modelVersion: z.string().optional(),
  customEndpoint: z.string().min(1).optional(),
  benchmarks: z
    .array(
      z.enum([
        "flight-routing",
        "urban-transit-layout",
        "weather-landscape",
        "cost-economy",
        "culture-food",
        "politics-hallucination",
      ])
    )
    .min(1),
  sampleSizePerBenchmark: z.number().int().positive().nullable().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().positive().max(128000).optional(),
  reasoningEnabled: z.boolean().optional(),
  reasoningEffort: z.enum(["low", "medium", "high"]).optional(),
  seed: z.number().int().optional(),
  concurrency: z.number().int().positive().optional(),
  apiKey: z.string().min(1).optional(),
  notes: z.string().optional(),
});

function parseLimit(value: string | null, fallback: number): number {
  if (value === null || value.trim().length === 0) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return parsed;
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status") ?? "";
    const providerParam = url.searchParams.get("providerId") ?? "";
    const limit = Math.min(
      1000,
      Math.max(1, parseLimit(url.searchParams.get("limit"), 50) || 50)
    );
    if (statusParam.length > 0 && !RUN_STATUSES.includes(statusParam as RunStatus)) {
      return NextResponse.json(
        { error: `Unknown status "${statusParam}"` },
        { status: 400 }
      );
    }
    if (
      providerParam.length > 0 &&
      !PROVIDER_IDS.includes(providerParam as ProviderId)
    ) {
      return NextResponse.json(
        { error: `Unknown providerId "${providerParam}"` },
        { status: 400 }
      );
    }
    const repo = getRepository();
    const runs = repo.listRuns({
      ...(statusParam.length > 0 ? { status: statusParam as RunStatus } : {}),
      ...(providerParam.length > 0
        ? { providerId: providerParam as ProviderId }
        : {}),
      limit,
    });
    return NextResponse.json({ runs });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to list evaluations";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createEvaluationSchema.safeParse(rawBody);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      return NextResponse.json({ error: detail }, { status: 400 });
    }
    const repo = getRepository();
    try {
      // The one-time apiKey stays in memory inside the orchestrator job only.
      const run = await getOrchestrator().startEvaluation(repo, parsed.data, {
        wait: false,
      });
      return NextResponse.json({ run }, { status: 201 });
    } catch (startError) {
      const message =
        startError instanceof Error ? startError.message : "Failed to start evaluation";
      const status = /No dataset version/.test(message) ? 404 : 400;
      return NextResponse.json({ error: message }, { status });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to start evaluation";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
