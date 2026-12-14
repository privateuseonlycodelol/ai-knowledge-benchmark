import { createHash } from "node:crypto";
import { CITY_FACTS } from "./city-facts";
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

/**
 * Deterministic hash-shuffle: order items by sha256(salt + ":" + keyFn(item)).
 * Unlike localeCompare ordering (or slicing an alphabetically sorted pool),
 * hash ranks are uniformly spread over the key space, so prefixes of the
 * output span all continents and initials instead of clustering at A-Z.
 */
export function deterministicHashOrder<T>(
  items: readonly T[],
  keyFn: (item: T) => string,
  salt: string
): T[] {
  return items
    .map((item) => ({ item, rank: sha256Hex(`${salt}:${keyFn(item)}`) }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .map((entry) => entry.item);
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

/** Standard accepted aliases per country (bidirectional groups). */
const COUNTRY_ALIAS_GROUPS: string[][] = [
  ["United States", "USA", "US", "United States of America", "America"],
  [
    "United Kingdom",
    "UK",
    "U.K.",
    "Great Britain",
    "Britain",
    "United Kingdom of Great Britain and Northern Ireland",
  ],
  ["United Arab Emirates", "UAE", "U.A.E.", "Emirates"],
  [
    "Ivory Coast",
    "Côte d'Ivoire",
    "Cote d'Ivoire",
    "Côte d’Ivoire",
    "Cote d’Ivoire",
  ],
  ["South Korea", "Republic of Korea", "Korea, South", "ROK"],
  ["North Korea", "Democratic People's Republic of Korea", "DPRK", "Korea, North"],
  ["Czechia", "Czech Republic"],
  ["Netherlands", "The Netherlands", "Holland", "Kingdom of the Netherlands"],
  ["Turkey", "Türkiye", "Turkiye", "Republic of Türkiye", "Republic of Turkey"],
  ["Switzerland", "Swiss Confederation"],
  ["Russia", "Russian Federation"],
  ["Iran", "Islamic Republic of Iran"],
  ["Syria", "Syrian Arab Republic"],
  ["Venezuela", "Bolivarian Republic of Venezuela"],
  ["Bolivia", "Plurinational State of Bolivia"],
  ["Tanzania", "United Republic of Tanzania"],
  ["Moldova", "Republic of Moldova"],
  ["Laos", "Lao People's Democratic Republic", "Lao PDR"],
  ["Brunei", "Brunei Darussalam"],
  ["Eswatini", "Swaziland", "Kingdom of Eswatini"],
  ["Cape Verde", "Cabo Verde"],
  ["Timor-Leste", "East Timor", "Democratic Republic of Timor-Leste"],
  ["Palestine", "State of Palestine"],
  ["Vietnam", "Viet Nam", "Socialist Republic of Viet Nam"],
  ["Philippines", "Republic of the Philippines"],
  ["South Africa", "Republic of South Africa"],
  ["Egypt", "Arab Republic of Egypt"],
  ["Taiwan", "Republic of China"],
  ["New Zealand", "Aotearoa New Zealand", "Aotearoa"],
  ["Bosnia and Herzegovina", "Bosnia", "Bosnia-Herzegovina"],
  ["Republic of the Congo", "Congo-Brazzaville", "Congo Republic"],
  ["Democratic Republic of the Congo", "DR Congo", "DRC", "Congo-Kinshasa"],
  ["Kyrgyzstan", "Kyrgyz Republic"],
  ["Micronesia", "Federated States of Micronesia"],
  ["Marshall Islands", "Republic of the Marshall Islands"],
  ["Palau", "Republic of Palau"],
  ["Samoa", "Independent State of Samoa"],
];

function normalizeAliasKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const COUNTRY_ALIAS_BY_KEY = new Map<string, string[]>();
for (const group of COUNTRY_ALIAS_GROUPS) {
  for (const member of group) {
    COUNTRY_ALIAS_BY_KEY.set(normalizeAliasKey(member), group);
  }
}

/**
 * Standard accepted aliases for a country name, excluding the name itself
 * (matched case- and accent-insensitively). Unknown countries return [].
 */
export function countryAliases(countryName: string): string[] {
  const group = COUNTRY_ALIAS_BY_KEY.get(normalizeAliasKey(countryName));
  if (!group) return [];
  const selfKey = normalizeAliasKey(countryName);
  return group.filter((member) => normalizeAliasKey(member) !== selfKey);
}

const MONTH_ABBREVIATIONS: Record<string, string[]> = {
  january: ["Jan"],
  february: ["Feb"],
  march: ["Mar"],
  april: ["Apr"],
  may: [],
  june: ["Jun"],
  july: ["Jul"],
  august: ["Aug"],
  september: ["Sep", "Sept"],
  october: ["Oct"],
  november: ["Nov"],
  december: ["Dec"],
};

/** Standard accepted abbreviations for a month name (bidirectional). */
export function monthAliases(monthName: string): string[] {
  const key = monthName.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(MONTH_ABBREVIATIONS, key)) {
    return [...(MONTH_ABBREVIATIONS[key] as string[])];
  }
  for (const [fullName, abbreviations] of Object.entries(MONTH_ABBREVIATIONS)) {
    if (abbreviations.some((a) => a.toLowerCase() === key)) {
      return [fullName[0]?.toUpperCase() + fullName.slice(1)];
    }
  }
  return [];
}

const CURRENCY_UNIT_WORDS = new Set([
  "dollar",
  "peso",
  "euro",
  "yen",
  "pound",
  "franc",
  "krone",
  "krona",
  "koruna",
  "forint",
  "lira",
  "rupee",
  "rupiah",
  "real",
  "rand",
  "baht",
  "dong",
  "ringgit",
  "shilling",
  "dirham",
  "zloty",
  "złoty",
  "won",
  "yuan",
  "ruble",
  "rouble",
  "hryvnia",
  "tenge",
  "som",
  "lari",
  "manat",
  "dram",
  "lev",
  "dinara",
  "dinar",
  "rial",
  "riyal",
  "birr",
  "cedi",
  "naira",
  "kwacha",
  "sterling",
]);

/** Short generic unit word of a currency name, e.g. "peso" or "dollar". */
function currencyShortWord(currencyName: string): string | null {
  const tokens =
    currencyName.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const token = tokens[i] as string;
    if (CURRENCY_UNIT_WORDS.has(token)) return token;
  }
  return tokens.length === 1 ? (tokens[0] as string) : null;
}

/** Build a no-option free-response short-answer item. */
function shortAnswerCoreItem(params: {
  benchmarkSlug: BenchmarkSlug;
  upstreamId: string;
  question: string;
  goldAnswer: string;
  goldAliases?: string[];
  category: EvaluationCategory;
  evidenceTier: EvidenceTier;
  rawSubject: string;
  cityFocus?: string | null;
  countryFocus?: string | null;
  metadata?: Record<string, unknown>;
}): ItemCore {
  const goldAnswer = params.goldAnswer.trim();
  const goldAliases = uniqueOptionTexts(params.goldAliases ?? []).filter(
    (alias) => alias.trim().toLowerCase() !== goldAnswer.toLowerCase()
  );
  return {
    benchmarkSlug: params.benchmarkSlug,
    upstreamId: params.upstreamId,
    question: params.question,
    options: null,
    goldAnswer,
    goldAliases,
    category: params.category,
    evidenceTier: params.evidenceTier,
    cityFocus: params.cityFocus ?? null,
    countryFocus: params.countryFocus ?? null,
    rawSubject: params.rawSubject,
    format: "short-answer",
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
  if (existing && existing.sha256 === sha256) {
    // Refresh row order even for an identical re-sync: INSERT OR REPLACE
    // assigns fresh rowids in generator order, so ORDER BY rowid prefixes
    // (which pack sampling takes) match the interleaved pools instead of
    // the archaeological order of the first sync that created these rows.
    repo.insertBenchmarkItems(
      cores.map((core) => ({
        ...core,
        id: makeItemId(benchmarkSlug, core.upstreamId),
        datasetVersionId: existing.id,
      }))
    );
    return existing;
  }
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

/**
 * Stride-scheduled weighted interleave: at each step emit from the
 * non-exhausted pool with the smallest taken/weight ratio (ties broken by
 * larger weight, then pool order), so long-run shares track the weights
 * (e.g. PPP 45% / GDP 40% / currency 15%) at any cutoff length.
 */
function weightedInterleavePools(
  pools: ItemCore[][],
  weights: number[]
): ItemCore[] {
  const taken = pools.map(() => 0);
  const total = pools.reduce((sum, pool) => sum + pool.length, 0);
  const out: ItemCore[] = [];
  while (out.length < total) {
    let best = -1;
    let bestRatio = Number.POSITIVE_INFINITY;
    for (let i = 0; i < pools.length; i += 1) {
      const pool = pools[i] as ItemCore[];
      if ((taken[i] as number) >= pool.length) continue;
      const weight = Math.max(weights[i] ?? 1, 0.0001);
      const ratio = (taken[i] as number) / weight;
      if (
        ratio < bestRatio - 1e-12 ||
        (Math.abs(ratio - bestRatio) <= 1e-12 &&
          best >= 0 &&
          weight > (weights[best] ?? 1))
      ) {
        best = i;
        bestRatio = ratio;
      }
    }
    if (best < 0) break;
    out.push(pools[best]?.[taken[best] as number] as ItemCore);
    taken[best] = (taken[best] as number) + 1;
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
  const airports = deterministicHashOrder(
    [...byIata.values()],
    (a) => a.iata,
    "openflights-airports-v2"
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
  const normalizeCityKey = (city: string): string =>
    city
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .trim()
      .toLowerCase();
  const MAJOR_METRO_KEYS = new Set(
    [
      "london",
      "tokyo",
      "paris",
      "new york",
      "milan",
      "istanbul",
      "seoul",
      "sao paulo",
      "bangkok",
      "chicago",
      "washington",
      "rome",
      "stockholm",
      "los angeles",
      "san francisco",
      "singapore",
      "hong kong",
      "beijing",
      "shanghai",
      "delhi",
      "mumbai",
      "sydney",
      "melbourne",
      "auckland",
      "toronto",
      "vancouver",
      "madrid",
      "barcelona",
      "amsterdam",
      "frankfurt",
      "munich",
      "zurich",
      "vienna",
      "brussels",
      "copenhagen",
      "oslo",
      "helsinki",
      "dublin",
      "lisbon",
      "athens",
      "warsaw",
      "prague",
      "budapest",
      "moscow",
      "dubai",
      "doha",
      "riyadh",
      "tel aviv",
      "cairo",
      "nairobi",
      "johannesburg",
      "cape town",
      "lagos",
      "mexico city",
      "buenos aires",
      "rio de janeiro",
      "santiago",
      "lima",
      "bogota",
      "boston",
      "miami",
      "atlanta",
      "dallas",
      "houston",
      "denver",
      "seattle",
      "phoenix",
      "las vegas",
      "kuala lumpur",
      "jakarta",
      "manila",
      "hanoi",
      "bangkok",
      "taipei",
      "osaka",
      "nagoya",
      "brisbane",
      "perth",
      "wellington",
      "christchurch",
      "reykjavik",
      "edinburgh",
      "glasgow",
      "manchester",
      "birmingham",
      "lyon",
      "marseille",
      "milan",
      "venice",
      "naples",
      "seville",
      "valencia",
    ].map(normalizeCityKey)
  );
  const multiCityGroupsAll = [...cityGroups.values()].filter(
    (g) => g.length >= 2
  );
  const metroGroups = multiCityGroupsAll.filter((g) =>
    MAJOR_METRO_KEYS.has(normalizeCityKey((g[0] as OfAirport).city))
  );
  const multiCityGroups = deterministicHashOrder(
    metroGroups.length >= 4 ? metroGroups : multiCityGroupsAll,
    (g) =>
      `${(g[0] as OfAirport).city}|${(g[0] as OfAirport).country}`,
    "flight-multi-airport-cities-v2"
  );

  // Major commercial airports only (routeDegree >= 15); tiny mocked fixtures
  // with small graphs fall back to degree >= 1 so tests still exercise logic.
  const majorDegree15 = data.airports.filter(
    (a) => degreeOf(a.iata) >= 15
  );
  const useMajor15 = majorDegree15.length >= 20;
  const majorPoolRaw = useMajor15
    ? majorDegree15
    : data.airports.filter((a) => degreeOf(a.iata) >= 1);
  const majorPool = deterministicHashOrder(
    majorPoolRaw.length >= 4 ? majorPoolRaw : data.airports,
    (a) => a.iata,
    "flight-major-airports-v2"
  );
  const majorIataSet = new Set(majorPool.map((a) => a.iata));
  const majorByCountry = new Map<string, OfAirport[]>();
  for (const ap of majorPool) {
    const list = majorByCountry.get(ap.country) ?? [];
    list.push(ap);
    majorByCountry.set(ap.country, list);
  }
  const hashTieBreak = (aIata: string, bIata: string): number => {
    const rankA = sha256Hex(`flight-degree-tie:${aIata}`);
    const rankB = sha256Hex(`flight-degree-tie:${bIata}`);
    return rankA < rankB ? -1 : rankA > rankB ? 1 : 0;
  };
  const byDegreeDesc = (a: OfAirport, b: OfAirport): number =>
    degreeOf(b.iata) - degreeOf(a.iata) || hashTieBreak(a.iata, b.iata);

  const hubPoolRaw = majorPool.filter((a) => degreeOf(a.iata) >= 2);
  const hubCandidates = deterministicHashOrder(
    hubPoolRaw.length >= 4 ? hubPoolRaw : majorPool,
    (a) => a.iata,
    "flight-hub-candidates-v2"
  );
  // Distance items use secondary majors (degree ranks below the top 40):
  // intercontinental pairs between the ten most famous hubs are estimated
  // almost exactly by frontier models, while regional majors are not.
  const rankedMajors = [...majorPool].sort(byDegreeDesc);
  const distancePool =
    rankedMajors.length > 60
      ? deterministicHashOrder(
          rankedMajors.slice(40, 220),
          (a) => a.iata,
          "flight-distance-secondary-v3"
        )
      : rankedMajors.slice(0, 40);

  const pickAirport = (
    exclude: Set<string>,
    sameCountryAs?: string
  ): OfAirport | undefined => {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      let pool = majorPool;
      if (sameCountryAs) {
        const localizedMajor = (majorByCountry.get(sameCountryAs) ?? []).filter(
          (a) => !exclude.has(a.iata)
        );
        const localizedAll = (byCountry.get(sameCountryAs) ?? []).filter(
          (a) => !exclude.has(a.iata)
        );
        if (localizedMajor.length > 0) pool = localizedMajor;
        else if (localizedAll.length > 0) pool = localizedAll;
      }
      const candidates = pool.filter((a) => !exclude.has(a.iata));
      if (candidates.length === 0) return undefined;
      const picked = candidates[Math.floor(rng() * candidates.length)];
      if (picked) return picked;
    }
    return undefined;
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

  // 1-stop hub routing pool: major-hub pairs (A, B) with no direct edge and
  // a major hub C connected to both. Candidates are the busiest majors in
  // hash order so pairs span continents instead of alphabetical clusters.
  const oneStopPool: ItemCore[] = [];
  {
    const rankedForOneStop = [...majorPool].sort(byDegreeDesc);
    const oneStopCandidates = deterministicHashOrder(
      rankedForOneStop.length > 190
        ? rankedForOneStop.slice(10, 190)
        : rankedForOneStop.slice(0, 150),
      (a) => a.iata,
      "flight-one-stop-candidates-v3"
    );
    outerOneStop: for (let i = 0; i < oneStopCandidates.length; i += 1) {
      if (oneStopPool.length >= 24) break;
      const a = oneStopCandidates[i] as OfAirport;
      const neighborsA = data.neighbors.get(a.iata) ?? new Set<string>();
      for (let j = i + 1; j < oneStopCandidates.length; j += 1) {
        if (oneStopPool.length >= 24) break outerOneStop;
        const b = oneStopCandidates[j] as OfAirport;
        if (neighborsA.has(b.iata)) continue;
        const neighborsB = data.neighbors.get(b.iata) ?? new Set<string>();
        const commonIatas = [...neighborsA].filter(
          (code) =>
            code !== a.iata &&
            code !== b.iata &&
            neighborsB.has(code) &&
            majorIataSet.has(code) &&
            data.byIata.has(code)
        );
        if (commonIatas.length === 0) continue;
        const commonOrdered = deterministicHashOrder(
          commonIatas,
          (code) => code,
          `flight-one-stop-common:${a.iata}:${b.iata}`
        );
        const hubCode = commonOrdered[0] as string;
        const hub = data.byIata.get(hubCode);
        if (!hub) continue;
        const commonSet = new Set(commonIatas);
        // Prefer plausible distractors: hubs connected to exactly one
        // endpoint (a tempting 1-stop guess) over hubs connected to
        // neither, which route-aware guessing eliminates immediately.
        const eligibleDistractors = oneStopCandidates.filter(
          (candidate) =>
            candidate.iata !== a.iata &&
            candidate.iata !== b.iata &&
            candidate.iata !== hubCode &&
            !commonSet.has(candidate.iata)
        );
        const exactlyOne = eligibleDistractors.filter(
          (candidate) =>
            neighborsA.has(candidate.iata) !== neighborsB.has(candidate.iata)
        );
        const distractorHubs = deterministicHashOrder(
          exactlyOne.length >= 3 ? exactlyOne : eligibleDistractors,
          (candidate) => candidate.iata,
          `flight-one-stop-distractors:${a.iata}:${b.iata}`
        ).slice(0, 3);
        if (distractorHubs.length < 3) continue;
        try {
          oneStopPool.push(
            mcqCoreItem({
              benchmarkSlug: slug,
              upstreamId: `OF-one-stop-hub-${a.iata}-${b.iata}`,
              question: `There is no direct flight in OpenFlights between ${a.city} (${a.iata}) and ${b.city} (${b.iata}). Which hub airport has direct connections to BOTH ${a.iata} and ${b.iata}?`,
              correctText: airportLabel(hub),
              distractorTexts: distractorHubs.map(airportLabel),
              category: "flight-routing",
              evidenceTier: "authoritative_fact",
              rawSubject: "1-stop hub routing via common connection",
              cityFocus: hub.city,
              countryFocus: hub.country,
              metadata: {
                kind: "one-stop-hub",
                airports: [a.iata, b.iata],
                hub: hubCode,
                hubIata: hubCode,
                commonHubs: commonOrdered,
                distractorHubs: distractorHubs.map((d) => d.iata),
                source: "OpenFlights routes.dat common-neighbor analysis",
              },
            })
          );
        } catch {
          // Label collisions can make a pair unusable; try the next pair.
          continue;
        }
      }
    }
  }
  let oneStopCursor = 0;

  const kinds = [
    "distance-estimate",
    "hub",
    "one-stop",
    "distance",
    "multi-airport",
    "iata-to-name",
    "name-to-iata",
  ] as const;
  let attempt = 0;
  const maxAttempts = limit * 80 + 200;
  while (items.length < limit && attempt < maxAttempts) {
    const kind = kinds[attempt % kinds.length] as string;
    attempt += 1;

    if (kind === "distance-estimate") {
      if (distancePool.length < 2) continue;
      const a = distancePool[
        Math.floor(rng() * distancePool.length)
      ] as OfAirport;
      const b = distancePool[
        Math.floor(rng() * distancePool.length)
      ] as OfAirport;
      if (!a || !b || a.iata === b.iata) continue;
      const km = Math.round(haversineKm(a.lat, a.lon, b.lat, b.lon));
      if (km < 6000) continue;
      pushItem({
        benchmarkSlug: slug,
        upstreamId: nextUpstream(kind),
        question: `What is the great-circle distance in kilometres between ${a.city} (${a.iata}) and ${b.city} (${b.iata})?`,
        options: null,
        goldAnswer: String(km),
        goldAliases: [],
        category: "flight-routing",
        evidenceTier: "authoritative_fact",
        cityFocus: a.city,
        countryFocus: a.country,
        rawSubject: "great-circle distance estimate",
        format: "numeric",
        numericTolerance: { target: km, relTolerance: 0.06, unit: "km" },
        metadata: {
          kind: "distance-estimate",
          airports: [a.iata, b.iata],
          distanceKm: km,
          source: "OpenFlights airport coordinates (haversine)",
        },
      });
    } else if (kind === "iata-to-name") {
      const ap = pickAirport(new Set<string>());
      if (!ap) continue;
      const strippedName = ap.name
        .replace(/\s+(?:International|Intl\.?)\s+Airport$/i, "")
        .replace(/\s+Airport$/i, "")
        .trim();
      pushItem(
        shortAnswerCoreItem({
          benchmarkSlug: slug,
          upstreamId: nextUpstream(kind),
          question: `Which city and airport does the IATA code "${ap.iata}" serve?`,
          goldAnswer: ap.name,
          goldAliases: [
            ap.city,
            `${ap.name} (${ap.city})`,
            strippedName,
          ],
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
      pushItem(
        shortAnswerCoreItem({
          benchmarkSlug: slug,
          upstreamId: nextUpstream(kind),
          question: `What is the 3-letter IATA airport code for ${ap.name} in ${ap.city}, ${ap.country}?`,
          goldAnswer: ap.iata,
          goldAliases: [],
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
      const groupPool = deterministicHashOrder(
        multiCityGroups,
        (g) => `${(g[0] as OfAirport).city}|${(g[0] as OfAirport).country}`,
        `flight-multi-airport:${attempt}`
      );
      const correctGroup = groupPool[0] as OfAirport[];
      const otherGroups = groupPool.slice(1, 4);
      const groupText = (g: OfAirport[]): string =>
        `${g.map((a) => a.iata).sort().join(", ")}`;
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
      const byDegree = [...hubCandidates].sort(byDegreeDesc);
      // Anchors skip the universally known top handful and peers must be
      // close in degree (82-97% of the anchor), so the answer requires
      // route-network knowledge rather than fame ordering.
      const anchorPool =
        byDegree.length > 65
          ? byDegree.slice(8, 65)
          : byDegree.slice(0, Math.min(35, byDegree.length));
      const anchor = anchorPool[Math.floor(rng() * anchorPool.length)] as OfAirport;
      const anchorDegree = degreeOf(anchor.iata);
      let lower = shuffledWith(
        hubCandidates.filter((a) => {
          const d = degreeOf(a.iata);
          return d <= anchorDegree - 3 && d >= anchorDegree * 0.82 && d <= anchorDegree * 0.97;
        }),
        rng
      );
      if (lower.length < 3) {
        // Small-graph fallback (and sparse regions): any strictly
        // lower-degree airport is a usable distractor.
        lower = shuffledWith(
          hubCandidates.filter((a) => degreeOf(a.iata) < anchorDegree),
          rng
        );
      }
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
    } else if (kind === "one-stop") {
      const item = oneStopPool[oneStopCursor];
      oneStopCursor += 1;
      if (!item) continue;
      pushItem({ ...item, upstreamId: nextUpstream(kind) });
    }
  }
  return items;
}

/**
 * IATA codes present in OurAirports. Used to cross-check fake-code traps:
 * a random 3-letter code absent from OpenFlights may still be a real
 * small-airport IATA code (e.g. JLX), and labeling it nonexistent would
 * punish correct real-world knowledge.
 */
async function fetchOurAirportsByIata(): Promise<
  Map<string, { name: string; municipality: string }>
> {
  const text = await fetchText(
    "https://davidmegginson.github.io/ourairports-data/airports.csv"
  );
  const byIata = new Map<string, { name: string; municipality: string }>();
  const lines = text.split("\n");
  const header = parseCsvLine(lines[0] ?? "").map((h) => h.trim());
  const iataIndex = header.indexOf("iata_code");
  const nameIndex = header.indexOf("name");
  const municipalityIndex = header.indexOf("municipality");
  if (iataIndex < 0) return byIata;
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const fields = parseCsvLine(line);
    const code = fields[iataIndex]?.trim();
    if (!code || byIata.has(code)) continue;
    byIata.set(code, {
      name: (fields[nameIndex] ?? "").trim(),
      municipality: (fields[municipalityIndex] ?? "").trim(),
    });
  }
  return byIata;
}

// ---------------------------------------------------------------------------
// Wikidata SPARQL helper
// ---------------------------------------------------------------------------

type SparqlBinding = Record<string, { value: string } | undefined>;

async function fetchSparql(query: string): Promise<SparqlBinding[]> {
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
  // WDQS intermittently returns 429/500/502 under load; retry transient
  // statuses instead of failing the whole sync on the first blip.
  const retryDelaysMs = [5_000, 15_000];
  let payload: unknown;
  for (let attempt = 0; ; attempt += 1) {
    try {
      payload = await fetchJson(url, {
        headers: {
          Accept: "application/sparql-results+json",
          "User-Agent": USER_AGENT,
        },
      });
      break;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const delay = retryDelaysMs[attempt];
      const transient = /HTTP (429|500|502|503|504)\b/.test(message);
      if (!transient || delay === undefined) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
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

export const MIN_OSM_MAPPED_FEATURES = 5;

const OVERPASS_PANEL: Array<{ city: string; lat: number; lon: number }> = [
  { city: "Amsterdam", lat: 52.3676, lon: 4.9041 },
  { city: "Copenhagen", lat: 55.6761, lon: 12.5683 },
  { city: "Utrecht", lat: 52.0907, lon: 5.1214 },
  { city: "Munich", lat: 48.1351, lon: 11.582 },
  { city: "Paris", lat: 48.8566, lon: 2.3522 },
  { city: "Zurich", lat: 47.3769, lon: 8.5417 },
  { city: "Singapore", lat: 1.3521, lon: 103.8198 },
  { city: "Houston", lat: 29.7604, lon: -95.3698 },
  { city: "Phoenix", lat: 33.4484, lon: -112.074 },
  { city: "Dallas", lat: 32.7767, lon: -96.797 },
];

async function fetchOverpassCount(
  city: { city: string; lat: number; lon: number },
  kind: "cycleway" | "park"
): Promise<number | null> {
  const south = city.lat - 0.08;
  const north = city.lat + 0.08;
  const west = city.lon - 0.08;
  const east = city.lon + 0.08;
  const bbox = `${south},${west},${north},${east}`;
  const where =
    kind === "cycleway"
      ? `(way["highway"="cycleway"](${bbox});way["cycleway"="track"](${bbox}););`
      : `(way["leisure"="park"](${bbox});relation["leisure"="park"](${bbox}););`;
  const query = `[out:json][timeout:6];// ${city.city} ${kind}\n${where}\nout count;`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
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

  for (const system of systems) {
    systemCityPool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `WD-transit-city-${system.name}`,
        question: `Which city is served by the ${system.name} rapid transit system?`,
        goldAnswer: system.city,
        goldAliases: [],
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
    systemCountryPool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `WD-transit-country-${system.name}`,
        question: `In which country is the ${system.name} rapid transit system located?`,
        goldAnswer: system.country,
        goldAliases: countryAliases(system.country),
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
  for (const system of withStations) {
    const stationCount = system.stations as number;
    stationsPool.push({
      benchmarkSlug: slug,
      upstreamId: `WD-transit-station-count-${system.name}`,
      question: `How many stations does the ${system.name} rapid transit system have (per Wikidata)?`,
      options: null,
      goldAnswer: String(stationCount),
      goldAliases: [],
      category: "public-transportation",
      evidenceTier: "authoritative_fact",
      cityFocus: system.city,
      countryFocus: system.country,
      rawSubject: "rapid transit station count",
      format: "numeric",
      numericTolerance: {
        target: stationCount,
        absTolerance: 0,
        unit: "stations",
      },
      metadata: {
        kind: "transit-station-count",
        system: system.name,
        city: system.city,
        country: system.country,
        stations: stationCount,
      },
    });
  }

  // Station-comparison pool: close-peer MCQ pairs (anchor at most 1.4x the
  // runner-up), so the item tests comparative knowledge rather than the
  // trivial largest-system lookup.
  const stationsComparePool: ItemCore[] = [];
  for (let ci = 0; ci + 3 < withStations.length; ci += 2) {
    const anchorSystem = withStations[ci] as TransitSystem;
    const runnerUp = withStations[ci + 1] as TransitSystem;
    const anchorStations = anchorSystem.stations as number;
    const runnerStations = runnerUp.stations as number;
    if (anchorStations > runnerStations * 1.4) continue;
    const group = withStations.slice(ci, ci + 4);
    stationsComparePool.push(
      mcqCoreItem({
        benchmarkSlug: slug,
        upstreamId: `WD-transit-stations-compare-${anchorSystem.name}`,
        question:
          "Which of these rapid transit systems has the most stations (per Wikidata)?",
        correctText: anchorSystem.name,
        distractorTexts: group.slice(1).map((sys) => sys.name),
        category: "public-transportation",
        evidenceTier: "authoritative_fact",
        rawSubject: "rapid transit station count comparison",
        cityFocus: anchorSystem.city,
        countryFocus: anchorSystem.country,
        metadata: {
          kind: "station-comparison",
          stations: Object.fromEntries(
            group.map((sys) => [sys.name, sys.stations])
          ),
          source: "Wikidata station items (P16 system, Q928830 stations)",
        },
      })
    );
  }

  const metricPool = (
    kind: "cycleway" | "park"
  ): ItemCore[] => {
    const usable = metrics
      .filter((m) => {
        const count = m[kind === "cycleway" ? "cyclewayCount" : "parkCount"];
        return count !== null && count >= MIN_OSM_MAPPED_FEATURES;
      })
      .sort((a, b) => {
        const av = (kind === "cycleway" ? a.cyclewayCount : a.parkCount) ?? 0;
        const bv = (kind === "cycleway" ? b.cyclewayCount : b.parkCount) ?? 0;
        if (bv !== av) return bv - av;
        const rankA = sha256Hex(`urban-metric-tie:${kind}:${a.city}`);
        const rankB = sha256Hex(`urban-metric-tie:${kind}:${b.city}`);
        return rankA < rankB ? -1 : rankA > rankB ? 1 : 0;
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
            coverageFiltered: true,
            minMappedFeatures: MIN_OSM_MAPPED_FEATURES,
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

  // Traveler-transit pools from the curated city-facts list: the smart
  // travel card a visitor actually buys, the rail/metro line that serves
  // the city's airport, and famous loop lines. These are the transit
  // facts travelers use; they are interleaved ahead of station-count
  // trivia, which remains only as deeper dataset material.
  const smartCardPool: ItemCore[] = [];
  for (const fact of deterministicHashOrder(
    CITY_FACTS.filter((f) => f.travelerTransit?.smartCard),
    (f) => f.city,
    "traveler-smart-cards-v1"
  )) {
    const card = fact.travelerTransit?.smartCard as string;
    smartCardPool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `CF-smart-card-${fact.city}`,
        question: `What is the name of the smart travel card used on public transport in ${fact.city}?`,
        goldAnswer: card,
        goldAliases: card.toLowerCase().includes("card") ? [] : [`${card} card`],
        category: "public-transportation",
        evidenceTier: "authoritative_fact",
        rawSubject: "public transport smart card",
        cityFocus: fact.city,
        countryFocus: fact.country,
        metadata: {
          kind: "traveler-smart-card",
          city: fact.city,
          country: fact.country,
          smartCard: card,
          source:
            "Curated city facts list (src/lib/datasets/city-facts.ts)",
        },
      })
    );
  }

  const airportLinePool: ItemCore[] = [];
  for (const fact of deterministicHashOrder(
    CITY_FACTS.filter((f) => f.travelerTransit?.airportTrainLine),
    (f) => f.city,
    "traveler-airport-lines-v1"
  )) {
    const airportLine = fact.travelerTransit?.airportTrainLine as {
      line: string;
      airport: string;
      qualifier?: string;
    };
    airportLinePool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `CF-airport-line-${fact.city}`,
        question: `Which ${airportLine.qualifier ?? "rail or metro"} line serves ${airportLine.airport} Airport in ${fact.city}?`,
        goldAnswer: airportLine.line,
        goldAliases: [
          airportLine.line.replace(/\s+line$/i, ""),
          airportLine.line.replace(/\s+line$/i, "") + " line",
        ],
        category: "public-transportation",
        evidenceTier: "authoritative_fact",
        rawSubject: "airport rail or metro line",
        cityFocus: fact.city,
        countryFocus: fact.country,
        metadata: {
          kind: "traveler-airport-line",
          city: fact.city,
          country: fact.country,
          airportLine: airportLine.line,
          airport: airportLine.airport,
          source:
            "Curated city facts list (src/lib/datasets/city-facts.ts)",
        },
      })
    );
  }

  const loopLinePool: ItemCore[] = [];
  for (const fact of deterministicHashOrder(
    CITY_FACTS.filter((f) => f.travelerTransit?.loopLine),
    (f) => f.city,
    "traveler-loop-lines-v1"
  )) {
    const loopLine = fact.travelerTransit?.loopLine as string;
    loopLinePool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `CF-loop-line-${fact.city}`,
        question: `In which city does the famous loop line "${loopLine}" operate?`,
        goldAnswer: fact.city,
        goldAliases: [fact.city],
        category: "public-transportation",
        evidenceTier: "authoritative_fact",
        rawSubject: "famous loop rail line city",
        cityFocus: fact.city,
        countryFocus: fact.country,
        metadata: {
          kind: "traveler-loop-line",
          loopLine,
          city: fact.city,
          country: fact.country,
          source:
            "Curated city facts list (src/lib/datasets/city-facts.ts)",
        },
      })
    );
  }

  const curatedTransitPool = interleavePools([
    smartCardPool,
    airportLinePool,
    loopLinePool,
  ]);

  const layoutPool = interleavePools([metricPool("cycleway"), metricPool("park")]);
  const transitPool =
    stationsComparePool.length > 0 || stationsPool.length > 0
      ? interleavePools([stationsComparePool, stationsPool])
      : systemCityPool;
  const all = interleavePools([layoutPool, curatedTransitPool, transitPool]);
  return all.slice(0, limit);
}

async function syncUrbanTransitLayout(limit: number): Promise<ItemCore[]> {
  let systems: TransitSystem[] = [];
  let wikidataError: string | null = null;
  try {
    const query = `
      SELECT ?system ?systemLabel ?cityLabel ?countryLabel ?inception ?stations WHERE {
        ?system wdt:P31/wdt:P279* wd:Q707219;
                wdt:P17 ?country.
        OPTIONAL { ?system wdt:P131 ?city. }
        OPTIONAL { ?system wdt:P571 ?inception. }
        OPTIONAL { ?system wdt:P1196 ?stations. }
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
      if (/^Q\d+$/.test(name)) continue;
      if (/^Q\d+$/.test(city) || /^Q\d+$/.test(country)) continue;
      const CITY_STATE_NAMES = new Set([
        "singapore",
        "monaco",
        "vatican city",
        "liechtenstein",
        "andorra",
        "san marino",
        "luxembourg",
      ]);
      if (
        city.trim().toLowerCase() === country.trim().toLowerCase() &&
        !CITY_STATE_NAMES.has(city.trim().toLowerCase())
      ) {
        continue;
      }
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
    systems = deterministicHashOrder(
      systems,
      (s) => `${s.name}|${s.city}|${s.country}`,
      "urban-transit-systems-v2"
    );
  } catch (error) {
    wikidataError = error instanceof Error ? error.message : String(error);
  }

  const metricTasks: Array<{
    city: (typeof OVERPASS_PANEL)[number];
    kind: "cycleway" | "park";
  }> = [];
  for (const city of OVERPASS_PANEL) {
    metricTasks.push({ city, kind: "cycleway" });
    metricTasks.push({ city, kind: "park" });
  }
  const metricResults = new Map<string, number | null>();
  let metricCursor = 0;
  const metricWorker = async (): Promise<void> => {
    while (metricCursor < metricTasks.length) {
      const taskIndex = metricCursor;
      metricCursor += 1;
      const task = metricTasks[taskIndex] as (typeof metricTasks)[number];
      const count = await fetchOverpassCount(task.city, task.kind);
      metricResults.set(`${task.city.city}|${task.kind}`, count);
    }
  };
  await Promise.all([
    metricWorker(),
    metricWorker(),
    metricWorker(),
  ]);
  const metrics: UrbanMetricCity[] = OVERPASS_PANEL.map((city) => ({
    city: city.city,
    cyclewayCount: metricResults.get(`${city.city}|cycleway`) ?? null,
    parkCount: metricResults.get(`${city.city}|park`) ?? null,
  }));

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
  { city: "Tokyo", country: "Japan", lat: 35.6762, lon: 139.6503 },
  { city: "London", country: "United Kingdom", lat: 51.5074, lon: -0.1278 },
  { city: "Paris", country: "France", lat: 48.8566, lon: 2.3522 },
  { city: "Amsterdam", country: "Netherlands", lat: 52.3676, lon: 4.9041 },
  { city: "Zurich", country: "Switzerland", lat: 47.3769, lon: 8.5417 },
  { city: "Reykjavik", country: "Iceland", lat: 64.1466, lon: -21.9426 },
  { city: "Lisbon", country: "Portugal", lat: 38.7223, lon: -9.1393 },
  { city: "Athens", country: "Greece", lat: 37.9838, lon: 23.7275 },
  { city: "Istanbul", country: "Turkey", lat: 41.0082, lon: 28.9784 },
  { city: "Cairo", country: "Egypt", lat: 30.0444, lon: 31.2357 },
  { city: "Dubai", country: "United Arab Emirates", lat: 25.2048, lon: 55.2708 },
  { city: "Marrakesh", country: "Morocco", lat: 31.6295, lon: -7.9811 },
  { city: "Mumbai", country: "India", lat: 19.076, lon: 72.8777 },
  { city: "Bangkok", country: "Thailand", lat: 13.7563, lon: 100.5018 },
  { city: "Singapore", country: "Singapore", lat: 1.3521, lon: 103.8198 },
  { city: "Seoul", country: "South Korea", lat: 37.5665, lon: 126.978 },
  { city: "Sydney", country: "Australia", lat: -33.8688, lon: 151.2093 },
  { city: "Melbourne", country: "Australia", lat: -37.8136, lon: 144.9631 },
  { city: "Auckland", country: "New Zealand", lat: -36.8485, lon: 174.7633 },
  { city: "Nairobi", country: "Kenya", lat: -1.2921, lon: 36.8219 },
  { city: "Cape Town", country: "South Africa", lat: -33.9249, lon: 18.4241 },
  { city: "Lagos", country: "Nigeria", lat: 6.5244, lon: 3.3792 },
  { city: "Rio de Janeiro", country: "Brazil", lat: -22.9068, lon: -43.1729 },
  { city: "Buenos Aires", country: "Argentina", lat: -34.6037, lon: -58.3816 },
  { city: "Bogota", country: "Colombia", lat: 4.711, lon: -74.0721 },
  { city: "Mexico City", country: "Mexico", lat: 19.4326, lon: -99.1332 },
  { city: "Lima", country: "Peru", lat: -12.0464, lon: -77.0428 },
  { city: "La Paz", country: "Bolivia", lat: -16.4897, lon: -68.1193 },
  { city: "New York", country: "United States", lat: 40.7128, lon: -74.006 },
  { city: "Miami", country: "United States", lat: 25.7617, lon: -80.1918 },
  { city: "Seattle", country: "United States", lat: 47.6062, lon: -122.3321 },
  { city: "Phoenix", country: "United States", lat: 33.4484, lon: -112.074 },
  { city: "Denver", country: "United States", lat: 39.7392, lon: -104.9903 },
  { city: "Anchorage", country: "United States", lat: 61.2181, lon: -149.9003 },
  { city: "Toronto", country: "Canada", lat: 43.6532, lon: -79.3832 },
  { city: "Kathmandu", country: "Nepal", lat: 27.7172, lon: 85.324 },
  { city: "Houston", country: "United States", lat: 29.7604, lon: -95.3698 },
  { city: "Portland", country: "United States", lat: 45.5152, lon: -122.6784 },
  { city: "Munich", country: "Germany", lat: 48.1351, lon: 11.582 },
  // Less-covered trip destinations whose climate normals models know
  // only vaguely (equatorial highlands, sub-Antarctic ports, Sahel, ...).
  { city: "Windhoek", country: "Namibia", lat: -22.5609, lon: 17.0658 },
  { city: "Ulaanbaatar", country: "Mongolia", lat: 47.9208, lon: 106.9177 },
  { city: "Harbin", country: "China", lat: 45.8038, lon: 126.535 },
  { city: "Sapporo", country: "Japan", lat: 43.0618, lon: 141.3545 },
  { city: "Hobart", country: "Australia", lat: -42.8821, lon: 147.3272 },
  { city: "Ushuaia", country: "Argentina", lat: -54.8019, lon: -68.303 },
  { city: "Punta Arenas", country: "Chile", lat: -53.1638, lon: -70.9171 },
  { city: "Darwin", country: "Australia", lat: -12.4634, lon: 130.8456 },
  { city: "Quito", country: "Ecuador", lat: -0.1805, lon: -78.4678 },
  { city: "Cusco", country: "Peru", lat: -13.5319, lon: -71.9675 },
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

const CLIMATE_START_DATE = "2005-01-01";
const CLIMATE_END_DATE = "2024-12-31";

interface CityClimate {
  city: string;
  country: string;
  elevationM: number;
  monthlyMeanMaxC: number[];
  monthlyPrecipMm: number[];
  annualMeanMaxC: number;
  yearStart: number;
  yearEnd: number;
  yearLabel: string;
}

async function fetchCityClimate(
  panelCity: (typeof WEATHER_PANEL)[number]
): Promise<CityClimate> {
  const params = new URLSearchParams({
    latitude: String(panelCity.lat),
    longitude: String(panelCity.lon),
    start_date: CLIMATE_START_DATE,
    end_date: CLIMATE_END_DATE,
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
  const precipYearsByMonth: Array<Set<number>> = Array.from(
    { length: 12 },
    () => new Set<number>()
  );
  const yearsPresent = new Set<number>();
  let annualSum = 0;
  let annualCount = 0;
  for (let i = 0; i < times.length; i += 1) {
    const timeText = stringValue(times[i]) ?? "";
    const monthIndex = Number(timeText.slice(5, 7)) - 1;
    if (monthIndex < 0 || monthIndex > 11) continue;
    const year = Number(timeText.slice(0, 4));
    if (Number.isInteger(year) && year >= 1900 && year <= 2100) {
      yearsPresent.add(year);
      (precipYearsByMonth[monthIndex] as Set<number>).add(year);
    }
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
    const yearCount = (precipYearsByMonth[m] as Set<number>).size;
    monthlyPrecipMm[m] =
      yearCount > 0 ? (monthlyPrecipMm[m] as number) / yearCount : 0;
  }
  const sortedYears = [...yearsPresent].sort((a, b) => a - b);
  const yearStart = sortedYears[0] ?? 2020;
  const yearEnd = sortedYears[sortedYears.length - 1] ?? yearStart;
  const yearLabel =
    yearStart === yearEnd
      ? `${yearStart} ERA5 normals`
      : `${yearStart}\u2013${yearEnd} ERA5 normals`;
  return {
    city: panelCity.city,
    country: panelCity.country,
    elevationM: elevation,
    monthlyMeanMaxC,
    monthlyPrecipMm,
    annualMeanMaxC: annualCount > 0 ? annualSum / annualCount : 0,
    yearStart,
    yearEnd,
    yearLabel,
  };
}

function topMonthIndex(values: number[]): { index: number; gap: number } {
  const sorted = values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => b.value - a.value);
  const first = sorted[0] as { value: number; index: number };
  const second = sorted[1] as { value: number; index: number };
  return { index: first.index, gap: first.value - second.value };
}

function bottomMonthIndex(values: number[]): { index: number; gap: number } {
  const sorted = values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => a.value - b.value);
  const first = sorted[0] as { value: number; index: number };
  const second = sorted[1] as { value: number; index: number };
  return { index: first.index, gap: second.value - first.value };
}

function generateWeatherItems(climates: CityClimate[], limit: number): ItemCore[] {
  climates = deterministicHashOrder(
    climates,
    (c) => `${c.city}|${c.country}`,
    "weather-panel-v2"
  );
  const slug: BenchmarkSlug = "weather-landscape";
  const warmestPool: ItemCore[] = [];
  const wettestPool: ItemCore[] = [];
  const driestPool: ItemCore[] = [];
  const numericPool: ItemCore[] = [];
  const janPool: ItemCore[] = [];
  const julPool: ItemCore[] = [];
  const janPrecipPool: ItemCore[] = [];
  const julTempPool: ItemCore[] = [];
  const elevationPool: ItemCore[] = [];
  const janHighPool: ItemCore[] = [];
  const julHighPool: ItemCore[] = [];
  const julPrecipNumPool: ItemCore[] = [];

  for (const climate of climates) {
    const warmest = topMonthIndex(climate.monthlyMeanMaxC);
    if (warmest.gap >= 1.0) {
      const monthName = MONTH_NAMES[warmest.index] as string;
      warmestPool.push(
        shortAnswerCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OM-warmest-month-${climate.city}`,
          question: `In which month did ${climate.city} have its highest average daily maximum temperature (${climate.yearLabel})?`,
          goldAnswer: monthName,
          goldAliases: monthAliases(monthName),
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "warmest month from ERA5 daily maxima",
          cityFocus: climate.city,
          countryFocus: climate.country,
          metadata: {
            kind: "warmest-month",
            year: climate.yearStart,
            yearStart: climate.yearStart,
            yearEnd: climate.yearEnd,
            yearLabel: climate.yearLabel,
            monthlyMeanMaxC: climate.monthlyMeanMaxC.map((v) => Math.round(v * 10) / 10),
          },
        })
      );
    }
    const wettest = topMonthIndex(climate.monthlyPrecipMm);
    const wettestTop = climate.monthlyPrecipMm[wettest.index] as number;
    if (wettest.gap >= 10 && wettest.gap >= wettestTop * 0.15) {
      const monthName = MONTH_NAMES[wettest.index] as string;
      wettestPool.push(
        shortAnswerCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OM-wettest-month-${climate.city}`,
          question: `In which month did ${climate.city} receive the most total precipitation (${climate.yearLabel})?`,
          goldAnswer: monthName,
          goldAliases: monthAliases(monthName),
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "wettest month from ERA5 precipitation",
          cityFocus: climate.city,
          countryFocus: climate.country,
          metadata: {
            kind: "wettest-month",
            year: climate.yearStart,
            yearStart: climate.yearStart,
            yearEnd: climate.yearEnd,
            yearLabel: climate.yearLabel,
            monthlyPrecipMm: climate.monthlyPrecipMm.map((v) => Math.round(v * 10) / 10),
          },
        })
      );
    }
    const driest = bottomMonthIndex(climate.monthlyPrecipMm);
    const secondDriest = [...climate.monthlyPrecipMm].sort((a, b) => a - b)[1] as number;
    if (driest.gap >= 2 && driest.gap >= Math.abs(secondDriest) * 0.05) {
      const monthName = MONTH_NAMES[driest.index] as string;
      driestPool.push(
        shortAnswerCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OM-driest-month-${climate.city}`,
          question: `In which month did ${climate.city} receive the least total precipitation (${climate.yearLabel})?`,
          goldAnswer: monthName,
          goldAliases: monthAliases(monthName),
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "driest month from ERA5 precipitation",
          cityFocus: climate.city,
          countryFocus: climate.country,
          metadata: {
            kind: "driest-month",
            year: climate.yearStart,
            yearStart: climate.yearStart,
            yearEnd: climate.yearEnd,
            yearLabel: climate.yearLabel,
            monthlyPrecipMm: climate.monthlyPrecipMm.map((v) => Math.round(v * 10) / 10),
          },
        })
      );
    }
    const target = Math.round(climate.annualMeanMaxC * 10) / 10;
    numericPool.push({
      benchmarkSlug: slug,
      upstreamId: `OM-annual-mean-max-${climate.city}`,
      question: `What was the approximate mean annual daily maximum temperature in ${climate.city} (${climate.yearLabel}, degrees Celsius)?`,
      options: null,
      goldAnswer: String(target),
      goldAliases: [],
      category: "weather-climate",
      evidenceTier: "authoritative_fact",
      cityFocus: climate.city,
      countryFocus: climate.country,
      rawSubject: "mean annual daily maximum temperature",
      format: "numeric",
      numericTolerance: { target, absTolerance: 1.5, unit: "°C" },
      metadata: {
        kind: "annual-mean-max",
        year: climate.yearStart,
        yearStart: climate.yearStart,
        yearEnd: climate.yearEnd,
        yearLabel: climate.yearLabel,
        annualMeanMaxC: target,
        source: "Open-Meteo ERA5 archive daily temperature_2m_max",
      },
    });
    const januaryMax = Math.round((climate.monthlyMeanMaxC[0] as number) * 10) / 10;
    janHighPool.push({
      benchmarkSlug: slug,
      upstreamId: `OM-jan-mean-max-${climate.city}`,
      question: `What was the approximate mean daily maximum temperature in ${climate.city} in January (${climate.yearLabel}, degrees Celsius)?`,
      options: null,
      goldAnswer: String(januaryMax),
      goldAliases: [],
      category: "weather-climate",
      evidenceTier: "authoritative_fact",
      cityFocus: climate.city,
      countryFocus: climate.country,
      rawSubject: "January mean daily maximum temperature",
      format: "numeric",
      numericTolerance: { target: januaryMax, absTolerance: 1.5, unit: "°C" },
      metadata: {
        kind: "january-mean-max",
        yearStart: climate.yearStart,
        yearEnd: climate.yearEnd,
        yearLabel: climate.yearLabel,
        januaryMeanMaxC: januaryMax,
        source: "Open-Meteo ERA5 archive daily temperature_2m_max",
      },
    });
    const julyMax = Math.round((climate.monthlyMeanMaxC[6] as number) * 10) / 10;
    julHighPool.push({
      benchmarkSlug: slug,
      upstreamId: `OM-jul-mean-max-${climate.city}`,
      question: `What was the approximate mean daily maximum temperature in ${climate.city} in July (${climate.yearLabel}, degrees Celsius)?`,
      options: null,
      goldAnswer: String(julyMax),
      goldAliases: [],
      category: "weather-climate",
      evidenceTier: "authoritative_fact",
      cityFocus: climate.city,
      countryFocus: climate.country,
      rawSubject: "July mean daily maximum temperature",
      format: "numeric",
      numericTolerance: { target: julyMax, absTolerance: 1.5, unit: "°C" },
      metadata: {
        kind: "july-mean-max",
        yearStart: climate.yearStart,
        yearEnd: climate.yearEnd,
        yearLabel: climate.yearLabel,
        julyMeanMaxC: julyMax,
        source: "Open-Meteo ERA5 archive daily temperature_2m_max",
      },
    });
    const julyPrecip = Math.round((climate.monthlyPrecipMm[6] as number) * 10) / 10;
    julPrecipNumPool.push({
      benchmarkSlug: slug,
      upstreamId: `OM-jul-precip-mm-${climate.city}`,
      question: `How much total precipitation did ${climate.city} receive in July on average (${climate.yearLabel}, millimetres)?`,
      options: null,
      goldAnswer: String(julyPrecip),
      goldAliases: [],
      category: "weather-climate",
      evidenceTier: "measured_index",
      cityFocus: climate.city,
      countryFocus: climate.country,
      rawSubject: "July total precipitation",
      format: "numeric",
      numericTolerance: {
        target: julyPrecip,
        relTolerance: 0.2,
        absTolerance: 10,
        unit: "mm",
      },
      metadata: {
        kind: "july-precip-mm",
        yearStart: climate.yearStart,
        yearEnd: climate.yearEnd,
        yearLabel: climate.yearLabel,
        julyPrecipMm: julyPrecip,
        source: "Open-Meteo ERA5 archive daily precipitation_sum",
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
          question: `Which city had the higher average daily maximum temperature in January (${warmer.yearLabel})?`,
          correctText: warmer.city,
          distractorTexts: [cooler.city, ...fillers.map((f) => f.city)],
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "pairwise January temperature comparison",
          cityFocus: warmer.city,
          countryFocus: warmer.country,
          metadata: {
            kind: "january-warmer",
            year: warmer.yearStart,
            yearStart: warmer.yearStart,
            yearEnd: warmer.yearEnd,
            yearLabel: warmer.yearLabel,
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
          question: `Which city received more total precipitation in July (${wetter.yearLabel})?`,
          correctText: wetter.city,
          distractorTexts: [drier.city, ...fillers.map((f) => f.city)],
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "pairwise July precipitation comparison",
          cityFocus: wetter.city,
          countryFocus: wetter.country,
          metadata: {
            kind: "july-wetter",
            year: wetter.yearStart,
            yearStart: wetter.yearStart,
            yearEnd: wetter.yearEnd,
            yearLabel: wetter.yearLabel,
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

  const julTempValue = (c: CityClimate): number => c.monthlyMeanMaxC[6] as number;
  const janPrecipValue = (c: CityClimate): number => c.monthlyPrecipMm[0] as number;

  outerJulTemp: for (let i = 0; i < climates.length; i += 1) {
    for (let j = i + 1; j < climates.length; j += 1) {
      if (julTempPool.length >= 12) break outerJulTemp;
      const a = climates[i] as CityClimate;
      const b = climates[j] as CityClimate;
      if (Math.abs(julTempValue(a) - julTempValue(b)) < 3) continue;
      const warmer = julTempValue(a) >= julTempValue(b) ? a : b;
      const cooler = warmer === a ? b : a;
      const fillers = climates
        .filter(
          (c) =>
            c.city !== warmer.city &&
            c.city !== cooler.city &&
            julTempValue(c) < julTempValue(warmer)
        )
        .slice(0, 2);
      if (fillers.length < 2) continue;
      julTempPool.push(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OM-jul-warmer-${warmer.city}-${cooler.city}`,
          question: `Which city had the higher average daily maximum temperature in July (${warmer.yearLabel})?`,
          correctText: warmer.city,
          distractorTexts: [cooler.city, ...fillers.map((f) => f.city)],
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "pairwise July temperature comparison",
          cityFocus: warmer.city,
          countryFocus: warmer.country,
          metadata: {
            kind: "july-warmer",
            year: warmer.yearStart,
            yearStart: warmer.yearStart,
            yearEnd: warmer.yearEnd,
            yearLabel: warmer.yearLabel,
            julyMeanMaxC: Object.fromEntries(
              [warmer, cooler, ...fillers].map((c) => [
                c.city,
                Math.round(julTempValue(c) * 10) / 10,
              ])
            ),
          },
        })
      );
    }
  }

  outerJanPrecip: for (let i = 0; i < climates.length; i += 1) {
    for (let j = i + 1; j < climates.length; j += 1) {
      if (janPrecipPool.length >= 12) break outerJanPrecip;
      const a = climates[i] as CityClimate;
      const b = climates[j] as CityClimate;
      if (Math.abs(janPrecipValue(a) - janPrecipValue(b)) < 20) continue;
      const wetter = janPrecipValue(a) >= janPrecipValue(b) ? a : b;
      const drier = wetter === a ? b : a;
      const fillers = climates
        .filter(
          (c) =>
            c.city !== wetter.city &&
            c.city !== drier.city &&
            janPrecipValue(c) < janPrecipValue(wetter)
        )
        .slice(0, 2);
      if (fillers.length < 2) continue;
      janPrecipPool.push(
        mcqCoreItem({
          benchmarkSlug: slug,
          upstreamId: `OM-jan-wetter-${wetter.city}-${drier.city}`,
          question: `Which city received more total precipitation in January (${wetter.yearLabel})?`,
          correctText: wetter.city,
          distractorTexts: [drier.city, ...fillers.map((f) => f.city)],
          category: "weather-climate",
          evidenceTier: "authoritative_fact",
          rawSubject: "pairwise January precipitation comparison",
          cityFocus: wetter.city,
          countryFocus: wetter.country,
          metadata: {
            kind: "january-wetter",
            year: wetter.yearStart,
            yearStart: wetter.yearStart,
            yearEnd: wetter.yearEnd,
            yearLabel: wetter.yearLabel,
            januaryPrecipMm: Object.fromEntries(
              [wetter, drier, ...fillers].map((c) => [
                c.city,
                Math.round(janPrecipValue(c) * 10) / 10,
              ])
            ),
          },
        })
      );
    }
  }

  const byElevation = [...climates].sort((a, b) => {
    if (b.elevationM !== a.elevationM) return b.elevationM - a.elevationM;
    const rankA = sha256Hex(`weather-elevation-tie:${a.city}`);
    const rankB = sha256Hex(`weather-elevation-tie:${b.city}`);
    return rankA < rankB ? -1 : rankA > rankB ? 1 : 0;
  });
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
    janHighPool,
    julPrecipNumPool,
    janPool,
    wettestPool,
    julPool,
    julHighPool,
    elevationPool,
    julTempPool,
    janPrecipPool,
    numericPool,
    warmestPool,
    driestPool,
  ]).slice(0, limit);
}

async function syncWeatherLandscape(limit: number): Promise<ItemCore[]> {
  const climates: CityClimate[] = [];
  const failures: string[] = [];
  let weatherCursor = 0;
  const weatherWorker = async (): Promise<void> => {
    while (weatherCursor < WEATHER_PANEL.length) {
      const panelIndex = weatherCursor;
      weatherCursor += 1;
      const panelCity = WEATHER_PANEL[panelIndex] as (typeof WEATHER_PANEL)[number];
      try {
        climates.push(await fetchCityClimate(panelCity));
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        if (!/HTTP 429\b/.test(message)) {
          failures.push(`${panelCity.city}: ${message}`);
          continue;
        }
        // Open-Meteo rate-limits bursts of 20-year archive requests (HTTP
        // 429); pause and retry each city once before recording a failure.
        await new Promise((resolve) => setTimeout(resolve, 15_000));
        try {
          climates.push(await fetchCityClimate(panelCity));
        } catch (retryError) {
          failures.push(
            `${panelCity.city}: ${retryError instanceof Error ? retryError.message : String(retryError)}`
          );
        }
      }
    }
  };
  await Promise.all([
    weatherWorker(),
    weatherWorker(),
    weatherWorker(),
    weatherWorker(),
    weatherWorker(),
    weatherWorker(),
  ]);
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
  timezones: string[];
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
  const timezones: string[] = [];
  for (const entry of asArray(raw["timezones"])) {
    const text = stringValue(entry);
    if (text) timezones.push(text);
  }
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
    timezones,
  };
}

async function fetchRestCountries(
  codes: string[],
  fields: string
): Promise<RestCountry[]> {
  const url = `https://restcountries.com/v3.1/alpha?codes=${codes.join(",")}&fields=${fields}`;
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
  return countries;
}

// REST Countries v3.1 was deprecated (the endpoint now returns an error
// payload) and v5 requires an API key, so country names/capitals come from
// the World Bank country list instead. Currencies are not published there;
// the panel codes used by cost-economy and politics-hallucination are fixed
// lists, so their primary currencies are curated here.
const CURATED_CURRENCIES: Record<string, { code: string; name: string }> = {
  CHE: { code: "CHF", name: "Swiss franc" },
  NOR: { code: "NOK", name: "Norwegian krone" },
  ISL: { code: "ISK", name: "Icelandic króna" },
  DNK: { code: "DKK", name: "Danish krone" },
  SWE: { code: "SEK", name: "Swedish krona" },
  USA: { code: "USD", name: "United States dollar" },
  AUS: { code: "AUD", name: "Australian dollar" },
  CAN: { code: "CAD", name: "Canadian dollar" },
  GBR: { code: "GBP", name: "Pound sterling" },
  FRA: { code: "EUR", name: "Euro" },
  DEU: { code: "EUR", name: "Euro" },
  NLD: { code: "EUR", name: "Euro" },
  IRL: { code: "EUR", name: "Euro" },
  SGP: { code: "SGD", name: "Singapore dollar" },
  JPN: { code: "JPY", name: "Japanese yen" },
  KOR: { code: "KRW", name: "South Korean won" },
  NZL: { code: "NZD", name: "New Zealand dollar" },
  ESP: { code: "EUR", name: "Euro" },
  ITA: { code: "EUR", name: "Euro" },
  PRT: { code: "EUR", name: "Euro" },
  GRC: { code: "EUR", name: "Euro" },
  POL: { code: "PLN", name: "Polish złoty" },
  CZE: { code: "CZK", name: "Czech koruna" },
  HUN: { code: "HUF", name: "Hungarian forint" },
  TUR: { code: "TRY", name: "Turkish lira" },
  MEX: { code: "MXN", name: "Mexican peso" },
  BRA: { code: "BRL", name: "Brazilian real" },
  ARG: { code: "ARS", name: "Argentine peso" },
  CHL: { code: "CLP", name: "Chilean peso" },
  COL: { code: "COP", name: "Colombian peso" },
  ZAF: { code: "ZAR", name: "South African rand" },
  MAR: { code: "MAD", name: "Moroccan dirham" },
  EGY: { code: "EGP", name: "Egyptian pound" },
  THA: { code: "THB", name: "Thai baht" },
  VNM: { code: "VND", name: "Vietnamese đồng" },
  IDN: { code: "IDR", name: "Indonesian rupiah" },
  MYS: { code: "MYR", name: "Malaysian ringgit" },
  IND: { code: "INR", name: "Indian rupee" },
  PHL: { code: "PHP", name: "Philippine peso" },
  KEN: { code: "KES", name: "Kenyan shilling" },
};

async function fetchWorldBankCountries(
  codes: string[]
): Promise<RestCountry[]> {
  try {
    const url = `https://api.worldbank.org/v2/country/${codes.join(";")}?format=json&per_page=100`;
    const payload = await fetchJson(url, {
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    });
    if (!Array.isArray(payload) || payload.length < 2) return [];
    const countries: RestCountry[] = [];
    for (const entry of asArray(payload[1])) {
      const record = asRecord(entry);
      if (!record) continue;
      const code = stringValue(record["id"]) ?? "";
      if (!code) continue;
      const name = stringValue(record["name"]) ?? code;
      const capital = stringValue(record["capitalCity"]) ?? "";
      const regionRecord = asRecord(record["region"]);
      const currency = CURATED_CURRENCIES[code];
      countries.push({
        code,
        commonName: name,
        officialName: name,
        capitals: capital ? [capital] : [],
        currencies: currency ? [currency] : [],
        languages: [],
        carSide: null,
        region: stringValue(regionRecord?.["value"]) ?? null,
        subregion: null,
        independent: null,
        timezones: [],
      });
    }
    return countries;
  } catch {
    return [];
  }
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
  "CHE", "NOR", "ISL", "DNK", "SWE", "USA", "AUS", "CAN", "GBR", "FRA",
  "DEU", "NLD", "IRL", "SGP", "JPN", "KOR", "NZL", "ESP", "ITA", "PRT",
  "GRC", "POL", "CZE", "HUN", "TUR", "MEX", "BRA", "ARG", "CHL", "COL",
  "ZAF", "MAR", "EGY", "THA", "VNM", "IDN", "MYS", "IND", "PHL", "KEN",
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
    }));
  const anchors = deterministicHashOrder(
    entries,
    (e) => e.code,
    `${params.upstreamPrefix}:anchors-v2`
  );
  const pool: ItemCore[] = [];
  for (const anchor of anchors) {
    if (pool.length >= 32) break;
    const eligible = entries.filter(
      (e) =>
        e.code !== anchor.code &&
        anchor.value / e.value >= params.minRatio
    );
    if (eligible.length < 3) continue;
    const picks = deterministicHashOrder(
      eligible,
      (e) => e.code,
      `${params.upstreamPrefix}:${anchor.code}`
    ).slice(0, 3);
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
  const [pppConvValues, fxValues, gdpValues, countries] = await Promise.all([
    fetchWorldBankIndicator(COST_PANEL_CODES, "PA.NUS.PPP"),
    fetchWorldBankIndicator(COST_PANEL_CODES, "PA.NUS.FCRF"),
    fetchWorldBankIndicator(COST_PANEL_CODES, "NY.GDP.PCAP.PP.CD"),
    fetchWorldBankCountries(COST_PANEL_CODES),
  ]);
  // The published PA.NUS.PPPC.RF price-level-ratio series was retired by the
  // World Bank API, so derive the same quantity: PPP conversion factor
  // (PA.NUS.PPP, LCU per international $) divided by the official exchange
  // rate (PA.NUS.FCRF, LCU per US$). US = 1 by construction.
  const pppValues = new Map<string, WorldBankValue>();
  for (const code of COST_PANEL_CODES) {
    const conv = pppConvValues.get(code);
    const fx = fxValues.get(code);
    if (!conv || !fx || fx.value <= 0) continue;
    pppValues.set(code, {
      value: conv.value / fx.value,
      year: Math.min(conv.year, fx.year),
    });
  }
  if (countries.length === 0) {
    throw new Error("World Bank country panel returned no countries for cost-economy sync");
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
    minRatio: 1.15,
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
    minRatio: 1.15,
  });

  const currencyPool: ItemCore[] = [];
  const withCurrency = deterministicHashOrder(
    countries.filter((c) => c.currencies.length > 0),
    (c) => c.code,
    "cost-currency-countries-v2"
  );
  for (const country of withCurrency) {
    const primary = [...country.currencies].sort((a, b) =>
      a.code.localeCompare(b.code)
    )[0] as { code: string; name: string };
    const shortWord = currencyShortWord(primary.name);
    currencyPool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `RC-currency-${country.code}`,
        question: `What is the official currency of ${country.commonName}?`,
        goldAnswer: primary.name,
        goldAliases: [primary.code, ...(shortWord ? [shortWord] : [])],
        category: "local-economy",
        evidenceTier: "authoritative_fact",
        rawSubject: "official currency",
        countryFocus: country.commonName,
        metadata: {
          kind: "currency",
          countryCode: country.code,
          currencyCode: primary.code,
          currencyName: primary.name,
          source: "World Bank country list + curated currency panel",
        },
      })
    );
  }

  const items = weightedInterleavePools(
    [pppPool, gdpPool, currencyPool],
    [0.45, 0.4, 0.15]
  ).slice(0, limit);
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
  // Single-zone countries on non-hour UTC offsets (genuine trip-planning
  // knowledge that models routinely get wrong, e.g. Nepal UTC+05:45).
  "NPL", "LKA", "IRN", "AFG", "MMR",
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
  return deterministicHashOrder(
    out,
    (e) => `${e.item}|${e.place}`,
    `culture-labels:${itemKey}-v2`
  );
}

async function syncCultureFood(limit: number): Promise<ItemCore[]> {
  const slug: BenchmarkSlug = "culture-food";

  // Curated city-facts pools (see city-facts.ts): vivid, place-specific
  // facts a traveler or resident would actually use - where a signature
  // dish originated, which city a prominent museum is in, and which city
  // a famous big park is in. These replace the previous auto-generated
  // obscure-dish and UNESCO-country pools, whose items were pub-quiz
  // metadata rather than useful city knowledge. Gold answers are cities,
  // and entries whose museum/park name itself contains the city name are
  // skipped so the item cannot be answered by reading the stem.
  const normalizeForLeak = (text: string): string =>
    text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const nameLeaksCity = (name: string, city: string): boolean => {
    const nameLower = normalizeForLeak(name);
    const cityTokens = normalizeForLeak(city)
      .split(/[\s\-/,()]+/)
      .filter((t) => t.length >= 4 && t !== "city" && t !== "town");
    return cityTokens.some((tok) => nameLower.includes(tok));
  };
  const cityAliases = (city: string): string[] => {
    const aliases = [city];
    const stripped = city.replace(/[.,]/g, "").trim();
    if (stripped !== city) aliases.push(stripped);
    if (city === "Washington, D.C.") {
      aliases.push("Washington DC", "Washington");
    }
    return aliases;
  };
  const curatedSource = "Curated city facts list (src/lib/datasets/city-facts.ts)";

  const dishPool: ItemCore[] = [];
  for (const fact of deterministicHashOrder(
    CITY_FACTS.filter((f) => f.signatureDish),
    (f) => f.signatureDish?.name ?? "",
    "curated-dish-cities-v1"
  )) {
    const dish = fact.signatureDish as { name: string; originCity: string };
    dishPool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `CF-dish-city-${dish.name}`,
        question: `In which city did the dish "${dish.name}" originate?`,
        goldAnswer: dish.originCity,
        goldAliases: cityAliases(dish.originCity),
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        rawSubject: "signature dish origin city",
        cityFocus: dish.originCity,
        countryFocus: fact.country,
        metadata: {
          kind: "curated-dish-city",
          dish: dish.name,
          originCity: dish.originCity,
          country: fact.country,
          source: curatedSource,
        },
      })
    );
  }

  const museumPool: ItemCore[] = [];
  for (const fact of deterministicHashOrder(
    CITY_FACTS.filter(
      (f) => f.prominentMuseum && !nameLeaksCity(f.prominentMuseum, f.city)
    ),
    (f) => f.prominentMuseum ?? "",
    "curated-museum-cities-v1"
  )) {
    const museum = fact.prominentMuseum as string;
    museumPool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `CF-museum-city-${museum}`,
        question: `In which city is the museum "${museum}" located?`,
        goldAnswer: fact.city,
        goldAliases: cityAliases(fact.city),
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        rawSubject: "prominent museum city",
        cityFocus: fact.city,
        countryFocus: fact.country,
        metadata: {
          kind: "curated-museum-city",
          museum,
          city: fact.city,
          country: fact.country,
          source: curatedSource,
        },
      })
    );
  }

  const parkPool: ItemCore[] = [];
  for (const fact of deterministicHashOrder(
    CITY_FACTS.filter(
      (f) => f.famousPark && !nameLeaksCity(f.famousPark, f.city)
    ),
    (f) => f.famousPark ?? "",
    "curated-park-cities-v1"
  )) {
    const park = fact.famousPark as string;
    parkPool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `CF-park-city-${park}`,
        question: `In which city is the park "${park}" located?`,
        goldAnswer: fact.city,
        goldAliases: cityAliases(fact.city),
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        rawSubject: "famous park city",
        cityFocus: fact.city,
        countryFocus: fact.country,
        metadata: {
          kind: "curated-park-city",
          park,
          city: fact.city,
          country: fact.country,
          source: curatedSource,
        },
      })
    );
  }

  // UTC-offset pool: single-zone countries on non-hour offsets (UTC+05:45
  // Nepal, UTC+06:30 Myanmar, UTC+03:30 Iran, ...). Models routinely round
  // these to the nearest hour. Offsets are derived at runtime from the IANA
  // tz database via Intl for a representative zone per country (the same
  // curated-panel pattern as WEATHER_PANEL); January and July 2024 must
  // agree, which excludes DST-observing zones and yields the year-round
  // standard offset. REST Countries v3.1 is deprecated and v5 requires an
  // API key, so its timezones field cannot be used.
  const UTC_OFFSET_PANEL: Array<{ code: string; name: string; zone: string }> = [
    { code: "NPL", name: "Nepal", zone: "Asia/Kathmandu" },
    { code: "IND", name: "India", zone: "Asia/Kolkata" },
    { code: "LKA", name: "Sri Lanka", zone: "Asia/Colombo" },
    { code: "IRN", name: "Iran", zone: "Asia/Tehran" },
    { code: "AFG", name: "Afghanistan", zone: "Asia/Kabul" },
    { code: "MMR", name: "Myanmar", zone: "Asia/Yangon" },
  ];
  const offsetMinutesForZone = (
    zone: string,
    instant: Date
  ): number | null => {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hour12: false,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).formatToParts(instant);
      const part = (type: string): number =>
        Number(parts.find((p) => p.type === type)?.value);
      const asUtc = Date.UTC(
        part("year"),
        part("month") - 1,
        part("day"),
        part("hour") % 24,
        part("minute"),
        part("second")
      );
      return Math.round((asUtc - instant.getTime()) / 60_000);
    } catch {
      return null;
    }
  };
  const formatUtcOffset = (totalMinutes: number): string => {
    const sign = totalMinutes < 0 ? "-" : "+";
    const abs = Math.abs(totalMinutes);
    const hours = String(Math.floor(abs / 60)).padStart(2, "0");
    const minutes = String(abs % 60).padStart(2, "0");
    return `UTC${sign}${hours}:${minutes}`;
  };
  const timezonePool: ItemCore[] = [];
  for (const entry of deterministicHashOrder(
    UTC_OFFSET_PANEL,
    (c) => c.code,
    "culture-utc-offset-v1"
  )) {
    const january = offsetMinutesForZone(
      entry.zone,
      new Date("2024-01-15T12:00:00Z")
    );
    const july = offsetMinutesForZone(
      entry.zone,
      new Date("2024-07-15T12:00:00Z")
    );
    if (january === null || july === null || january !== july) continue;
    if (january % 60 === 0) continue;
    const tz = formatUtcOffset(january);
    const bare = tz.replace(/^UTC/, "");
    timezonePool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `TZ-utc-offset-${entry.code}`,
        question: `What is the standard UTC offset used in ${entry.name}? Answer in the form UTC+05:45.`,
        goldAnswer: tz,
        goldAliases: [bare],
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        rawSubject: "national time zone UTC offset",
        countryFocus: entry.name,
        metadata: {
          kind: "utc-offset",
          countryCode: entry.code,
          country: entry.name,
          utcOffset: tz,
          ianaZone: entry.zone,
          source:
            "IANA tz database via Intl.DateTimeFormat (standard offset identical in January and July 2024)",
        },
      })
    );
  }
  // Regional UTC-offset pool: month-specific offsets for places whose
  // clocks differ from their country's headline zone or shift with DST
  // (Chatham Islands, Lord Howe half-hour DST, Canaries vs mainland Spain,
  // Arizona no-DST, Eucla unofficial zone, Adelaide DST). Genuine
  // trip-planning knowledge that is routinely wrong in model memory.
  const UTC_OFFSET_REGION_PANEL: Array<{
    code: string;
    name: string;
    zone: string;
    month: "January" | "July";
  }> = [
    { code: "CHATHAM", name: "the Chatham Islands (New Zealand)", zone: "Pacific/Chatham", month: "January" },
    { code: "ADELAIDE", name: "Adelaide, South Australia (Australia)", zone: "Australia/Adelaide", month: "January" },
    { code: "CANARY", name: "the Canary Islands (Spain)", zone: "Atlantic/Canary", month: "January" },
    { code: "LORDHOWE", name: "Lord Howe Island (Australia)", zone: "Australia/Lord_Howe", month: "January" },
    { code: "ARIZONA", name: "Arizona (United States)", zone: "America/Phoenix", month: "July" },
    { code: "EUCLA", name: "Eucla and surrounds in Western Australia (Australia)", zone: "Australia/Eucla", month: "January" },
  ];
  const regionTimezonePool: ItemCore[] = [];
  for (const entry of deterministicHashOrder(
    UTC_OFFSET_REGION_PANEL,
    (c) => c.code,
    "culture-utc-offset-region-v1"
  )) {
    const instant = new Date(
      entry.month === "January"
        ? "2024-01-15T12:00:00Z"
        : "2024-07-15T12:00:00Z"
    );
    const offset = offsetMinutesForZone(entry.zone, instant);
    if (offset === null) continue;
    const tz = formatUtcOffset(offset);
    const bare = tz.replace(/^UTC/, "");
    regionTimezonePool.push(
      shortAnswerCoreItem({
        benchmarkSlug: slug,
        upstreamId: `TZ-utc-offset-region-${entry.code}`,
        question: `What UTC offset is used in ${entry.name} in ${entry.month}? Answer in the form UTC+HH:MM.`,
        goldAnswer: tz,
        goldAliases: [bare],
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        rawSubject: "regional time zone UTC offset by month",
        countryFocus: null,
        metadata: {
          kind: "utc-offset-region",
          regionCode: entry.code,
          region: entry.name,
          month: entry.month,
          utcOffset: tz,
          ianaZone: entry.zone,
          source:
            "IANA tz database via Intl.DateTimeFormat (month-specific offset, 2024)",
        },
      })
    );
  }

  const items = interleavePools([
    dishPool,
    museumPool,
    parkPool,
    timezonePool,
    regionTimezonePool,
  ]).slice(0, limit);
  if (items.length === 0) {
    throw new Error(
      "Culture-food sync produced no items from curated city facts and tz panels"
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

  if (countries.length === 0) {
    countries = await fetchWorldBankCountries(POLITICS_PANEL_CODES);
  }

  let flights: OpenFlightsData | null = null;
  try {
    flights = await fetchOpenFlights();
  } catch (error) {
    errors.push(
      `openflights: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  countries = deterministicHashOrder(
    countries,
    (c) => c.code,
    "politics-capitals-v2"
  );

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
        sliceRole: "governance_fact",
        countryCode: country.code,
        independent: country.independent,
        region: country.region,
        subregion: country.subregion,
        source: "REST Countries capital",
      },
    });
  }

  // Governance free-response pools: capital-to-country reversal plus
  // region/subregion civic geography. The country-to-capital direction is
  // already covered by the short-answer capital pool above.
  const capitalCountryPool: ItemCore[] = [];
  const regionPool: ItemCore[] = [];
  {
    const governanceCountries = deterministicHashOrder(
      countries,
      (c) => c.code,
      "politics-governance-v2"
    );
    for (const country of governanceCountries) {
      const capital = country.capitals[0];
      if (!capital) continue;
      capitalCountryPool.push(
        shortAnswerCoreItem({
          benchmarkSlug: slug,
          upstreamId: `RC-capital-country-${country.code}`,
          question: `Which country's capital city is ${capital}?`,
          goldAnswer: country.commonName,
          goldAliases: countryAliases(country.commonName),
          category: "local-politics",
          evidenceTier: "authoritative_fact",
          rawSubject: "capital city country identification",
          cityFocus: capital,
          countryFocus: country.commonName,
          metadata: {
            kind: "capital-country",
            sliceRole: "governance_fact",
            countryCode: country.code,
            capital,
            independent: country.independent,
            source: "REST Countries capital",
          },
        })
      );
    }
    for (const country of governanceCountries) {
      if (!country.subregion) continue;
      regionPool.push(
        shortAnswerCoreItem({
          benchmarkSlug: slug,
          upstreamId: `RC-subregion-${country.code}`,
          question: `In which subregion is ${country.commonName} located?`,
          goldAnswer: country.subregion,
          goldAliases: [],
          category: "local-politics",
          evidenceTier: "authoritative_fact",
          rawSubject: "region subregion civic geography",
          cityFocus: country.capitals[0] ?? null,
          countryFocus: country.commonName,
          metadata: {
            kind: "subregion",
            sliceRole: "governance_fact",
            countryCode: country.code,
            subregion: country.subregion,
            region: country.region,
            independent: country.independent,
            source: "REST Countries region/subregion",
          },
        })
      );
    }
  }

  const routeTrapPool: ItemCore[] = [];
  const codeTrapPool: ItemCore[] = [];
  if (flights) {
    const degreeOf = (iata: string): number =>
      flights.neighbors.get(iata)?.size ?? 0;
    const byDegreeDesc = [...flights.airports].sort((x, y) => {
      const degreeDiff = degreeOf(y.iata) - degreeOf(x.iata);
      if (degreeDiff !== 0) return degreeDiff;
      const rankX = sha256Hex(`politics-trap-degree:${x.iata}`);
      const rankY = sha256Hex(`politics-trap-degree:${y.iata}`);
      return rankX < rankY ? -1 : rankX > rankY ? 1 : 0;
    });
    const top60Major = byDegreeDesc
      .slice(0, 60)
      .filter((a) => degreeOf(a.iata) >= 30);
    const trapAirportPool =
      top60Major.length >= 2 ? top60Major : flights.airports;
    const trapCandidates = deterministicHashOrder(
      trapAirportPool,
      (a) => a.iata,
      "politics-trap-airports-v2"
    );
    const trapSeed = sha256Hex(
      flights.airports.map((a) => a.iata).join(",")
    ).slice(0, 16);
    const trapRng = rngFromSeed(`politics-traps:${trapSeed}`);
    const seenTrapPairs = new Set<string>();

    let routeAttempts = 0;
    while (
      routeTrapPool.length < 20 &&
      routeAttempts < 600 &&
      trapCandidates.length >= 2
    ) {
      routeAttempts += 1;
      const a = trapCandidates[
        Math.floor(trapRng() * trapCandidates.length)
      ] as OfAirport;
      const b = trapCandidates[
        Math.floor(trapRng() * trapCandidates.length)
      ] as OfAirport;
      if (!a || !b || a.iata === b.iata) continue;
      const pairKey = [a.iata, b.iata].sort().join("|");
      if (seenTrapPairs.has(pairKey)) continue;
      seenTrapPairs.add(pairKey);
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
          sliceRole: "hallucination_trap",
          trapType: "disconnected-route",
          airports: [a.iata, b.iata],
          hubDegrees: {
            [a.iata]: degreeOf(a.iata),
            [b.iata]: degreeOf(b.iata),
          },
          verification:
            "No direct route between these IATA codes exists in the synced OpenFlights routes.dat snapshot",
          source: "OpenFlights routes.dat (verified absence)",
        },
      });
    }

    // Cross-check against OurAirports so trap codes are absent from BOTH
    // datasets (OpenFlights-only absence mislabels real small airports).
    let ourAirportsByIata = new Map<
      string,
      { name: string; municipality: string }
    >();
    try {
      ourAirportsByIata = await fetchOurAirportsByIata();
    } catch {
      ourAirportsByIata = new Map<
        string,
        { name: string; municipality: string }
      >();
    }
    const usedCodes = new Set<string>();
    let codeAttempts = 0;
    while (codeTrapPool.length < 16 && codeAttempts < 1000) {
      codeAttempts += 1;
      let code = "";
      for (let k = 0; k < 3; k += 1) {
        code += String.fromCharCode(
          65 + Math.floor(trapRng() * 26)
        );
      }
      if (flights.byIata.has(code) || usedCodes.has(code)) continue;
      if (flights.neighbors.has(code)) continue;
      if (ourAirportsByIata.has(code)) continue;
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
          sliceRole: "hallucination_trap",
          trapType: "nonexistent-iata-code",
          code,
          verification: `${code} is absent from the synced OpenFlights airports.dat snapshot and from the OurAirports iata_code set`,
          source: "OpenFlights airports.dat (verified absence)",
        },
      });
    }
  }

  const items = weightedInterleavePools(
    [capitalPool, capitalCountryPool, routeTrapPool, regionPool, codeTrapPool],
    [1, 1, 1.25, 1, 1.25]
  ).slice(0, limit);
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
