import { NextResponse } from "next/server";
import { z } from "zod";
import { BENCHMARK_SLUGS } from "@/lib/domain/benchmarks";
import { EVALUATION_CATEGORIES } from "@/lib/domain/categories";
import type {
  BenchmarkSlug,
  EvaluationCategory,
  EvidenceTier,
  ItemOutcome,
} from "@/lib/domain/types";
import { getRepository } from "@/lib/db/repository";
import { buildDetailedReport } from "@/lib/engine/aggregator";
import { getOrchestrator } from "@/lib/engine/runner";

export const dynamic = "force-dynamic";

const OUTCOMES: ItemOutcome[] = ["correct", "incorrect", "unanswered", "error"];
const EVIDENCE_TIERS: EvidenceTier[] = [
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
];

const patchBodySchema = z.object({
  action: z.enum(["pause", "resume", "cancel"]),
  apiKey: z.string().min(1).optional(),
});

function parseNonNegativeInt(value: string | null, fallback: number): number {
  if (value === null || value.trim().length === 0) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return parsed;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const repo = getRepository();
    const report = buildDetailedReport(repo, id);
    if (!report) {
      return NextResponse.json(
        { error: `Evaluation run "${id}" not found` },
        { status: 404 }
      );
    }
    const url = new URL(request.url);
    const benchmarkSlugParam = url.searchParams.get("benchmarkSlug") ?? "";
    const categoryParam = url.searchParams.get("category") ?? "";
    const outcomeParam = url.searchParams.get("outcome") ?? "";
    const tierParam = url.searchParams.get("evidenceTier") ?? "";
    const limit = Math.min(
      1000,
      Math.max(1, parseNonNegativeInt(url.searchParams.get("limit"), 100) || 100)
    );
    const offset = parseNonNegativeInt(url.searchParams.get("offset"), 0);

    if (
      benchmarkSlugParam.length > 0 &&
      !BENCHMARK_SLUGS.some((slug) => slug === benchmarkSlugParam)
    ) {
      return NextResponse.json(
        { error: `Unknown benchmarkSlug "${benchmarkSlugParam}"` },
        { status: 400 }
      );
    }
    if (
      categoryParam.length > 0 &&
      !EVALUATION_CATEGORIES.some((c) => c.id === categoryParam)
    ) {
      return NextResponse.json(
        { error: `Unknown category "${categoryParam}"` },
        { status: 400 }
      );
    }
    if (outcomeParam.length > 0 && !OUTCOMES.includes(outcomeParam as ItemOutcome)) {
      return NextResponse.json(
        { error: `Unknown outcome "${outcomeParam}"` },
        { status: 400 }
      );
    }
    if (tierParam.length > 0 && !EVIDENCE_TIERS.includes(tierParam as EvidenceTier)) {
      return NextResponse.json(
        { error: `Unknown evidenceTier "${tierParam}"` },
        { status: 400 }
      );
    }

    const filters = {
      ...(benchmarkSlugParam.length > 0
        ? { benchmarkSlug: benchmarkSlugParam as BenchmarkSlug }
        : {}),
      ...(categoryParam.length > 0
        ? { category: categoryParam as EvaluationCategory }
        : {}),
      ...(outcomeParam.length > 0 ? { outcome: outcomeParam as ItemOutcome } : {}),
      ...(tierParam.length > 0 ? { evidenceTier: tierParam as EvidenceTier } : {}),
    };
    const allFiltered = repo.getResultsByRunId(id, filters);
    const results = allFiltered.slice(offset, offset + limit);
    return NextResponse.json({ report, results, totalResults: allFiltered.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load evaluation";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = patchBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      return NextResponse.json({ error: detail }, { status: 400 });
    }
    const repo = getRepository();
    const orchestrator = getOrchestrator();
    const { action, apiKey } = parsed.data;
    if (action === "pause") {
      const run = await orchestrator.pauseEvaluation(repo, id);
      if (!run) {
        return NextResponse.json(
          { error: `Evaluation run "${id}" not found` },
          { status: 404 }
        );
      }
      return NextResponse.json({ run });
    }
    if (action === "cancel") {
      const run = await orchestrator.cancelEvaluation(repo, id);
      if (!run) {
        return NextResponse.json(
          { error: `Evaluation run "${id}" not found` },
          { status: 404 }
        );
      }
      return NextResponse.json({ run });
    }
    try {
      const run = await orchestrator.resumeEvaluation(repo, id, {
        wait: false,
        apiKey,
      });
      return NextResponse.json({ run });
    } catch (resumeError) {
      const message =
        resumeError instanceof Error ? resumeError.message : "Failed to resume evaluation";
      const status = /not found/.test(message) ? 404 : 400;
      return NextResponse.json({ error: message }, { status });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update evaluation";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const repo = getRepository();
    if (!repo.getRunById(id)) {
      return NextResponse.json(
        { error: `Evaluation run "${id}" not found` },
        { status: 404 }
      );
    }
    await getOrchestrator().cancelEvaluation(repo, id);
    const deleted = repo.deleteRun(id);
    if (!deleted) {
      return NextResponse.json(
        { error: `Evaluation run "${id}" not found` },
        { status: 404 }
      );
    }
    return NextResponse.json({ deleted: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to delete evaluation";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
