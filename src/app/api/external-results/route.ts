import { NextResponse } from "next/server";
import { z } from "zod";
import { getRepository } from "@/lib/db/repository";
import type { BenchmarkSlug } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

const scoreSchema = z.object({
  accuracyPct: z.number().min(0).max(100),
  sampleSize: z.number().int().positive().optional(),
  notes: z.string().optional(),
});

const createExternalResultSchema = z.object({
  modelId: z.string().min(1),
  modelDisplayName: z.string().min(1).optional(),
  modelFamily: z.string().optional(),
  modelVersion: z.string().optional(),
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
  reportedDate: z.string().min(1).optional(),
  sourceName: z.string().min(1).optional(),
  sourceUrl: z.string().optional(),
  reasoningEnabled: z.boolean().optional(),
  scores: z
    .object({
      "flight-routing": scoreSchema.optional(),
      "urban-transit-layout": scoreSchema.optional(),
      "weather-landscape": scoreSchema.optional(),
      "cost-economy": scoreSchema.optional(),
      "culture-food": scoreSchema.optional(),
      "politics-hallucination": scoreSchema.optional(),
    })
    .refine((value) => Object.keys(value).length > 0, {
      message: "scores must contain at least one benchmark score",
    }),
  notes: z.string().optional(),
});

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const limitParam = url.searchParams.get("limit");
    const parsedLimit =
      limitParam === null ? undefined : Number(limitParam);
    const limit =
      parsedLimit !== undefined &&
      Number.isInteger(parsedLimit) &&
      parsedLimit >= 0
        ? parsedLimit
        : undefined;
    const repo = getRepository();
    const results = repo.listExternalResults(limit !== undefined ? { limit } : {});
    return NextResponse.json({ results });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to list external results";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createExternalResultSchema.safeParse(rawBody);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      return NextResponse.json({ error: detail }, { status: 400 });
    }
    const data = parsed.data;
    const scores: Partial<
      Record<
        BenchmarkSlug,
        { accuracyPct: number; sampleSize?: number; notes?: string }
      >
    > = {};
    for (const [slug, score] of Object.entries(data.scores)) {
      if (score) scores[slug as BenchmarkSlug] = score;
    }
    const repo = getRepository();
    const result = repo.createExternalResult({
      modelId: data.modelId,
      modelDisplayName: data.modelDisplayName ?? data.modelId,
      modelFamily: data.modelFamily ?? "",
      modelVersion: data.modelVersion ?? "",
      providerId: data.providerId,
      reportedDate: data.reportedDate ?? new Date().toISOString().slice(0, 10),
      sourceName: data.sourceName ?? "External report",
      sourceUrl: data.sourceUrl ?? "",
      reasoningEnabled: data.reasoningEnabled ?? false,
      scores,
      notes: data.notes,
    });
    return NextResponse.json({ result }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create external result";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id") ?? "";
    if (id.length === 0) {
      return NextResponse.json(
        { error: "id query parameter is required" },
        { status: 400 }
      );
    }
    const repo = getRepository();
    const deleted = repo.deleteExternalResult(id);
    if (!deleted) {
      return NextResponse.json(
        { error: `External result "${id}" not found` },
        { status: 404 }
      );
    }
    return NextResponse.json({ deleted: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to delete external result";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
