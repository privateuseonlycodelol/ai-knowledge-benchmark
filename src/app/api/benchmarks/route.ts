import { NextResponse } from "next/server";
import { BENCHMARKS } from "@/lib/domain/benchmarks";
import { getRepository } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const repo = getRepository();
    const benchmarks = BENCHMARKS.map((definition) => {
      const versions = repo.listDatasetVersions(definition.slug);
      const latestVersion = versions[0] ?? null;
      const categoryCounts: Record<string, number> = {};
      const evidenceTierCounts: Record<string, number> = {};
      if (latestVersion) {
        const items = repo.getBenchmarkItems({
          datasetVersionId: latestVersion.id,
          benchmarkSlug: definition.slug,
        });
        for (const item of items) {
          categoryCounts[item.category] = (categoryCounts[item.category] ?? 0) + 1;
          evidenceTierCounts[item.evidenceTier] =
            (evidenceTierCounts[item.evidenceTier] ?? 0) + 1;
        }
      }
      return { definition, versions, latestVersion, categoryCounts, evidenceTierCounts };
    });
    return NextResponse.json({ benchmarks });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load benchmarks";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
