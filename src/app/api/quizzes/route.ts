import { NextResponse } from "next/server";
import { z } from "zod";
import {
  POPULAR_COUNTRIES,
  generateCountryQuiz,
} from "@/lib/datasets/country-quiz";
import { getRepository } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

const categorySchema = z.enum([
  "flight-routing",
  "public-transportation",
  "city-layout-quality",
  "landscape-geography",
  "weather-climate",
  "cost-of-living",
  "local-economy",
  "local-politics",
  "local-culture-food",
]);

const evidenceTierSchema = z.enum([
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
]);

const formatSchema = z.enum([
  "mcq",
  "short-answer",
  "numeric",
  "abstention-trap",
]);

const benchmarkSlugSchema = z.enum([
  "flight-routing",
  "urban-transit-layout",
  "weather-landscape",
  "cost-economy",
  "culture-food",
  "politics-hallucination",
]);

const customItemSchema = z.object({
  question: z.string().trim().min(3),
  options: z.array(z.string().trim().min(1)).min(2).max(6).nullable().optional(),
  goldAnswer: z.string().trim().min(1),
  goldAliases: z.array(z.string().trim().min(1)).optional(),
  category: categorySchema.optional(),
  evidenceTier: evidenceTierSchema.optional(),
  cityFocus: z.string().trim().nullable().optional(),
  format: formatSchema.optional(),
  benchmarkSlug: benchmarkSlugSchema.optional(),
});

const createQuizBodySchema = z.object({
  country: z.string().trim().min(2, "Country name or ISO code is required"),
  title: z.string().trim().max(160).optional(),
  description: z.string().trim().max(500).optional(),
  questionCount: z.number().int().min(1).max(500).optional(),
  difficulty: z.enum(["standard", "hard"]).optional(),
  categories: z.array(categorySchema).optional(),
  sourceMode: z.enum(["live", "synced_only", "custom"]).optional(),
  includeSyncedItems: z.boolean().optional(),
  includeHallucinationTraps: z.boolean().optional(),
  customItems: z.array(customItemSchema).optional(),
  seed: z.string().trim().max(100).optional(),
});

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const countryCode = url.searchParams.get("countryCode")?.trim() || undefined;
    const repo = getRepository();
    const quizzes = repo.listCountryQuizzes({ countryCode, limit: 100 });
    const syncedCountries = repo.listSyncedCountries();
    return NextResponse.json({
      quizzes,
      popularCountries: POPULAR_COUNTRIES,
      syncedCountries,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load country quizzes";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createQuizBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      return NextResponse.json({ error: detail }, { status: 400 });
    }
    const repo = getRepository();
    const result = await generateCountryQuiz(repo, parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create country quiz";
    const status = /No quiz items|is required/.test(message) ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
