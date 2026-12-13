import { NextResponse } from "next/server";
import { z } from "zod";
import { getRepository } from "@/lib/db/repository";
import { gradeCountryQuiz } from "@/lib/engine/country-quiz";

export const dynamic = "force-dynamic";

const gradeBodySchema = z
  .object({
    answers: z
      .array(
        z.object({
          itemId: z.string().min(1),
          answer: z.string(),
        })
      )
      .optional(),
    rawOutput: z.string().optional(),
  })
  .refine(
    (data) =>
      (data.answers && data.answers.length > 0) ||
      (data.rawOutput && data.rawOutput.trim().length > 0),
    { message: "Provide either answers or rawOutput to grade" }
  );

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = gradeBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      return NextResponse.json({ error: detail }, { status: 400 });
    }
    const repo = getRepository();
    const quiz = repo.getCountryQuizById(id);
    if (!quiz) {
      return NextResponse.json(
        { error: `Country quiz "${id}" not found` },
        { status: 404 }
      );
    }
    const items = repo.getCountryQuizItems(quiz.id);
    const report = gradeCountryQuiz(quiz, items, parsed.data);
    return NextResponse.json({ report });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to grade country quiz";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
