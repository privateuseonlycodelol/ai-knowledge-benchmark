import { NextResponse } from "next/server";
import { getRepository } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const repo = getRepository();
    const quiz = repo.getCountryQuizById(id);
    if (!quiz) {
      return NextResponse.json(
        { error: `Country quiz "${id}" not found` },
        { status: 404 }
      );
    }
    const items = repo.getCountryQuizItems(quiz.id);
    return NextResponse.json({ quiz, items });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load country quiz";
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
    const deleted = repo.deleteCountryQuiz(id);
    if (!deleted) {
      return NextResponse.json(
        { error: `Country quiz "${id}" not found` },
        { status: 404 }
      );
    }
    return NextResponse.json({ deleted: true, id });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to delete country quiz";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
