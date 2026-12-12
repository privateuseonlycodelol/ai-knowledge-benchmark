import { NextResponse } from "next/server";
import { z } from "zod";
import { getRepository } from "@/lib/db/repository";
import { generatePromptPack } from "@/lib/engine/pack";

export const dynamic = "force-dynamic";

const benchmarkSlugSchema = z.enum([
  "flight-routing",
  "urban-transit-layout",
  "weather-landscape",
  "cost-economy",
  "culture-food",
  "politics-hallucination",
]);

const packBodySchema = z.object({
  benchmarks: z.array(benchmarkSlugSchema).min(1),
  sampleSizePerBenchmark: z.number().int().positive().nullable().optional(),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = packBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      return NextResponse.json({ error: detail }, { status: 400 });
    }
    const repo = getRepository();
    try {
      const pack = generatePromptPack(repo, {
        benchmarks: parsed.data.benchmarks,
        sampleSizePerBenchmark: parsed.data.sampleSizePerBenchmark ?? null,
      });
      return NextResponse.json({ pack });
    } catch (packError) {
      const message =
        packError instanceof Error ? packError.message : "Failed to generate prompt pack";
      const status = /No dataset version/.test(message) ? 404 : 400;
      return NextResponse.json({ error: message }, { status });
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to generate prompt pack";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
