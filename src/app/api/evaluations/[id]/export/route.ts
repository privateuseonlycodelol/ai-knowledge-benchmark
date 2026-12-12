import { NextResponse } from "next/server";
import { getRepository } from "@/lib/db/repository";
import {
  buildDetailedReport,
  formatReportAsCsv,
  formatReportAsJson,
} from "@/lib/engine/aggregator";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const url = new URL(request.url);
    const formatParam = url.searchParams.get("format") ?? "json";
    if (formatParam !== "csv" && formatParam !== "json") {
      return NextResponse.json(
        { error: `Unknown export format "${formatParam}" (expected "csv" or "json")` },
        { status: 400 }
      );
    }
    const repo = getRepository();
    const report = buildDetailedReport(repo, id);
    if (!report) {
      return NextResponse.json(
        { error: `Evaluation run "${id}" not found` },
        { status: 404 }
      );
    }
    const results = repo.getResultsByRunId(id);
    if (formatParam === "csv") {
      return new NextResponse(formatReportAsCsv(report, results), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="evaluation-${id}.csv"`,
        },
      });
    }
    return new NextResponse(formatReportAsJson(report, results), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="evaluation-${id}.json"`,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to export evaluation";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
