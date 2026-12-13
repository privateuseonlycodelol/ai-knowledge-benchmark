import { NextResponse } from "next/server";
import { z } from "zod";
import { getRepository } from "@/lib/db/repository";
import { importBenchmarkFromJsonl } from "@/lib/datasets/importer";
import {
  buildRilahBenchmarkFromSqlite,
  generateRilahBenchmarkItems,
  type RilahPriceObservation,
} from "@/lib/datasets/rilah-prices";
import type { BenchmarkSlug } from "@/lib/domain/types";

const ALLOWED_SLUGS = new Set<BenchmarkSlug>(["cost-economy", "flight-routing"]);

const observationSchema = z.object({
  kind: z.enum(["stay", "flight"]),
  profileId: z.string().min(1),
  profileLabel: z.string().min(1),
  entityLabel: z.string().min(1),
  entityKey: z.string().min(1),
  cityFocus: z.string().nullable(),
  countryFocus: z.string().nullable(),
  seasonBucket: z.enum(["winter", "spring", "summer", "autumn"]),
  captureYear: z.number().int().min(2020).max(2100),
  medianUsd: z.number().positive(),
  p25Usd: z.number().nonnegative(),
  p75Usd: z.number().nonnegative(),
  dateWindowCount: z.number().int().positive(),
  sampleCount: z.number().int().positive(),
  sourceCurrencyList: z.array(z.string().min(1)).default(["USD"]),
  fxDate: z.string().min(1),
  evidenceStatus: z.literal("confirmed").default("confirmed"),
  simulated: z.boolean().default(false),
  originCode: z.string().optional(),
  destinationCode: z.string().optional(),
});

const requestBodySchema = z.object({
  sqlitePath: z.string().min(1).optional(),
  observations: z.array(observationSchema).min(1).optional(),
  allowSimulation: z.boolean().optional(),
  includeStays: z.boolean().optional(),
  includeFlights: z.boolean().optional(),
  minSeparationRatio: z.number().min(1.1).max(10).optional(),
  minSeasonRatio: z.number().min(1.1).max(10).optional(),
  requireNonOverlappingIqr: z.boolean().optional(),
  numericRelTolerance: z.number().min(0.1).max(1).optional(),
  includeNumeric: z.boolean().optional(),
  includeSeasonality: z.boolean().optional(),
  includeAbstentionTraps: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
  seed: z.string().min(1).optional(),
  fxDate: z.string().min(1).optional(),
  fxRatesToUsd: z.record(z.string(), z.number().positive()).optional(),
  version: z.string().min(1).optional(),
  source: z.string().min(1).optional(),
  split: z.string().min(1).optional(),
  dryRun: z.boolean().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
  try {
    const { slug } = await context.params;
    if (!ALLOWED_SLUGS.has(slug as BenchmarkSlug)) {
      return NextResponse.json(
        {
          error: `Rilah price import is only supported for "cost-economy" or "flight-routing" (got "${slug}")`,
        },
        { status: 400 }
      );
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = requestBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      return NextResponse.json({ error: detail }, { status: 400 });
    }

    const body = parsed.data;
    const targetSlug = slug as BenchmarkSlug;
    const defaultIncludeStays =
      body.includeStays ?? targetSlug === "cost-economy";
    const defaultIncludeFlights = body.includeFlights ?? true;

    let result;
    if (body.observations) {
      const filteredObs: RilahPriceObservation[] = body.observations.filter(
        (obs) => {
          if (obs.simulated && !body.allowSimulation) return false;
          if (obs.kind === "stay" && !defaultIncludeStays) return false;
          if (obs.kind === "flight" && !defaultIncludeFlights) return false;
          return true;
        }
      );
      result = generateRilahBenchmarkItems(filteredObs, {
        benchmarkSlug: targetSlug,
        minSeparationRatio: body.minSeparationRatio,
        minSeasonRatio: body.minSeasonRatio,
        requireNonOverlappingIqr: body.requireNonOverlappingIqr,
        numericRelTolerance: body.numericRelTolerance,
        includeNumeric: body.includeNumeric,
        includeSeasonality: body.includeSeasonality,
        includeAbstentionTraps: body.includeAbstentionTraps,
        limit: body.limit,
        seed: body.seed,
      });
    } else {
      const sqlitePath = body.sqlitePath ?? process.env.RILAH_SQLITE_PATH;
      if (!sqlitePath) {
        return NextResponse.json(
          {
            error:
              'Provide either "observations", "sqlitePath", or configure RILAH_SQLITE_PATH on the server.',
          },
          { status: 400 }
        );
      }
      result = buildRilahBenchmarkFromSqlite(sqlitePath, {
        benchmarkSlug: targetSlug,
        allowSimulation: body.allowSimulation,
        includeStays: defaultIncludeStays,
        includeFlights: defaultIncludeFlights,
        minSeparationRatio: body.minSeparationRatio,
        minSeasonRatio: body.minSeasonRatio,
        requireNonOverlappingIqr: body.requireNonOverlappingIqr,
        numericRelTolerance: body.numericRelTolerance,
        includeNumeric: body.includeNumeric,
        includeSeasonality: body.includeSeasonality,
        includeAbstentionTraps: body.includeAbstentionTraps,
        limit: body.limit,
        seed: body.seed,
        fxDate: body.fxDate,
        fxRatesToUsd: body.fxRatesToUsd,
      });
    }

    if (body.dryRun) {
      return NextResponse.json({
        dryRun: true,
        itemCount: result.items.length,
        countsByType: result.countsByType,
        observationsCount: result.observations.length,
        exclusionReport: result.exclusionReport,
        jsonl: result.jsonl,
      });
    }

    if (result.items.length === 0) {
      return NextResponse.json(
        {
          error:
            "No qualifying Rilah benchmark items passed the canonical filter & separation guardrails.",
          observationsCount: result.observations.length,
          exclusionReport: result.exclusionReport,
        },
        { status: 422 }
      );
    }

    const repo = getRepository();
    const syncDate = new Date().toISOString().slice(0, 10);
    const version = importBenchmarkFromJsonl(repo, targetSlug, result.jsonl, {
      version: body.version ?? `rilah-${syncDate}`,
      source:
        body.source ??
        `Rilah standardized price index (${body.allowSimulation ? "simulation" : "live"}, ${syncDate})`,
      split: body.split ?? "measured-index",
    });

    return NextResponse.json(
      {
        version,
        itemCount: result.items.length,
        countsByType: result.countsByType,
        observationsCount: result.observations.length,
        exclusionReport: result.exclusionReport,
      },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Rilah price import failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
