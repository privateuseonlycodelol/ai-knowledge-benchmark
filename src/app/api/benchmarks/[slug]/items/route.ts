import { NextResponse } from "next/server";
import { BENCHMARK_SLUGS } from "@/lib/domain/benchmarks";
import { EVALUATION_CATEGORIES } from "@/lib/domain/categories";
import type {
  BenchmarkSlug,
  EvaluationCategory,
  EvidenceTier,
} from "@/lib/domain/types";
import { getRepository } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

const EVIDENCE_TIERS: EvidenceTier[] = [
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
];

function parseNonNegativeInt(
  value: string | null,
  fallback: number
): number {
  if (value === null || value.trim().length === 0) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return parsed;
}

export async function GET(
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
    const benchmarkSlug = slug as BenchmarkSlug;
    const url = new URL(request.url);
    const versionId = url.searchParams.get("versionId") ?? "";
    const categoryParam = url.searchParams.get("category") ?? "";
    const tierParam = url.searchParams.get("evidenceTier") ?? "";
    const limit = Math.min(
      1000,
      Math.max(1, parseNonNegativeInt(url.searchParams.get("limit"), 100) || 100)
    );
    const offset = parseNonNegativeInt(url.searchParams.get("offset"), 0);

    if (
      categoryParam.length > 0 &&
      !EVALUATION_CATEGORIES.some((c) => c.id === categoryParam)
    ) {
      return NextResponse.json(
        { error: `Unknown category "${categoryParam}"` },
        { status: 400 }
      );
    }
    if (
      tierParam.length > 0 &&
      !EVIDENCE_TIERS.includes(tierParam as EvidenceTier)
    ) {
      return NextResponse.json(
        { error: `Unknown evidenceTier "${tierParam}"` },
        { status: 400 }
      );
    }

    const repo = getRepository();
    let version: ReturnType<typeof repo.getLatestDatasetVersion> = null;
    if (versionId.length > 0) {
      version = repo.getDatasetVersionById(versionId);
      if (!version) {
        return NextResponse.json(
          { error: `Dataset version "${versionId}" not found` },
          { status: 404 }
        );
      }
    } else {
      version = repo.getLatestDatasetVersion(benchmarkSlug);
    }
    if (!version) {
      return NextResponse.json({ version: null, items: [], total: 0 });
    }

    const filters = {
      datasetVersionId: version.id,
      benchmarkSlug,
      ...(categoryParam.length > 0
        ? { category: categoryParam as EvaluationCategory }
        : {}),
      ...(tierParam.length > 0
        ? { evidenceTier: tierParam as EvidenceTier }
        : {}),
    };
    const items = repo.getBenchmarkItems({ ...filters, limit, offset });
    const total = repo.countBenchmarkItems(filters);
    return NextResponse.json({ version, items, total });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load items";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
