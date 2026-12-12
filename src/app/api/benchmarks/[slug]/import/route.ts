import { NextResponse } from "next/server";
import { z } from "zod";
import { BENCHMARK_SLUGS } from "@/lib/domain/benchmarks";
import type { BenchmarkSlug } from "@/lib/domain/types";
import { getRepository } from "@/lib/db/repository";
import { importBenchmarkFromJsonl } from "@/lib/datasets/importer";

const importBodySchema = z.object({
  jsonl: z.string().min(1),
  version: z.string().min(1).optional(),
  source: z.string().min(1).optional(),
  split: z.string().min(1).optional(),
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
      const version = importBenchmarkFromJsonl(
        repo,
        slug as BenchmarkSlug,
        parsed.data.jsonl,
        {
          version: parsed.data.version,
          source: parsed.data.source,
          split: parsed.data.split,
        }
      );
      return NextResponse.json({ version });
    } catch (importError) {
      const message =
        importError instanceof Error ? importError.message : "JSONL import failed";
      return NextResponse.json({ error: message }, { status: 400 });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "JSONL import failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
