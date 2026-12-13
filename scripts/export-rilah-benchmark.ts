import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createRepository } from "../src/lib/db/repository";
import { importBenchmarkFromJsonl } from "../src/lib/datasets/importer";
import {
  buildRilahBenchmarkFromSqlite,
  RILAH_FLIGHT_STANDARD_PROFILE,
  RILAH_STAY_HOSTEL_PROFILE,
  RILAH_STAY_SOLO_STANDARD_PROFILE,
  RILAH_STAY_STANDARD_PROFILE,
} from "../src/lib/datasets/rilah-prices";
import type { BenchmarkSlug } from "../src/lib/domain/types";

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const args: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? "";
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      [
        "Usage: npm run export:rilah -- [options]",
        "",
        "Options:",
        "  --db <path>                Rilah SQLite DB path (default: ../flight-first/data/flight-first.sqlite3)",
        "  --out <path>               Write generated JSONL to file",
        "  --import                   Import directly into AtlasEval SQLite DB",
        "  --slug <slug>              Target benchmark slug: cost-economy | flight-routing (default: cost-economy)",
        "  --stay-profile <tier>      standard | hostel (default: standard)",
        "  --min-ratio <number>       Min separation ratio for relative MCQs (default: 1.6)",
        "  --rel-tolerance <number>   Numeric relative tolerance (default: 0.35)",
        "  --limit <number>           Max items to generate (default: 60)",
        "  --allow-simulation         Include Rilah sandbox/simulation trips (dry-run / testing only)",
        "  --version <string>         Dataset version label when using --import",
      ].join("\n")
    );
    return;
  }

  const sqlitePath = path.resolve(
    typeof args.db === "string"
      ? args.db
      : process.env.RILAH_SQLITE_PATH || "../flight-first/data/flight-first.sqlite3"
  );
  const slug = (
    typeof args.slug === "string" ? args.slug : "cost-economy"
  ) as BenchmarkSlug;
  const stayProfile =
    args["stay-profile"] === "hostel"
      ? RILAH_STAY_HOSTEL_PROFILE
      : args["stay-profile"] === "solo"
        ? RILAH_STAY_SOLO_STANDARD_PROFILE
        : RILAH_STAY_STANDARD_PROFILE;
  const allowSimulation = Boolean(args["allow-simulation"]);
  const minSeparationRatio =
    typeof args["min-ratio"] === "string" ? Number(args["min-ratio"]) : 1.6;
  const numericRelTolerance =
    typeof args["rel-tolerance"] === "string"
      ? Number(args["rel-tolerance"])
      : 0.35;
  const limit = typeof args.limit === "string" ? Number(args.limit) : 60;

  const result = buildRilahBenchmarkFromSqlite(sqlitePath, {
    benchmarkSlug: slug,
    stayProfile,
    flightProfile: RILAH_FLIGHT_STANDARD_PROFILE,
    includeStays: slug === "cost-economy",
    includeFlights: true,
    allowSimulation,
    minSeparationRatio,
    numericRelTolerance,
    limit,
  });

  console.error(
    JSON.stringify(
      {
        sqlitePath,
        slug,
        stayProfile: stayProfile.id,
        flightProfile: RILAH_FLIGHT_STANDARD_PROFILE.id,
        allowSimulation,
        observationsCount: result.observations.length,
        itemCount: result.items.length,
        countsByType: result.countsByType,
        exclusionReport: result.exclusionReport,
      },
      null,
      2
    )
  );

  if (typeof args.out === "string") {
    const outPath = path.resolve(args.out);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${result.jsonl}\n`, "utf8");
    console.error(`Wrote ${result.items.length} items to ${outPath}`);
  } else if (!args.import) {
    if (result.jsonl.length > 0) {
      process.stdout.write(`${result.jsonl}\n`);
    }
  }

  if (args.import) {
    if (result.items.length === 0) {
      console.error("No items passed guardrails; skipping DB import.");
      process.exitCode = 1;
      return;
    }
    const benchmarkDbPath =
      process.env.SQLITE_DB_PATH || path.resolve("./data/benchmark.sqlite");
    const repo = createRepository(benchmarkDbPath);
    try {
      const syncDate = new Date().toISOString().slice(0, 10);
      const version = importBenchmarkFromJsonl(repo, slug, result.jsonl, {
        version:
          typeof args.version === "string" ? args.version : `rilah-${syncDate}`,
        source: `Rilah standardized price index (${allowSimulation ? "simulation" : "live"}, ${syncDate})`,
        split: "measured-index",
      });
      console.error(
        `Imported ${version.itemCount} items into ${slug} as version ${version.version} (sha256 ${version.sha256.slice(0, 16)}...)`
      );
    } finally {
      repo.close();
    }
  }
}

main();
