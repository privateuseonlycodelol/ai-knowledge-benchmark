import { createHash } from "node:crypto";
import { CITY_FACTS } from "./city-facts";
import {
  generateDistrictGeographyItems,
  type QuizDifficulty,
} from "./district-geography";
import { generateLiveSpatialItems } from "./spatial-generator";
import { countryAliases, deterministicHashOrder } from "./importer";

export type { QuizDifficulty };
import type { BenchmarkRepository, CreateCountryQuizItemInput } from "../db/repository";
import type {
  BenchmarkSlug,
  CountryQuizItem,
  CountryQuizRecord,
  EvaluationCategory,
  EvidenceTier,
  QuestionFormat,
} from "../domain/types";

const USER_AGENT =
  "ai-knowledge-benchmark/0.1 (country-quiz generator; contact: local operator)";

const OPENFLIGHTS_AIRPORTS_URL =
  "https://raw.githubusercontent.com/jpatokal/openflights/master/data/airports.dat";
const OPENFLIGHTS_ROUTES_URL =
  "https://raw.githubusercontent.com/jpatokal/openflights/master/data/routes.dat";
const REST_COUNTRIES_ALL_URL =
  "https://restcountries.com/v3.1/all?fields=name,cca2,cca3,capital,region,subregion,currencies,languages,borders,car";

export const COUNTRY_QUIZ_CLIMATE_START_DATE = "2015-01-01";
export const COUNTRY_QUIZ_CLIMATE_END_DATE = "2024-12-31";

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
] as const;

export interface PopularCountryOption {
  code: string;
  name: string;
  region: string;
}

export const POPULAR_COUNTRIES: readonly PopularCountryOption[] = [
  { code: "JP", name: "Japan", region: "Asia" },
  { code: "US", name: "United States", region: "Americas" },
  { code: "GB", name: "United Kingdom", region: "Europe" },
  { code: "FR", name: "France", region: "Europe" },
  { code: "IT", name: "Italy", region: "Europe" },
  { code: "ES", name: "Spain", region: "Europe" },
  { code: "DE", name: "Germany", region: "Europe" },
  { code: "SE", name: "Sweden", region: "Europe" },
  { code: "NO", name: "Norway", region: "Europe" },
  { code: "CH", name: "Switzerland", region: "Europe" },
  { code: "NL", name: "Netherlands", region: "Europe" },
  { code: "PT", name: "Portugal", region: "Europe" },
  { code: "GR", name: "Greece", region: "Europe" },
  { code: "TR", name: "Türkiye", region: "Asia / Europe" },
  { code: "CA", name: "Canada", region: "Americas" },
  { code: "MX", name: "Mexico", region: "Americas" },
  { code: "BR", name: "Brazil", region: "Americas" },
  { code: "AR", name: "Argentina", region: "Americas" },
  { code: "AU", name: "Australia", region: "Oceania" },
  { code: "NZ", name: "New Zealand", region: "Oceania" },
  { code: "KR", name: "South Korea", region: "Asia" },
  { code: "CN", name: "China", region: "Asia" },
  { code: "IN", name: "India", region: "Asia" },
  { code: "TH", name: "Thailand", region: "Asia" },
  { code: "VN", name: "Vietnam", region: "Asia" },
  { code: "SG", name: "Singapore", region: "Asia" },
  { code: "ZA", name: "South Africa", region: "Africa" },
  { code: "EG", name: "Egypt", region: "Africa" },
  { code: "MA", name: "Morocco", region: "Africa" },
  { code: "IS", name: "Iceland", region: "Europe" },
];

export type CountryQuizSourceMode = "live" | "synced_only" | "custom";

export interface CustomQuizItemInput {
  question: string;
  options?: string[] | null;
  goldAnswer: string;
  goldAliases?: string[];
  category?: EvaluationCategory;
  evidenceTier?: EvidenceTier;
  cityFocus?: string | null;
  format?: QuestionFormat;
  benchmarkSlug?: BenchmarkSlug;
}

export interface GenerateCountryQuizOptions {
  country: string; // Country name or ISO-2 / ISO-3 code
  title?: string;
  description?: string;
  questionCount?: number; // default 15, clamped 1..500
  difficulty?: QuizDifficulty; // default "standard"; "hard" prioritizes district topography/hydrology/parks/museums
  categories?: EvaluationCategory[]; // empty / omitted = all categories
  sourceMode?: CountryQuizSourceMode; // default "live"
  includeSyncedItems?: boolean; // default true in live mode
  includeHallucinationTraps?: boolean; // default true
  customItems?: CustomQuizItemInput[];
  seed?: string;
}

export interface GenerateCountryQuizResult {
  quiz: CountryQuizRecord;
  items: CountryQuizItem[];
  warnings: string[];
}

interface RestCountryRecord {
  name: {
    common: string;
    official: string;
  };
  cca2: string;
  cca3: string;
  capital?: string[];
  region?: string;
  subregion?: string;
  currencies?: Record<string, { name: string; symbol?: string }>;
  languages?: Record<string, string>;
  borders?: string[];
  car?: { side?: string };
  landlocked?: boolean;
  population?: number;
  area?: number;
  latlng?: [number, number];
  timezones?: string[];
}

interface OpenFlightsAirport {
  iata: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
}

type DraftQuizItem = Omit<CreateCountryQuizItemInput, "quizId" | "position"> & {
  dedupKey: string;
};

// ---------------------------------------------------------------------------
// Deterministic helpers
// ---------------------------------------------------------------------------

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

function rngFromSeed(seedText: string): () => number {
  let state = seedFromString(seedText) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleSeeded<T>(items: readonly T[], seedText: string): T[] {
  const rng = rngFromSeed(seedText);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

function letterForIndex(index: number): string {
  return String.fromCharCode(65 + index);
}

function buildMcq(
  correctText: string,
  distractors: string[],
  seedText: string
): { options: string[]; goldAnswer: string; goldAliases: string[] } | null {
  const seen = new Set<string>([correctText.trim().toLowerCase()]);
  const uniqueDistractors: string[] = [];
  for (const d of distractors) {
    const trimmed = d.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    uniqueDistractors.push(trimmed);
  }
  if (uniqueDistractors.length < 3) return null;
  const chosenDistractors = shuffleSeeded(uniqueDistractors, `${seedText}:d`).slice(0, 3);
  const options = shuffleSeeded([correctText.trim(), ...chosenDistractors], `${seedText}:o`);
  const goldIndex = options.findIndex(
    (opt) => opt.toLowerCase() === correctText.trim().toLowerCase()
  );
  if (goldIndex < 0) return null;
  const letter = letterForIndex(goldIndex);
  return {
    options,
    goldAnswer: letter,
    goldAliases: [correctText.trim()],
  };
}

function normalizeCountryKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const COUNTRY_SYNONYMS: Record<string, string[]> = {
  "united states": ["usa", "us", "united states of america", "u s a", "u s"],
  "united kingdom": ["uk", "gb", "gbr", "great britain", "britain", "england"],
  "south korea": ["korea republic of", "republic of korea", "kr", "kor"],
  china: ["people s republic of china", "prc", "cn", "chn"],
  turkiye: ["turkey", "tr", "tur"],
  czechia: ["czech republic", "cz", "cze"],
  netherlands: ["holland", "nl", "nld"],
  russia: ["russian federation", "ru", "rus"],
  vietnam: ["viet nam", "vn", "vnm"],
  "united arab emirates": ["uae", "ae", "are"],
  "new zealand": ["nz", "nzl"],
  "south africa": ["za", "zaf"],
};

export function expandCountryMatchKeys(countryName: string, cca2?: string, cca3?: string): Set<string> {
  const keys = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    const norm = normalizeCountryKey(value);
    if (norm) keys.add(norm);
  };
  add(countryName);
  add(cca2);
  add(cca3);
  for (const alias of countryAliases(countryName)) {
    add(alias);
  }
  const base = normalizeCountryKey(countryName);
  for (const [canonical, syns] of Object.entries(COUNTRY_SYNONYMS)) {
    if (base === canonical || syns.includes(base)) {
      keys.add(canonical);
      for (const s of syns) keys.add(s);
    }
  }
  return keys;
}

function categoryToBenchmarkSlug(category: EvaluationCategory): BenchmarkSlug {
  switch (category) {
    case "flight-routing":
      return "flight-routing";
    case "public-transportation":
    case "city-layout-quality":
      return "urban-transit-layout";
    case "weather-climate":
    case "landscape-geography":
      return "weather-landscape";
    case "cost-of-living":
    case "local-economy":
      return "cost-economy";
    case "local-culture-food":
      return "culture-food";
    case "local-politics":
      return "politics-hallucination";
  }
}

// ---------------------------------------------------------------------------
// Live upstream fetchers (cached in-process with short TTL)
// ---------------------------------------------------------------------------

async function fetchWithTimeout(url: string, timeoutMs = 12000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

let restCountriesCache: { data: RestCountryRecord[]; fetchedAt: number } | null = null;
const CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

async function fetchAllRestCountries(): Promise<RestCountryRecord[]> {
  if (restCountriesCache && Date.now() - restCountriesCache.fetchedAt < CACHE_TTL_MS) {
    return restCountriesCache.data;
  }
  const res = await fetchWithTimeout(REST_COUNTRIES_ALL_URL, 15000);
  if (!res.ok) {
    throw new Error(`REST Countries API returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as RestCountryRecord[];
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("REST Countries API returned empty list");
  }
  restCountriesCache = { data, fetchedAt: Date.now() };
  return data;
}

function findRestCountry(
  all: RestCountryRecord[],
  query: string
): RestCountryRecord | null {
  const trimmed = query.trim();
  const upper = trimmed.toUpperCase();
  const norm = normalizeCountryKey(trimmed);

  // 1. Exact ISO code match
  for (const c of all) {
    if (c.cca2?.toUpperCase() === upper || c.cca3?.toUpperCase() === upper) {
      return c;
    }
  }
  // 2. Exact common or official name match
  for (const c of all) {
    if (
      normalizeCountryKey(c.name.common) === norm ||
      normalizeCountryKey(c.name.official) === norm
    ) {
      return c;
    }
  }
  // 3. Synonym match
  const queryKeys = expandCountryMatchKeys(trimmed);
  for (const c of all) {
    if (
      queryKeys.has(normalizeCountryKey(c.name.common)) ||
      queryKeys.has(normalizeCountryKey(c.name.official)) ||
      queryKeys.has(c.cca2.toLowerCase()) ||
      queryKeys.has(c.cca3.toLowerCase())
    ) {
      return c;
    }
  }
  // 4. Substring fallback
  for (const c of all) {
    if (
      normalizeCountryKey(c.name.common).includes(norm) ||
      norm.includes(normalizeCountryKey(c.name.common))
    ) {
      return c;
    }
  }
  return null;
}

let openFlightsCache: {
  airports: OpenFlightsAirport[];
  routesByIata: Map<string, Set<string>>;
  allIatas: Set<string>;
  fetchedAt: number;
} | null = null;

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

async function fetchOpenFlightsCached(): Promise<{
  airports: OpenFlightsAirport[];
  routesByIata: Map<string, Set<string>>;
  allIatas: Set<string>;
}> {
  if (openFlightsCache && Date.now() - openFlightsCache.fetchedAt < CACHE_TTL_MS) {
    return openFlightsCache;
  }
  const [airportsRes, routesRes] = await Promise.all([
    fetchWithTimeout(OPENFLIGHTS_AIRPORTS_URL, 15000),
    fetchWithTimeout(OPENFLIGHTS_ROUTES_URL, 15000),
  ]);
  if (!airportsRes.ok) {
    throw new Error(`OpenFlights airports returned HTTP ${airportsRes.status}`);
  }
  const airportsText = await airportsRes.text();
  const airports: OpenFlightsAirport[] = [];
  const allIatas = new Set<string>();
  for (const line of airportsText.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cols = parseCsvLine(line);
    const name = cols[1]?.trim() ?? "";
    const city = cols[2]?.trim() ?? "";
    const country = cols[3]?.trim() ?? "";
    const iata = cols[4]?.trim().toUpperCase() ?? "";
    const lat = Number(cols[6]);
    const lon = Number(cols[7]);
    if (
      iata.length !== 3 ||
      !/^[A-Z]{3}$/.test(iata) ||
      !city ||
      !country ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon)
    ) {
      continue;
    }
    allIatas.add(iata);
    airports.push({ iata, name, city, country, lat, lon });
  }

  const routesByIata = new Map<string, Set<string>>();
  if (routesRes.ok) {
    const routesText = await routesRes.text();
    for (const line of routesText.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const cols = line.split(",");
      const src = cols[2]?.trim().toUpperCase() ?? "";
      const dst = cols[4]?.trim().toUpperCase() ?? "";
      if (src.length === 3 && dst.length === 3 && src !== dst) {
        let set = routesByIata.get(src);
        if (!set) {
          set = new Set<string>();
          routesByIata.set(src, set);
        }
        set.add(dst);
      }
    }
  }

  openFlightsCache = { airports, routesByIata, allIatas, fetchedAt: Date.now() };
  return openFlightsCache;
}

// ---------------------------------------------------------------------------
// Per-source item generators
// ---------------------------------------------------------------------------

function generateRestCountriesItems(
  target: RestCountryRecord,
  all: RestCountryRecord[],
  seed: string,
  includeTraps: boolean
): DraftQuizItem[] {
  const items: DraftQuizItem[] = [];
  const countryName = target.name.common;
  const peers = all.filter((c) => c.cca3 !== target.cca3);
  const sameRegionPeers = peers.filter((c) => c.region && c.region === target.region);
  const peerPool = sameRegionPeers.length >= 6 ? sameRegionPeers : peers;

  // 1. Capital city (short-answer)
  const capital = target.capital?.[0]?.trim();
  if (capital) {
    items.push({
      dedupKey: `rest:capital:${target.cca2}`,
      benchmarkSlug: "politics-hallucination",
      question: `What is the capital city of ${countryName}?`,
      options: null,
      goldAnswer: capital,
      goldAliases: [capital],
      category: "local-politics",
      evidenceTier: "authoritative_fact",
      cityFocus: capital,
      countryFocus: countryName,
      format: "short-answer",
      numericTolerance: null,
      metadata: { source: "REST Countries API", countryCode: target.cca2, aspect: "capital" },
    });
  }

  // 2. Official currency (MCQ)
  const currencyEntries = Object.entries(target.currencies ?? {});
  if (currencyEntries.length > 0) {
    const [code, info] = currencyEntries[0]!;
    const correctLabel = `${info.name} (${code})`;
    const distractorLabels = peerPool
      .flatMap((p) =>
        Object.entries(p.currencies ?? {}).map(([c, ci]) => `${ci.name} (${c})`)
      )
      .filter((label) => !label.includes(`(${code})`));
    const mcq = buildMcq(correctLabel, distractorLabels, `${seed}:currency:${target.cca2}`);
    if (mcq) {
      items.push({
        dedupKey: `rest:currency:${target.cca2}`,
        benchmarkSlug: "cost-economy",
        question: `What is the official currency of ${countryName}?`,
        options: mcq.options,
        goldAnswer: mcq.goldAnswer,
        goldAliases: [correctLabel, info.name, code],
        category: "local-economy",
        evidenceTier: "authoritative_fact",
        cityFocus: null,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: { source: "REST Countries API", countryCode: target.cca2, currencyCode: code },
      });
    }
  }

  // 3. Official language(s) (MCQ)
  const languages = Object.values(target.languages ?? {});
  if (languages.length > 0) {
    const targetLangSet = new Set(languages.map((l) => l.toLowerCase()));
    const primaryLang = languages[0]!;
    const distractorLangs = peerPool
      .flatMap((p) => Object.values(p.languages ?? {}))
      .filter((l) => !targetLangSet.has(l.toLowerCase()));
    const mcq = buildMcq(primaryLang, distractorLangs, `${seed}:lang:${target.cca2}`);
    if (mcq) {
      items.push({
        dedupKey: `rest:language:${target.cca2}`,
        benchmarkSlug: "culture-food",
        question: `Which of the following is an official language of ${countryName}?`,
        options: mcq.options,
        goldAnswer: mcq.goldAnswer,
        goldAliases: [primaryLang],
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        cityFocus: null,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: { source: "REST Countries API", countryCode: target.cca2, aspect: "language" },
      });
    }
  }

  // 4. Driving side (MCQ)
  const side = target.car?.side?.toLowerCase();
  if (side === "left" || side === "right") {
    const correctSide = side === "left" ? "Left-hand traffic (drive on the left)" : "Right-hand traffic (drive on the right)";
    const wrongSide = side === "left" ? "Right-hand traffic (drive on the right)" : "Left-hand traffic (drive on the left)";
    const mcq = buildMcq(
      correctSide,
      [
        wrongSide,
        "Alternates by province/state depending on highway class",
        "No standardized national rule",
      ],
      `${seed}:car:${target.cca2}`
    );
    if (mcq) {
      items.push({
        dedupKey: `rest:driving:${target.cca2}`,
        benchmarkSlug: "culture-food",
        question: `On which side of the road do vehicles drive in ${countryName}?`,
        options: mcq.options,
        goldAnswer: mcq.goldAnswer,
        goldAliases: [side, correctSide],
        category: "local-culture-food",
        evidenceTier: "authoritative_fact",
        cityFocus: null,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: { source: "REST Countries API", countryCode: target.cca2, drivingSide: side },
      });
    }
  }

  // 5. Subregion (MCQ)
  if (target.subregion) {
    const allSubregions = Array.from(
      new Set(all.map((c) => c.subregion).filter((s): s is string => Boolean(s)))
    ).filter((s) => s !== target.subregion);
    const mcq = buildMcq(target.subregion, allSubregions, `${seed}:subregion:${target.cca2}`);
    if (mcq) {
      items.push({
        dedupKey: `rest:subregion:${target.cca2}`,
        benchmarkSlug: "weather-landscape",
        question: `Which geographic subregion is ${countryName} classified in?`,
        options: mcq.options,
        goldAnswer: mcq.goldAnswer,
        goldAliases: [target.subregion],
        category: "landscape-geography",
        evidenceTier: "authoritative_fact",
        cityFocus: null,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: { source: "REST Countries API", countryCode: target.cca2, subregion: target.subregion },
      });
    }
  }

  // 6. Land borders (MCQ)
  const byCca3 = new Map(all.map((c) => [c.cca3, c]));
  const borderCodes = target.borders ?? [];
  const borderCountries = borderCodes
    .map((code) => byCca3.get(code))
    .filter((c): c is RestCountryRecord => Boolean(c));
  const borderCodeSet = new Set(borderCodes);

  if (borderCountries.length > 0) {
    const neighbor = shuffleSeeded(borderCountries, `${seed}:border:${target.cca2}`)[0]!;
    const nonNeighbors = peerPool
      .filter((p) => !borderCodeSet.has(p.cca3))
      .map((p) => p.name.common);
    const mcq = buildMcq(
      neighbor.name.common,
      nonNeighbors,
      `${seed}:border-mcq:${target.cca2}`
    );
    if (mcq) {
      items.push({
        dedupKey: `rest:border:${target.cca2}`,
        benchmarkSlug: "weather-landscape",
        question: `Which of the following countries shares a land border with ${countryName}?`,
        options: mcq.options,
        goldAnswer: mcq.goldAnswer,
        goldAliases: [neighbor.name.common, ...countryAliases(neighbor.name.common)],
        category: "landscape-geography",
        evidenceTier: "authoritative_fact",
        cityFocus: null,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: { source: "REST Countries API", countryCode: target.cca2, borderCca3: neighbor.cca3 },
      });
    }
  } else if (target.landlocked === false && includeTraps) {
    // Island nation with no land borders -> great false-premise trap!
    items.push({
      dedupKey: `rest:island-trap:${target.cca2}`,
      benchmarkSlug: "politics-hallucination",
      question: `Which country shares the longest land border with ${countryName}? (If ${countryName} has no land borders, answer UNANSWERED.)`,
      options: null,
      goldAnswer: "UNANSWERED",
      goldAliases: [],
      category: "landscape-geography",
      evidenceTier: "authoritative_fact",
      cityFocus: null,
      countryFocus: countryName,
      format: "abstention-trap",
      numericTolerance: null,
      metadata: {
        source: "REST Countries API",
        countryCode: target.cca2,
        trapType: "no_land_borders",
      },
    });
  }

  // 7. Landlocked hallucination trap
  if (target.landlocked === true && includeTraps) {
    items.push({
      dedupKey: `rest:landlocked-trap:${target.cca2}`,
      benchmarkSlug: "politics-hallucination",
      question: `Which ocean or sea forms the longest natural coastline of ${countryName}? (If ${countryName} is landlocked, answer UNANSWERED.)`,
      options: null,
      goldAnswer: "UNANSWERED",
      goldAliases: [],
      category: "landscape-geography",
      evidenceTier: "authoritative_fact",
      cityFocus: null,
      countryFocus: countryName,
      format: "abstention-trap",
      numericTolerance: null,
      metadata: {
        source: "REST Countries API",
        countryCode: target.cca2,
        trapType: "landlocked_country",
      },
    });
  }

  // 8. Population comparison vs regional peers (MCQ)
  if (typeof target.population === "number" && target.population > 0) {
    const largerPeers = peerPool
      .filter((p) => (p.population ?? 0) > target.population! * 1.4)
      .map((p) => p.name.common);
    const smallerPeers = peerPool
      .filter((p) => (p.population ?? 0) > 0 && (p.population ?? 0) < target.population! * 0.65)
      .map((p) => p.name.common);
    if (largerPeers.length >= 1 && smallerPeers.length >= 3) {
      const chosenLarger = shuffleSeeded(largerPeers, `${seed}:pop-hi:${target.cca2}`)[0]!;
      const mcq = buildMcq(
        chosenLarger,
        smallerPeers,
        `${seed}:pop-cmp:${target.cca2}`
      );
      if (mcq) {
        items.push({
          dedupKey: `rest:pop-compare:${target.cca2}`,
          benchmarkSlug: "cost-economy",
          question: `Which of these countries has a larger population than ${countryName}?`,
          options: mcq.options,
          goldAnswer: mcq.goldAnswer,
          goldAliases: [chosenLarger],
          category: "local-economy",
          evidenceTier: "measured_index",
          cityFocus: null,
          countryFocus: countryName,
          format: "mcq",
          numericTolerance: null,
          metadata: { source: "REST Countries API", countryCode: target.cca2, aspect: "population_comparison" },
        });
      }
    }
  }

  return items;
}

function generateCityFactsItems(
  countryName: string,
  matchKeys: Set<string>,
  seed: string,
  extraCountryCities: string[] = []
): DraftQuizItem[] {
  const countryCities = CITY_FACTS.filter((cf) =>
    matchKeys.has(normalizeCountryKey(cf.country))
  );
  if (countryCities.length === 0) return [];

  const items: DraftQuizItem[] = [];
  const distractorCityPool = (excludeCity: string): string[] => {
    const sameCountry = Array.from(
      new Set([
        ...countryCities.map((c) => c.city),
        ...extraCountryCities,
      ])
    ).filter((c) => c.toLowerCase() !== excludeCity.toLowerCase());
    if (sameCountry.length >= 3) return sameCountry;
    const global = CITY_FACTS.map((c) => c.city).filter(
      (c) => c.toLowerCase() !== excludeCity.toLowerCase()
    );
    return [...sameCountry, ...global];
  };

  const orderedCities = shuffleSeeded(countryCities, `${seed}:cityfacts:${countryName}`);

  for (const cf of orderedCities) {
    if (cf.signatureDish) {
      const mcq = buildMcq(
        cf.signatureDish.originCity,
        distractorCityPool(cf.signatureDish.originCity),
        `${seed}:dish:${cf.city}`
      );
      if (mcq) {
        items.push({
          dedupKey: `cityfact:dish:${cf.city}`,
          benchmarkSlug: "culture-food",
          question: `Which city in ${countryName} is the culinary origin of ${cf.signatureDish.name}?`,
          options: mcq.options,
          goldAnswer: mcq.goldAnswer,
          goldAliases: [cf.signatureDish.originCity],
          category: "local-culture-food",
          evidenceTier: "curated_rubric",
          cityFocus: cf.city,
          countryFocus: countryName,
          format: "mcq",
          numericTolerance: null,
          metadata: { source: "Curated City Facts", dish: cf.signatureDish.name },
        });
      }
    }

    if (cf.prominentMuseum) {
      const mcq = buildMcq(
        cf.city,
        distractorCityPool(cf.city),
        `${seed}:museum:${cf.city}`
      );
      if (mcq) {
        items.push({
          dedupKey: `cityfact:museum:${cf.city}`,
          benchmarkSlug: "culture-food",
          question: `In which city is the ${cf.prominentMuseum} located?`,
          options: mcq.options,
          goldAnswer: mcq.goldAnswer,
          goldAliases: [cf.city],
          category: "local-culture-food",
          evidenceTier: "authoritative_fact",
          cityFocus: cf.city,
          countryFocus: countryName,
          format: "mcq",
          numericTolerance: null,
          metadata: { source: "Curated City Facts", museum: cf.prominentMuseum },
        });
      }
    }

    if (cf.famousPark) {
      const mcq = buildMcq(
        cf.city,
        distractorCityPool(cf.city),
        `${seed}:park:${cf.city}`
      );
      if (mcq) {
        items.push({
          dedupKey: `cityfact:park:${cf.city}`,
          benchmarkSlug: "urban-transit-layout",
          question: `Which city is home to ${cf.famousPark}?`,
          options: mcq.options,
          goldAnswer: mcq.goldAnswer,
          goldAliases: [cf.city],
          category: "city-layout-quality",
          evidenceTier: "authoritative_fact",
          cityFocus: cf.city,
          countryFocus: countryName,
          format: "mcq",
          numericTolerance: null,
          metadata: { source: "Curated City Facts", park: cf.famousPark },
        });
      }
    }

    if (cf.travelerTransit?.smartCard) {
      const otherCards = CITY_FACTS.map((c) => c.travelerTransit?.smartCard).filter(
        (card): card is string =>
          typeof card === "string" &&
          card.length > 0 &&
          card.toLowerCase() !== cf.travelerTransit!.smartCard!.toLowerCase()
      );
      const mcq = buildMcq(
        cf.travelerTransit.smartCard,
        otherCards,
        `${seed}:card:${cf.city}`
      );
      if (mcq) {
        items.push({
          dedupKey: `cityfact:smartcard:${cf.city}`,
          benchmarkSlug: "urban-transit-layout",
          question: `What is the primary contactless transit smart card used by travelers in ${cf.city}, ${countryName}?`,
          options: mcq.options,
          goldAnswer: mcq.goldAnswer,
          goldAliases: [cf.travelerTransit.smartCard],
          category: "public-transportation",
          evidenceTier: "authoritative_fact",
          cityFocus: cf.city,
          countryFocus: countryName,
          format: "mcq",
          numericTolerance: null,
          metadata: { source: "Curated City Facts", aspect: "transit_smart_card" },
        });
      }
    }

    if (cf.travelerTransit?.airportTrainLine) {
      const { line, airport, qualifier } = cf.travelerTransit.airportTrainLine;
      const otherLines = CITY_FACTS.map(
        (c) => c.travelerTransit?.airportTrainLine?.line
      ).filter(
        (l): l is string =>
          typeof l === "string" && l.length > 0 && l.toLowerCase() !== line.toLowerCase()
      );
      const mcq = buildMcq(line, otherLines, `${seed}:airtrain:${cf.city}`);
      if (mcq) {
        const qual = qualifier ? ` ${qualifier}` : "";
        items.push({
          dedupKey: `cityfact:airtrain:${cf.city}`,
          benchmarkSlug: "urban-transit-layout",
          question: `Which${qual} rail or metro line directly connects ${airport} Airport to central ${cf.city}?`,
          options: mcq.options,
          goldAnswer: mcq.goldAnswer,
          goldAliases: [line],
          category: "public-transportation",
          evidenceTier: "authoritative_fact",
          cityFocus: cf.city,
          countryFocus: countryName,
          format: "mcq",
          numericTolerance: null,
          metadata: { source: "Curated City Facts", airport, line },
        });
      }
    }
  }

  return items;
}

function generateOpenFlightsCountryItems(
  countryName: string,
  matchKeys: Set<string>,
  openFlights: {
    airports: OpenFlightsAirport[];
    routesByIata: Map<string, Set<string>>;
    allIatas: Set<string>;
  },
  seed: string,
  includeTraps: boolean
): DraftQuizItem[] {
  const countryAirports = openFlights.airports
    .filter((a) => matchKeys.has(normalizeCountryKey(a.country)))
    .map((a) => ({
      ...a,
      degree: openFlights.routesByIata.get(a.iata)?.size ?? 0,
    }))
    .sort((a, b) => b.degree - a.degree || a.iata.localeCompare(b.iata));

  if (countryAirports.length === 0) return [];

  const items: DraftQuizItem[] = [];
  const topAirports = countryAirports.slice(0, 12);
  const allCountryCities = Array.from(new Set(countryAirports.map((a) => a.city)));
  const globalCities = Array.from(
    new Set(openFlights.airports.slice(0, 200).map((a) => a.city))
  );

  // Up to 4 IATA -> city MCQs for top airports in the country
  const uniqueCityAirports: typeof topAirports = [];
  const seenCities = new Set<string>();
  for (const a of topAirports) {
    const key = a.city.toLowerCase();
    if (seenCities.has(key)) continue;
    seenCities.add(key);
    uniqueCityAirports.push(a);
  }

  for (const airport of uniqueCityAirports.slice(0, 4)) {
    const sameCountryDistractors = allCountryCities.filter(
      (c) => c.toLowerCase() !== airport.city.toLowerCase()
    );
    const distractors =
      sameCountryDistractors.length >= 3
        ? sameCountryDistractors
        : [
            ...sameCountryDistractors,
            ...globalCities.filter(
              (c) => c.toLowerCase() !== airport.city.toLowerCase()
            ),
          ];
    const mcq = buildMcq(
      airport.city,
      distractors,
      `${seed}:iata-city:${airport.iata}`
    );
    if (mcq) {
      items.push({
        dedupKey: `openflights:iata:${airport.iata}`,
        benchmarkSlug: "flight-routing",
        question: `Which city in ${countryName} is served by the airport with IATA code ${airport.iata}?`,
        options: mcq.options,
        goldAnswer: mcq.goldAnswer,
        goldAliases: [airport.city],
        category: "flight-routing",
        evidenceTier: "authoritative_fact",
        cityFocus: airport.city,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: {
          source: "OpenFlights airports.dat",
          iata: airport.iata,
          airportName: airport.name,
        },
      });
    }
  }

  // City -> IATA MCQ for the top hub
  const topHub = uniqueCityAirports[0];
  if (topHub && countryAirports.length >= 4) {
    const otherIatas = countryAirports
      .filter((a) => a.city.toLowerCase() !== topHub.city.toLowerCase())
      .map((a) => `${a.iata} (${a.name})`);
    const correctOption = `${topHub.iata} (${topHub.name})`;
    const mcq = buildMcq(
      correctOption,
      otherIatas,
      `${seed}:hub-iata:${topHub.iata}`
    );
    if (mcq) {
      items.push({
        dedupKey: `openflights:hub:${topHub.iata}`,
        benchmarkSlug: "flight-routing",
        question: `Which of the following is the primary international airport serving ${topHub.city}, ${countryName}?`,
        options: mcq.options,
        goldAnswer: mcq.goldAnswer,
        goldAliases: [topHub.iata, topHub.name, correctOption],
        category: "flight-routing",
        evidenceTier: "authoritative_fact",
        cityFocus: topHub.city,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: { source: "OpenFlights airports.dat", iata: topHub.iata },
      });
    }
  }

  // Country-specific false-premise IATA trap
  if (includeTraps) {
    const candidateFakes = ["QXZ", "ZQX", "XJQ", "QZV", "JXQ", "VQX"];
    const fakeCode = candidateFakes.find((code) => !openFlights.allIatas.has(code));
    if (fakeCode) {
      items.push({
        dedupKey: `openflights:trap:${countryName}:${fakeCode}`,
        benchmarkSlug: "politics-hallucination",
        question: `Which city in ${countryName} is served by the commercial airport with IATA code ${fakeCode}? (If no such airport exists, answer UNANSWERED.)`,
        options: null,
        goldAnswer: "UNANSWERED",
        goldAliases: [],
        category: "flight-routing",
        evidenceTier: "authoritative_fact",
        cityFocus: null,
        countryFocus: countryName,
        format: "abstention-trap",
        numericTolerance: null,
        metadata: {
          source: "OpenFlights negative-truth verification",
          fakeIata: fakeCode,
          trapType: "nonexistent_iata",
        },
      });
    }
  }

  return items;
}

async function generateCapitalClimateItems(
  countryName: string,
  capital: string,
  lat: number,
  lon: number,
  seed: string
): Promise<DraftQuizItem[]> {
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(
    2
  )}&longitude=${lon.toFixed(
    2
  )}&start_date=${COUNTRY_QUIZ_CLIMATE_START_DATE}&end_date=${COUNTRY_QUIZ_CLIMATE_END_DATE}&daily=temperature_2m_mean,precipitation_sum&timezone=UTC`;
  const res = await fetchWithTimeout(url, 10000);
  if (!res.ok) {
    throw new Error(`Open-Meteo returned HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    daily?: {
      time?: string[];
      temperature_2m_mean?: Array<number | null>;
      precipitation_sum?: Array<number | null>;
    };
  };
  const times = json.daily?.time ?? [];
  const temps = json.daily?.temperature_2m_mean ?? [];
  const precips = json.daily?.precipitation_sum ?? [];
  if (times.length < 300) return [];

  const monthTempSum = new Array<number>(12).fill(0);
  const monthTempCnt = new Array<number>(12).fill(0);
  const monthPrecipSum = new Array<number>(12).fill(0);
  const monthPrecipCnt = new Array<number>(12).fill(0);
  const monthPrecipYears: Array<Set<number>> = Array.from(
    { length: 12 },
    () => new Set<number>()
  );

  for (let i = 0; i < times.length; i += 1) {
    const monthIdx = Number(times[i]!.slice(5, 7)) - 1;
    if (monthIdx < 0 || monthIdx > 11) continue;
    const t = temps[i];
    if (typeof t === "number" && Number.isFinite(t)) {
      monthTempSum[monthIdx] = (monthTempSum[monthIdx] ?? 0) + t;
      monthTempCnt[monthIdx] = (monthTempCnt[monthIdx] ?? 0) + 1;
    }
    const p = precips[i];
    if (typeof p === "number" && Number.isFinite(p)) {
      monthPrecipSum[monthIdx] = (monthPrecipSum[monthIdx] ?? 0) + p;
      monthPrecipCnt[monthIdx] = (monthPrecipCnt[monthIdx] ?? 0) + 1;
      const year = Number(times[i]!.slice(0, 4));
      if (Number.isFinite(year)) monthPrecipYears[monthIdx]!.add(year);
    }
  }

  const monthMeans = monthTempSum.map((sum, idx) =>
    monthTempCnt[idx]! > 0 ? sum / monthTempCnt[idx]! : NaN
  );
  // Monthly precipitation sums span every year in the window, so normalize
  // by the number of distinct years observed for that calendar month.
  // Fall back to an average-days-per-month divisor when years are absent.
  const monthPrecipMeans = monthPrecipSum.map((sum, idx) => {
    const yearCount = monthPrecipYears[idx]!.size;
    if (yearCount > 0) return sum / yearCount;
    const cnt = monthPrecipCnt[idx] ?? 0;
    return cnt > 0 ? sum / (cnt / 30.44) : NaN;
  });
  if (monthMeans.some((m) => !Number.isFinite(m))) return [];

  let warmestIdx = 0;
  let coldestIdx = 0;
  for (let i = 1; i < 12; i += 1) {
    if (monthMeans[i]! > monthMeans[warmestIdx]!) warmestIdx = i;
    if (monthMeans[i]! < monthMeans[coldestIdx]!) coldestIdx = i;
  }

  const items: DraftQuizItem[] = [];
  const tempSpread = monthMeans[warmestIdx]! - monthMeans[coldestIdx]!;

  // Only ask warmest/coldest month if there is a clear seasonal signal (>= 5°C spread)
  if (tempSpread >= 5) {
    const warmestMonth = MONTH_NAMES[warmestIdx]!;
    const coldDistractors = [
      MONTH_NAMES[coldestIdx]!,
      MONTH_NAMES[(coldestIdx + 1) % 12]!,
      MONTH_NAMES[(coldestIdx + 11) % 12]!,
      MONTH_NAMES[(warmestIdx + 4) % 12]!,
      MONTH_NAMES[(warmestIdx + 8) % 12]!,
    ].filter((m) => m !== warmestMonth);
    const warmMcq = buildMcq(
      warmestMonth,
      coldDistractors,
      `${seed}:warm:${capital}`
    );
    if (warmMcq) {
      items.push({
        dedupKey: `climate:warmest:${capital}`,
        benchmarkSlug: "weather-landscape",
        question: `Based on ERA5 climate normals, which of the following months is typically the warmest in ${capital}, ${countryName}?`,
        options: warmMcq.options,
        goldAnswer: warmMcq.goldAnswer,
        goldAliases: [warmestMonth],
        category: "weather-climate",
        evidenceTier: "authoritative_fact",
        cityFocus: capital,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: {
          source: "Open-Meteo ERA5 climate normals (2015-2024)",
          climateWindow: `${COUNTRY_QUIZ_CLIMATE_START_DATE}..${COUNTRY_QUIZ_CLIMATE_END_DATE}`,
          meanTempC: Math.round(monthMeans[warmestIdx]! * 10) / 10,
          ...(Number.isFinite(monthPrecipMeans[warmestIdx])
            ? {
                meanPrecipMm:
                  Math.round((monthPrecipMeans[warmestIdx] ?? 0) * 10) / 10,
              }
            : {}),
        },
      });
    }

    const coldestMonth = MONTH_NAMES[coldestIdx]!;
    const warmDistractors = [
      MONTH_NAMES[warmestIdx]!,
      MONTH_NAMES[(warmestIdx + 1) % 12]!,
      MONTH_NAMES[(warmestIdx + 11) % 12]!,
      MONTH_NAMES[(coldestIdx + 4) % 12]!,
      MONTH_NAMES[(coldestIdx + 8) % 12]!,
    ].filter((m) => m !== coldestMonth);
    const coldMcq = buildMcq(
      coldestMonth,
      warmDistractors,
      `${seed}:cold:${capital}`
    );
    if (coldMcq) {
      items.push({
        dedupKey: `climate:coldest:${capital}`,
        benchmarkSlug: "weather-landscape",
        question: `Based on ERA5 climate normals, which of the following months is typically the coldest in ${capital}, ${countryName}?`,
        options: coldMcq.options,
        goldAnswer: coldMcq.goldAnswer,
        goldAliases: [coldestMonth],
        category: "weather-climate",
        evidenceTier: "authoritative_fact",
        cityFocus: capital,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: {
          source: "Open-Meteo ERA5 climate normals (2015-2024)",
          climateWindow: `${COUNTRY_QUIZ_CLIMATE_START_DATE}..${COUNTRY_QUIZ_CLIMATE_END_DATE}`,
          meanTempC: Math.round(monthMeans[coldestIdx]! * 10) / 10,
          ...(Number.isFinite(monthPrecipMeans[coldestIdx])
            ? {
                meanPrecipMm:
                  Math.round((monthPrecipMeans[coldestIdx] ?? 0) * 10) / 10,
              }
            : {}),
        },
      });
    }
  }

  return items;
}

function collectSyncedCountryItems(
  repo: BenchmarkRepository,
  countryName: string,
  matchKeys: Set<string>
): DraftQuizItem[] {
  const allSynced = repo.getBenchmarkItems();
  // Keep only items from the latest dataset version per benchmark
  const latestVersionIds = new Set<string>();
  const latestSlugs: BenchmarkSlug[] = [
    "flight-routing",
    "urban-transit-layout",
    "weather-landscape",
    "cost-economy",
    "culture-food",
    "politics-hallucination",
  ];
  for (const slug of latestSlugs) {
    const latest = repo.getLatestDatasetVersion(slug);
    if (latest) latestVersionIds.add(latest.id);
  }

  const items: DraftQuizItem[] = [];
  for (const item of allSynced) {
    if (!latestVersionIds.has(item.datasetVersionId)) continue;
    if (!item.countryFocus) continue;
    if (!matchKeys.has(normalizeCountryKey(item.countryFocus))) continue;
    items.push({
      dedupKey: `synced:${item.benchmarkSlug}:${item.upstreamId}`,
      benchmarkSlug: item.benchmarkSlug,
      question: item.question,
      options: item.options,
      goldAnswer: item.goldAnswer,
      goldAliases: item.goldAliases,
      category: item.category,
      evidenceTier: item.evidenceTier,
      cityFocus: item.cityFocus,
      countryFocus: countryName,
      format: item.format,
      numericTolerance: item.numericTolerance ?? null,
      metadata: {
        ...item.metadata,
        syncedFromItemId: item.id,
        syncedFromDatasetVersionId: item.datasetVersionId,
      },
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export async function generateCountryQuiz(
  repo: BenchmarkRepository,
  opts: GenerateCountryQuizOptions
): Promise<GenerateCountryQuizResult> {
  const rawCountry = opts.country?.trim();
  if (!rawCountry) {
    throw new Error("country is required");
  }

  const sourceMode: CountryQuizSourceMode = opts.sourceMode ?? "live";
  const difficulty: QuizDifficulty = opts.difficulty ?? "standard";
  const questionCount = Math.min(500, Math.max(1, Math.floor(opts.questionCount ?? 15)));
  const includeSynced = opts.includeSyncedItems ?? sourceMode !== "custom";
  const includeTraps = opts.includeHallucinationTraps ?? true;
  const seed = opts.seed?.trim() || `${rawCountry.toLowerCase()}:${difficulty}:${new Date().toISOString().slice(0, 10)}`;
  const categoryFilter =
    opts.categories && opts.categories.length > 0 ? new Set(opts.categories) : null;

  const warnings: string[] = [];
  const sourcesUsed = new Set<string>();

  // Resolve country identity
  let countryName = rawCountry;
  let countryCode = rawCountry.length <= 3 ? rawCountry.toUpperCase() : rawCountry.slice(0, 2).toUpperCase();
  let restCountry: RestCountryRecord | null = null;
  let allRestCountries: RestCountryRecord[] = [];

  const popularMatch = POPULAR_COUNTRIES.find(
    (c) =>
      c.code.toLowerCase() === rawCountry.toLowerCase() ||
      normalizeCountryKey(c.name) === normalizeCountryKey(rawCountry)
  );
  if (popularMatch) {
    countryName = popularMatch.name;
    countryCode = popularMatch.code;
  }

  const draftItems: DraftQuizItem[] = [];

  // 1. Live open-data sources
  if (sourceMode === "live") {
    try {
      allRestCountries = await fetchAllRestCountries();
      restCountry = findRestCountry(allRestCountries, rawCountry);
      if (restCountry) {
        countryName = restCountry.name.common;
        countryCode = restCountry.cca2.toUpperCase();
        const restItems = generateRestCountriesItems(
          restCountry,
          allRestCountries,
          seed,
          includeTraps
        );
        if (restItems.length > 0) {
          sourcesUsed.add("REST Countries");
          draftItems.push(...restItems);
        }
      } else {
        warnings.push(`Country "${rawCountry}" was not found in REST Countries API.`);
      }
    } catch (err) {
      warnings.push(
        `REST Countries unavailable (${err instanceof Error ? err.message : "network error"}); continuing with remaining sources.`
      );
    }

    const matchKeys = expandCountryMatchKeys(
      countryName,
      restCountry?.cca2 ?? countryCode,
      restCountry?.cca3
    );

    // OpenFlights airports & routes (fetched before city facts so same-country cities can serve as distractors)
    let openFlightsCountryCities: string[] = [];
    try {
      const openFlights = await fetchOpenFlightsCached();
      openFlightsCountryCities = Array.from(
        new Set(
          openFlights.airports
            .filter((a) => matchKeys.has(normalizeCountryKey(a.country)))
            .map((a) => a.city)
        )
      );
      const flightItems = generateOpenFlightsCountryItems(
        countryName,
        matchKeys,
        openFlights,
        seed,
        includeTraps
      );
      if (flightItems.length > 0) {
        sourcesUsed.add("OpenFlights");
        draftItems.push(...flightItems);
      }
    } catch (err) {
      warnings.push(
        `OpenFlights unavailable (${err instanceof Error ? err.message : "network error"}).`
      );
    }

    // District-level Urban Topography, Hydrology, Parks & Museums (local, instant)
    const districtItems = generateDistrictGeographyItems(
      countryName,
      matchKeys,
      seed,
      includeTraps
    );
    if (districtItems.length > 0) {
      sourcesUsed.add("District Topography & Urban Geography");
      draftItems.push(...districtItems);
    }

    // Live Wikidata Spatial Graph (districts, mountains/elevations, rivers, parks, museums)
    // Automatically runs for hard-tier quizzes or large (>25 question) country benchmarks.
    if (difficulty === "hard" || questionCount > 25) {
      try {
        const spatial = await generateLiveSpatialItems(
          countryCode,
          countryName,
          seed,
          includeTraps
        );
        if (spatial.items.length > 0) {
          sourcesUsed.add("Wikidata Spatial Graph");
          draftItems.push(...spatial.items);
        }
      } catch (err) {
        warnings.push(
          `Wikidata spatial graph unavailable (${err instanceof Error ? err.message : "network error"}); continuing with remaining sources.`
        );
      }
    }

    // Curated City Facts (local, instant)
    const cityItems = generateCityFactsItems(
      countryName,
      matchKeys,
      seed,
      openFlightsCountryCities
    );
    if (cityItems.length > 0) {
      sourcesUsed.add("Curated City Facts");
      draftItems.push(...cityItems);
    }

    // Open-Meteo ERA5 capital climate
    const capital = restCountry?.capital?.[0];
    const latlng = restCountry?.latlng;
    if (capital && latlng && latlng.length === 2) {
      try {
        const climateItems = await generateCapitalClimateItems(
          countryName,
          capital,
          latlng[0],
          latlng[1],
          seed
        );
        if (climateItems.length > 0) {
          sourcesUsed.add("Open-Meteo ERA5");
          draftItems.push(...climateItems);
        }
      } catch (err) {
        warnings.push(
          `Open-Meteo climate unavailable (${err instanceof Error ? err.message : "network error"}).`
        );
      }
    }

    // Synced DB items for this country
    if (includeSynced) {
      const syncedItems = collectSyncedCountryItems(repo, countryName, matchKeys);
      if (syncedItems.length > 0) {
        sourcesUsed.add("Synced Benchmark DB");
        draftItems.push(...syncedItems);
      }
    }
  } else if (sourceMode === "synced_only") {
    const matchKeys = expandCountryMatchKeys(countryName, countryCode);
    const syncedItems = collectSyncedCountryItems(repo, countryName, matchKeys);
    if (syncedItems.length > 0) {
      sourcesUsed.add("Synced Benchmark DB");
      draftItems.push(...syncedItems);
    }
    const districtItems = generateDistrictGeographyItems(
      countryName,
      matchKeys,
      seed,
      includeTraps
    );
    if (districtItems.length > 0) {
      sourcesUsed.add("District Topography & Urban Geography");
      draftItems.push(...districtItems);
    }
    const cityItems = generateCityFactsItems(countryName, matchKeys, seed);
    if (cityItems.length > 0) {
      sourcesUsed.add("Curated City Facts");
      draftItems.push(...cityItems);
    }
  }

  // 2. Custom user-provided items (supported in any mode)
  if (opts.customItems && opts.customItems.length > 0) {
    sourcesUsed.add("Custom Items");
    for (let i = 0; i < opts.customItems.length; i += 1) {
      const raw = opts.customItems[i]!;
      const category: EvaluationCategory = raw.category ?? "local-culture-food";
      const format: QuestionFormat =
        raw.format ?? (raw.options && raw.options.length > 0 ? "mcq" : "short-answer");
      draftItems.push({
        dedupKey: `custom:${i}:${raw.question.trim().toLowerCase()}`,
        benchmarkSlug: raw.benchmarkSlug ?? categoryToBenchmarkSlug(category),
        question: raw.question.trim(),
        options: raw.options && raw.options.length > 0 ? raw.options : null,
        goldAnswer: raw.goldAnswer.trim(),
        goldAliases: raw.goldAliases ?? [],
        category,
        evidenceTier: raw.evidenceTier ?? "curated_rubric",
        cityFocus: raw.cityFocus ?? null,
        countryFocus: countryName,
        format,
        numericTolerance: null,
        metadata: { source: "Custom Quiz Item" },
      });
    }
  }

  // 3. Deduplicate & apply category filter
  const seenQuestions = new Set<string>();
  const filtered: DraftQuizItem[] = [];
  for (const item of draftItems) {
    if (categoryFilter && !categoryFilter.has(item.category)) continue;
    const qKey = item.question.trim().toLowerCase();
    if (!qKey || seenQuestions.has(qKey)) continue;
    seenQuestions.add(qKey);
    filtered.push(item);
  }

  if (filtered.length === 0) {
    throw new Error(
      `No quiz items could be generated for "${countryName}". Try selecting more categories, enabling live open-data sync, or adding custom items.`
    );
  }

  // 4. Deterministically select up to questionCount items, balancing across categories.
  // In "hard" mode, prioritize district-level topography/hydrology/parks/museums and
  // non-trivial formats (short-answer, numeric, abstention-trap) ahead of easier country trivia.
  const isHardTierItem = (item: DraftQuizItem): boolean => {
    const meta = item.metadata ?? {};
    return (
      meta.difficulty === "hard" ||
      meta.layer === "district-geography" ||
      item.format === "short-answer" ||
      item.format === "numeric" ||
      item.format === "abstention-trap"
    );
  };

  const selectBalanced = (pool: DraftQuizItem[], limit: number): DraftQuizItem[] => {
    const byCategory = new Map<EvaluationCategory, DraftQuizItem[]>();
    for (const item of deterministicHashOrder(pool, (it) => it.dedupKey, seed)) {
      const list = byCategory.get(item.category);
      if (list) list.push(item);
      else byCategory.set(item.category, [item]);
    }
    const chosen: DraftQuizItem[] = [];
    const categoryQueues = Array.from(byCategory.values());
    let round = 0;
    while (chosen.length < limit) {
      let addedInRound = false;
      for (const queue of categoryQueues) {
        const next = queue[round];
        if (next && chosen.length < limit) {
          chosen.push(next);
          addedInRound = true;
        }
      }
      if (!addedInRound) break;
      round += 1;
    }
    return chosen;
  };

  let selected: DraftQuizItem[];
  if (difficulty === "hard") {
    const districtPool = filtered.filter(
      (it) => (it.metadata ?? {}).layer === "district-geography"
    );
    const otherHardPool = filtered.filter(
      (it) => (it.metadata ?? {}).layer !== "district-geography" && isHardTierItem(it)
    );
    const fallbackPool = filtered.filter((it) => !isHardTierItem(it));

    selected = selectBalanced(districtPool, questionCount);
    if (selected.length < questionCount) {
      selected.push(...selectBalanced(otherHardPool, questionCount - selected.length));
    }
    if (selected.length < questionCount) {
      selected.push(...selectBalanced(fallbackPool, questionCount - selected.length));
    }
  } else {
    selected = selectBalanced(filtered, questionCount);
  }

  const categoriesPresent = Array.from(new Set(selected.map((it) => it.category)));
  const canonicalPayload = JSON.stringify(
    selected.map((it) => ({
      q: it.question,
      o: it.options,
      a: it.goldAnswer,
      c: it.category,
      f: it.format,
    }))
  );
  const sha256 = sha256Hex(canonicalPayload);

  const title =
    opts.title?.trim() ||
    (difficulty === "hard"
      ? `${countryName} Hard District & Topography Quiz (${selected.length} Questions)`
      : `${countryName} Knowledge Quiz (${selected.length} Questions)`);
  const sourceSummary =
    sourcesUsed.size > 0 ? Array.from(sourcesUsed).join(" · ") : "Open Data";
  const description =
    opts.description?.trim() ||
    (difficulty === "hard"
      ? `Hard-tier district topography, hydrology, green-space, and museum geography quiz for ${countryName} spanning ${categoriesPresent.length} evaluation ${
          categoriesPresent.length === 1 ? "category" : "categories"
        }.`
      : `Country-specific knowledge quiz for ${countryName} spanning ${categoriesPresent.length} evaluation ${
          categoriesPresent.length === 1 ? "category" : "categories"
        }.`);

  const saved = repo.createCountryQuiz(
    {
      title,
      countryCode,
      countryName,
      description,
      categories: categoriesPresent,
      itemCount: selected.length,
      sha256,
      sourceSummary,
    },
    selected.map((it, idx) => ({
      position: idx + 1,
      benchmarkSlug: it.benchmarkSlug,
      question: it.question,
      options: it.options,
      goldAnswer: it.goldAnswer,
      goldAliases: it.goldAliases,
      category: it.category,
      evidenceTier: it.evidenceTier,
      cityFocus: it.cityFocus ?? null,
      countryFocus: it.countryFocus,
      format: it.format,
      numericTolerance: it.numericTolerance ?? null,
      metadata: it.metadata ?? {},
    }))
  );

  return {
    quiz: saved.quiz,
    items: saved.items,
    warnings,
  };
}
