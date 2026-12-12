import { NextResponse } from "next/server";
import { getRepository } from "@/lib/db/repository";
import { buildComparison } from "@/lib/engine/aggregator";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const runIdsParam = url.searchParams.get("runIds") ?? "";
    const runIds = runIdsParam
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    if (runIds.length === 0) {
      return NextResponse.json(
        { error: "runIds query parameter is required (comma-separated run ids)" },
        { status: 400 }
      );
    }
    const repo = getRepository();
    for (const runId of runIds) {
      if (!repo.getRunById(runId)) {
        return NextResponse.json(
          { error: `Evaluation run "${runId}" not found` },
          { status: 404 }
        );
      }
    }
    return NextResponse.json(buildComparison(repo, runIds));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to compare evaluations";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
