import { NextResponse } from "next/server";
import { z } from "zod";
import { BENCHMARK_SLUGS } from "@/lib/domain/benchmarks";
import type { BenchmarkSlug } from "@/lib/domain/types";
import { getRepository } from "@/lib/db/repository";
import { syncBenchmarkFromLiveSource } from "@/lib/datasets/importer";

const syncBodySchema = z.object({
  limit: z.number().int().positive().max(10000).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
  try {
    const { slug } = await context.params;
    if (!BENCHMARK_SLUGS.some((candidate) => candidate === slug)) {
      return NextResponse.json(
        { error: `Unknown benchmark slug "${slug}"` },
        { status: 404 }
      );
    }
    const rawBody: unknown = await request.json().catch(() => ({}));
    const parsed = syncBodySchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
      return NextResponse.json({ error: detail }, { status: 400 });
    }
    const repo = getRepository();
    const version = await syncBenchmarkFromLiveSource(
      repo,
      slug as BenchmarkSlug,
      { limit: parsed.data.limit }
    );
    return NextResponse.json({ version });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Live sync failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
