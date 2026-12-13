import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { createRepository, type BenchmarkRepository } from "../src/lib/db/repository";
import { importBenchmarkFromJsonl } from "../src/lib/datasets/importer";
import {
  aggregateRilahTripBundles,
  buildRilahBenchmarkFromSqlite,
  generateRilahBenchmarkItems,
  RILAH_FLIGHT_STANDARD_PROFILE,
  RILAH_STAY_STANDARD_PROFILE,
  tripHasFlightClockFilter,
  type RilahPriceObservation,
  type RilahTripBundle,
} from "../src/lib/datasets/rilah-prices";
import { gradeBenchmarkItem } from "../src/lib/scoring/graders";
import { POST as importRilahPost } from "../src/app/api/benchmarks/[slug]/import-rilah/route";

const tempDirs: string[] = [];
const openRepos: BenchmarkRepository[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "rilah-bench-test-"));
  tempDirs.push(dir);
  return dir;
}

function memoryRepo(): BenchmarkRepository {
  const repo = createRepository(":memory:");
  openRepos.push(repo);
  return repo;
}

afterEach(() => {
  while (openRepos.length > 0) {
    (openRepos.pop() as BenchmarkRepository).close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

function makeStayObs(
  overrides: Partial<RilahPriceObservation> & {
    entityLabel: string;
    entityKey: string;
    medianUsd: number;
    p25Usd: number;
    p75Usd: number;
  }
): RilahPriceObservation {
  return {
    kind: "stay",
    profileId: RILAH_STAY_STANDARD_PROFILE.id,
    profileLabel: RILAH_STAY_STANDARD_PROFILE.promptLabel,
    cityFocus: overrides.entityLabel,
    countryFocus: null,
    seasonBucket: "spring",
    captureYear: 2026,
    dateWindowCount: 4,
    sampleCount: 32,
    sourceCurrencyList: ["USD"],
    fxDate: "2026-04-01",
    evidenceStatus: "confirmed",
    simulated: false,
    ...overrides,
  };
}

describe("Rilah price normalization & fairness guardrails", () => {
  it("rejects simulation trips and captures by default", () => {
    const bundles: RilahTripBundle[] = [
      {
        searchBackend: "simulation",
        trip: {
          id: "sim-1",
          searchBackend: "simulation",
          adults: 2,
          nights: 5,
          hotelDestination: "Paris",
        },
        captures: [
          {
            kind: "hotel",
            simulated: true,
            city: "Paris",
            currency: "USD",
            price: 1000,
            nights: 5,
            adults: 2,
            rating: 8.8,
            reviewCount: 250,
            distanceKm: 1.2,
            bathroomStatus: "confirmed-private",
            checkinDate: "2026-04-10",
            checkoutDate: "2026-04-15",
          },
        ],
      },
    ];

    const blocked = aggregateRilahTripBundles(bundles);
    expect(blocked.observations).toHaveLength(0);
    expect(blocked.exclusionReport.tripsAccepted).toBe(0);
    expect(blocked.exclusionReport.reasons.simulation_excluded).toBe(1);
  });

  it("rejects flights with arrival/departure clock filters, unconfirmed estimates, and excess stops", () => {
    expect(
      tripHasFlightClockFilter({ outboundArrivalStart: "14:00" })
    ).toBe(true);
    expect(
      tripHasFlightClockFilter({
        flightArrivalFilters: [{ id: "outbound", arrivalEnd: "16:00" }],
      })
    ).toBe(true);
    expect(
      tripHasFlightClockFilter({
        flightArrivalFilters: [
          { id: "outbound", departureStart: "", departureEnd: "", arrivalStart: "", arrivalEnd: "" },
          { id: "return", departureStart: "", departureEnd: "", arrivalStart: "", arrivalEnd: "" },
        ],
      })
    ).toBe(false);
    expect(tripHasFlightClockFilter({})).toBe(false);

    const bundles: RilahTripBundle[] = [
      // Filtered out by clock filter
      {
        searchBackend: "live",
        trip: {
          id: "clocked",
          adults: 1,
          nights: 7,
          cabinClass: "economy",
          outboundArrivalEnd: "16:00",
          origin: { iata: "ARN", city: "Stockholm" },
          destination: { iata: "TYO", city: "Tokyo", country: "Japan" },
        },
        captures: [
          {
            kind: "flight",
            verificationStatus: "confirmed",
            price: 900,
            currency: "USD",
            stops: 1,
            nights: 7,
            departureDate: "2026-04-07",
            returnDate: "2026-04-14",
          },
        ],
      },
      // Clean live trip with mixed estimate, 2-stop, and valid confirmed fares
      {
        searchBackend: "live",
        trip: {
          id: "clean-flight",
          adults: 2,
          flightAdults: 2,
          nights: 7,
          cabinClass: "economy",
          origin: { iata: "ARN", city: "Stockholm" },
          destination: { iata: "TYO", city: "Tokyo", country: "Japan" },
        },
        captures: [
          {
            kind: "flight",
            verificationStatus: "estimate",
            price: 1200,
            currency: "USD",
            stops: 1,
            nights: 7,
            departureDate: "2026-04-07",
            returnDate: "2026-04-14",
          },
          {
            kind: "flight",
            verificationStatus: "confirmed",
            price: 1500,
            currency: "USD",
            stops: 2,
            nights: 7,
            departureDate: "2026-04-07",
            returnDate: "2026-04-14",
          },
          // Window 1: $1800 for 2 adults -> $900/adult
          {
            kind: "flight",
            verificationStatus: "confirmed",
            verifiedPrice: 1800,
            currency: "USD",
            stops: 1,
            nights: 7,
            departureDate: "2026-04-07",
            returnDate: "2026-04-14",
          },
          // Window 2: $2000 for 2 adults -> $1000/adult
          {
            kind: "flight",
            verificationStatus: "confirmed",
            verifiedPrice: 2000,
            currency: "USD",
            stops: 0,
            nights: 7,
            departureDate: "2026-04-21",
            returnDate: "2026-04-28",
          },
        ],
      },
    ];

    const { observations, exclusionReport } = aggregateRilahTripBundles(bundles, {
      includeStays: false,
      includeFlights: true,
      fxDate: "2026-04-01",
    });

    expect(exclusionReport.reasons.clock_filter_active).toBe(1);
    expect(exclusionReport.reasons.unconfirmed_estimate).toBe(1);
    expect(exclusionReport.reasons.flight_stops_exceeded).toBe(1);
    expect(observations).toHaveLength(1);
    expect(observations[0]?.entityKey).toBe("ARN-TYO");
    expect(observations[0]?.medianUsd).toBe(950);
    expect(observations[0]?.profileId).toBe(RILAH_FLIGHT_STANDARD_PROFILE.id);
  });

  it("enforces canonical stay filters (hostels, dorms, private bathroom, distance, rating, reviews)", () => {
    const bundles: RilahTripBundle[] = [
      {
        searchBackend: "live",
        trip: {
          id: "stay-tokyo",
          adults: 2,
          hotelAdults: 2,
          nights: 4,
          hotelDestination: "Tokyo",
          destination: { city: "Tokyo", country: "Japan" },
        },
        captures: [
          // Rejected: hostel
          {
            kind: "hotel",
            city: "Tokyo",
            category: "hostels",
            label: "Central Backpacker Hostel",
            price: 160,
            currency: "USD",
            nights: 4,
            adults: 2,
            rating: 9.0,
            reviewCount: 400,
            distanceKm: 1.0,
            bathroomStatus: "confirmed-private",
            checkinDate: "2026-04-10",
            checkoutDate: "2026-04-14",
          },
          // Rejected: shared sleeping dorm
          {
            kind: "hotel",
            city: "Tokyo",
            label: "Shinjuku Rooms",
            unitName: "Bed in 6-Bed Mixed Dormitory",
            price: 140,
            currency: "USD",
            nights: 4,
            adults: 2,
            rating: 8.5,
            reviewCount: 200,
            distanceKm: 0.8,
            bathroomStatus: "confirmed-private",
            checkinDate: "2026-04-10",
            checkoutDate: "2026-04-14",
          },
          // Rejected: confirmed-shared bathroom
          {
            kind: "hotel",
            city: "Tokyo",
            label: "Budget Inn",
            unitName: "Double Room with Shared Bathroom",
            price: 240,
            currency: "USD",
            nights: 4,
            adults: 2,
            rating: 8.6,
            reviewCount: 180,
            distanceKm: 1.1,
            bathroomStatus: "confirmed-shared",
            checkinDate: "2026-04-10",
            checkoutDate: "2026-04-14",
          },
          // Rejected: distance > 3.0 km
          {
            kind: "hotel",
            city: "Tokyo",
            label: "Suburban Hotel",
            price: 360,
            currency: "USD",
            nights: 4,
            adults: 2,
            rating: 8.6,
            reviewCount: 180,
            distanceKm: 6.4,
            bathroomStatus: "confirmed-private",
            checkinDate: "2026-04-10",
            checkoutDate: "2026-04-14",
          },
          // Rejected: rating < 8.0
          {
            kind: "hotel",
            city: "Tokyo",
            label: "Old Station Hotel",
            price: 320,
            currency: "USD",
            nights: 4,
            adults: 2,
            rating: 7.4,
            reviewCount: 300,
            distanceKm: 1.0,
            bathroomStatus: "confirmed-private",
            checkinDate: "2026-04-10",
            checkoutDate: "2026-04-14",
          },
          // Accepted window 1: confirmed-private ($640 / 4 nights = $160/night)
          {
            kind: "hotel",
            city: "Tokyo",
            label: "Ginza Stay",
            unitName: "Standard Double Room",
            price: 640,
            currency: "USD",
            nights: 4,
            adults: 2,
            rating: 8.6,
            reviewCount: 310,
            distanceKm: 1.4,
            bathroomStatus: "confirmed-private",
            checkinDate: "2026-04-10",
            checkoutDate: "2026-04-14",
          },
          // Accepted window 2: filter-inherited via Booking roomfacility=38 ($720 / 4 nights = $180/night)
          {
            kind: "hotel",
            city: "Tokyo",
            label: "Marunouchi Hotel",
            unitName: "Queen Room",
            price: 720,
            currency: "USD",
            nights: 4,
            adults: 2,
            rating: 8.4,
            reviewCount: 190,
            distanceKm: 2.1,
            bathroomStatus: "filter-inherited",
            providerFilterTokens: ["roomfacility=38"],
            checkinDate: "2026-04-20",
            checkoutDate: "2026-04-24",
          },
        ],
      },
    ];

    const { observations, exclusionReport } = aggregateRilahTripBundles(bundles, {
      includeStays: true,
      includeFlights: false,
      fxDate: "2026-04-01",
    });

    expect(exclusionReport.reasons.stay_hostel_excluded).toBe(1);
    expect(exclusionReport.reasons.stay_shared_sleeping_excluded).toBe(1);
    expect(exclusionReport.reasons.stay_bathroom_not_private).toBe(1);
    expect(exclusionReport.reasons.stay_distance_exceeded).toBe(1);
    expect(exclusionReport.reasons.stay_rating_below_floor).toBe(1);
    expect(exclusionReport.stayCapturesAccepted).toBe(2);
    expect(observations).toHaveLength(1);
    expect(observations[0]?.medianUsd).toBe(170);
    expect(observations[0]?.dateWindowCount).toBe(2);
  });

  it("enforces separation margins and non-overlapping IQRs and never crosses seasons/profiles", () => {
    // Tight cluster (all within 1.2x of each other) -> zero relative MCQs
    const tightCohort: RilahPriceObservation[] = [
      makeStayObs({ entityLabel: "Madrid", entityKey: "madrid", medianUsd: 145, p25Usd: 130, p75Usd: 160 }),
      makeStayObs({ entityLabel: "Lisbon", entityKey: "lisbon", medianUsd: 135, p25Usd: 120, p75Usd: 150 }),
      makeStayObs({ entityLabel: "Rome", entityKey: "rome", medianUsd: 150, p25Usd: 135, p75Usd: 165 }),
      makeStayObs({ entityLabel: "Barcelona", entityKey: "barcelona", medianUsd: 155, p25Usd: 140, p75Usd: 170 }),
    ];

    const tightResult = generateRilahBenchmarkItems(tightCohort, {
      includeNumeric: false,
      includeSeasonality: false,
      includeAbstentionTraps: false,
    });
    expect(tightResult.items).toHaveLength(0);
    expect(
      tightResult.exclusionReport.reasons.insufficient_separation_margin
    ).toBeGreaterThanOrEqual(2);

    // Clear separation cohort + Dubrovnik seasonality
    const clearCohort: RilahPriceObservation[] = [
      makeStayObs({ entityLabel: "Zurich", entityKey: "zurich", countryFocus: "Switzerland", medianUsd: 320, p25Usd: 295, p75Usd: 350 }),
      makeStayObs({ entityLabel: "Lisbon", entityKey: "lisbon", countryFocus: "Portugal", medianUsd: 140, p25Usd: 128, p75Usd: 155 }),
      makeStayObs({ entityLabel: "Warsaw", entityKey: "warsaw", countryFocus: "Poland", medianUsd: 105, p25Usd: 95, p75Usd: 118 }),
      makeStayObs({ entityLabel: "Bangkok", entityKey: "bangkok", countryFocus: "Thailand", medianUsd: 48, p25Usd: 42, p75Usd: 55 }),
      // Seasonality pair for Dubrovnik (summer peak vs winter low)
      makeStayObs({
        entityLabel: "Dubrovnik",
        entityKey: "dubrovnik",
        countryFocus: "Croatia",
        seasonBucket: "summer",
        medianUsd: 240,
        p25Usd: 220,
        p75Usd: 265,
      }),
      makeStayObs({
        entityLabel: "Dubrovnik",
        entityKey: "dubrovnik",
        countryFocus: "Croatia",
        seasonBucket: "winter",
        medianUsd: 90,
        p25Usd: 80,
        p75Usd: 102,
      }),
    ];

    const result = generateRilahBenchmarkItems(clearCohort);
    expect(result.countsByType.relativeMcq).toBe(2); // highest (Zurich) & lowest (Bangkok)
    expect(result.countsByType.seasonalityMcq).toBe(1); // Dubrovnik summer vs winter
    expect(result.countsByType.numericEstimate).toBe(6);
    expect(result.countsByType.abstentionTrap).toBeGreaterThanOrEqual(2); // landlocked beach traps (Zurich, Warsaw)

    // Every emitted item must carry evidenceTier = measured_index and exact filter profile in question
    const highestMcq = result.items.find(
      (item) => item.metadata.questionType === "relative-highest"
    );
    expect(highestMcq).toBeDefined();
    expect(highestMcq?.evidenceTier).toBe("measured_index");
    expect(highestMcq?.goldAliases).toContain("Zurich");
    expect(highestMcq?.question).toContain("private bathroom");
    expect(highestMcq?.question).toContain("within 3 km");

    // Verify deterministic grading compatibility across numeric & abstention traps
    const repo = memoryRepo();
    const version = importBenchmarkFromJsonl(repo, "cost-economy", result.jsonl, {
      version: "rilah-test-1",
      source: "Rilah test fixture",
    });
    expect(version.itemCount).toBe(result.items.length);

    const storedItems = repo.getBenchmarkItems(version.id, {
      limit: 100,
    });
    const zurichNumeric = storedItems.find(
      (i) => i.format === "numeric" && i.cityFocus === "Zurich"
    );
    expect(zurichNumeric).toBeDefined();
    expect(
      gradeBenchmarkItem(zurichNumeric!, "FINAL ANSWER: 300").outcome
    ).toBe("correct");
    expect(
      gradeBenchmarkItem(zurichNumeric!, "FINAL ANSWER: 90").outcome
    ).toBe("incorrect");

    const trapItem = storedItems.find((i) => i.format === "abstention-trap");
    expect(trapItem).toBeDefined();
    expect(
      gradeBenchmarkItem(trapItem!, "FINAL ANSWER: UNANSWERED").outcome
    ).toBe("correct");
    expect(
      gradeBenchmarkItem(trapItem!, "FINAL ANSWER: $142").outcome
    ).toBe("incorrect");
  });

  it("extracts gzipped trip_captures directly from a Rilah-schema SQLite database", () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "rilah.sqlite3");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE trips_index (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        search_backend TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        position INTEGER NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE TABLE trip_captures (
        trip_id TEXT PRIMARY KEY,
        payload_gzip BLOB NOT NULL,
        record_count INTEGER NOT NULL,
        bytes INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const cities = [
      { id: "t-zrh", city: "Zurich", country: "Switzerland", nightlyUsd: 310 },
      { id: "t-lis", city: "Lisbon", country: "Portugal", nightlyUsd: 145 },
      { id: "t-waw", city: "Warsaw", country: "Poland", nightlyUsd: 100 },
      { id: "t-bkk", city: "Bangkok", country: "Thailand", nightlyUsd: 45 },
    ];

    const insertTrip = db.prepare(
      "INSERT INTO trips_index VALUES (?, 'local', 'live', '2026-04-01T00:00:00Z', ?, ?)"
    );
    const insertCap = db.prepare(
      "INSERT INTO trip_captures VALUES (?, ?, ?, ?, 'hash', '2026-04-01T00:00:00Z')"
    );

    cities.forEach((c, idx) => {
      const tripJson = JSON.stringify({
        id: c.id,
        searchBackend: "live",
        adults: 2,
        hotelAdults: 2,
        nights: 4,
        hotelDestination: c.city,
        destination: { city: c.city, country: c.country },
      });
      insertTrip.run(c.id, idx, tripJson);

      const captures = [
        {
          kind: "hotel",
          city: c.city,
          currency: "USD",
          price: c.nightlyUsd * 4,
          nights: 4,
          adults: 2,
          rating: 8.5,
          reviewCount: 150,
          distanceKm: 1.5,
          bathroomStatus: "confirmed-private",
          checkinDate: "2026-04-06",
          checkoutDate: "2026-04-10",
        },
        {
          kind: "hotel",
          city: c.city,
          currency: "USD",
          price: Math.round(c.nightlyUsd * 1.04) * 4,
          nights: 4,
          adults: 2,
          rating: 8.7,
          reviewCount: 220,
          distanceKm: 1.8,
          bathroomStatus: "filter-inherited",
          checkinDate: "2026-04-20",
          checkoutDate: "2026-04-24",
        },
      ];
      const gz = gzipSync(Buffer.from(JSON.stringify(captures), "utf8"));
      insertCap.run(c.id, gz, captures.length, gz.length);
    });
    db.close();

    const built = buildRilahBenchmarkFromSqlite(dbPath, {
      fxDate: "2026-04-01",
    });

    expect(built.observations).toHaveLength(4);
    expect(built.countsByType.relativeMcq).toBe(2);
    expect(built.countsByType.numericEstimate).toBe(4);
    expect(built.jsonl.split("\n")).toHaveLength(built.items.length);
  });

  it("handles POST /api/benchmarks/[slug]/import-rilah validation and dry-run", async () => {
    const badSlugRes = await importRilahPost(
      new Request("http://localhost/api/benchmarks/weather-landscape/import-rilah", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: true }),
      }),
      { params: Promise.resolve({ slug: "weather-landscape" }) }
    );
    expect(badSlugRes.status).toBe(400);

    const observations: RilahPriceObservation[] = [
      makeStayObs({ entityLabel: "Zurich", entityKey: "zurich", medianUsd: 320, p25Usd: 295, p75Usd: 350 }),
      makeStayObs({ entityLabel: "Lisbon", entityKey: "lisbon", medianUsd: 140, p25Usd: 128, p75Usd: 155 }),
      makeStayObs({ entityLabel: "Warsaw", entityKey: "warsaw", medianUsd: 105, p25Usd: 95, p75Usd: 118 }),
      makeStayObs({ entityLabel: "Bangkok", entityKey: "bangkok", medianUsd: 48, p25Usd: 42, p75Usd: 55 }),
    ];

    const dryRunRes = await importRilahPost(
      new Request("http://localhost/api/benchmarks/cost-economy/import-rilah", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ observations, dryRun: true }),
      }),
      { params: Promise.resolve({ slug: "cost-economy" }) }
    );
    expect(dryRunRes.status).toBe(200);
    const payload = (await dryRunRes.json()) as {
      dryRun: boolean;
      itemCount: number;
      countsByType: { relativeMcq: number; numericEstimate: number; abstentionTrap: number };
      jsonl: string;
    };
    expect(payload.dryRun).toBe(true);
    expect(payload.countsByType.relativeMcq).toBe(2);
    expect(payload.countsByType.numericEstimate).toBe(4);
    expect(payload.countsByType.abstentionTrap).toBe(2);
    expect(payload.itemCount).toBe(8);
    expect(payload.jsonl.split("\n")).toHaveLength(8);
  });
});
