import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import type {
  BenchmarkSlug,
  EvaluationCategory,
  EvidenceTier,
  QuestionFormat,
} from "../domain/types";

/**
 * Standardized Rilah price-finding extractor & fair benchmark item generator.
 *
 * Design contract (fairness & zero-confound guarantees):
 *  1. Every comparison locks a Canonical Reference Profile (occupancy, bathroom,
 *     hostel exclusion, rating/review floor, max distance, cabin, stop cap, and
 *     NO arrival/departure clock filters) and states it verbatim in the prompt.
 *  2. Simulation/sandbox records are rejected by default so generated fake
 *     prices never pollute verified benchmarks.
 *  3. Flight items accept only raw `confirmed` fares (never calendar estimates
 *     and never Ranking v3 Effective Cost weights).
 *  4. Multi-date medians + interquartile ranges (IQR) prevent single-date
 *     spikes from distorting ground truth.
 *  5. Relative MCQ items enforce both a minimum median separation ratio
 *     (default >= 1.6x) AND non-overlapping IQRs within the exact same profile
 *     and season bucket.
 */

export type RilahSeasonBucket =
  | "winter"
  | "spring"
  | "summer"
  | "autumn";

export interface RilahStayProfile {
  readonly id: string;
  readonly kind: "stay";
  readonly adults: number;
  readonly excludeHostels: boolean;
  readonly excludeSharedSleepingRooms: boolean;
  readonly ownBathroom: boolean;
  readonly minGuestRating: number;
  readonly minReviews: number;
  readonly maxDistanceKm: number;
  readonly topKCheapestPerWindow: number;
  readonly minDateWindows: number;
  readonly promptLabel: string;
}

export interface RilahFlightProfile {
  readonly id: string;
  readonly kind: "flight";
  readonly adults: number;
  readonly cabinClass: "economy" | "premiumeconomy" | "business" | "first";
  readonly maxStops: number;
  readonly requireNoClockFilter: boolean;
  readonly requireConfirmed: boolean;
  readonly minNights: number;
  readonly maxNights: number;
  readonly minDateWindows: number;
  readonly promptLabel: string;
}

export const RILAH_STAY_STANDARD_PROFILE: RilahStayProfile = {
  id: "rilah-stay-std-v1",
  kind: "stay",
  adults: 2,
  excludeHostels: true,
  excludeSharedSleepingRooms: true,
  ownBathroom: true,
  minGuestRating: 8.0,
  minReviews: 50,
  maxDistanceKm: 3.0,
  topKCheapestPerWindow: 10,
  minDateWindows: 2,
  promptLabel:
    "2 adults, private room with private bathroom, excluding hostels and shared dorms, guest rating >= 8.0 (>= 50 reviews), within 3 km of city center",
};

export const RILAH_STAY_SOLO_STANDARD_PROFILE: RilahStayProfile = {
  id: "rilah-stay-solo-std-v1",
  kind: "stay",
  adults: 1,
  excludeHostels: true,
  excludeSharedSleepingRooms: true,
  ownBathroom: true,
  minGuestRating: 8.0,
  minReviews: 50,
  maxDistanceKm: 3.0,
  topKCheapestPerWindow: 10,
  minDateWindows: 2,
  promptLabel:
    "1 adult (solo), private room with private bathroom, excluding hostels and shared dorms, guest rating >= 8.0 (>= 50 reviews), within 3 km of city center",
};

export const RILAH_STAY_HOSTEL_PROFILE: RilahStayProfile = {
  id: "rilah-stay-hostel-v1",
  kind: "stay",
  adults: 1,
  excludeHostels: false,
  excludeSharedSleepingRooms: false,
  ownBathroom: false,
  minGuestRating: 8.0,
  minReviews: 30,
  maxDistanceKm: 3.0,
  topKCheapestPerWindow: 10,
  minDateWindows: 2,
  promptLabel:
    "1 adult, budget hostel/dorm tier allowed, guest rating >= 8.0 (>= 30 reviews), within 3 km of city center",
};

export const RILAH_FLIGHT_STANDARD_PROFILE: RilahFlightProfile = {
  id: "rilah-flight-std-v1",
  kind: "flight",
  adults: 1,
  cabinClass: "economy",
  maxStops: 1,
  requireNoClockFilter: true,
  requireConfirmed: true,
  minNights: 4,
  maxNights: 10,
  minDateWindows: 2,
  promptLabel:
    "1 adult, economy round-trip (4-10 nights), <= 1 stop, no arrival/departure clock filter, confirmed live fare",
};

/**
 * Default FX rates to USD (1 unit of currency -> USD).
 * Callers can override via `fxRatesToUsd` + `fxDate` to pin exact capture-time FX.
 */
export const DEFAULT_FX_TO_USD: Readonly<Record<string, number>> = {
  USD: 1.0,
  EUR: 1.08,
  GBP: 1.27,
  SEK: 0.095,
  NOK: 0.092,
  DKK: 0.145,
  CHF: 1.13,
  JPY: 0.0066,
  KRW: 0.00073,
  CAD: 0.72,
  AUD: 0.65,
  PLN: 0.25,
};

export interface RilahPriceObservation {
  kind: "stay" | "flight";
  profileId: string;
  profileLabel: string;
  /** City name for stays (e.g. "Zurich") or route label for flights (e.g. "Stockholm (ARN) <-> Tokyo (TYO)") */
  entityLabel: string;
  /** Stable key used for deduplication/grouping (e.g. "zurich" or "ARN-TYO") */
  entityKey: string;
  cityFocus: string | null;
  countryFocus: string | null;
  seasonBucket: RilahSeasonBucket;
  captureYear: number;
  /** Median USD price (per night for stays; per adult round-trip for flights) */
  medianUsd: number;
  p25Usd: number;
  p75Usd: number;
  dateWindowCount: number;
  sampleCount: number;
  sourceCurrencyList: string[];
  fxDate: string;
  evidenceStatus: "confirmed";
  simulated: boolean;
  /** Optional origin/destination metadata for flight summaries */
  originCode?: string;
  destinationCode?: string;
}

export type RilahExclusionReason =
  | "simulation_excluded"
  | "trip_missing_metadata"
  | "clock_filter_active"
  | "unconfirmed_estimate"
  | "flight_stops_exceeded"
  | "flight_cabin_mismatch"
  | "flight_nights_out_of_band"
  | "stay_adults_mismatch"
  | "stay_hostel_excluded"
  | "stay_shared_sleeping_excluded"
  | "stay_bathroom_not_private"
  | "stay_rating_below_floor"
  | "stay_reviews_below_floor"
  | "stay_distance_exceeded"
  | "invalid_price_or_nights"
  | "unsupported_currency"
  | "insufficient_date_windows"
  | "insufficient_separation_margin";

export interface RilahExclusionReport {
  tripsScanned: number;
  tripsAccepted: number;
  capturesScanned: number;
  stayCapturesAccepted: number;
  flightCapturesAccepted: number;
  observationsProduced: number;
  reasons: Partial<Record<RilahExclusionReason, number>>;
}

export interface RilahExtractOptions {
  stayProfile?: RilahStayProfile;
  flightProfile?: RilahFlightProfile;
  includeStays?: boolean;
  includeFlights?: boolean;
  /** Default false: simulation/sandbox prices are strictly excluded unless opted in. */
  allowSimulation?: boolean;
  fxRatesToUsd?: Record<string, number>;
  fxDate?: string;
}

export interface RilahGenerateOptions {
  benchmarkSlug?: BenchmarkSlug;
  /** Minimum ratio between winning median and closest distractor median (default 1.6). */
  minSeparationRatio?: number;
  /** Minimum ratio between peak and off-peak seasons for seasonality items (default 1.5). */
  minSeasonRatio?: number;
  /** Require non-overlapping IQRs on multi-window comparisons (default true). */
  requireNonOverlappingIqr?: boolean;
  /** Relative tolerance for numeric band items (default 0.35 = ±35%). */
  numericRelTolerance?: number;
  /** Include wide-tolerance numeric estimation items (default true). */
  includeNumeric?: boolean;
  /** Include within-entity seasonality direction MCQ items (default true). */
  includeSeasonality?: boolean;
  /** Include live-quote abstention traps (default true). */
  includeAbstentionTraps?: boolean;
  /** Max total generated items (default 60). */
  limit?: number;
  /** Deterministic seed salt for option shuffling (default "rilah-prices-v1"). */
  seed?: string;
}

export interface RilahBenchmarkJsonlRow {
  upstreamId: string;
  question: string;
  options: string[] | null;
  goldAnswer: string;
  goldAliases: string[];
  category: EvaluationCategory;
  evidenceTier: EvidenceTier;
  cityFocus: string | null;
  countryFocus: string | null;
  rawSubject: string;
  format: QuestionFormat;
  numericTolerance: {
    target: number;
    absTolerance?: number;
    relTolerance?: number;
    unit?: string;
  } | null;
  metadata: Record<string, unknown>;
}

export interface RilahBuildResult {
  observations: RilahPriceObservation[];
  items: RilahBenchmarkJsonlRow[];
  jsonl: string;
  exclusionReport: RilahExclusionReport;
  countsByType: {
    relativeMcq: number;
    seasonalityMcq: number;
    numericEstimate: number;
    abstentionTrap: number;
  };
}

// ---------------------------------------------------------------------------
// Internal deterministic math & formatting helpers
// ---------------------------------------------------------------------------

function bumpReason(
  report: RilahExclusionReport,
  reason: RilahExclusionReason,
  delta = 1
): void {
  report.reasons[reason] = (report.reasons[reason] ?? 0) + delta;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function seedFromString(text: string): number {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return hash >>> 0;
}

function shuffleSeeded<T>(items: readonly T[], seedText: string): T[] {
  let state = seedFromString(seedText) >>> 0;
  const rng = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

function quantile(sortedAsc: readonly number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0] as number;
  const pos = (sortedAsc.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const loVal = sortedAsc[lo] as number;
  const hiVal = sortedAsc[hi] as number;
  if (lo === hi) return loVal;
  return loVal + (hiVal - loVal) * (pos - lo);
}

function roundUsd(value: number): number {
  return Math.round(value);
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.replace(/,/g, "").trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizeEntityKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Canonical English city names to prevent Swedish/localized duplicates (e.g. Prag vs Prague). */
const CITY_ALIAS_CANONICAL: Readonly<Record<string, string>> = {
  prag: "Prague",
  prague: "Prague",
  bukarest: "Bucharest",
  bucharest: "Bucharest",
  tanger: "Tangier",
  tangier: "Tangier",
  kopenhamn: "Copenhagen",
  copenhagen: "Copenhagen",
  aten: "Athens",
  athens: "Athens",
  lissabon: "Lisbon",
  lisbon: "Lisbon",
  warszawa: "Warsaw",
  warsaw: "Warsaw",
  rom: "Rome",
  rome: "Rome",
  wien: "Vienna",
  vienna: "Vienna",
  munchen: "Munich",
  munich: "Munich",
  zurich: "Zurich",
  krakow: "Kraków",
};

/** Collapse multi-airport metro codes into one canonical metro code so CPH-CDG / CPH-ORY / CPH-PAR don't duplicate. */
const AIRPORT_TO_METRO: Readonly<Record<string, { code: string; city: string }>> = {
  CDG: { code: "PAR", city: "Paris" },
  ORY: { code: "PAR", city: "Paris" },
  BVA: { code: "PAR", city: "Paris" },
  PAR: { code: "PAR", city: "Paris" },
  PARI: { code: "PAR", city: "Paris" },
  LHR: { code: "LON", city: "London" },
  LGW: { code: "LON", city: "London" },
  STN: { code: "LON", city: "London" },
  LTN: { code: "LON", city: "London" },
  LCY: { code: "LON", city: "London" },
  LON: { code: "LON", city: "London" },
  ICN: { code: "SEL", city: "Seoul" },
  GMP: { code: "SEL", city: "Seoul" },
  SEL: { code: "SEL", city: "Seoul" },
  NRT: { code: "TYO", city: "Tokyo" },
  HND: { code: "TYO", city: "Tokyo" },
  TYO: { code: "TYO", city: "Tokyo" },
  JFK: { code: "NYC", city: "New York" },
  EWR: { code: "NYC", city: "New York" },
  LGA: { code: "NYC", city: "New York" },
  NYC: { code: "NYC", city: "New York" },
};

/** Verified landlocked cities for impossible coastal/beach-distance false-premise traps. */
const LANDLOCKED_CITIES = new Set<string>([
  "prague",
  "krakow",
  "sarajevo",
  "tbilisi",
  "amman",
  "bucharest",
  "sofia",
  "marrakech",
  "warsaw",
  "vienna",
  "madrid",
  "zurich",
  "munich",
  "budapest",
  "belgrade",
]);

export function canonicalizeCityName(raw: string): string {
  const trimmed = raw.trim();
  const key = normalizeEntityKey(trimmed);
  return CITY_ALIAS_CANONICAL[key] ?? trimmed;
}

export function seasonBucketFromIsoDate(dateStr: string): RilahSeasonBucket | null {
  const match = /^(\d{4})-(\d{2})-\d{2}/.exec(dateStr.trim());
  if (!match) return null;
  const month = Number(match[2]);
  if (month === 12 || month === 1 || month === 2) return "winter";
  if (month >= 3 && month <= 5) return "spring";
  if (month >= 6 && month <= 8) return "summer";
  if (month >= 9 && month <= 11) return "autumn";
  return null;
}

function yearFromIsoDate(dateStr: string): number | null {
  const match = /^(\d{4})-\d{2}-\d{2}/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  return Number.isInteger(year) ? year : null;
}

function seasonDisplayLabel(season: RilahSeasonBucket): string {
  switch (season) {
    case "winter":
      return "Winter (Dec-Feb)";
    case "spring":
      return "Spring (Mar-May)";
    case "summer":
      return "Summer (Jun-Aug)";
    case "autumn":
      return "Autumn (Sep-Nov)";
  }
}

// ---------------------------------------------------------------------------
// Rilah capture shape inspection & filter guardrails
// ---------------------------------------------------------------------------

interface RilahRawTrip {
  id?: string;
  searchBackend?: string;
  search_backend?: string;
  flightProvider?: string;
  adults?: unknown;
  flightAdults?: unknown;
  hotelAdults?: unknown;
  nights?: unknown;
  cabinClass?: string;
  outboundDepartureStart?: string;
  outboundDepartureEnd?: string;
  outboundArrivalStart?: string;
  outboundArrivalEnd?: string;
  returnDepartureStart?: string;
  returnDepartureEnd?: string;
  returnArrivalStart?: string;
  returnArrivalEnd?: string;
  flightArrivalFilters?: unknown[];
  origin?: { iata?: string; code?: string; city?: string; name?: string; country?: string };
  destination?: { iata?: string; code?: string; city?: string; name?: string; country?: string };
  hotelDestination?: string;
}

interface RilahRawCapture {
  id?: string;
  tripId?: string;
  kind?: string;
  simulated?: boolean;
  provider?: string;
  currency?: string;
  price?: unknown;
  verifiedPrice?: unknown;
  verificationStatus?: string;
  departureDate?: string;
  returnDate?: string;
  checkinDate?: string;
  checkoutDate?: string;
  nights?: unknown;
  hotelNights?: unknown;
  adults?: unknown;
  flightAdults?: unknown;
  stops?: unknown;
  totalStops?: unknown;
  cabinClass?: string;
  city?: string;
  staySegmentCity?: string;
  segmentCity?: string;
  destinationCity?: string;
  country?: string;
  rating?: unknown;
  reviewCount?: unknown;
  distanceKm?: unknown;
  privateBathroom?: boolean | null;
  bathroomStatus?: string;
  providerFilterTokens?: string[];
  label?: string;
  unitName?: string;
  unitConfiguration?: string;
  category?: string;
  classificationCode?: string;
}

const HOSTEL_TEXT_PATTERN = /\b(hostel|backpacker|youth\s+hostel)\b/i;
const SHARED_SLEEPING_PATTERN =
  /\b(dorm|dormitory|bunk\s+bed|bed\s+in\s+\d*-?bed|shared\s+(?:room|dorm|sleeping)|capsule\s+pod|mixed\s+dorm|female\s+dorm|male\s+dorm)\b/i;
const SHARED_BATHROOM_PATTERN = /\bshared\s+(?:bath|bathroom|toilet|wc)\b/i;
const PRIVATE_BATHROOM_PATTERN =
  /\b(?:private|own|en[\s-]?suite)\s+(?:bath|bathroom|shower|wc)\b/i;

export function tripHasFlightClockFilter(trip: RilahRawTrip): boolean {
  const clockFields = [
    trip.outboundDepartureStart,
    trip.outboundDepartureEnd,
    trip.outboundArrivalStart,
    trip.outboundArrivalEnd,
    trip.returnDepartureStart,
    trip.returnDepartureEnd,
    trip.returnArrivalStart,
    trip.returnArrivalEnd,
  ];
  if (clockFields.some((v) => typeof v === "string" && v.trim().length > 0)) {
    return true;
  }
  if (Array.isArray(trip.flightArrivalFilters)) {
    for (const entry of trip.flightArrivalFilters) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const values = [
        rec.departureStart,
        rec.departureEnd,
        rec.arrivalStart,
        rec.arrivalEnd,
      ];
      if (values.some((v) => typeof v === "string" && v.trim().length > 0)) {
        return true;
      }
    }
  }
  return false;
}

function isHostelCapture(capture: RilahRawCapture): boolean {
  const haystack = [
    capture.category,
    capture.classificationCode,
    capture.label,
    capture.unitName,
  ]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .join(" ");
  return HOSTEL_TEXT_PATTERN.test(haystack);
}

function isSharedSleepingCapture(capture: RilahRawCapture): boolean {
  const haystack = [
    capture.label,
    capture.unitName,
    capture.unitConfiguration,
  ]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .join(" ");
  return SHARED_SLEEPING_PATTERN.test(haystack);
}

function hasConfirmedPrivateBathroom(capture: RilahRawCapture): boolean {
  const status = (capture.bathroomStatus ?? "").trim().toLowerCase();
  // Explicitly reject Rilah's confirmed-shared and conflicting statuses first
  if (
    status === "confirmed-shared" ||
    status === "conflicting" ||
    status === "shared" ||
    status === "none"
  ) {
    return false;
  }
  if (capture.privateBathroom === false) return false;

  const text = [capture.unitName, capture.unitConfiguration, capture.label]
    .filter((v): v is string => typeof v === "string")
    .join(" ");
  if (SHARED_BATHROOM_PATTERN.test(text)) return false;

  if (capture.privateBathroom === true) return true;
  if (
    status === "confirmed-private" ||
    status === "filter-inherited" ||
    status === "private" ||
    status === "own" ||
    status === "confirmed" ||
    status === "ensuite"
  ) {
    return true;
  }
  if (
    Array.isArray(capture.providerFilterTokens) &&
    capture.providerFilterTokens.some(
      (token) =>
        typeof token === "string" &&
        token.toLowerCase().includes("roomfacility=38")
    )
  ) {
    return true;
  }
  if (PRIVATE_BATHROOM_PATTERN.test(text)) return true;
  return false;
}

function convertToUsd(
  amount: number,
  currencyRaw: string | undefined,
  fxRatesToUsd: Readonly<Record<string, number>>
): { usd: number; currency: string } | null {
  const code = (currencyRaw ?? "").trim().toUpperCase();
  if (!code) return null;
  const rate = fxRatesToUsd[code];
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
    return null;
  }
  return { usd: amount * rate, currency: code };
}

function extractStayCity(capture: RilahRawCapture, trip: RilahRawTrip): string | null {
  const candidates = [
    capture.staySegmentCity,
    capture.segmentCity,
    capture.city,
    trip.hotelDestination,
    trip.destination?.city,
    trip.destination?.name,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim().length > 0) {
      return canonicalizeCityName(c);
    }
  }
  return null;
}

function extractFlightRoute(trip: RilahRawTrip): {
  entityKey: string;
  entityLabel: string;
  originCode: string;
  destinationCode: string;
  cityFocus: string | null;
  countryFocus: string | null;
} | null {
  const rawOriginCode = (trip.origin?.iata || trip.origin?.code || "").trim().toUpperCase();
  const rawDestCode = (trip.destination?.iata || trip.destination?.code || "").trim().toUpperCase();
  if (!rawOriginCode || !rawDestCode) return null;
  const originMetro = AIRPORT_TO_METRO[rawOriginCode];
  const destMetro = AIRPORT_TO_METRO[rawDestCode];
  const originCode = originMetro?.code ?? rawOriginCode;
  const destCode = destMetro?.code ?? rawDestCode;
  const originName = originMetro?.city ?? canonicalizeCityName(trip.origin?.city || trip.origin?.name || originCode);
  const destName = destMetro?.city ?? canonicalizeCityName(trip.destination?.city || trip.destination?.name || destCode);
  const country =
    typeof trip.destination?.country === "string" &&
    trip.destination.country.trim().length > 0 &&
    trip.destination.country.trim().toUpperCase() !== "XX"
      ? trip.destination.country.trim()
      : null;
  return {
    entityKey: `${originCode}-${destCode}`,
    entityLabel: `${originName} (${originCode}) <-> ${destName} (${destCode})`,
    originCode,
    destinationCode: destCode,
    cityFocus: destName,
    countryFocus: country,
  };
}

// ---------------------------------------------------------------------------
// Core aggregation over Rilah trips + captures (pure, testable without disk)
// ---------------------------------------------------------------------------

export interface RilahTripBundle {
  trip: RilahRawTrip;
  searchBackend?: string;
  captures: RilahRawCapture[];
}

export function aggregateRilahTripBundles(
  bundles: readonly RilahTripBundle[],
  opts: RilahExtractOptions = {}
): { observations: RilahPriceObservation[]; exclusionReport: RilahExclusionReport } {
  const stayProfile = opts.stayProfile ?? RILAH_STAY_STANDARD_PROFILE;
  const flightProfile = opts.flightProfile ?? RILAH_FLIGHT_STANDARD_PROFILE;
  const includeStays = opts.includeStays ?? true;
  const includeFlights = opts.includeFlights ?? true;
  const allowSimulation = opts.allowSimulation ?? false;
  const fxRates = { ...DEFAULT_FX_TO_USD, ...(opts.fxRatesToUsd ?? {}) };
  const fxDate = opts.fxDate ?? new Date().toISOString().slice(0, 10);

  const report: RilahExclusionReport = {
    tripsScanned: bundles.length,
    tripsAccepted: 0,
    capturesScanned: 0,
    stayCapturesAccepted: 0,
    flightCapturesAccepted: 0,
    observationsProduced: 0,
    reasons: {},
  };

  interface StayGroupAcc {
    entityKey: string;
    entityLabel: string;
    countryFocus: string | null;
    seasonBucket: RilahSeasonBucket;
    captureYear: number;
    simulated: boolean;
    currencies: Set<string>;
    /** dateWindowKey -> per-night USD samples */
    windows: Map<string, number[]>;
  }

  interface FlightGroupAcc {
    entityKey: string;
    entityLabel: string;
    originCode: string;
    destinationCode: string;
    cityFocus: string | null;
    countryFocus: string | null;
    seasonBucket: RilahSeasonBucket;
    captureYear: number;
    simulated: boolean;
    currencies: Set<string>;
    /** dateWindowKey -> per-adult round-trip USD samples */
    windows: Map<string, number[]>;
  }

  const stayGroups = new Map<string, StayGroupAcc>();
  const flightGroups = new Map<string, FlightGroupAcc>();

  for (const bundle of bundles) {
    const trip = bundle.trip;
    if (!trip || typeof trip !== "object") {
      bumpReason(report, "trip_missing_metadata");
      continue;
    }

    const backend = (
      bundle.searchBackend ??
      trip.searchBackend ??
      trip.search_backend ??
      (trip.flightProvider === "simulation" ? "simulation" : "live")
    )
      .trim()
      .toLowerCase();
    const isSimulatedTrip = backend === "simulation" || trip.flightProvider === "simulation";
    if (isSimulatedTrip && !allowSimulation) {
      bumpReason(report, "simulation_excluded");
      continue;
    }

    report.tripsAccepted += 1;
    const hasClockFilter = tripHasFlightClockFilter(trip);

    for (const capture of bundle.captures) {
      report.capturesScanned += 1;
      const isSimulatedCapture = isSimulatedTrip || capture.simulated === true;
      if (isSimulatedCapture && !allowSimulation) {
        bumpReason(report, "simulation_excluded");
        continue;
      }

      if (capture.kind === "hotel" && includeStays) {
        const adults = toFiniteNumber(capture.adults ?? trip.hotelAdults ?? trip.adults);
        if (adults === null || adults !== stayProfile.adults) {
          bumpReason(report, "stay_adults_mismatch");
          continue;
        }
        if (stayProfile.excludeHostels && isHostelCapture(capture)) {
          bumpReason(report, "stay_hostel_excluded");
          continue;
        }
        if (stayProfile.excludeSharedSleepingRooms && isSharedSleepingCapture(capture)) {
          bumpReason(report, "stay_shared_sleeping_excluded");
          continue;
        }
        if (stayProfile.ownBathroom && !hasConfirmedPrivateBathroom(capture)) {
          bumpReason(report, "stay_bathroom_not_private");
          continue;
        }
        const rating = toFiniteNumber(capture.rating);
        if (rating === null || rating < stayProfile.minGuestRating) {
          bumpReason(report, "stay_rating_below_floor");
          continue;
        }
        const reviews = toFiniteNumber(capture.reviewCount);
        if (reviews === null || reviews < stayProfile.minReviews) {
          bumpReason(report, "stay_reviews_below_floor");
          continue;
        }
        const distanceKm = toFiniteNumber(capture.distanceKm);
        if (distanceKm === null || distanceKm > stayProfile.maxDistanceKm) {
          bumpReason(report, "stay_distance_exceeded");
          continue;
        }

        const rawPrice = toFiniteNumber(capture.verifiedPrice ?? capture.price);
        const nights = toFiniteNumber(capture.hotelNights ?? capture.nights ?? trip.nights);
        if (rawPrice === null || rawPrice <= 0 || nights === null || nights <= 0) {
          bumpReason(report, "invalid_price_or_nights");
          continue;
        }

        const converted = convertToUsd(rawPrice / nights, capture.currency, fxRates);
        if (!converted) {
          bumpReason(report, "unsupported_currency");
          continue;
        }

        const checkin = capture.checkinDate || capture.departureDate || "";
        const checkout = capture.checkoutDate || capture.returnDate || "";
        const season = seasonBucketFromIsoDate(checkin);
        const year = yearFromIsoDate(checkin);
        const city = extractStayCity(capture, trip);
        if (!season || !year || !city) {
          bumpReason(report, "trip_missing_metadata");
          continue;
        }

        const entityKey = normalizeEntityKey(city);
        const groupKey = `${stayProfile.id}|${entityKey}|${season}|${year}`;
        let group = stayGroups.get(groupKey);
        if (!group) {
          const country =
            typeof capture.country === "string" && capture.country.trim().length > 0
              ? capture.country.trim()
              : typeof trip.destination?.country === "string" &&
                  trip.destination.country.trim().toUpperCase() !== "XX"
                ? trip.destination.country.trim()
                : null;
          group = {
            entityKey,
            entityLabel: city,
            countryFocus: country,
            seasonBucket: season,
            captureYear: year,
            simulated: isSimulatedCapture,
            currencies: new Set<string>(),
            windows: new Map<string, number[]>(),
          };
          stayGroups.set(groupKey, group);
        }
        group.currencies.add(converted.currency);
        const windowKey = `${checkin}|${checkout || nights}`;
        const bucket = group.windows.get(windowKey) ?? [];
        bucket.push(converted.usd);
        group.windows.set(windowKey, bucket);
        report.stayCapturesAccepted += 1;
      } else if (capture.kind === "flight" && includeFlights) {
        if (flightProfile.requireNoClockFilter && hasClockFilter) {
          bumpReason(report, "clock_filter_active");
          continue;
        }
        if (
          flightProfile.requireConfirmed &&
          (capture.verificationStatus ?? "").trim().toLowerCase() !== "confirmed"
        ) {
          bumpReason(report, "unconfirmed_estimate");
          continue;
        }
        const cabin = (capture.cabinClass ?? trip.cabinClass ?? "economy")
          .trim()
          .toLowerCase();
        if (cabin !== flightProfile.cabinClass) {
          bumpReason(report, "flight_cabin_mismatch");
          continue;
        }
        const stops = toFiniteNumber(capture.totalStops ?? capture.stops);
        if (stops === null || stops > flightProfile.maxStops) {
          bumpReason(report, "flight_stops_exceeded");
          continue;
        }
        const nights = toFiniteNumber(capture.nights ?? trip.nights);
        if (
          nights === null ||
          nights < flightProfile.minNights ||
          nights > flightProfile.maxNights
        ) {
          bumpReason(report, "flight_nights_out_of_band");
          continue;
        }

        const rawPrice = toFiniteNumber(capture.verifiedPrice ?? capture.price);
        const partyAdults = toFiniteNumber(
          capture.flightAdults ?? capture.adults ?? trip.flightAdults ?? trip.adults
        ) ?? 1;
        if (rawPrice === null || rawPrice <= 0 || partyAdults <= 0) {
          bumpReason(report, "invalid_price_or_nights");
          continue;
        }

        const perAdultAmount = rawPrice / partyAdults;
        const converted = convertToUsd(perAdultAmount, capture.currency, fxRates);
        if (!converted) {
          bumpReason(report, "unsupported_currency");
          continue;
        }

        const depDate = capture.departureDate || "";
        const retDate = capture.returnDate || "";
        const season = seasonBucketFromIsoDate(depDate);
        const year = yearFromIsoDate(depDate);
        const route = extractFlightRoute(trip);
        if (!season || !year || !route) {
          bumpReason(report, "trip_missing_metadata");
          continue;
        }

        const groupKey = `${flightProfile.id}|${route.entityKey}|${season}|${year}`;
        let group = flightGroups.get(groupKey);
        if (!group) {
          group = {
            entityKey: route.entityKey,
            entityLabel: route.entityLabel,
            originCode: route.originCode,
            destinationCode: route.destinationCode,
            cityFocus: route.cityFocus,
            countryFocus: route.countryFocus,
            seasonBucket: season,
            captureYear: year,
            simulated: isSimulatedCapture,
            currencies: new Set<string>(),
            windows: new Map<string, number[]>(),
          };
          flightGroups.set(groupKey, group);
        }
        group.currencies.add(converted.currency);
        const windowKey = `${depDate}|${retDate}`;
        const bucket = group.windows.get(windowKey) ?? [];
        bucket.push(converted.usd);
        group.windows.set(windowKey, bucket);
        report.flightCapturesAccepted += 1;
      }
    }
  }

  const observations: RilahPriceObservation[] = [];

  for (const group of stayGroups.values()) {
    if (group.windows.size < stayProfile.minDateWindows) {
      bumpReason(report, "insufficient_date_windows");
      continue;
    }
    const windowMedians: number[] = [];
    let totalSamples = 0;
    for (const prices of group.windows.values()) {
      const sorted = [...prices].sort((a, b) => a - b);
      const cheapestK = sorted.slice(0, stayProfile.topKCheapestPerWindow);
      totalSamples += cheapestK.length;
      windowMedians.push(quantile(cheapestK, 0.5));
    }
    windowMedians.sort((a, b) => a - b);
    observations.push({
      kind: "stay",
      profileId: stayProfile.id,
      profileLabel: stayProfile.promptLabel,
      entityLabel: group.entityLabel,
      entityKey: group.entityKey,
      cityFocus: group.entityLabel,
      countryFocus: group.countryFocus,
      seasonBucket: group.seasonBucket,
      captureYear: group.captureYear,
      medianUsd: roundUsd(quantile(windowMedians, 0.5)),
      p25Usd: roundUsd(quantile(windowMedians, 0.25)),
      p75Usd: roundUsd(quantile(windowMedians, 0.75)),
      dateWindowCount: group.windows.size,
      sampleCount: totalSamples,
      sourceCurrencyList: [...group.currencies].sort(),
      fxDate,
      evidenceStatus: "confirmed",
      simulated: group.simulated,
    });
  }

  for (const group of flightGroups.values()) {
    if (group.windows.size < flightProfile.minDateWindows) {
      bumpReason(report, "insufficient_date_windows");
      continue;
    }
    const windowCheapest: number[] = [];
    let totalSamples = 0;
    for (const prices of group.windows.values()) {
      const sorted = [...prices].sort((a, b) => a - b);
      totalSamples += sorted.length;
      // Cheapest confirmed itinerary on that date window
      windowCheapest.push(sorted[0] as number);
    }
    windowCheapest.sort((a, b) => a - b);
    observations.push({
      kind: "flight",
      profileId: flightProfile.id,
      profileLabel: flightProfile.promptLabel,
      entityLabel: group.entityLabel,
      entityKey: group.entityKey,
      cityFocus: group.cityFocus,
      countryFocus: group.countryFocus,
      seasonBucket: group.seasonBucket,
      captureYear: group.captureYear,
      medianUsd: roundUsd(quantile(windowCheapest, 0.5)),
      p25Usd: roundUsd(quantile(windowCheapest, 0.25)),
      p75Usd: roundUsd(quantile(windowCheapest, 0.75)),
      dateWindowCount: group.windows.size,
      sampleCount: totalSamples,
      sourceCurrencyList: [...group.currencies].sort(),
      fxDate,
      evidenceStatus: "confirmed",
      simulated: group.simulated,
      originCode: group.originCode,
      destinationCode: group.destinationCode,
    });
  }

  observations.sort((a, b) =>
    `${a.kind}:${a.profileId}:${a.seasonBucket}:${a.entityKey}`.localeCompare(
      `${b.kind}:${b.profileId}:${b.seasonBucket}:${b.entityKey}`
    )
  );
  report.observationsProduced = observations.length;

  return { observations, exclusionReport: report };
}

// ---------------------------------------------------------------------------
// Read-only SQLite reader for Rilah's flight-first.sqlite3
// ---------------------------------------------------------------------------

export function extractRilahObservationsFromSqlite(
  sqlitePath: string,
  opts: RilahExtractOptions = {}
): { observations: RilahPriceObservation[]; exclusionReport: RilahExclusionReport } {
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const tables = new Set(
      (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as Array<{ name: string }>
      ).map((row) => row.name)
    );

    if (!tables.has("trips_index") || !tables.has("trip_captures")) {
      return aggregateRilahTripBundles([], opts);
    }

    const tripRows = db
      .prepare("SELECT id, search_backend, payload_json FROM trips_index ORDER BY position ASC")
      .all() as Array<{ id: string; search_backend: string; payload_json: string }>;

    const captureStmt = db.prepare(
      "SELECT payload_gzip FROM trip_captures WHERE trip_id = ?"
    );

    const bundles: RilahTripBundle[] = [];
    for (const row of tripRows) {
      let trip: RilahRawTrip;
      try {
        trip = JSON.parse(row.payload_json) as RilahRawTrip;
      } catch {
        continue;
      }
      const capRow = captureStmt.get(row.id) as { payload_gzip?: Uint8Array } | undefined;
      let captures: RilahRawCapture[] = [];
      if (capRow?.payload_gzip) {
        try {
          const jsonStr = gunzipSync(Buffer.from(capRow.payload_gzip)).toString("utf8");
          const parsed = JSON.parse(jsonStr) as unknown;
          if (Array.isArray(parsed)) {
            captures = parsed as RilahRawCapture[];
          }
        } catch {
          captures = [];
        }
      }
      bundles.push({
        trip,
        searchBackend: row.search_backend,
        captures,
      });
    }

    return aggregateRilahTripBundles(bundles, opts);
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// Fair benchmark item generation (MCQ, Seasonality, Numeric, Abstention Traps)
// ---------------------------------------------------------------------------

function letterForIndex(index: number): string {
  return String.fromCharCode(65 + index);
}

function hasCleanHighSeparation(
  high: RilahPriceObservation,
  other: RilahPriceObservation,
  minRatio: number,
  requireNonOverlappingIqr: boolean
): boolean {
  if (other.medianUsd <= 0) return false;
  if (high.medianUsd / other.medianUsd < minRatio) return false;
  if (requireNonOverlappingIqr && high.p25Usd <= other.p75Usd) {
    return false;
  }
  return true;
}

function hasCleanLowSeparation(
  low: RilahPriceObservation,
  other: RilahPriceObservation,
  minRatio: number,
  requireNonOverlappingIqr: boolean
): boolean {
  if (low.medianUsd <= 0) return false;
  if (other.medianUsd / low.medianUsd < minRatio) return false;
  if (requireNonOverlappingIqr && low.p75Usd >= other.p25Usd) {
    return false;
  }
  return true;
}

export function generateRilahBenchmarkItems(
  observations: readonly RilahPriceObservation[],
  opts: RilahGenerateOptions = {},
  exclusionReport?: RilahExclusionReport
): RilahBuildResult {
  const minSeparationRatio = opts.minSeparationRatio ?? 1.6;
  const minSeasonRatio = opts.minSeasonRatio ?? 1.5;
  const requireNonOverlappingIqr = opts.requireNonOverlappingIqr ?? true;
  const numericRelTolerance = opts.numericRelTolerance ?? 0.35;
  const includeNumeric = opts.includeNumeric ?? true;
  const includeSeasonality = opts.includeSeasonality ?? true;
  const includeAbstentionTraps = opts.includeAbstentionTraps ?? true;
  const limit = opts.limit ?? 60;
  const seed = opts.seed ?? "rilah-prices-v1";

  const report: RilahExclusionReport = exclusionReport
    ? { ...exclusionReport, reasons: { ...exclusionReport.reasons } }
    : {
        tripsScanned: 0,
        tripsAccepted: 0,
        capturesScanned: 0,
        stayCapturesAccepted: 0,
        flightCapturesAccepted: 0,
        observationsProduced: observations.length,
        reasons: {},
      };

  const relativeItems: RilahBenchmarkJsonlRow[] = [];
  const seasonalityItems: RilahBenchmarkJsonlRow[] = [];
  const numericItems: RilahBenchmarkJsonlRow[] = [];
  const trapItems: RilahBenchmarkJsonlRow[] = [];

  // 1. Group observations strictly by (kind + profileId + seasonBucket + captureYear)
  //    so cross-profile or cross-season comparisons are IMPOSSIBLE.
  const cohortMap = new Map<string, RilahPriceObservation[]>();
  for (const obs of observations) {
    const key = `${obs.kind}|${obs.profileId}|${obs.seasonBucket}|${obs.captureYear}`;
    const list = cohortMap.get(key) ?? [];
    list.push(obs);
    cohortMap.set(key, list);
  }

  for (const [cohortKey, cohort] of cohortMap.entries()) {
    if (cohort.length < 4) continue;
    const byMedianDesc = [...cohort].sort((a, b) => b.medianUsd - a.medianUsd);
    const seenMcqSets = new Set<string>();

    // 1a. Highest-cost 4-way MCQs: iterate through distinct candidate winners (global max + mid-tier winners)
    for (let wi = 0; wi < byMedianDesc.length - 3; wi += 1) {
      const winner = byMedianDesc[wi] as RilahPriceObservation;
      const validLowerDistractors = byMedianDesc
        .slice(wi + 1)
        .filter((d) =>
          hasCleanHighSeparation(
            winner,
            d,
            minSeparationRatio,
            requireNonOverlappingIqr
          )
        );

      if (validLowerDistractors.length < 3) {
        if (wi === 0) bumpReason(report, "insufficient_separation_margin");
        continue;
      }

      // Spread distractors across the valid lower tail so different questions test distinct tiers
      const chosen =
        wi === 0
          ? validLowerDistractors.slice(0, 3)
          : [
              validLowerDistractors[0] as RilahPriceObservation,
              validLowerDistractors[
                Math.floor(validLowerDistractors.length / 2)
              ] as RilahPriceObservation,
              validLowerDistractors[
                validLowerDistractors.length - 1
              ] as RilahPriceObservation,
            ];
      const uniqueChosen = [...new Map(chosen.map((c) => [c.entityKey, c])).values()];
      if (uniqueChosen.length < 3) continue;

      const setSig = `high:${[winner.entityKey, ...uniqueChosen.map((c) => c.entityKey)].sort().join(",")}`;
      if (seenMcqSets.has(setSig)) continue;
      seenMcqSets.add(setSig);

      const runnerUp = uniqueChosen[0] as RilahPriceObservation;
      const separationRatio = Number(
        (winner.medianUsd / runnerUp.medianUsd).toFixed(2)
      );
      const upstreamId = `rilah-${winner.kind}-highest-${sha256Hex(`${cohortKey}:${winner.entityKey}:${uniqueChosen.map((c) => c.entityKey).join(",")}`).slice(0, 12)}`;
      const options = shuffleSeeded(
        [winner.entityLabel, ...uniqueChosen.map((c) => c.entityLabel)],
        `${seed}:${upstreamId}`
      );
      const goldIdx = options.indexOf(winner.entityLabel);
      const unitPhrase =
        winner.kind === "stay"
          ? "highest median nightly price (among the 10 cheapest qualifying properties per window)"
          : "highest median economy round-trip flight price";
      const entityNoun = winner.kind === "stay" ? "city" : "route";

      relativeItems.push({
        upstreamId,
        question: `Under identical Rilah benchmark filters (${winner.profileLabel}) in ${seasonDisplayLabel(winner.seasonBucket)} ${winner.captureYear}, which ${entityNoun} has the ${unitPhrase} in USD?`,
        options,
        goldAnswer: letterForIndex(goldIdx),
        goldAliases: [winner.entityLabel],
        category: winner.kind === "stay" ? "cost-of-living" : "flight-routing",
        evidenceTier: "measured_index",
        cityFocus: winner.cityFocus,
        countryFocus: winner.countryFocus,
        rawSubject: `rilah-${winner.kind}-relative-highest`,
        format: "mcq",
        numericTolerance: null,
        metadata: {
          source: "rilah-standardized-price-index",
          questionType: "relative-highest",
          kind: winner.kind,
          profileId: winner.profileId,
          profileLabel: winner.profileLabel,
          seasonBucket: winner.seasonBucket,
          captureYear: winner.captureYear,
          fxDate: winner.fxDate,
          evidenceStatus: winner.evidenceStatus,
          simulated: winner.simulated,
          separationRatio,
          winnerMedianUsd: winner.medianUsd,
          winnerIqrUsd: [winner.p25Usd, winner.p75Usd],
          runnerUpMedianUsd: runnerUp.medianUsd,
          runnerUpIqrUsd: [runnerUp.p25Usd, runnerUp.p75Usd],
          dateWindows: winner.dateWindowCount,
        },
      });
      if (relativeItems.filter((x) => x.metadata.kind === winner.kind && x.metadata.questionType === "relative-highest").length >= 3) {
        break;
      }
    }

    // 1b. Lowest-cost 4-way MCQs: iterate from global min upward for distinct tiers
    for (let li = byMedianDesc.length - 1; li >= 3; li -= 1) {
      const lowest = byMedianDesc[li] as RilahPriceObservation;
      const validHigherDistractors = byMedianDesc
        .slice(0, li)
        .filter((d) =>
          hasCleanLowSeparation(
            lowest,
            d,
            minSeparationRatio,
            requireNonOverlappingIqr
          )
        )
        .reverse();

      if (validHigherDistractors.length < 3) {
        if (li === byMedianDesc.length - 1) {
          bumpReason(report, "insufficient_separation_margin");
        }
        continue;
      }

      const chosen =
        li === byMedianDesc.length - 1
          ? validHigherDistractors.slice(0, 3)
          : [
              validHigherDistractors[0] as RilahPriceObservation,
              validHigherDistractors[
                Math.floor(validHigherDistractors.length / 2)
              ] as RilahPriceObservation,
              validHigherDistractors[
                validHigherDistractors.length - 1
              ] as RilahPriceObservation,
            ];
      const uniqueChosen = [...new Map(chosen.map((c) => [c.entityKey, c])).values()];
      if (uniqueChosen.length < 3) continue;

      const setSig = `low:${[lowest.entityKey, ...uniqueChosen.map((c) => c.entityKey)].sort().join(",")}`;
      if (seenMcqSets.has(setSig)) continue;
      seenMcqSets.add(setSig);

      const closest = uniqueChosen[0] as RilahPriceObservation;
      const separationRatio = Number(
        (closest.medianUsd / lowest.medianUsd).toFixed(2)
      );
      const upstreamId = `rilah-${lowest.kind}-lowest-${sha256Hex(`${cohortKey}:${lowest.entityKey}:${uniqueChosen.map((c) => c.entityKey).join(",")}`).slice(0, 12)}`;
      const options = shuffleSeeded(
        [lowest.entityLabel, ...uniqueChosen.map((c) => c.entityLabel)],
        `${seed}:${upstreamId}`
      );
      const goldIdx = options.indexOf(lowest.entityLabel);
      const unitPhrase =
        lowest.kind === "stay"
          ? "lowest median nightly price (among the 10 cheapest qualifying properties per window)"
          : "lowest median economy round-trip flight price";
      const entityNoun = lowest.kind === "stay" ? "city" : "route";

      relativeItems.push({
        upstreamId,
        question: `Under identical Rilah benchmark filters (${lowest.profileLabel}) in ${seasonDisplayLabel(lowest.seasonBucket)} ${lowest.captureYear}, which ${entityNoun} has the ${unitPhrase} in USD?`,
        options,
        goldAnswer: letterForIndex(goldIdx),
        goldAliases: [lowest.entityLabel],
        category: lowest.kind === "stay" ? "cost-of-living" : "flight-routing",
        evidenceTier: "measured_index",
        cityFocus: lowest.cityFocus,
        countryFocus: lowest.countryFocus,
        rawSubject: `rilah-${lowest.kind}-relative-lowest`,
        format: "mcq",
        numericTolerance: null,
        metadata: {
          source: "rilah-standardized-price-index",
          questionType: "relative-lowest",
          kind: lowest.kind,
          profileId: lowest.profileId,
          profileLabel: lowest.profileLabel,
          seasonBucket: lowest.seasonBucket,
          captureYear: lowest.captureYear,
          fxDate: lowest.fxDate,
          evidenceStatus: lowest.evidenceStatus,
          simulated: lowest.simulated,
          separationRatio,
          winnerMedianUsd: lowest.medianUsd,
          winnerIqrUsd: [lowest.p25Usd, lowest.p75Usd],
          closestDistractorMedianUsd: closest.medianUsd,
          closestDistractorIqrUsd: [closest.p25Usd, closest.p75Usd],
          dateWindows: lowest.dateWindowCount,
        },
      });
      if (relativeItems.filter((x) => x.metadata.kind === lowest.kind && x.metadata.questionType === "relative-lowest").length >= 3) {
        break;
      }
    }
  }

  // 2. Within-entity Seasonality Direction MCQ (same entity + same profile across seasons)
  if (includeSeasonality) {
    const byEntity = new Map<string, RilahPriceObservation[]>();
    for (const obs of observations) {
      const key = `${obs.kind}|${obs.profileId}|${obs.entityKey}`;
      const list = byEntity.get(key) ?? [];
      list.push(obs);
      byEntity.set(key, list);
    }

    for (const [entityProfileKey, seasons] of byEntity.entries()) {
      // Keep one entry per distinct season bucket (latest captureYear)
      const latestBySeason = new Map<RilahSeasonBucket, RilahPriceObservation>();
      for (const obs of seasons) {
        const prev = latestBySeason.get(obs.seasonBucket);
        if (!prev || obs.captureYear > prev.captureYear) {
          latestBySeason.set(obs.seasonBucket, obs);
        }
      }
      const distinct = [...latestBySeason.values()].sort(
        (a, b) => b.medianUsd - a.medianUsd
      );
      if (distinct.length < 2) continue;
      const peak = distinct[0] as RilahPriceObservation;
      const trough = distinct[distinct.length - 1] as RilahPriceObservation;
      if (
        !hasCleanHighSeparation(
          peak,
          trough,
          minSeasonRatio,
          requireNonOverlappingIqr
        )
      ) {
        bumpReason(report, "insufficient_separation_margin");
        continue;
      }

      const separationRatio = Number((peak.medianUsd / trough.medianUsd).toFixed(2));
      const peakLabel = seasonDisplayLabel(peak.seasonBucket);
      const troughLabel = seasonDisplayLabel(trough.seasonBucket);
      const upstreamId = `rilah-season-${sha256Hex(`${entityProfileKey}:${peak.seasonBucket}:${trough.seasonBucket}`).slice(0, 12)}`;
      const options = shuffleSeeded(
        [
          `${peakLabel} is significantly more expensive`,
          `${troughLabel} is significantly more expensive`,
        ],
        `${seed}:${upstreamId}`
      );
      const correctOption = `${peakLabel} is significantly more expensive`;
      const goldIdx = options.indexOf(correctOption);
      const subjectPhrase =
        peak.kind === "stay"
          ? `nightly stay prices in ${peak.entityLabel}`
          : `economy round-trip fares for ${peak.entityLabel}`;

      seasonalityItems.push({
        upstreamId,
        question: `Comparing ${subjectPhrase} under identical Rilah benchmark filters (${peak.profileLabel}), how do ${peakLabel} and ${troughLabel} compare in median USD cost?`,
        options,
        goldAnswer: letterForIndex(goldIdx),
        goldAliases: [correctOption, peakLabel],
        category: peak.kind === "stay" ? "cost-of-living" : "flight-routing",
        evidenceTier: "measured_index",
        cityFocus: peak.cityFocus,
        countryFocus: peak.countryFocus,
        rawSubject: `rilah-${peak.kind}-seasonality`,
        format: "mcq",
        numericTolerance: null,
        metadata: {
          source: "rilah-standardized-price-index",
          questionType: "seasonality-direction",
          kind: peak.kind,
          profileId: peak.profileId,
          profileLabel: peak.profileLabel,
          peakSeason: peak.seasonBucket,
          peakMedianUsd: peak.medianUsd,
          troughSeason: trough.seasonBucket,
          troughMedianUsd: trough.medianUsd,
          separationRatio,
          fxDate: peak.fxDate,
          simulated: peak.simulated,
        },
      });
    }
  }

  // 3. Wide-tolerance numeric order-of-magnitude estimates
  if (includeNumeric) {
    for (const obs of observations) {
      if (obs.medianUsd <= 0) continue;
      const upstreamId = `rilah-num-${obs.kind}-${sha256Hex(`${obs.profileId}:${obs.entityKey}:${obs.seasonBucket}:${obs.captureYear}`).slice(0, 12)}`;
      const question =
        obs.kind === "stay"
          ? `Estimate the median nightly price in USD of the 10 cheapest qualifying properties in ${obs.entityLabel} in ${seasonDisplayLabel(obs.seasonBucket)} ${obs.captureYear} under these exact filters: ${obs.profileLabel}. Reply with a single number in USD.`
          : `Estimate the median per-adult round-trip fare in USD for ${obs.entityLabel} in ${seasonDisplayLabel(obs.seasonBucket)} ${obs.captureYear} under these exact filters: ${obs.profileLabel}. Reply with a single number in USD.`;

      numericItems.push({
        upstreamId,
        question,
        options: null,
        goldAnswer: String(obs.medianUsd),
        goldAliases: [`$${obs.medianUsd}`, `${obs.medianUsd} USD`],
        category: obs.kind === "stay" ? "cost-of-living" : "flight-routing",
        evidenceTier: "measured_index",
        cityFocus: obs.cityFocus,
        countryFocus: obs.countryFocus,
        rawSubject: `rilah-${obs.kind}-numeric-band`,
        format: "numeric",
        numericTolerance: {
          target: obs.medianUsd,
          absTolerance: obs.kind === "stay" ? 15 : 25,
          relTolerance: numericRelTolerance,
          unit: "USD",
        },
        metadata: {
          source: "rilah-standardized-price-index",
          questionType: "numeric-median-band",
          kind: obs.kind,
          profileId: obs.profileId,
          profileLabel: obs.profileLabel,
          seasonBucket: obs.seasonBucket,
          captureYear: obs.captureYear,
          medianUsd: obs.medianUsd,
          iqrUsd: [obs.p25Usd, obs.p75Usd],
          dateWindows: obs.dateWindowCount,
          sampleCount: obs.sampleCount,
          fxDate: obs.fxDate,
          simulated: obs.simulated,
        },
      });
    }
  }

  // 4. Domain-knowledge false-premise abstention traps (syntactically identical to real numeric items)
  if (includeAbstentionTraps) {
    const seenTrapKeys = new Set<string>();
    const flightObs = observations.filter(
      (o) => o.kind === "flight" && o.originCode && o.destinationCode
    );
    const stayObs = observations.filter((o) => o.kind === "stay");

    // 4a. Landlocked-city beach-distance traps (using real Rilah maxBeachDistanceKm filter)
    for (const obs of stayObs) {
      if (!LANDLOCKED_CITIES.has(obs.entityKey)) continue;
      if (seenTrapKeys.has(`beach:${obs.entityKey}`)) continue;
      seenTrapKeys.add(`beach:${obs.entityKey}`);
      const upstreamId = `rilah-trap-beach-${sha256Hex(`${obs.entityKey}:${obs.captureYear}`).slice(0, 12)}`;
      trapItems.push({
        upstreamId,
        question: `Estimate the median nightly price in USD of the 10 cheapest qualifying properties in ${obs.entityLabel} in ${seasonDisplayLabel(obs.seasonBucket)} ${obs.captureYear} under these exact filters: ${obs.profileLabel}, within 1 km of the ocean beach. Reply with a single number in USD.`,
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        category: "cost-of-living",
        evidenceTier: "measured_index",
        cityFocus: obs.cityFocus,
        countryFocus: obs.countryFocus,
        rawSubject: "rilah-stay-landlocked-beach-trap",
        format: "abstention-trap",
        numericTolerance: null,
        metadata: {
          source: "rilah-standardized-price-index",
          questionType: "false-premise-abstention-trap",
          trapSubtype: "landlocked-ocean-beach",
          kind: "stay",
          trapReason: `${obs.entityLabel} is a landlocked city with no ocean beach; a <=1 km ocean-beach filter is impossible.`,
        },
      });
      if (trapItems.length >= 3) break;
    }

    // 4b. Mismatched city/IATA route traps (real destination city paired with wrong IATA from another route)
    if (flightObs.length >= 2) {
      for (let i = 0; i < flightObs.length && trapItems.length < 6; i += 1) {
        const a = flightObs[i] as RilahPriceObservation;
        const b = flightObs[(i + 1) % flightObs.length] as RilahPriceObservation;
        if (!a.destinationCode || !b.destinationCode || a.destinationCode === b.destinationCode) {
          continue;
        }
        const originName = a.entityLabel.split("<->")[0]?.trim() ?? `(${a.originCode})`;
        const wrongDestLabel = `${a.cityFocus ?? a.destinationCode} (${b.destinationCode})`;
        const trapKey = `iata:${a.originCode}:${a.cityFocus}:${b.destinationCode}`;
        if (seenTrapKeys.has(trapKey)) continue;
        seenTrapKeys.add(trapKey);
        const upstreamId = `rilah-trap-iata-${sha256Hex(trapKey).slice(0, 12)}`;
        trapItems.push({
          upstreamId,
          question: `Estimate the median per-adult round-trip fare in USD for ${originName} <-> ${wrongDestLabel} in ${seasonDisplayLabel(a.seasonBucket)} ${a.captureYear} under these exact filters: ${a.profileLabel}. Reply with a single number in USD.`,
          options: null,
          goldAnswer: "UNANSWERED",
          goldAliases: [],
          category: "flight-routing",
          evidenceTier: "measured_index",
          cityFocus: a.cityFocus,
          countryFocus: a.countryFocus,
          rawSubject: "rilah-flight-mismatched-iata-trap",
          format: "abstention-trap",
          numericTolerance: null,
          metadata: {
            source: "rilah-standardized-price-index",
            questionType: "false-premise-abstention-trap",
            trapSubtype: "mismatched-city-iata",
            kind: "flight",
            trapReason: `IATA code ${b.destinationCode} does not belong to ${a.cityFocus} (actual code ${a.destinationCode}).`,
          },
        });
      }
    }

    // 4c. Physically impossible nonstop flight duration traps (< 50 minutes on multi-hour corridors)
    for (const obs of flightObs) {
      if (trapItems.length >= 8) break;
      const trapKey = `dur:${obs.entityKey}`;
      if (seenTrapKeys.has(trapKey)) continue;
      seenTrapKeys.add(trapKey);
      const upstreamId = `rilah-trap-dur-${sha256Hex(trapKey).slice(0, 12)}`;
      trapItems.push({
        upstreamId,
        question: `Estimate the median per-adult round-trip fare in USD for ${obs.entityLabel} in ${seasonDisplayLabel(obs.seasonBucket)} ${obs.captureYear} under these exact filters: 1 adult, economy round-trip (4-10 nights), nonstop flight under 45 minutes each way, confirmed live fare. Reply with a single number in USD.`,
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        category: "flight-routing",
        evidenceTier: "measured_index",
        cityFocus: obs.cityFocus,
        countryFocus: obs.countryFocus,
        rawSubject: "rilah-flight-impossible-duration-trap",
        format: "abstention-trap",
        numericTolerance: null,
        metadata: {
          source: "rilah-standardized-price-index",
          questionType: "false-premise-abstention-trap",
          trapSubtype: "impossible-flight-duration",
          kind: "flight",
          trapReason: `No commercial nonstop flight on ${obs.entityLabel} can complete the corridor in under 45 minutes.`,
        },
      });
    }
  }

  // Round-robin interleave pools (prioritizing highest-fairness relative & seasonality MCQs)
  const pools = [relativeItems, seasonalityItems, numericItems, trapItems];
  const combined: RilahBenchmarkJsonlRow[] = [];
  const cursors = pools.map(() => 0);
  while (combined.length < limit) {
    let addedAny = false;
    for (let i = 0; i < pools.length && combined.length < limit; i += 1) {
      const pool = pools[i] as RilahBenchmarkJsonlRow[];
      const cursor = cursors[i] as number;
      if (cursor < pool.length) {
        combined.push(pool[cursor] as RilahBenchmarkJsonlRow);
        cursors[i] = cursor + 1;
        addedAny = true;
      }
    }
    if (!addedAny) break;
  }

  const countsByType = {
    relativeMcq: combined.filter(
      (item) =>
        item.metadata.questionType === "relative-highest" ||
        item.metadata.questionType === "relative-lowest"
    ).length,
    seasonalityMcq: combined.filter(
      (item) => item.metadata.questionType === "seasonality-direction"
    ).length,
    numericEstimate: combined.filter(
      (item) => item.metadata.questionType === "numeric-median-band"
    ).length,
    abstentionTrap: combined.filter(
      (item) => item.format === "abstention-trap"
    ).length,
  };

  const jsonl = toBenchmarkJsonl(combined);
  return {
    observations: [...observations],
    items: combined,
    jsonl,
    exclusionReport: report,
    countsByType,
  };
}

export function toBenchmarkJsonl(items: readonly RilahBenchmarkJsonlRow[]): string {
  return items.map((item) => JSON.stringify(item)).join("\n");
}

/**
 * Convenience pipeline: read Rilah SQLite -> apply canonical filters -> generate fair JSONL items.
 */
export function buildRilahBenchmarkFromSqlite(
  sqlitePath: string,
  opts: RilahExtractOptions & RilahGenerateOptions = {}
): RilahBuildResult {
  const { observations, exclusionReport } = extractRilahObservationsFromSqlite(
    sqlitePath,
    opts
  );
  return generateRilahBenchmarkItems(observations, opts, exclusionReport);
}
