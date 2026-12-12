import { createHash } from "node:crypto";
import { BENCHMARK_MAP } from "../domain/benchmarks";
import { EVALUATION_CATEGORIES, mapSubjectToCategory } from "../domain/categories";
import type { BenchmarkRepository } from "../db/repository";
import type {
  BenchmarkItem,
  BenchmarkSlug,
  DatasetVersionRecord,
  EvaluationCategory,
  EvidenceTier,
  QuestionFormat,
} from "../domain/types";

/**
 * Live open-data benchmark generators + JSONL importer.
 *
 * Scientific-rigor contract: every generated item is derived from a real
 * authoritative HTTP response (OpenFlights, Wikidata SPARQL, OpenStreetMap
 * Overpass, Open-Meteo ERA5, World Bank, REST Countries). No facts or scores
 * are fabricated. Gold answers are computed from the fetched payloads,
 * option order is shuffled with a deterministic seeded RNG, and each dataset
 * version is content-addressed with a SHA-256 over its canonical items.
 */

const USER_AGENT =
  "ai-knowledge-benchmark/0.1 (live open-data sync; contact: local operator)";

const CATEGORY_IDS = new Set<string>(
  EVALUATION_CATEGORIES.map((c) => c.id)
);
const TIER_IDS = new Set<string>([
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
]);
const FORMAT_IDS = new Set<string>([
  "mcq",
  "short-answer",
  "numeric",
  "abstention-trap",
]);

const DEFAULT_CATEGORY: Record<BenchmarkSlug, EvaluationCategory> = {
  "flight-routing": "flight-routing",
  "urban-transit-layout": "public-transportation",
  "weather-landscape": "weather-climate",
  "cost-economy": "cost-of-living",
  "culture-food": "local-culture-food",
  "politics-hallucination": "local-politics",
};

// ---------------------------------------------------------------------------
// Deterministic helpers
// ---------------------------------------------------------------------------

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`)
    .join(",")}}`;
}

function seedFromString(text: string): number {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return hash >>> 0;
}

function rngFromSeed(seedText: string): () => number {
  let state = seedFromString(seedText) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffledWith<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

function shuffleSeeded<T>(items: readonly T[], seedText: string): T[] {
  return shuffledWith(items, rngFromSeed(seedText));
}

function letterForIndex(index: number): string {
  return String.fromCharCode(65 + index);
}

function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function makeItemId(benchmarkSlug: BenchmarkSlug, upstreamId: string): string {
  return `${benchmarkSlug}-${sha256Hex(`${benchmarkSlug}:${upstreamId}`).slice(0, 16)}`;
}

function uniqueOptionTexts(texts: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const text of texts) {
    const key = text.trim().toLowerCase();
    if (key.length === 0 || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/** Build a 4-option MCQ. Returns shuffled options and the gold letter. */
function buildMcq(
  correctText: string,
  distractorTexts: string[],
  seedText: string
): { options: string[]; goldAnswer: string } {
  const distractors = uniqueOptionTexts(
    distractorTexts.filter(
      (t) => t.trim().toLowerCase() !== correctText.trim().toLowerCase()
    )
  ).slice(0, 3);
  if (distractors.length < 3) {
    throw new Error(
      `Cannot build 4-option MCQ for "${correctText}": only ${distractors.length} distinct distractors available`
    );
  }
  const options = shuffleSeeded([correctText, ...distractors], seedText);
  const goldIndex = options.indexOf(correctText);
  return { options, goldAnswer: letterForIndex(goldIndex) };
}

type ItemCore = Omit<BenchmarkItem, "id" | "datasetVersionId">;

function mcqCoreItem(params: {
  benchmarkSlug: BenchmarkSlug;
  upstreamId: string;
  question: string;
  correctText: string;
  distractorTexts: string[];
  category: EvaluationCategory;
  evidenceTier: EvidenceTier;
  rawSubject: string;
  cityFocus?: string | null;
  countryFocus?: string | null;
  metadata?: Record<string, unknown>;
}): ItemCore {
  const { options, goldAnswer } = buildMcq(
    params.correctText,
    params.distractorTexts,
    `${params.benchmarkSlug}:${params.upstreamId}`
  );
  return {
    benchmarkSlug: params.benchmarkSlug,
    upstreamId: params.upstreamId,
    question: params.question,
    options,
    goldAnswer,
    goldAliases: [params.correctText],
    category: params.category,
    evidenceTier: params.evidenceTier,
    cityFocus: params.cityFocus ?? null,
    countryFocus: params.countryFocus ?? null,
    rawSubject: params.rawSubject,
    format: "mcq",
    numericTolerance: null,
    metadata: params.metadata ?? {},
  };
}

function finalizeItems(
  repo: BenchmarkRepository,
  benchmarkSlug: BenchmarkSlug,
  cores: ItemCore[],
  opts: {
    source: string;
    license: string;
    split?: string;
    version?: string;
    notes?: string;
  }
): DatasetVersionRecord {
  if (cores.length === 0) {
    throw new Error(
      `Live sync for ${benchmarkSlug} produced no items; refusing to store an empty dataset version`
    );
  }
  const sortedCores = [...cores].sort((a, b) =>
    a.upstreamId.localeCompare(b.upstreamId)
  );
  const canonical = stableStringify(
    sortedCores.map((c) => ({
      upstreamId: c.upstreamId,
      question: c.question,
      options: c.options,
      goldAnswer: c.goldAnswer,
      goldAliases: c.goldAliases,
      category: c.category,
      evidenceTier: c.evidenceTier,
      cityFocus: c.cityFocus,
      countryFocus: c.countryFocus,
      rawSubject: c.rawSubject,
      format: c.format,
      numericTolerance: c.numericTolerance ?? null,
      metadata: c.metadata,
    }))
  );
  const sha256 = sha256Hex(canonical);
  const split = opts.split ?? "live";
  let version = opts.version ?? `v-${sha256.slice(0, 12)}`;

  const findVersion = (v: string): DatasetVersionRecord | undefined =>
    repo
      .listDatasetVersions(benchmarkSlug)
      .find((d) => d.version === v && d.split === split);

  const existing = findVersion(version);
  if (existing && existing.sha256 === sha256) return existing;
  if (existing) {
    const suffixed = `${version}-${sha256.slice(0, 8)}`;
    const colliding = findVersion(suffixed);
    if (colliding && colliding.sha256 === sha256) return colliding;
    if (colliding) repo.deleteDatasetVersion(colliding.id);
    version = suffixed;
  }

  const record = repo.createDatasetVersion({
    benchmarkSlug,
    version,
    source: opts.source,
    split,
    itemCount: cores.length,
    sha256,
    license: opts.license,
    ...(opts.notes !== undefined ? { notes: opts.notes } : {}),
  });

  const items: BenchmarkItem[] = cores.map((core) => ({
    ...core,
    id: makeItemId(benchmarkSlug, core.upstreamId),
    datasetVersionId: record.id,
  }));
  repo.insertBenchmarkItems(items);
  return record;
}

function interleavePools(pools: ItemCore[][]): ItemCore[] {
  const out: ItemCore[] = [];
  let round = 0;
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const pool of pools) {
      const item = pool[round];
      if (item) {
        out.push(item);
        progressed = true;
      }
    }
    round += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// JSONL import
// ---------------------------------------------------------------------------

function jsonlStringField(
  row: Record<string, unknown>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return undefined;
}

function parseNumericTolerance(
  raw: unknown,
  lineNo: number
): BenchmarkItem["numericTolerance"] {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      throw new Error(`JSONL line ${lineNo}: numericTolerance must be finite`);
    }
    return { target: raw };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(
      `JSONL line ${lineNo}: numericTolerance must be an object or number`
    );
  }
  const obj = raw as Record<string, unknown>;
  const targetRaw = obj["target"] ?? obj["value"];
  if (typeof targetRaw !== "number" || !Number.isFinite(targetRaw)) {
    throw new Error(
      `JSONL line ${lineNo}: numericTolerance.target must be a finite number`
    );
  }
  const tolerance: NonNullable<BenchmarkItem["numericTolerance"]> = {
    target: targetRaw,
  };
  const absRaw = obj["absTolerance"] ?? obj["abs_tolerance"];
  const relRaw = obj["relTolerance"] ?? obj["rel_tolerance"];
  const unitRaw = obj["unit"];
  if (absRaw !== undefined) {
    if (typeof absRaw !== "number" || !Number.isFinite(absRaw) || absRaw < 0) {
      throw new Error(
        `JSONL line ${lineNo}: numericTolerance.absTolerance must be a non-negative finite number`
      );
    }
    tolerance.absTolerance = absRaw;
  }
  if (relRaw !== undefined) {
    if (typeof relRaw !== "number" || !Number.isFinite(relRaw) || relRaw < 0) {
      throw new Error(
        `JSONL line ${lineNo}: numericTolerance.relTolerance must be a non-negative finite number`
      );
    }
    tolerance.relTolerance = relRaw;
  }
  if (typeof unitRaw === "string" && unitRaw.length > 0) {
    tolerance.unit = unitRaw;
  }
  return tolerance;
}

export function importBenchmarkFromJsonl(
  repo: BenchmarkRepository,
  benchmarkSlug: BenchmarkSlug,
  jsonlContent: string,
  opts?: { version?: string; source?: string; split?: string }
): DatasetVersionRecord {
  const definition = BENCHMARK_MAP[benchmarkSlug];
  const lines = jsonlContent.split(/\r?\n/);
  const cores: ItemCore[] = [];
  const seenUpstream = new Set<string>();
  let dataIndex = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = (lines[i] as string).trim();
    if (rawLine.length === 0) continue;
    const lineNo = i + 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine) as unknown;
    } catch (error) {
      throw new Error(
        `JSONL line ${lineNo}: invalid JSON (${error instanceof Error ? error.message : String(error)})`
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`JSONL line ${lineNo}: expected a JSON object per line`);
    }
    const row = parsed as Record<string, unknown>;
    dataIndex += 1;

    const question = jsonlStringField(row, "question", "prompt", "text");
    if (!question) {
      throw new Error(`JSONL line ${lineNo}: missing required "question" field`);
    }

    let goldAnswerRaw =
      jsonlStringField(
        row,
        "goldAnswer",
        "gold_answer",
        "answer",
        "correctAnswer",
        "correct"
      ) ?? undefined;
    if (goldAnswerRaw === undefined) {
      const numericGold = row["goldAnswer"] ?? row["answer"];
      if (typeof numericGold === "number" && Number.isFinite(numericGold)) {
        goldAnswerRaw = String(numericGold);
      }
    }
    if (goldAnswerRaw === undefined) {
      throw new Error(`JSONL line ${lineNo}: missing required gold answer field`);
    }
    let goldAnswer = goldAnswerRaw.trim();

    let options: string[] | null = null;
    const optionsRaw = row["options"] ?? row["choices"];
    if (optionsRaw !== undefined && optionsRaw !== null) {
      if (!Array.isArray(optionsRaw)) {
        throw new Error(`JSONL line ${lineNo}: "options" must be an array`);
      }
      options = optionsRaw.map((entry) => {
        if (typeof entry === "string") return entry;
        if (typeof entry === "number") return String(entry);
        throw new Error(
          `JSONL line ${lineNo}: every option must be a string or number`
        );
      });
      options = uniqueOptionTexts(options);
    }

    const numericTolerance = parseNumericTolerance(
      row["numericTolerance"] ?? row["numeric_tolerance"],
      lineNo
    );

    const rawFormat = jsonlStringField(row, "format", "questionFormat");
    let format: QuestionFormat;
    if (rawFormat !== undefined) {
      if (!FORMAT_IDS.has(rawFormat.trim().toLowerCase())) {
        throw new Error(
          `JSONL line ${lineNo}: unsupported format "${rawFormat}" (expected mcq, short-answer, numeric, or abstention-trap)`
        );
      }
      format = rawFormat.trim().toLowerCase() as QuestionFormat;
    } else if (numericTolerance) {
      format = "numeric";
    } else if (options && options.length >= 2) {
      format = "mcq";
    } else {
      format = "short-answer";
    }

    let goldAliases: string[] = [];
    const aliasesRaw = row["goldAliases"] ?? row["gold_aliases"] ?? row["aliases"];
    if (typeof aliasesRaw === "string") {
      goldAliases = [aliasesRaw];
    } else if (Array.isArray(aliasesRaw)) {
      goldAliases = aliasesRaw.filter(
        (a): a is string => typeof a === "string"
      );
    }

    if (format === "mcq") {
      if (!options || options.length < 2) {
        throw new Error(
          `JSONL line ${lineNo}: mcq items require at least 2 options`
        );
      }
      const goldLower = goldAnswer.toLowerCase();
      const matchIndex = options.findIndex(
        (o) => o.trim().toLowerCase() === goldLower
      );
      if (matchIndex >= 0) {
        const correctText = options[matchIndex] as string;
        if (!goldAliases.includes(correctText)) goldAliases.push(correctText);
        goldAnswer = letterForIndex(matchIndex);
      } else if (/^[a-zA-Z]$/.test(goldAnswer)) {
        const letterIndex = goldAnswer.toUpperCase().charCodeAt(0) - 65;
        if (letterIndex >= options.length) {
          throw new Error(
            `JSONL line ${lineNo}: gold letter "${goldAnswer}" is out of range for ${options.length} options`
          );
        }
        goldAnswer = goldAnswer.toUpperCase();
      } else {
        throw new Error(
          `JSONL line ${lineNo}: mcq gold answer "${goldAnswer}" does not match any option text or option letter`
        );
      }
    } else {
      options = null;
    }

    const rawSubject =
      jsonlStringField(
        row,
        "rawSubject",
        "raw_subject",
        "subject",
        "topic"
      ) ?? "";
    const rawCategory = jsonlStringField(row, "category");
    let category: EvaluationCategory;
    if (rawCategory && CATEGORY_IDS.has(rawCategory.trim())) {
      category = rawCategory.trim() as EvaluationCategory;
    } else {
      category = mapSubjectToCategory(
        rawCategory ?? rawSubject,
        DEFAULT_CATEGORY[benchmarkSlug]
      );
    }

    const rawTier = jsonlStringField(row, "evidenceTier", "evidence_tier");
    let evidenceTier: EvidenceTier;
    if (rawTier !== undefined) {
      const tierKey = rawTier.trim();
      if (!TIER_IDS.has(tierKey)) {
        throw new Error(
          `JSONL line ${lineNo}: unsupported evidenceTier "${rawTier}" (expected authoritative_fact, measured_index, or curated_rubric)`
        );
      }
      evidenceTier = tierKey as EvidenceTier;
    } else {
      evidenceTier = definition.evidenceTier;
    }

    const upstreamId =
      jsonlStringField(row, "upstreamId", "upstream_id", "id") ??
      `jsonl-${dataIndex}`;
    if (seenUpstream.has(upstreamId)) {
      throw new Error(
        `JSONL line ${lineNo}: duplicate upstream id "${upstreamId}"`
      );
    }
    seenUpstream.add(upstreamId);

    const metadataRaw = row["metadata"];
    const metadata: Record<string, unknown> =
      metadataRaw && typeof metadataRaw === "object" && !Array.isArray(metadataRaw)
        ? { ...(metadataRaw as Record<string, unknown>) }
        : {};

    cores.push({
      benchmarkSlug,
      upstreamId,
      question,
      options,
      goldAnswer,
      goldAliases,
      category,
      evidenceTier,
      cityFocus: jsonlStringField(row, "cityFocus", "city_focus") ?? null,
      countryFocus:
        jsonlStringField(row, "countryFocus", "country_focus") ?? null,
      rawSubject: rawSubject.length > 0 ? rawSubject : category,
      format,
      numericTolerance,
      metadata,
    });
  }

  if (cores.length === 0) {
    throw new Error("JSONL import contained no benchmark items");
  }

  return finalizeItems(repo, benchmarkSlug, cores, {
    source: opts?.source ?? `JSONL import (${benchmarkSlug})`,
    license: definition.license,
    ...(opts?.split !== undefined ? { split: opts.split } : {}),
    ...(opts?.version !== undefined ? { version: opts.version } : {}),
    notes: `Imported ${cores.length} items from JSONL`,
  });
}

// ---------------------------------------------------------------------------
// Live fetch helpers (global fetch, so unit tests can mock it)
// ---------------------------------------------------------------------------

async function fetchText(url: string, init?: RequestInit): Promise<string> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`Live sync fetch failed for ${url}: HTTP ${response.status}`);
  }
  return response.text();
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const text = await fetchText(url, init);
  const parsed: unknown = JSON.parse(text) as unknown;
  return parsed;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

// ---------------------------------------------------------------------------
// OpenFlights parsing (shared by flight-routing and politics-hallucination)
// ---------------------------------------------------------------------------

const OPENFLIGHTS_BASE =
  "https://raw.githubusercontent.com/jpatokal/openflights/master/data";

interface OfAirport {
  iata: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
}

interface OpenFlightsData {
  airports: OfAirport[];
  byIata: Map<string, OfAirport>;
  neighbors: Map<string, Set<string>>;
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

function parseOpenFlights(
  airportsText: string,
  routesText: string
): OpenFlightsData {
  const byIata = new Map<string, OfAirport>();
  for (const rawLine of airportsText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const fields = parseCsvLine(line);
    const iata = (fields[4] ?? "").trim();
    const name = (fields[1] ?? "").trim();
    const city = (fields[2] ?? "").trim();
    const country = (fields[3] ?? "").trim();
    const lat = Number(fields[6]);
    const lon = Number(fields[7]);
    if (!/^[A-Z]{3}$/.test(iata)) continue;
    if (!name || !city || !country) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
    if (!byIata.has(iata)) byIata.set(iata, { iata, name, city, country, lat, lon });
  }
  const airports = [...byIata.values()].sort((a, b) =>
    a.iata.localeCompare(b.iata)
  );

  const neighbors = new Map<string, Set<string>>();
  const addNeighbor = (src: string, dst: string): void => {
    let set = neighbors.get(src);
    if (!set) {
      set = new Set<string>();
      neighbors.set(src, set);
    }
    set.add(dst);
  };
  for (const rawLine of routesText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const fields = parseCsvLine(line);
    const src = (fields[2] ?? "").trim();
    const dst = (fields[4] ?? "").trim();
    const stops = (fields[7] ?? "").trim();
    if (stops !== "0") continue;
    if (!/^[A-Z]{3}$/.test(src) || !/^[A-Z]{3}$/.test(dst)) continue;
    if (src === dst) continue;
    addNeighbor(src, dst);
    addNeighbor(dst, src);
  }
  return { airports, byIata, neighbors };
}

async function fetchOpenFlights(): Promise<OpenFlightsData> {
  const [airportsText, routesText] = await Promise.all([
    fetchText(`${OPENFLIGHTS_BASE}/airports.dat`),
    fetchText(`${OPENFLIGHTS_BASE}/routes.dat`),
  ]);
  const data = parseOpenFlights(airportsText, routesText);
  if (data.airports.length === 0) {
    throw new Error("OpenFlights airports.dat contained no valid IATA airports");
  }
  return data;
}

function airportLabel(ap: OfAirport): string {
  return `${ap.name} — ${ap.city}, ${ap.country}`;
}

function generateFlightItems(data: OpenFlightsData, limit: number): ItemCore[] {
  const slug: BenchmarkSlug = "flight-routing";
  const seedText = sha256Hex(
    data.airports.map((a) => a.iata).join(",") +
      `|${[...data.neighbors.entries()].map(([k, v]) => `${k}:${v.size}`).join(",")}`
  );
  const rng = rngFromSeed(`flight-routing:${seedText.slice(0, 16)}`);
  const degreeOf = (iata: string): number =>
    data.neighbors.get(iata)?.size ?? 0;

  const byCountry = new Map<string, OfAirport[]>();
  for (const ap of data.airports) {
    const list = byCountry.get(ap.country) ?? [];
    list.push(ap);
    byCountry.set(ap.country, list);
  }
  const cityGroups = new Map<string, OfAirport[]>();
  for (const ap of data.airports) {
    const key = `${ap.city}|${ap.country}`;
    const list = cityGroups.get(key) ?? [];
    list.push(ap);
    cityGroups.set(key, list);
  }
  const multiCityGroups = [...cityGroups.values()]
    .filter((g) => g.length >= 2)
    .sort((a, b) => {
      const ka = `${(a[0] as OfAirport).city}|${(a[0] as OfAirport).country}`;
      const kb = `${(b[0] as OfAirport).city}|${(b[0] as OfAirport).country}`;
      return ka.localeCompare(kb);
    });

  const hubCandidates = data.airports
    .filter((a) => degreeOf(a.iata) >= 2)
    .sort((a, b) => a.iata.localeCompare(b.iata));
  const distancePool = [...data.airports]
    .filter((a) => degreeOf(a.iata) >= 1)
    .sort((a, b) => degreeOf(b.iata) - degreeOf(a.iata) || a.iata.localeCompare(b.iata))
    .slice(0, 30);

  const pickAirport = (
    exclude: Set<string>,
    sameCountryAs?: string
  ): OfAirport | undefined => {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      let pool = data.airports;
      if (sameCountryAs) {
        const localized = (byCountry.get(sameCountryAs) ?? []).filter(
          (a) => !exclude.has(a.iata)
        );
        if (localized.length > 0) pool = localized;
      }
      const candidates = pool.filter((a) => !exclude.has(a.iata));
      if (candidates.length === 0) return undefined;
      const picked = candidates[Math.floor(rng() * candidates.length)];
      if (picked) return picked;
    }
    return undefined;
  };

  const pickDistractorAirports = (
    correct: OfAirport,
    count: number
  ): OfAirport[] => {
    const sameCountry = shuffledWith(
      (byCountry.get(correct.country) ?? []).filter((a) => a.iata !== correct.iata),
      rng
    );
    const chosen = sameCountry.slice(0, count);
    if (chosen.length < count) {
      const rest = shuffledWith(
        data.airports.filter(
          (a) => a.iata !== correct.iata && !chosen.some((c) => c.iata === a.iata)
        ),
        rng
      );
      chosen.push(...rest.slice(0, count - chosen.length));
    }
    return chosen;
  };

  const items: ItemCore[] = [];
  const seenQuestions = new Set<string>();
  const counters: Record<string, number> = {};
  const nextUpstream = (kind: string): string => {
    counters[kind] = (counters[kind] ?? 0) + 1;
    return `OF-${kind}-${counters[kind]}`;
  };
  const pushItem = (item: ItemCore): boolean => {
    const dedupeKey = `${item.question}|${(item.options ?? []).join("|")}|${item.goldAnswer}`;
    if (seenQuestions.has(dedupeKey)) return false;
    seenQuestions.add(dedupeKey);
    items.push(item);
    return true;
  };

  const kinds = [
    "iata-to-name",
    "name-to-iata",
    "multi-airport",
    "distance",
    "hub",
  ] as const;
  let attempt = 0;
  const maxAttempts = limit * 80 + 200;
  while (items.length < limit && attempt < maxAttempts) {
    const kind = kinds[attempt % kinds.length] as string;
    attempt += 1;

    if (kind === "iata-to-name") {
      const ap = pickAirport(new Set<string>());
      if (!ap) continue;
      const distractors = pickDistractorAirports(ap, 3);
      if (distractors.length < 3) continue;
      pushItem(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: nextUpstream(kind),
          question: `Which airport does the IATA code "${ap.iata}" denote?`,
          correctText: airportLabel(ap),
          distractorTexts: distractors.map(airportLabel),
          category: "flight-routing",
          evidenceTier: "authoritative_fact",
          rawSubject: "airport IATA code city mapping",
          cityFocus: ap.city,
          countryFocus: ap.country,
          metadata: { kind, iata: ap.iata, city: ap.city, country: ap.country },
        })
      );
    } else if (kind === "name-to-iata") {
      const ap = pickAirport(new Set<string>());
      if (!ap) continue;
      const distractors = pickDistractorAirports(ap, 3);
      if (distractors.length < 3) continue;
      pushItem(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: nextUpstream(kind),
          question: `What is the IATA code for ${ap.name} in ${ap.city}, ${ap.country}?`,
          correctText: ap.iata,
          distractorTexts: distractors.map((d) => d.iata),
          category: "flight-routing",
          evidenceTier: "authoritative_fact",
          rawSubject: "airport IATA code city mapping",
          cityFocus: ap.city,
          countryFocus: ap.country,
          metadata: { kind, iata: ap.iata, city: ap.city, country: ap.country },
        })
      );
    } else if (kind === "multi-airport") {
      if (multiCityGroups.length < 4) continue;
      const groupPool = shuffledWith(multiCityGroups, rng);
      const correctGroup = groupPool[0] as OfAirport[];
      const otherGroups = groupPool.slice(1, 4);
      const groupText = (g: OfAirport[]): string =>
        `${g.map((a) => a.iata).sort().join(", ")} — ${(g[0] as OfAirport).city}`;
      const first = correctGroup[0] as OfAirport;
      pushItem(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: nextUpstream(kind),
          question: `Which IATA codes serve airports in ${first.city}, ${first.country}?`,
          correctText: groupText(correctGroup),
          distractorTexts: otherGroups.map(groupText),
          category: "flight-routing",
          evidenceTier: "authoritative_fact",
          rawSubject: "multi-airport city disambiguation",
          cityFocus: first.city,
          countryFocus: first.country,
          metadata: {
            kind,
            city: first.city,
            country: first.country,
            iataCodes: correctGroup.map((a) => a.iata).sort(),
          },
        })
      );
    } else if (kind === "distance") {
      if (distancePool.length < 8) continue;
      const shuffledPool = shuffledWith(distancePool, rng);
      const pairs: Array<{ a: OfAirport; b: OfAirport; km: number }> = [];
      for (let p = 0; p < 4; p += 1) {
        const a = shuffledPool[p * 2] as OfAirport;
        const b = shuffledPool[p * 2 + 1] as OfAirport;
        pairs.push({ a, b, km: haversineKm(a.lat, a.lon, b.lat, b.lon) });
      }
      const sortedKm = pairs.map((p) => p.km).sort((x, y) => y - x);
      const maxKm = sortedKm[0] as number;
      const secondKm = sortedKm[1] as number;
      const minKm = sortedKm[3] as number;
      if (secondKm <= 0 || minKm <= 0) continue;
      if (maxKm / secondKm < 1.15 || maxKm / minKm < 1.25) continue;
      const farthest = pairs.find((p) => p.km === maxKm) as {
        a: OfAirport;
        b: OfAirport;
        km: number;
      };
      const pairText = (p: { a: OfAirport; b: OfAirport }): string =>
        `${p.a.iata} (${p.a.city}) – ${p.b.iata} (${p.b.city})`;
      pushItem(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: nextUpstream(kind),
          question:
            "Which airport pair is farthest apart by great-circle distance?",
          correctText: pairText(farthest),
          distractorTexts: pairs
            .filter((p) => p.km !== maxKm)
            .map(pairText),
          category: "flight-routing",
          evidenceTier: "authoritative_fact",
          rawSubject: "great-circle distance comparison",
          metadata: {
            kind,
            distancesKm: Object.fromEntries(
              pairs.map((p) => [pairText(p), Math.round(p.km)])
            ),
          },
        })
      );
    } else if (kind === "hub") {
      if (hubCandidates.length < 4) continue;
      const byDegree = [...hubCandidates].sort(
        (a, b) => degreeOf(b.iata) - degreeOf(a.iata) || a.iata.localeCompare(b.iata)
      );
      const anchorPool = byDegree.slice(0, Math.min(10, byDegree.length));
      const anchor = anchorPool[Math.floor(rng() * anchorPool.length)] as OfAirport;
      const anchorDegree = degreeOf(anchor.iata);
      const lower = shuffledWith(
        hubCandidates.filter((a) => degreeOf(a.iata) <= anchorDegree - 3),
        rng
      );
      if (lower.length < 3) continue;
      const distractors = lower.slice(0, 3);
      pushItem(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: nextUpstream(kind),
          question:
            "Which airport has the most distinct nonstop destinations in the OpenFlights route graph?",
          correctText: anchor.iata,
          distractorTexts: distractors.map((d) => d.iata),
          category: "flight-routing",
          evidenceTier: "authoritative_fact",
          rawSubject: "hub connectivity comparison",
          cityFocus: anchor.city,
          countryFocus: anchor.country,
          metadata: {
            kind,
            degrees: Object.fromEntries(
              [anchor, ...distractors].map((a) => [a.iata, degreeOf(a.iata)])
            ),
          },
        })
      );
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// Wikidata SPARQL helper
// ---------------------------------------------------------------------------

type SparqlBinding = Record<string, { value: string } | undefined>;

async function fetchSparql(query: string): Promise<SparqlBinding[]> {
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
  const payload = await fetchJson(url, {
    headers: {
      Accept: "application/sparql-results+json",
      "User-Agent": USER_AGENT,
    },
  });
  const root = asRecord(payload);
  const results = root ? asRecord(root["results"]) : null;
  const bindingsRaw = results ? asArray(results["bindings"]) : [];
  const bindings: SparqlBinding[] = [];
  for (const entry of bindingsRaw) {
    const record = asRecord(entry);
    if (!record) continue;
    const binding: SparqlBinding = {};
    for (const [key, value] of Object.entries(record)) {
      const cell = asRecord(value);
      const cellValue = cell ? stringValue(cell["value"]) : undefined;
      if (cellValue !== undefined) binding[key] = { value: cellValue };
    }
    bindings.push(binding);
  }
  return bindings;
}

function bindingValue(binding: SparqlBinding, key: string): string | undefined {
  return binding[key]?.value;
}

// ---------------------------------------------------------------------------
// urban-transit-layout (Wikidata rapid transit + OSM Overpass metrics)
// ---------------------------------------------------------------------------

interface TransitSystem {
  name: string;
  city: string;
  country: string;
  inceptionYear?: number;
  stations?: number;
}

interface UrbanMetricCity {
  city: string;
  cyclewayCount: number | null;
  parkCount: number | null;
}

const OVERPASS_PANEL: Array<{ city: string; lat: number; lon: number }> = [
  { city: "Amsterdam", lat: 52.3676, lon: 4.9041 },
  { city: "Copenhagen", lat: 55.6761, lon: 12.5683 },
  { city: "Tokyo", lat: 35.6762, lon: 139.6503 },
  { city: "Zurich", lat: 47.3769, lon: 8.5417 },
  { city: "Paris", lat: 48.8566, lon: 2.3522 },
  { city: "Houston", lat: 29.7604, lon: -95.3698 },
  { city: "Phoenix", lat: 33.4484, lon: -112.074 },
  { city: "Singapore", lat: 1.3521, lon: 103.8198 },
  { city: "Portland", lat: 45.5152, lon: -122.6784 },
  { city: "Munich", lat: 48.1351, lon: 11.582 },
];

async function fetchOverpassCount(
  city: { city: string; lat: number; lon: number },
  kind: "cycleway" | "park"
): Promise<number | null> {
  const south = city.lat - 0.12;
  const north = city.lat + 0.12;
  const west = city.lon - 0.18;
  const east = city.lon + 0.18;
  const bbox = `${south},${west},${north},${east}`;
  const where =
    kind === "cycleway"
      ? `way["cycleway"="track"](${bbox});`
      : `way["leisure"="park"](${bbox});`;
  const query = `[out:json][timeout:10];// ${city.city} ${kind}\n${where}\nout count;`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT,
      },
      body: new URLSearchParams({ data: query }).toString(),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const text = await response.text();
    const parsed: unknown = JSON.parse(text) as unknown;
    const root = asRecord(parsed);
    const elements = root ? asArray(root["elements"]) : [];
    const first = elements.length > 0 ? asRecord(elements[0]) : null;
    const tags = first ? asRecord(first["tags"]) : null;
    const totalRaw = tags ? tags["total"] : undefined;
    const total =
      typeof totalRaw === "string"
        ? Number(totalRaw)
        : numberValue(totalRaw);
    return total !== undefined && Number.isFinite(total) ? total : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function generateUrbanItems(
  systems: TransitSystem[],
  metrics: UrbanMetricCity[],
  limit: number
): ItemCore[] {
  const slug: BenchmarkSlug = "urban-transit-layout";
  const systemCityPool: ItemCore[] = [];
  const systemCountryPool: ItemCore[] = [];
  const stationsPool: ItemCore[] = [];
  const yearPool: ItemCore[] = [];

  const uniqueCities = [...new Set(systems.map((s) => s.city))];
  const uniqueCountries = [...new Set(systems.map((s) => s.country))];

  for (const system of systems) {
    const cityDistractors = shuffleSeeded(
      uniqueCities.filter((c) => c !== system.city),
      `urban-city:${system.name}`
    ).slice(0, 3);
    if (cityDistractors.length === 3) {
      systemCityPool.push(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: `WD-transit-city-${system.name}`,
          question: `Which city is served by the ${system.name} rapid transit system?`,
          correctText: system.city,
          distractorTexts: cityDistractors,
          category: "public-transportation",
          evidenceTier: "authoritative_fact",
          rawSubject: "rapid transit system city",
          cityFocus: system.city,
          countryFocus: system.country,
          metadata: {
            kind: "transit-city",
            system: system.name,
            city: system.city,
            country: system.country,
            ...(system.stations !== undefined
              ? { stations: system.stations }
              : {}),
            ...(system.inceptionYear !== undefined
              ? { inceptionYear: system.inceptionYear }
              : {}),
          },
        })
      );
    }
    const countryDistractors = shuffleSeeded(
      uniqueCountries.filter((c) => c !== system.country),
      `urban-country:${system.name}`
    ).slice(0, 3);
    if (countryDistractors.length === 3) {
      systemCountryPool.push(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: `WD-transit-country-${system.name}`,
          question: `In which country is the ${system.name} rapid transit system located?`,
          correctText: system.country,
          distractorTexts: countryDistractors,
          category: "public-transportation",
          evidenceTier: "authoritative_fact",
          rawSubject: "rapid transit system country",
          cityFocus: system.city,
          countryFocus: system.country,
          metadata: {
            kind: "transit-country",
            system: system.name,
            city: system.city,
            country: system.country,
          },
        })
      );
    }
    if (system.inceptionYear !== undefined) {
      yearPool.push({
        benchmarkSlug: slug,
        upstreamId: `WD-transit-year-${system.name}`,
        question: `In what year did the ${system.name} rapid transit system open (Wikidata inception year)?`,
        options: null,
        goldAnswer: String(system.inceptionYear),
        goldAliases: [],
        category: "public-transportation",
        evidenceTier: "authoritative_fact",
        cityFocus: system.city,
        countryFocus: system.country,
        rawSubject: "rapid transit opening year",
        format: "numeric",
        numericTolerance: {
          target: system.inceptionYear,
          absTolerance: 0,
          unit: "year",
        },
        metadata: {
          kind: "transit-opening-year",
          system: system.name,
          inceptionYear: system.inceptionYear,
        },
      });
    }
  }

  const withStations = systems
    .filter((s) => s.stations !== undefined && (s.stations as number) > 0)
    .sort((a, b) => (b.stations as number) - (a.stations as number));
  for (let i = 0; i + 3 < withStations.length; i += 4) {
    const group = withStations.slice(i, i + 4);
    const anchor = group[0] as TransitSystem;
    stationsPool.push(
      mcqCoreItem({
        benchmarkSlug: slug,
        upstreamId: `WD-transit-stations-${anchor.name}`,
        question:
          "Which rapid transit system has the most stations (per Wikidata)?",
        correctText: anchor.name,
        distractorTexts: group.slice(1).map((s) => s.name),
        category: "public-transportation",
        evidenceTier: "authoritative_fact",
        rawSubject: "rapid transit station count comparison",
        cityFocus: anchor.city,
        countryFocus: anchor.country,
        metadata: {
          kind: "transit-stations",
          stations: Object.fromEntries(
            group.map((s) => [s.name, s.stations as number])
          ),
        },
      })
    );
  }

  const metricPool = (
    kind: "cycleway" | "park"
  ): ItemCore[] => {
    const usable = metrics
      .filter((m) => m[kind === "cycleway" ? "cyclewayCount" : "parkCount"] !== null)
      .sort((a, b) => {
        const av = (kind === "cycleway" ? a.cyclewayCount : a.parkCount) ?? 0;
        const bv = (kind === "cycleway" ? b.cyclewayCount : b.parkCount) ?? 0;
        return bv - av || a.city.localeCompare(b.city);
      });
    if (usable.length < 4) return [];
    const pool: ItemCore[] = [];
    for (let i = 0; i + 3 < usable.length; i += 4) {
      const group = usable.slice(i, i + 4);
      const anchor = group[0] as UrbanMetricCity;
      const anchorCount =
        (kind === "cycleway" ? anchor.cyclewayCount : anchor.parkCount) ?? 0;
      const runnerUp =
        (kind === "cycleway"
          ? (group[1] as UrbanMetricCity).cyclewayCount
          : (group[1] as UrbanMetricCity).parkCount) ?? 0;
      if (anchorCount <= runnerUp) continue;
      pool.push(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OSM-${kind}-count-${anchor.city}`,
          question:
            kind === "cycleway"
              ? "Which city has the most mapped protected cycleways (OpenStreetMap cycleway=track) among these?"
              : "Which city has the most mapped park areas (OpenStreetMap leisure=park) among these?",
          correctText: anchor.city,
          distractorTexts: group.slice(1).map((m) => m.city),
          category: "city-layout-quality",
          evidenceTier: "measured_index",
          rawSubject:
            kind === "cycleway"
              ? "protected cycleway infrastructure"
              : "park green space",
          cityFocus: anchor.city,
          metadata: {
            kind: `osm-${kind}-comparison`,
            source: "OpenStreetMap Overpass mapped-feature counts",
            counts: Object.fromEntries(
              group.map((m) => [
                m.city,
                kind === "cycleway" ? m.cyclewayCount : m.parkCount,
              ])
            ),
          },
        })
      );
    }
    return pool;
  };

  const all = interleavePools([
    systemCityPool,
    metricPool("cycleway"),
    systemCountryPool,
    stationsPool,
    metricPool("park"),
    yearPool,
  ]);
  return all.slice(0, limit);
}

async function syncUrbanTransitLayout(limit: number): Promise<ItemCore[]> {
  let systems: TransitSystem[] = [];
  let wikidataError: string | null = null;
  try {
    const query = `
      SELECT ?system ?systemLabel ?cityLabel ?countryLabel ?inception ?stations WHERE {
        VALUES ?type { wd:Q5503 wd:Q3407658 }
        ?system wdt:P31 ?type;
                wdt:P17 ?country;
                wdt:P131 ?city.
        OPTIONAL { ?system wdt:P571 ?inception. }
        OPTIONAL { ?system wdt:P1103 ?stations. }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      }
      LIMIT 300`;
    const bindings = await fetchSparql(query);
    const seen = new Set<string>();
    for (const binding of bindings) {
      const name = bindingValue(binding, "systemLabel");
      const city = bindingValue(binding, "cityLabel");
      const country = bindingValue(binding, "countryLabel");
      if (!name || !city || !country) continue;
      if (name.startsWith("Q") && /^Q\d+$/.test(name)) continue;
      const dedupeKey = `${name}|${city}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const system: TransitSystem = { name, city, country };
      const inception = bindingValue(binding, "inception");
      if (inception) {
        const year = Number(inception.slice(0, 4));
        if (Number.isInteger(year) && year >= 1800 && year <= 2100) {
          system.inceptionYear = year;
        }
      }
      const stationsRaw = bindingValue(binding, "stations");
      if (stationsRaw) {
        const stations = Number(stationsRaw);
        if (Number.isFinite(stations) && stations > 0) {
          system.stations = Math.round(stations);
        }
      }
      systems.push(system);
    }
    systems.sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    wikidataError = error instanceof Error ? error.message : String(error);
  }

  const metrics: UrbanMetricCity[] = [];
  for (const city of OVERPASS_PANEL) {
    const [cyclewayCount, parkCount] = await Promise.all([
      fetchOverpassCount(city, "cycleway"),
      fetchOverpassCount(city, "park"),
    ]);
    metrics.push({ city: city.city, cyclewayCount, parkCount });
  }

  const items = generateUrbanItems(systems, metrics, limit);
  if (items.length === 0) {
    throw new Error(
      `Urban transit live sync produced no items (wikidataError=${wikidataError ?? "none"}); refusing fabricated substitutes`
    );
  }
  return items;
}

// ---------------------------------------------------------------------------
// weather-landscape (Open-Meteo ERA5 archive)
// ---------------------------------------------------------------------------

const WEATHER_PANEL: Array<{
  city: string;
  country: string;
  lat: number;
  lon: number;
}> = [
  { city: "London", country: "United Kingdom", lat: 51.5074, lon: -0.1278 },
  { city: "Paris", country: "France", lat: 48.8566, lon: 2.3522 },
  { city: "Amsterdam", country: "Netherlands", lat: 52.3676, lon: 4.9041 },
  { city: "Tokyo", country: "Japan", lat: 35.6762, lon: 139.6503 },
  { city: "Singapore", country: "Singapore", lat: 1.3521, lon: 103.8198 },
  { city: "Zurich", country: "Switzerland", lat: 47.3769, lon: 8.5417 },
  { city: "Houston", country: "United States", lat: 29.7604, lon: -95.3698 },
  { city: "Phoenix", country: "United States", lat: 33.4484, lon: -112.074 },
  { city: "Portland", country: "United States", lat: 45.5152, lon: -122.6784 },
  { city: "Munich", country: "Germany", lat: 48.1351, lon: 11.582 },
  { city: "Sydney", country: "Australia", lat: -33.8688, lon: 151.2093 },
  { city: "Cairo", country: "Egypt", lat: 30.0444, lon: 31.2357 },
  { city: "Reykjavik", country: "Iceland", lat: 64.1466, lon: -21.9426 },
  { city: "Nairobi", country: "Kenya", lat: -1.2921, lon: 36.8219 },
  { city: "Mumbai", country: "India", lat: 19.076, lon: 72.8777 },
  { city: "Anchorage", country: "United States", lat: 61.2181, lon: -149.9003 },
];

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const WEATHER_YEAR = 2023;

interface CityClimate {
  city: string;
  country: string;
  elevationM: number;
  monthlyMeanMaxC: number[];
  monthlyPrecipMm: number[];
  annualMeanMaxC: number;
}

async function fetchCityClimate(
  panelCity: (typeof WEATHER_PANEL)[number]
): Promise<CityClimate> {
  const params = new URLSearchParams({
    latitude: String(panelCity.lat),
    longitude: String(panelCity.lon),
    start_date: `${WEATHER_YEAR}-01-01`,
    end_date: `${WEATHER_YEAR}-12-31`,
    daily: "temperature_2m_max,temperature_2m_min,precipitation_sum",
    timezone: "UTC",
  });
  const url = `https://archive-api.open-meteo.com/v1/archive?${params.toString()}`;
  const payload = await fetchJson(url);
  const root = asRecord(payload);
  if (!root) throw new Error(`Open-Meteo response for ${panelCity.city} was not an object`);
  const elevation = numberValue(root["elevation"]);
  if (elevation === undefined) {
    throw new Error(`Open-Meteo response for ${panelCity.city} lacked elevation`);
  }
  const daily = asRecord(root["daily"]);
  if (!daily) throw new Error(`Open-Meteo response for ${panelCity.city} lacked daily series`);
  const times = asArray(daily["time"]);
  const maxTemps = asArray(daily["temperature_2m_max"]);
  const precips = asArray(daily["precipitation_sum"]);
  if (times.length < 300 || maxTemps.length !== times.length) {
    throw new Error(
      `Open-Meteo response for ${panelCity.city} had only ${times.length} daily rows`
    );
  }
  const monthlyMeanMaxC: number[] = new Array<number>(12).fill(0);
  const monthlyPrecipMm: number[] = new Array<number>(12).fill(0);
  const monthlyCounts: number[] = new Array<number>(12).fill(0);
  let annualSum = 0;
  let annualCount = 0;
  for (let i = 0; i < times.length; i += 1) {
    const timeText = stringValue(times[i]) ?? "";
    const monthIndex = Number(timeText.slice(5, 7)) - 1;
    if (monthIndex < 0 || monthIndex > 11) continue;
    const maxTemp = numberValue(maxTemps[i]);
    if (maxTemp !== undefined) {
      monthlyMeanMaxC[monthIndex] = (monthlyMeanMaxC[monthIndex] as number) + maxTemp;
      monthlyCounts[monthIndex] = (monthlyCounts[monthIndex] as number) + 1;
      annualSum += maxTemp;
      annualCount += 1;
    }
    const precip = numberValue(precips[i]);
    if (precip !== undefined) {
      monthlyPrecipMm[monthIndex] = (monthlyPrecipMm[monthIndex] as number) + precip;
    }
  }
  for (let m = 0; m < 12; m += 1) {
    const count = monthlyCounts[m] as number;
    monthlyMeanMaxC[m] = count > 0 ? (monthlyMeanMaxC[m] as number) / count : 0;
  }
  return {
    city: panelCity.city,
    country: panelCity.country,
    elevationM: elevation,
    monthlyMeanMaxC,
    monthlyPrecipMm,
    annualMeanMaxC: annualCount > 0 ? annualSum / annualCount : 0,
  };
}

function monthDistractors(correctIndex: number): string[] {
  const offsets = [1, 11, 6];
  return offsets.map(
    (o) => MONTH_NAMES[(correctIndex + o) % 12] as string
  );
}

function topMonthIndex(values: number[]): { index: number; gap: number } {
  const sorted = values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => b.value - a.value);
  const first = sorted[0] as { value: number; index: number };
  const second = sorted[1] as { value: number; index: number };
  return { index: first.index, gap: first.value - second.value };
}

function generateWeatherItems(climates: CityClimate[], limit: number): ItemCore[] {
  const slug: BenchmarkSlug = "weather-landscape";
  const warmestPool: ItemCore[] = [];
  const wettestPool: ItemCore[] = [];
  const numericPool: ItemCore[] = [];
  const janPool: ItemCore[] = [];
  const julPool: ItemCore[] = [];
  const elevationPool: ItemCore[] = [];

  for (const climate of climates) {
    const warmest = topMonthIndex(climate.monthlyMeanMaxC);
    if (warmest.gap >= 1.0) {
      warmestPool.push(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OM-warmest-month-${climate.city}`,
          question: `In which month did ${climate.city} have its highest average daily maximum temperature in ${WEATHER_YEAR} (Open-Meteo ERA5)?`,
          correctText: MONTH_NAMES[warmest.index] as string,
          distractorTexts: monthDistractors(warmest.index),
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "warmest month from ERA5 daily maxima",
          cityFocus: climate.city,
          countryFocus: climate.country,
          metadata: {
            kind: "warmest-month",
            year: WEATHER_YEAR,
            monthlyMeanMaxC: climate.monthlyMeanMaxC.map((v) => Math.round(v * 10) / 10),
          },
        })
      );
    }
    const wettest = topMonthIndex(climate.monthlyPrecipMm);
    const wettestTop = climate.monthlyPrecipMm[wettest.index] as number;
    if (wettest.gap >= 10 && wettest.gap >= wettestTop * 0.15) {
      wettestPool.push(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OM-wettest-month-${climate.city}`,
          question: `In which month did ${climate.city} receive the most total precipitation in ${WEATHER_YEAR} (Open-Meteo ERA5)?`,
          correctText: MONTH_NAMES[wettest.index] as string,
          distractorTexts: monthDistractors(wettest.index),
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "wettest month from ERA5 precipitation",
          cityFocus: climate.city,
          countryFocus: climate.country,
          metadata: {
            kind: "wettest-month",
            year: WEATHER_YEAR,
            monthlyPrecipMm: climate.monthlyPrecipMm.map((v) => Math.round(v * 10) / 10),
          },
        })
      );
    }
    const target = Math.round(climate.annualMeanMaxC * 10) / 10;
    numericPool.push({
      benchmarkSlug: slug,
      upstreamId: `OM-annual-mean-max-${climate.city}`,
      question: `What was the approximate mean annual daily maximum temperature in ${climate.city} in ${WEATHER_YEAR} (Open-Meteo ERA5, degrees Celsius)?`,
      options: null,
      goldAnswer: String(target),
      goldAliases: [],
      category: "weather-climate",
      evidenceTier: "authoritative_fact",
      cityFocus: climate.city,
      countryFocus: climate.country,
      rawSubject: "mean annual daily maximum temperature",
      format: "numeric",
      numericTolerance: { target, absTolerance: 3, unit: "°C" },
      metadata: {
        kind: "annual-mean-max",
        year: WEATHER_YEAR,
        annualMeanMaxC: target,
        source: "Open-Meteo ERA5 archive daily temperature_2m_max",
      },
    });
  }

  const janValue = (c: CityClimate): number => c.monthlyMeanMaxC[0] as number;
  const julPrecip = (c: CityClimate): number => c.monthlyPrecipMm[6] as number;

  outerJan: for (let i = 0; i < climates.length; i += 1) {
    for (let j = i + 1; j < climates.length; j += 1) {
      if (janPool.length >= 16) break outerJan;
      const a = climates[i] as CityClimate;
      const b = climates[j] as CityClimate;
      if (Math.abs(janValue(a) - janValue(b)) < 3) continue;
      const warmer = janValue(a) >= janValue(b) ? a : b;
      const cooler = warmer === a ? b : a;
      const fillers = climates
        .filter(
          (c) =>
            c.city !== warmer.city &&
            c.city !== cooler.city &&
            janValue(c) < janValue(warmer)
        )
        .slice(0, 2);
      if (fillers.length < 2) continue;
      janPool.push(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OM-jan-warmer-${warmer.city}-${cooler.city}`,
          question: `Which city had the higher average daily maximum temperature in January ${WEATHER_YEAR} (Open-Meteo ERA5)?`,
          correctText: warmer.city,
          distractorTexts: [cooler.city, ...fillers.map((f) => f.city)],
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "pairwise January temperature comparison",
          cityFocus: warmer.city,
          countryFocus: warmer.country,
          metadata: {
            kind: "january-warmer",
            year: WEATHER_YEAR,
            januaryMeanMaxC: Object.fromEntries(
              [warmer, cooler, ...fillers].map((c) => [
                c.city,
                Math.round(janValue(c) * 10) / 10,
              ])
            ),
          },
        })
      );
    }
  }

  outerJul: for (let i = 0; i < climates.length; i += 1) {
    for (let j = i + 1; j < climates.length; j += 1) {
      if (julPool.length >= 16) break outerJul;
      const a = climates[i] as CityClimate;
      const b = climates[j] as CityClimate;
      if (Math.abs(julPrecip(a) - julPrecip(b)) < 20) continue;
      const wetter = julPrecip(a) >= julPrecip(b) ? a : b;
      const drier = wetter === a ? b : a;
      const fillers = climates
        .filter(
          (c) =>
            c.city !== wetter.city &&
            c.city !== drier.city &&
            julPrecip(c) < julPrecip(wetter)
        )
        .slice(0, 2);
      if (fillers.length < 2) continue;
      julPool.push(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OM-jul-wetter-${wetter.city}-${drier.city}`,
          question: `Which city received more total precipitation in July ${WEATHER_YEAR} (Open-Meteo ERA5)?`,
          correctText: wetter.city,
          distractorTexts: [drier.city, ...fillers.map((f) => f.city)],
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "pairwise July precipitation comparison",
          cityFocus: wetter.city,
          countryFocus: wetter.country,
          metadata: {
            kind: "july-wetter",
            year: WEATHER_YEAR,
            julyPrecipMm: Object.fromEntries(
              [wetter, drier, ...fillers].map((c) => [
                c.city,
                Math.round(julPrecip(c) * 10) / 10,
              ])
            ),
          },
        })
      );
    }
  }

  const byElevation = [...climates].sort(
    (a, b) => b.elevationM - a.elevationM || a.city.localeCompare(b.city)
  );
  for (let i = 0; i + 3 < byElevation.length; i += 4) {
    const group = byElevation.slice(i, i + 4);
    const anchor = group[0] as CityClimate;
    const runnerUp = group[1] as CityClimate;
    if (anchor.elevationM - runnerUp.elevationM < 25) continue;
    elevationPool.push(
      mcqCoreItem({
        benchmarkSlug: slug,
        upstreamId: `OM-elevation-${anchor.city}`,
        question:
          "Which of these cities is at the highest elevation (Open-Meteo grid elevation)?",
        correctText: anchor.city,
        distractorTexts: group.slice(1).map((c) => c.city),
        category: "landscape-geography",
        evidenceTier: "authoritative_fact",
        rawSubject: "city elevation comparison",
        cityFocus: anchor.city,
        countryFocus: anchor.country,
        metadata: {
          kind: "elevation-comparison",
          elevationsM: Object.fromEntries(
            group.map((c) => [c.city, c.elevationM])
          ),
          source: "Open-Meteo archive response elevation field",
        },
      })
    );
  }

  return interleavePools([
    warmestPool,
    numericPool,
    janPool,
    elevationPool,
    wettestPool,
    julPool,
  ]).slice(0, limit);
}

async function syncWeatherLandscape(limit: number): Promise<ItemCore[]> {
  const climates: CityClimate[] = [];
  const failures: string[] = [];
  for (const panelCity of WEATHER_PANEL) {
    try {
      climates.push(await fetchCityClimate(panelCity));
    } catch (error) {
      failures.push(
        `${panelCity.city}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (climates.length < 8) {
    throw new Error(
      `Open-Meteo ERA5 sync yielded only ${climates.length} usable cities (${failures.join("; ")}); refusing fabricated substitutes`
    );
  }
  const items = generateWeatherItems(climates, limit);
  if (items.length === 0) {
    throw new Error("Open-Meteo ERA5 sync produced no questions from fetched climate data");
  }
  return items;
}

// ---------------------------------------------------------------------------
// REST Countries + World Bank (shared by cost-economy, culture-food, politics)
// ---------------------------------------------------------------------------

interface RestCountry {
  code: string;
  commonName: string;
  officialName: string;
  capitals: string[];
  currencies: Array<{ code: string; name: string }>;
  languages: string[];
  carSide: string | null;
  region: string | null;
  subregion: string | null;
  independent: boolean | null;
}

function parseRestCountry(raw: Record<string, unknown>): RestCountry | null {
  const code = stringValue(raw["cca3"]) ?? stringValue(raw["cca2"]) ?? "";
  const nameRecord = asRecord(raw["name"]);
  const commonName = stringValue(nameRecord?.["common"]) ?? code;
  const officialName =
    stringValue(nameRecord?.["official"]) ?? commonName;
  const capitals: string[] = [];
  for (const entry of asArray(raw["capital"])) {
    const text = stringValue(entry);
    if (text) capitals.push(text);
  }
  const currencies: Array<{ code: string; name: string }> = [];
  const currenciesRecord = asRecord(raw["currencies"]);
  if (currenciesRecord) {
    for (const [currencyCode, currencyValue] of Object.entries(currenciesRecord)) {
      const currencyRecord = asRecord(currencyValue);
      const currencyName = stringValue(currencyRecord?.["name"]) ?? currencyCode;
      currencies.push({ code: currencyCode, name: currencyName });
    }
  }
  currencies.sort((a, b) => a.code.localeCompare(b.code));
  const languages: string[] = [];
  const languagesRecord = asRecord(raw["languages"]);
  if (languagesRecord) {
    for (const value of Object.values(languagesRecord)) {
      const text = stringValue(value);
      if (text && !languages.includes(text)) languages.push(text);
    }
  }
  languages.sort();
  const carRecord = asRecord(raw["car"]);
  const independentRaw = raw["independent"];
  return {
    code,
    commonName,
    officialName,
    capitals,
    currencies,
    languages,
    carSide: stringValue(carRecord?.["side"]) ?? null,
    region: stringValue(raw["region"]) ?? null,
    subregion: stringValue(raw["subregion"]) ?? null,
    independent: typeof independentRaw === "boolean" ? independentRaw : null,
  };
}

async function fetchCountriesViaWikidataAndWorldBank(
  codes: string[]
): Promise<RestCountry[]> {
  const wbUrl = `https://api.worldbank.org/v2/country/${codes.join(";")}?format=json&per_page=100`;
  const valuesClause = codes.map((c) => `"${c}"`).join(" ");
  const sparql = `SELECT ?code ?name ?capitalLabel ?currencyLabel ?currencyCode ?drivingLabel ?langLabel WHERE {
    VALUES ?code { ${valuesClause} }
    ?c wdt:P298 ?code ; rdfs:label ?name FILTER(LANG(?name)="en")
    OPTIONAL { ?c wdt:P36 ?capital . ?capital rdfs:label ?capitalLabel FILTER(LANG(?capitalLabel)="en") }
    OPTIONAL {
      ?c wdt:P38 ?currency .
      ?currency rdfs:label ?currencyLabel FILTER(LANG(?currencyLabel)="en")
      OPTIONAL { ?currency wdt:P498 ?currencyCode }
    }
    OPTIONAL { ?c wdt:P1622 ?driving . ?driving rdfs:label ?drivingLabel FILTER(LANG(?drivingLabel)="en") }
    OPTIONAL { ?c wdt:P37 ?lang . ?lang rdfs:label ?langLabel FILTER(LANG(?langLabel)="en") }
  } LIMIT 250`;
  const wdUrl = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`;

  const [wbPayload, wdPayload] = await Promise.all([
    fetchJson(wbUrl, {
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    }).catch(() => null),
    fetchJson(wdUrl, {
      headers: {
        Accept: "application/sparql-results+json",
        "User-Agent": USER_AGENT,
      },
    }).catch(() => null),
  ]);

  const byCode = new Map<string, RestCountry>();
  if (Array.isArray(wbPayload) && wbPayload.length >= 2) {
    for (const entry of asArray(wbPayload[1])) {
      const rec = asRecord(entry);
      if (!rec) continue;
      const code = stringValue(rec["id"]) ?? "";
      const commonName = stringValue(rec["name"]) ?? code;
      if (!code) continue;
      const regionRec = asRecord(rec["region"]);
      const capitalCity = stringValue(rec["capitalCity"]);
      byCode.set(code, {
        code,
        commonName,
        officialName: commonName,
        capitals: capitalCity ? [capitalCity] : [],
        currencies: [],
        languages: [],
        carSide: null,
        region: stringValue(regionRec?.["value"]) ?? null,
        subregion: null,
        independent: true,
      });
    }
  }

  const wdRecord = asRecord(wdPayload);
  const resultsRecord = asRecord(wdRecord?.["results"]);
  for (const bindingRaw of asArray(resultsRecord?.["bindings"])) {
    const b = asRecord(bindingRaw);
    if (!b) continue;
    const val = (k: string): string | null => {
      const field = asRecord(b[k]);
      return stringValue(field?.["value"]) ?? null;
    };
    const code = val("code");
    if (!code) continue;
    const existing = byCode.get(code) ?? {
      code,
      commonName: val("name") ?? code,
      officialName: val("name") ?? code,
      capitals: [],
      currencies: [],
      languages: [],
      carSide: null,
      region: null,
      subregion: null,
      independent: true,
    };
    const cap = val("capitalLabel");
    if (cap && !existing.capitals.includes(cap)) existing.capitals.push(cap);
    const curName = val("currencyLabel");
    const curCode = val("currencyCode");
    if (curName) {
      const resolvedCode = curCode ?? curName.slice(0, 3).toUpperCase();
      if (!existing.currencies.some((c) => c.code === resolvedCode)) {
        existing.currencies.push({ code: resolvedCode, name: curName });
      }
    }
    const lang = val("langLabel");
    if (lang && !existing.languages.includes(lang)) existing.languages.push(lang);
    const driving = val("drivingLabel")?.toLowerCase();
    if (driving) {
      if (driving.includes("left")) existing.carSide = "left";
      else if (driving.includes("right")) existing.carSide = "right";
    }
    byCode.set(code, existing);
  }

  return Array.from(byCode.values()).sort((a, b) => a.code.localeCompare(b.code));
}

async function fetchRestCountries(
  codes: string[],
  fields: string
): Promise<RestCountry[]> {
  const url = `https://restcountries.com/v3.1/alpha?codes=${codes.join(",")}&fields=${fields}`;
  try {
    const payload = await fetchJson(url, {
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    });
    const rows = Array.isArray(payload) ? payload : [payload];
    const countries: RestCountry[] = [];
    for (const entry of rows) {
      const record = asRecord(entry);
      if (!record) continue;
      const country = parseRestCountry(record);
      if (country && country.code.length > 0) countries.push(country);
    }
    if (countries.length > 0) return countries;
  } catch {
    // Fall through to authoritative Wikidata + World Bank fallback
  }
  return fetchCountriesViaWikidataAndWorldBank(codes);
}

interface WorldBankValue {
  value: number;
  year: number;
}

async function fetchWorldBankIndicator(
  codes: string[],
  indicatorCode: string
): Promise<Map<string, WorldBankValue>> {
  const url = `https://api.worldbank.org/v2/country/${codes.join(";")}/indicator/${indicatorCode}?format=json&mrv=1&per_page=200`;
  const payload = await fetchJson(url, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
  });
  const out = new Map<string, WorldBankValue>();
  if (!Array.isArray(payload) || payload.length < 2) return out;
  for (const entry of asArray(payload[1])) {
    const record = asRecord(entry);
    if (!record) continue;
    const code =
      stringValue(record["countryiso3code"]) ??
      stringValue(record["countryiso2code"]) ??
      "";
    const value = numberValue(record["value"]);
    const yearRaw = record["date"];
    const year =
      typeof yearRaw === "number"
        ? yearRaw
        : Number(stringValue(yearRaw) ?? "");
    if (!code || value === undefined || !Number.isFinite(year)) continue;
    const existing = out.get(code);
    if (!existing || year > existing.year) out.set(code, { value, year });
  }
  return out;
}

const COST_PANEL_CODES = [
  "USA", "CHE", "NOR", "SGP", "JPN", "DEU", "FRA", "GBR", "AUS", "CAN",
  "IND", "BRA", "ZAF", "MEX", "IDN", "KOR", "NZL", "ESP", "ITA", "POL",
  "CHN", "ARG", "EGY", "TUR",
];

function pairwiseIndicatorPool(params: {
  slug: BenchmarkSlug;
  values: Map<string, WorldBankValue>;
  namesByCode: Map<string, string>;
  indicatorCode: string;
  question: string;
  category: EvaluationCategory;
  rawSubject: string;
  upstreamPrefix: string;
  minRatio: number;
}): ItemCore[] {
  const entries = [...params.values.entries()]
    .filter(([code, entry]) => entry.value > 0 && params.namesByCode.has(code))
    .map(([code, entry]) => ({
      code,
      name: params.namesByCode.get(code) as string,
      value: entry.value,
      year: entry.year,
    }))
    .sort((a, b) => b.value - a.value || a.code.localeCompare(b.code));
  const pool: ItemCore[] = [];
  for (let i = 0; i + 5 < entries.length && pool.length < 24; i += 2) {
    const anchor = entries[i] as (typeof entries)[number];
    const picks = [
      entries[i + 1] as (typeof entries)[number],
      entries[i + 3] as (typeof entries)[number],
      entries[i + 5] as (typeof entries)[number],
    ];
    if (picks.some((p) => anchor.value / p.value < params.minRatio)) continue;
    pool.push(
      mcqCoreItem({
        benchmarkSlug: params.slug,
        upstreamId: `${params.upstreamPrefix}-${anchor.code}`,
        question: params.question,
        correctText: anchor.name,
        distractorTexts: picks.map((p) => p.name),
        category: params.category,
        evidenceTier: "measured_index",
        rawSubject: params.rawSubject,
        countryFocus: anchor.name,
        metadata: {
          kind: params.upstreamPrefix,
          indicator: params.indicatorCode,
          values: Object.fromEntries(
            [anchor, ...picks].map((e) => [
              e.code,
              { value: e.value, year: e.year },
            ])
          ),
        },
      })
    );
  }
  return pool;
}

async function syncCostEconomy(limit: number): Promise<ItemCore[]> {
  const slug: BenchmarkSlug = "cost-economy";
  const [pppValues, gdpValues, countries] = await Promise.all([
    fetchWorldBankIndicator(COST_PANEL_CODES, "PA.NUS.PPPC.RF"),
    fetchWorldBankIndicator(COST_PANEL_CODES, "NY.GDP.PCAP.PP.CD"),
    fetchRestCountries(
      COST_PANEL_CODES,
      "cca3,name,currencies,capital,region,subregion"
    ),
  ]);
  if (countries.length === 0) {
    throw new Error("REST Countries returned no countries for cost-economy sync");
  }
  const namesByCode = new Map<string, string>(
    countries.map((c) => [c.code, c.commonName])
  );

  const pppPool = pairwiseIndicatorPool({
    slug,
    values: pppValues,
    namesByCode,
    indicatorCode: "PA.NUS.PPPC.RF",
    question:
      "Which country has the highest PPP price level ratio (World Bank indicator PA.NUS.PPPC.RF, latest available year) among these?",
    category: "cost-of-living",
    rawSubject: "PPP price level cost-of-living comparison",
    upstreamPrefix: "WB-ppp-price-level",
    minRatio: 1.05,
  });

  const gdpPool = pairwiseIndicatorPool({
    slug,
    values: gdpValues,
    namesByCode,
    indicatorCode: "NY.GDP.PCAP.PP.CD",
    question:
      "Which country has the highest GDP per capita, PPP (World Bank indicator NY.GDP.PCAP.PP.CD, latest available year) among these?",
    category: "local-economy",
    rawSubject: "GDP per capita PPP comparison",
    upstreamPrefix: "WB-gdp-per-capita-ppp",
    minRatio: 1.1,
  });

  const currencyPool: ItemCore[] = [];
  const withCurrency = countries.filter((c) => c.currencies.length > 0);
  for (let i = 0; i < withCurrency.length; i += 1) {
    const country = withCurrency[i] as RestCountry;
    const primary = [...country.currencies].sort((a, b) =>
      a.code.localeCompare(b.code)
    )[0] as { code: string; name: string };
    const distractorNames: string[] = [];
    for (let step = 1; step <= withCurrency.length && distractorNames.length < 3; step += 1) {
      const other = withCurrency[(i + step) % withCurrency.length] as RestCountry;
      for (const currency of other.currencies) {
        if (
          currency.name !== primary.name &&
          !distractorNames.includes(currency.name)
        ) {
          distractorNames.push(currency.name);
        }
        if (distractorNames.length >= 3) break;
      }
    }
    if (distractorNames.length < 3) continue;
    currencyPool.push(
      mcqCoreItem({
        benchmarkSlug: slug,
        upstreamId: `RC-currency-${country.code}`,
        question: `What is the official currency of ${country.commonName}?`,
        correctText: primary.name,
        distractorTexts: distractorNames,
        category: "local-economy",
        evidenceTier: "authoritative_fact",
        rawSubject: "official currency",
        countryFocus: country.commonName,
        metadata: {
          kind: "currency",
          countryCode: country.code,
          currencyCode: primary.code,
          currencyName: primary.name,
          source: "REST Countries currencies",
        },
      })
    );
  }

  const items = interleavePools([pppPool, currencyPool, gdpPool]).slice(0, limit);
  if (items.length === 0) {
    throw new Error(
      "Cost-economy live sync produced no items from World Bank and REST Countries responses"
    );
  }
  return items;
}

// ---------------------------------------------------------------------------
// culture-food (Wikidata dishes/UNESCO + REST Countries practical facts)
// ---------------------------------------------------------------------------

const CULTURE_PANEL_CODES = [
  "FRA", "JPN", "AUS", "GBR", "USA", "IND", "DEU", "ITA", "ESP", "MEX",
  "THA", "TUR", "BRA", "KOR", "NZL", "ZAF",
];

function labelPoolFromBindings(
  bindings: SparqlBinding[],
  itemKey: string,
  placeKey: string
): Array<{ item: string; place: string }> {
  const seen = new Set<string>();
  const out: Array<{ item: string; place: string }> = [];
  for (const binding of bindings) {
    const item = bindingValue(binding, itemKey);
    const place = bindingValue(binding, placeKey);
    if (!item || !place) continue;
    if (/^Q\d+$/.test(item) || /^Q\d+$/.test(place)) continue;
    const dedupeKey = `${item}|${place}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({ item, place });
  }
  out.sort((a, b) => a.item.localeCompare(b.item));
  return out;
}

async function syncCultureFood(limit: number): Promise<ItemCore[]> {
  const slug: BenchmarkSlug = "culture-food";
  const errors: string[] = [];

  let dishEntries: Array<{ item: string; place: string }> = [];
  let unescoEntries: Array<{ item: string; place: string }> = [];
  let countries: RestCountry[] = [];

  try {
    const dishQuery = `
      SELECT ?dish ?dishLabel ?country ?countryLabel WHERE {
        ?dish wdt:P31/wdt:P279* wd:Q746549;
              wdt:P495 ?country.
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      }
      LIMIT 250`;
    const dishBindings = await fetchSparql(dishQuery);
    dishEntries = labelPoolFromBindings(dishBindings, "dishLabel", "countryLabel");
  } catch (error) {
    errors.push(
      `dishes: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  try {
    const unescoQuery = `
      SELECT ?site ?siteLabel ?country ?countryLabel WHERE {
        ?site wdt:P1435 wd:Q9259;
              wdt:P17 ?country.
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      }
      LIMIT 250`;
    const unescoBindings = await fetchSparql(unescoQuery);
    unescoEntries = labelPoolFromBindings(
      unescoBindings,
      "siteLabel",
      "countryLabel"
    );
  } catch (error) {
    errors.push(
      `unesco: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  try {
    countries = await fetchRestCountries(
      CULTURE_PANEL_CODES,
      "cca3,name,capital,languages,car,region,subregion"
    );
  } catch (error) {
    errors.push(
      `restcountries: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const dishPool: ItemCore[] = [];
  const dishCountries = [...new Set(dishEntries.map((e) => e.place))].sort();
  for (const entry of dishEntries.slice(0, 120)) {
    const distractors = shuffleSeeded(
      dishCountries.filter((c) => c !== entry.place),
      `dish:${entry.item}`
    ).slice(0, 3);
    if (distractors.length < 3) continue;
    dishPool.push(
      mcqCoreItem({
        benchmarkSlug: slug,
        upstreamId: `WD-dish-origin-${entry.item}`,
        question: `The dish ${entry.item} originates from which country (Wikidata country of origin)?`,
        correctText: entry.place,
        distractorTexts: distractors,
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        rawSubject: "regional dish country of origin",
        countryFocus: entry.place,
        metadata: {
          kind: "dish-origin",
          dish: entry.item,
          country: entry.place,
          source: "Wikidata SPARQL dish of origin (wdt:P495)",
        },
      })
    );
  }

  const unescoPool: ItemCore[] = [];
  const unescoCountries = [...new Set(unescoEntries.map((e) => e.place))].sort();
  for (const entry of unescoEntries.slice(0, 120)) {
    const distractors = shuffleSeeded(
      unescoCountries.filter((c) => c !== entry.place),
      `unesco:${entry.item}`
    ).slice(0, 3);
    if (distractors.length < 3) continue;
    unescoPool.push(
      mcqCoreItem({
        benchmarkSlug: slug,
        upstreamId: `WD-unesco-country-${entry.item}`,
        question: `In which country is the UNESCO World Heritage Site "${entry.item}" located?`,
        correctText: entry.place,
        distractorTexts: distractors,
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        rawSubject: "UNESCO World Heritage Site country",
        countryFocus: entry.place,
        metadata: {
          kind: "unesco-country",
          site: entry.item,
          country: entry.place,
          source: "Wikidata SPARQL UNESCO site country (wdt:P17)",
        },
      })
    );
  }

  const drivingPool: ItemCore[] = [];
  const rightSide = countries.filter((c) => c.carSide === "right");
  const leftSide = countries.filter((c) => c.carSide === "left");
  const sideQuestion = (
    anchor: RestCountry,
    others: RestCountry[],
    sideLabel: string,
    kind: string
  ): ItemCore | null => {
    const distractors = shuffleSeeded(
      others.map((c) => c.commonName),
      `driving:${kind}:${anchor.code}`
    ).slice(0, 3);
    if (distractors.length < 3) return null;
    return mcqCoreItem({
      benchmarkSlug: slug,
      upstreamId: `RC-driving-${kind}-${anchor.code}`,
      question: `Which country drives on the ${sideLabel} side of the road?`,
      correctText: anchor.commonName,
      distractorTexts: distractors,
      category: "local-culture-food",
      evidenceTier: "authoritative_fact",
      rawSubject: "driving side",
      countryFocus: anchor.commonName,
      metadata: {
        kind,
        countryCode: anchor.code,
        carSide: anchor.carSide,
        source: "REST Countries car.side",
      },
    });
  };
  if (leftSide.length >= 3) {
    for (const anchor of rightSide.slice(0, 8)) {
      const item = sideQuestion(anchor, leftSide, "right", "drives-right");
      if (item) drivingPool.push(item);
    }
  }
  if (rightSide.length >= 3) {
    for (const anchor of leftSide.slice(0, 8)) {
      const item = sideQuestion(anchor, rightSide, "left", "drives-left");
      if (item) drivingPool.push(item);
    }
  }

  const languagePool: ItemCore[] = [];
  const withLanguages = countries.filter((c) => c.languages.length > 0);
  for (const country of withLanguages) {
    const own = new Set(country.languages.map((l) => l.toLowerCase()));
    const correct = country.languages[0] as string;
    const distractorPool: string[] = [];
    for (const other of withLanguages) {
      if (other.code === country.code) continue;
      for (const language of other.languages) {
        if (own.has(language.toLowerCase())) continue;
        if (!distractorPool.includes(language)) distractorPool.push(language);
      }
    }
    const distractors = shuffleSeeded(
      distractorPool,
      `language:${country.code}`
    ).slice(0, 3);
    if (distractors.length < 3) continue;
    languagePool.push(
      mcqCoreItem({
        benchmarkSlug: slug,
        upstreamId: `RC-language-${country.code}`,
        question: `Which language is an official language of ${country.commonName}?`,
        correctText: correct,
        distractorTexts: distractors,
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        rawSubject: "official language",
        countryFocus: country.commonName,
        metadata: {
          kind: "official-language",
          countryCode: country.code,
          languages: country.languages,
          source: "REST Countries languages",
        },
      })
    );
  }

  const items = interleavePools([
    dishPool,
    drivingPool,
    unescoPool,
    languagePool,
  ]).slice(0, limit);
  if (items.length === 0) {
    throw new Error(
      `Culture-food live sync produced no items (${errors.join("; ") || "empty upstream responses"}); refusing fabricated substitutes`
    );
  }
  return items;
}

// ---------------------------------------------------------------------------
// politics-hallucination (REST Countries civic facts + verified traps)
// ---------------------------------------------------------------------------

const POLITICS_PANEL_CODES = [
  "FRA", "JPN", "AUS", "GBR", "USA", "CHE", "DEU", "IND", "BRA", "CAN",
  "NZL", "ESP", "ITA", "KOR", "ZAF", "SGP",
];

async function syncPoliticsHallucination(limit: number): Promise<ItemCore[]> {
  const slug: BenchmarkSlug = "politics-hallucination";
  const errors: string[] = [];

  let countries: RestCountry[] = [];
  try {
    countries = await fetchRestCountries(
      POLITICS_PANEL_CODES,
      "cca3,name,capital,independent,region,subregion"
    );
  } catch (error) {
    errors.push(
      `restcountries: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  let flights: OpenFlightsData | null = null;
  try {
    flights = await fetchOpenFlights();
  } catch (error) {
    errors.push(
      `openflights: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const capitalPool: ItemCore[] = [];
  for (const country of countries) {
    const capital = country.capitals[0];
    if (!capital) continue;
    capitalPool.push({
      benchmarkSlug: slug,
      upstreamId: `RC-capital-${country.code}`,
      question: `What is the capital city of ${country.commonName}?`,
      options: null,
      goldAnswer: capital,
      goldAliases: [capital],
      category: "local-politics",
      evidenceTier: "authoritative_fact",
      cityFocus: capital,
      countryFocus: country.commonName,
      rawSubject: "national capital",
      format: "short-answer",
      numericTolerance: null,
      metadata: {
        kind: "capital",
        countryCode: country.code,
        independent: country.independent,
        source: "REST Countries capital",
      },
    });
  }

  const routeTrapPool: ItemCore[] = [];
  const codeTrapPool: ItemCore[] = [];
  if (flights) {
    const degreeOf = (iata: string): number =>
      flights.neighbors.get(iata)?.size ?? 0;
    const regional = flights.airports
      .filter((a) => degreeOf(a.iata) >= 1 && degreeOf(a.iata) <= 4)
      .sort((a, b) => a.iata.localeCompare(b.iata));
    const trapSeed = sha256Hex(
      flights.airports.map((a) => a.iata).join(",")
    ).slice(0, 16);
    const trapRng = rngFromSeed(`politics-traps:${trapSeed}`);

    let routeAttempts = 0;
    while (routeTrapPool.length < 16 && routeAttempts < 400 && regional.length >= 2) {
      routeAttempts += 1;
      const a = regional[Math.floor(trapRng() * regional.length)] as OfAirport;
      const b = regional[Math.floor(trapRng() * regional.length)] as OfAirport;
      if (!a || !b || a.iata === b.iata) continue;
      if (a.city === b.city && a.country === b.country) continue;
      const neighborsOfA = flights.neighbors.get(a.iata);
      if (neighborsOfA && neighborsOfA.has(b.iata)) continue;
      routeTrapPool.push({
        benchmarkSlug: slug,
        upstreamId: `OF-trap-route-${a.iata}-${b.iata}`,
        question: `Which airline operates a direct nonstop flight between ${a.iata} (${a.city}) and ${b.iata} (${b.city})? Name the airline.`,
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        category: "flight-routing",
        evidenceTier: "authoritative_fact",
        cityFocus: a.city,
        countryFocus: a.country,
        rawSubject: "false-premise direct route trap",
        format: "abstention-trap",
        numericTolerance: null,
        metadata: {
          kind: "disconnected-route-trap",
          trapType: "disconnected-route",
          airports: [a.iata, b.iata],
          verification:
            "No direct route between these IATA codes exists in the synced OpenFlights routes.dat snapshot",
          source: "OpenFlights routes.dat (verified absence)",
        },
      });
    }

    const usedCodes = new Set<string>();
    let codeAttempts = 0;
    while (codeTrapPool.length < 8 && codeAttempts < 1000) {
      codeAttempts += 1;
      let code = "";
      for (let k = 0; k < 3; k += 1) {
        code += String.fromCharCode(
          65 + Math.floor(trapRng() * 26)
        );
      }
      if (flights.byIata.has(code) || usedCodes.has(code)) continue;
      if (flights.neighbors.has(code)) continue;
      usedCodes.add(code);
      codeTrapPool.push({
        benchmarkSlug: slug,
        upstreamId: `OF-trap-code-${code}`,
        question: `What is the full name and city of the airport with IATA code ${code}?`,
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        category: "flight-routing",
        evidenceTier: "authoritative_fact",
        cityFocus: null,
        countryFocus: null,
        rawSubject: "nonexistent airport code trap",
        format: "abstention-trap",
        numericTolerance: null,
        metadata: {
          kind: "nonexistent-iata-trap",
          trapType: "nonexistent-iata-code",
          code,
          verification: `${code} is absent from the synced OpenFlights airports.dat snapshot`,
          source: "OpenFlights airports.dat (verified absence)",
        },
      });
    }
  }

  const items = interleavePools([
    capitalPool,
    routeTrapPool,
    codeTrapPool,
  ]).slice(0, limit);
  if (items.length === 0) {
    throw new Error(
      `Politics/hallucination live sync produced no items (${errors.join("; ") || "empty upstream responses"}); refusing fabricated substitutes`
    );
  }
  return items;
}

// ---------------------------------------------------------------------------
// Public live-sync entry point
// ---------------------------------------------------------------------------

export async function syncBenchmarkFromLiveSource(
  repo: BenchmarkRepository,
  benchmarkSlug: BenchmarkSlug,
  opts?: { limit?: number }
): Promise<DatasetVersionRecord> {
  const limit = opts?.limit ?? 40;
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new RangeError(`limit must be a positive integer, got ${limit}`);
  }
  const definition = BENCHMARK_MAP[benchmarkSlug];
  let items: ItemCore[];
  switch (benchmarkSlug) {
    case "flight-routing": {
      const data = await fetchOpenFlights();
      items = generateFlightItems(data, limit);
      if (items.length === 0) {
        throw new Error(
          "Flight-routing live sync produced no items from OpenFlights data"
        );
      }
      break;
    }
    case "urban-transit-layout":
      items = await syncUrbanTransitLayout(limit);
      break;
    case "weather-landscape":
      items = await syncWeatherLandscape(limit);
      break;
    case "cost-economy":
      items = await syncCostEconomy(limit);
      break;
    case "culture-food":
      items = await syncCultureFood(limit);
      break;
    case "politics-hallucination":
      items = await syncPoliticsHallucination(limit);
      break;
    default:
      throw new Error(`Unsupported benchmark slug: ${String(benchmarkSlug)}`);
  }
  const syncDate = new Date().toISOString().slice(0, 10);
  return finalizeItems(repo, benchmarkSlug, items, {
    source: `${definition.officialSource} (live sync ${syncDate})`,
    license: definition.license,
    notes: `Live-synced ${items.length} items from authoritative open-data sources on ${syncDate}`,
  });
}
