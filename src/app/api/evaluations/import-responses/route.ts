import { NextResponse } from "next/server";
import { z } from "zod";
import { getRepository } from "@/lib/db/repository";
import { importPackResponses } from "@/lib/engine/pack";

export const dynamic = "force-dynamic";

const benchmarkSlugSchema = z.enum([
  "flight-routing",
  "urban-transit-layout",
  "weather-landscape",
  "cost-economy",
  "culture-food",
  "politics-hallucination",
]);

const importBodySchema = z.object({
  modelId: z.string().min(1),
  modelDisplayName: z.string().min(1).optional(),
  modelFamily: z.string().min(1).optional(),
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
  sourceMode: z.enum(["web_interface", "t3_code", "manual_import"]),
  reasoningEnabled: z.boolean().optional(),
  benchmarks: z.array(benchmarkSlugSchema).min(1),
  datasetVersions: z.record(z.string(), z.string()),
  itemIds: z.array(z.string().min(1)).min(1),
  rawOutput: z.string().optional(),
  structuredResponses: z
    .array(
      z.object({
        itemId: z.string().min(1),
        rawResponse: z.string(),
        latencyMs: z.number().nonnegative().optional(),
      })
    )
    .optional(),
  notes: z.string().optional(),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = importBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      return NextResponse.json({ error: detail }, { status: 400 });
    }
    const repo = getRepository();
    try {
      const result = importPackResponses(repo, {
        modelId: parsed.data.modelId,
        ...(parsed.data.modelDisplayName !== undefined
          ? { modelDisplayName: parsed.data.modelDisplayName }
          : {}),
        ...(parsed.data.modelFamily !== undefined
          ? { modelFamily: parsed.data.modelFamily }
          : {}),
        ...(parsed.data.modelVersion !== undefined
          ? { modelVersion: parsed.data.modelVersion }
          : {}),
        providerId: parsed.data.providerId,
        sourceMode: parsed.data.sourceMode,
        ...(parsed.data.reasoningEnabled !== undefined
          ? { reasoningEnabled: parsed.data.reasoningEnabled }
          : {}),
        benchmarks: parsed.data.benchmarks,
        datasetVersions: parsed.data.datasetVersions,
        itemIds: parsed.data.itemIds,
        ...(parsed.data.rawOutput !== undefined
          ? { rawOutput: parsed.data.rawOutput }
          : {}),
        ...(parsed.data.structuredResponses !== undefined
          ? { structuredResponses: parsed.data.structuredResponses }
          : {}),
        ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
      });
      return NextResponse.json(result, { status: 201 });
    } catch (importError) {
      const message =
        importError instanceof Error
          ? importError.message
          : "Failed to import responses";
      const status = /Unknown benchmark item|No dataset version/.test(message)
        ? 404
        : 400;
      return NextResponse.json({ error: message }, { status });
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to import responses";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
