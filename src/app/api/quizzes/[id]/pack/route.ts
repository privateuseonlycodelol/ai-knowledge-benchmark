import { NextResponse } from "next/server";
import { getRepository } from "@/lib/db/repository";
import {
  buildCountryQuizPromptPack,
  exportCountryQuizJsonl,
} from "@/lib/engine/country-quiz";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const url = new URL(request.url);
    const format = url.searchParams.get("format") ?? "pack";
    const repo = getRepository();
    const quiz = repo.getCountryQuizById(id);
    if (!quiz) {
      return NextResponse.json(
        { error: `Country quiz "${id}" not found` },
        { status: 404 }
      );
    }
    const items = repo.getCountryQuizItems(quiz.id);

    if (format === "jsonl") {
      const jsonl = exportCountryQuizJsonl(quiz, items);
      const safeName = quiz.countryName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      return new NextResponse(jsonl, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeName || "country"}-quiz-${quiz.id.slice(0, 8)}.jsonl"`,
        },
      });
    }

    const pack = buildCountryQuizPromptPack(quiz, items);
    return NextResponse.json({ pack });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to generate quiz pack";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
