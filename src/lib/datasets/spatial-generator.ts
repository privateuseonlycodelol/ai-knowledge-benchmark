import type { CreateCountryQuizItemInput } from "../db/repository";

export type SpatialDraftItem = Omit<CreateCountryQuizItemInput, "quizId" | "position"> & {
  dedupKey: string;
};

interface SparqlBinding {
  [key: string]: { type: string; value: string } | undefined;
}

interface SparqlResponse {
  results?: {
    bindings?: SparqlBinding[];
  };
}

export interface SpatialDistrict {
  name: string;
  city: string;
  areaKm2: number | null;
  lat: number | null;
  lon: number | null;
}

export interface SpatialLandmark {
  name: string;
  admin: string;
  parent: string | null;
  kind: "museum" | "park";
}

export interface SpatialMountain {
  name: string;
  elevationM: number;
  admin: string | null;
}

export interface SpatialRiver {
  name: string;
  mouth: string;
  lengthKm: number | null;
}

export interface CountrySpatialData {
  countryCode: string;
  countryName: string;
  capitalName: string | null;
  districts: SpatialDistrict[];
  museums: SpatialLandmark[];
  parks: SpatialLandmark[];
  mountains: SpatialMountain[];
  rivers: SpatialRiver[];
}

type AdminTier = "capital_district" | "district" | "county" | "city_province" | "drop";

const WIKIDATA_SPARQL_ENDPOINT = "https://query.wikidata.org/sparql";
const USER_AGENT =
  "AtlasEval/0.2 (https://github.com/privateuseonlycodelol/ai-knowledge-benchmark)";

const spatialCache = new Map<string, { fetchedAt: number; data: CountrySpatialData }>();
const SPATIAL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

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

function isValidLabel(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length < 2) return false;
  if (/^Q\d+$/i.test(trimmed)) return false;
  if (/^http/i.test(trimmed)) return false;
  return true;
}

function normalizeToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(
      /\b(district|gu|ward|borough|arrondissement|county|city|province|municipality|prefecture)\b/g,
      ""
    )
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Returns true if the entity's name trivially gives away the answer district/admin name
 * (e.g., "Seodaemun Prison" -> "Seodaemun District").
 */
function leaksAnswer(entityName: string, answerName: string): boolean {
  const ent = normalizeToken(entityName);
  const ans = normalizeToken(answerName);
  if (!ans || ans.length < 3) return false;
  return ent.includes(ans) || ans.includes(ent);
}

/**
 * Classifies an administrative label into a strict granularity tier so MCQ distractors
 * NEVER mix neighborhoods (-dong), districts (-gu / District), counties, and cities.
 */
export function classifyAdminTier(
  admin: string,
  capitalName: string | null,
  capitalDistrictSet: Set<string>,
  countryName: string
): AdminTier {
  const trimmed = admin.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower === countryName.toLowerCase()) return "drop";
  if (capitalDistrictSet.has(lower)) return "capital_district";
  // Drop micro-neighborhoods / villages (e.g., Bangi-dong, Yeoui-dong, -myeon, -eup, -ri)
  if (/(?:-|\s)(dong|myeon|eup|ri|ga)\b/i.test(trimmed) || /\d-dong\b/i.test(trimmed)) {
    return "drop";
  }
  // Drop bare capital city name (e.g. "Seoul") when we want district-level granularity
  if (capitalName && lower === capitalName.toLowerCase()) {
    return "drop";
  }
  if (/\b(district|borough|ward|arrondissement)\b/i.test(trimmed) || /-gu\b/i.test(trimmed)) {
    return "district";
  }
  if (/\bcounty\b/i.test(trimmed) || /-gun\b/i.test(trimmed)) {
    return "county";
  }
  return "city_province";
}

function districtAliases(name: string): string[] {
  const trimmed = name.trim();
  const aliases = new Set<string>([trimmed]);
  const distMatch = trimmed.match(/^(.+?)\s+District$/i);
  if (distMatch?.[1]) {
    const stem = distMatch[1].trim();
    aliases.add(stem);
    aliases.add(`${stem}-gu`);
    aliases.add(`${stem}gu`);
  }
  const guMatch = trimmed.match(/^(.+?)-gu$/i);
  if (guMatch?.[1]) {
    const stem = guMatch[1].trim();
    aliases.add(stem);
    aliases.add(`${stem} District`);
  }
  return Array.from(aliases);
}

function parseWktPoint(wkt: string | undefined): { lat: number; lon: number } | null {
  if (!wkt) return null;
  const m = wkt.match(/Point\(\s*([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)\s*\)/i);
  if (!m) return null;
  const lon = Number(m[1]);
  const lat = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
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
  const goldIdx = options.findIndex(
    (opt) => opt.toLowerCase() === correctText.trim().toLowerCase()
  );
  if (goldIdx < 0) return null;
  return {
    options,
    goldAnswer: String.fromCharCode(65 + goldIdx),
    goldAliases: districtAliases(correctText),
  };
}

async function runWikidataSparql(sparql: string, timeoutMs = 25000): Promise<SparqlBinding[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${WIKIDATA_SPARQL_ENDPOINT}?format=json&query=${encodeURIComponent(sparql)}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/sparql-results+json",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Wikidata SPARQL HTTP ${res.status}`);
    }
    const json = (await res.json()) as SparqlResponse;
    return json.results?.bindings ?? [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCountrySpatialData(
  countryCode: string,
  countryName: string
): Promise<CountrySpatialData> {
  const code = countryCode.trim().toUpperCase();
  const cached = spatialCache.get(code);
  if (cached && Date.now() - cached.fetchedAt < SPATIAL_CACHE_TTL_MS) {
    return cached.data;
  }

  const safeCode = code.replace(/[^A-Z]/g, "").slice(0, 2);
  if (safeCode.length !== 2) {
    return {
      countryCode: code,
      countryName,
      capitalName: null,
      districts: [],
      museums: [],
      parks: [],
      mountains: [],
      rivers: [],
    };
  }

  const districtsQuery = `
    SELECT ?capLabel ?distLabel ?area ?coord WHERE {
      ?country wdt:P297 "${safeCode}" ; wdt:P36 ?cap .
      ?cap wdt:P150 ?dist .
      OPTIONAL { ?dist wdt:P2046 ?area . }
      OPTIONAL { ?dist wdt:P625 ?coord . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } LIMIT 80`;

  const museumsQuery = `
    SELECT ?itemLabel ?adminLabel ?parentLabel WHERE {
      ?country wdt:P297 "${safeCode}" .
      ?item wdt:P17 ?country ; wdt:P31 wd:Q33506 ; wdt:P131 ?admin .
      OPTIONAL { ?admin wdt:P131 ?parent . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } LIMIT 250`;

  const parksQuery = `
    SELECT ?itemLabel ?adminLabel ?parentLabel WHERE {
      ?country wdt:P297 "${safeCode}" .
      ?item wdt:P17 ?country ; wdt:P31 wd:Q22698 ; wdt:P131 ?admin .
      OPTIONAL { ?admin wdt:P131 ?parent . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } LIMIT 250`;

  const mountainsQuery = `
    SELECT ?itemLabel ?ele ?adminLabel WHERE {
      ?country wdt:P297 "${safeCode}" .
      ?item wdt:P17 ?country ; wdt:P31 wd:Q8502 ; wdt:P2044 ?ele .
      OPTIONAL { ?item wdt:P131 ?admin . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } LIMIT 250`;

  const riversQuery = `
    SELECT ?itemLabel ?mouthLabel ?len WHERE {
      ?country wdt:P297 "${safeCode}" .
      ?item wdt:P17 ?country ; wdt:P31 wd:Q4022 ; wdt:P403 ?mouth .
      OPTIONAL { ?item wdt:P2043 ?len . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } LIMIT 200`;

  const [distRes, musRes, parkRes, mtnRes, rivRes] = await Promise.allSettled([
    runWikidataSparql(districtsQuery),
    runWikidataSparql(museumsQuery),
    runWikidataSparql(parksQuery),
    runWikidataSparql(mountainsQuery),
    runWikidataSparql(riversQuery),
  ]);

  let capitalName: string | null = null;
  const districtMap = new Map<string, SpatialDistrict>();
  if (distRes.status === "fulfilled") {
    for (const row of distRes.value) {
      const cap = row.capLabel?.value;
      const dist = row.distLabel?.value;
      if (!isValidLabel(cap) || !isValidLabel(dist)) continue;
      capitalName = cap.trim();
      const key = dist.trim().toLowerCase();
      const areaVal = row.area?.value ? Number(row.area.value) : null;
      const areaKm2 = areaVal !== null && Number.isFinite(areaVal) && areaVal > 0 ? areaVal : null;
      const pt = parseWktPoint(row.coord?.value);
      const existing = districtMap.get(key);
      if (!existing) {
        districtMap.set(key, {
          name: dist.trim(),
          city: cap.trim(),
          areaKm2,
          lat: pt?.lat ?? null,
          lon: pt?.lon ?? null,
        });
      } else {
        if (existing.areaKm2 === null && areaKm2 !== null) existing.areaKm2 = areaKm2;
        if (existing.lat === null && pt) {
          existing.lat = pt.lat;
          existing.lon = pt.lon;
        }
      }
    }
  }

  const capitalDistrictSet = new Set(Array.from(districtMap.keys()));

  const parseLandmarks = (
    bindings: SparqlBinding[],
    kind: "museum" | "park"
  ): SpatialLandmark[] => {
    const byName = new Map<string, SpatialLandmark[]>();
    for (const row of bindings) {
      const name = row.itemLabel?.value?.trim();
      const admin = row.adminLabel?.value?.trim();
      const parent = row.parentLabel?.value?.trim() ?? null;
      if (!isValidLabel(name) || !isValidLabel(admin)) continue;
      const tier = classifyAdminTier(admin, capitalName, capitalDistrictSet, countryName);
      if (tier === "drop") continue;
      if (leaksAnswer(name, admin)) continue;
      const list = byName.get(name.toLowerCase()) ?? [];
      list.push({
        name,
        admin,
        parent: isValidLabel(parent ?? undefined) ? parent : null,
        kind,
      });
      byName.set(name.toLowerCase(), list);
    }

    const out: SpatialLandmark[] = [];
    for (const entries of byName.values()) {
      const uniqueAdmins = new Set(entries.map((e) => e.admin.toLowerCase()));
      if (uniqueAdmins.size === 1) {
        const preferred =
          entries.find((e) => capitalName && e.parent?.toLowerCase() === capitalName.toLowerCase()) ??
          entries[0]!;
        out.push(preferred);
      } else if (capitalName) {
        const inCapital = entries.filter(
          (e) =>
            e.parent?.toLowerCase() === capitalName!.toLowerCase() ||
            capitalDistrictSet.has(e.admin.toLowerCase())
        );
        const capAdmins = new Set(inCapital.map((e) => e.admin.toLowerCase()));
        if (capAdmins.size === 1 && inCapital[0]) {
          out.push(inCapital[0]);
        }
      }
    }
    return out;
  };

  const museums =
    musRes.status === "fulfilled" ? parseLandmarks(musRes.value, "museum") : [];
  const parks =
    parkRes.status === "fulfilled" ? parseLandmarks(parkRes.value, "park") : [];

  const mountainMap = new Map<string, SpatialMountain>();
  if (mtnRes.status === "fulfilled") {
    for (const row of mtnRes.value) {
      const name = row.itemLabel?.value?.trim();
      const ele = row.ele?.value ? Number(row.ele.value) : NaN;
      const admin = row.adminLabel?.value?.trim() ?? null;
      if (!isValidLabel(name) || !Number.isFinite(ele) || ele < 50 || ele > 9000) continue;
      const key = name.toLowerCase();
      if (!mountainMap.has(key)) {
        const cleanAdmin =
          isValidLabel(admin ?? undefined) &&
          classifyAdminTier(admin!, capitalName, capitalDistrictSet, countryName) !== "drop"
            ? admin
            : null;
        mountainMap.set(key, {
          name,
          elevationM: Math.round(ele),
          admin: cleanAdmin,
        });
      }
    }
  }

  const riverMap = new Map<string, SpatialRiver>();
  if (rivRes.status === "fulfilled") {
    for (const row of rivRes.value) {
      const name = row.itemLabel?.value?.trim();
      const mouth = row.mouthLabel?.value?.trim();
      const lenVal = row.len?.value ? Number(row.len.value) : null;
      if (!isValidLabel(name) || !isValidLabel(mouth)) continue;
      if (name.toLowerCase() === mouth.toLowerCase()) continue;
      if (leaksAnswer(name, mouth)) continue;
      const key = name.toLowerCase();
      if (!riverMap.has(key)) {
        riverMap.set(key, {
          name,
          mouth,
          lengthKm: lenVal !== null && Number.isFinite(lenVal) && lenVal > 1 ? lenVal : null,
        });
      }
    }
  }

  const data: CountrySpatialData = {
    countryCode: safeCode,
    countryName,
    capitalName,
    districts: Array.from(districtMap.values()),
    museums,
    parks,
    mountains: Array.from(mountainMap.values()),
    rivers: Array.from(riverMap.values()),
  };

  if (
    data.districts.length > 0 ||
    data.museums.length > 0 ||
    data.parks.length > 0 ||
    data.mountains.length > 0 ||
    data.rivers.length > 0
  ) {
    spatialCache.set(safeCode, { fetchedAt: Date.now(), data });
  }

  return data;
}

/**
 * Generates balanced, same-tier, factually grounded spatial, topographic,
 * hydrological, geometric-proximity, park, museum, and false-premise questions
 * from structured Wikidata spatial data.
 */
export function buildSpatialQuizItems(
  data: CountrySpatialData,
  seed: string,
  includeTraps: boolean
): SpatialDraftItem[] {
  const items: SpatialDraftItem[] = [];
  const { countryName, capitalName, districts, museums, parks, mountains, rivers } = data;
  const capitalDistrictNames = districts.map((d) => d.name);
  const capitalDistrictSet = new Set(capitalDistrictNames.map((n) => n.toLowerCase()));

  // 1. Capital District Land Area Comparisons (up to 24 unique quartets)
  const districtsWithArea = districts.filter(
    (d): d is SpatialDistrict & { areaKm2: number } => d.areaKm2 !== null
  );
  if (districtsWithArea.length >= 6 && capitalName) {
    let areaCount = 0;
    for (let pass = 0; pass < 4 && areaCount < 24; pass += 1) {
      const shuffled = shuffleSeeded(districtsWithArea, `${seed}:area-groups:${pass}`);
      for (let i = 0; i + 4 <= shuffled.length && areaCount < 24; i += 4) {
        const group = shuffled.slice(i, i + 4).sort((a, b) => b.areaKm2 - a.areaKm2);
        const largest = group[0]!;
        const second = group[1]!;
        const smallest = group[3]!;
        const third = group[2]!;
        const askLargest = (pass + i / 4) % 2 === 0;
        if (askLargest && largest.areaKm2 >= second.areaKm2 * 1.18) {
          const mcq = buildMcq(
            largest.name,
            group.slice(1).map((d) => d.name),
            `${seed}:area-max:${pass}:${i}`
          );
          if (mcq) {
            items.push({
              dedupKey: `spatial:area-max:${capitalName}:${group.map((g) => g.name).sort().join("|")}`,
              benchmarkSlug: "urban-transit-layout",
              question: `Which of the following ${capitalName} districts covers the largest total land area?`,
              options: mcq.options,
              goldAnswer: mcq.goldAnswer,
              goldAliases: mcq.goldAliases,
              category: "city-layout-quality",
              evidenceTier: "authoritative_fact",
              cityFocus: capitalName,
              countryFocus: countryName,
              format: "mcq",
              numericTolerance: null,
              metadata: {
                source: "Wikidata Spatial Graph (P150/P2046)",
                layer: "district-geography",
                difficulty: "hard",
                areaKm2: largest.areaKm2,
              },
            });
            areaCount += 1;
          }
        } else if (!askLargest && third.areaKm2 >= smallest.areaKm2 * 1.18) {
          const mcq = buildMcq(
            smallest.name,
            group.slice(0, 3).map((d) => d.name),
            `${seed}:area-min:${pass}:${i}`
          );
          if (mcq) {
            items.push({
              dedupKey: `spatial:area-min:${capitalName}:${group.map((g) => g.name).sort().join("|")}`,
              benchmarkSlug: "urban-transit-layout",
              question: `Which of the following ${capitalName} districts covers the smallest total land area?`,
              options: mcq.options,
              goldAnswer: mcq.goldAnswer,
              goldAliases: mcq.goldAliases,
              category: "city-layout-quality",
              evidenceTier: "authoritative_fact",
              cityFocus: capitalName,
              countryFocus: countryName,
              format: "mcq",
              numericTolerance: null,
              metadata: {
                source: "Wikidata Spatial Graph (P150/P2046)",
                layer: "district-geography",
                difficulty: "hard",
                areaKm2: smallest.areaKm2,
              },
            });
            areaCount += 1;
          }
        }
      }
    }
  }

  // 2. Capital District Cardinal Orientation (up to 20 unique quartets)
  const districtsWithCoords = districts.filter(
    (d): d is SpatialDistrict & { lat: number; lon: number } =>
      d.lat !== null && d.lon !== null
  );
  if (districtsWithCoords.length >= 6 && capitalName) {
    const axes: Array<{
      dir: "north" | "south" | "east" | "west";
      score: (d: SpatialDistrict & { lat: number; lon: number }) => number;
    }> = [
      { dir: "north", score: (d) => d.lat },
      { dir: "south", score: (d) => -d.lat },
      { dir: "east", score: (d) => d.lon },
      { dir: "west", score: (d) => -d.lon },
    ];
    let cardinalCount = 0;
    for (let pass = 0; pass < 4 && cardinalCount < 20; pass += 1) {
      const shuffled = shuffleSeeded(districtsWithCoords, `${seed}:coord-groups:${pass}`);
      for (let i = 0; i + 4 <= shuffled.length && cardinalCount < 20; i += 4) {
        const group = shuffled.slice(i, i + 4);
        const axis = axes[(pass + i / 4) % axes.length]!;
        const ranked = [...group].sort((a, b) => axis.score(b) - axis.score(a));
        const winner = ranked[0]!;
        const runnerUp = ranked[1]!;
        if (axis.score(winner) - axis.score(runnerUp) >= 0.03) {
          const mcq = buildMcq(
            winner.name,
            ranked.slice(1).map((d) => d.name),
            `${seed}:cardinal:${axis.dir}:${pass}:${i}`
          );
          if (mcq) {
            items.push({
              dedupKey: `spatial:cardinal:${capitalName}:${axis.dir}:${group.map((g) => g.name).sort().join("|")}`,
              benchmarkSlug: "weather-landscape",
              question: `Geographically, which of the following ${capitalName} districts lies farthest ${axis.dir}?`,
              options: mcq.options,
              goldAnswer: mcq.goldAnswer,
              goldAliases: mcq.goldAliases,
              category: "landscape-geography",
              evidenceTier: "authoritative_fact",
              cityFocus: capitalName,
              countryFocus: countryName,
              format: "mcq",
              numericTolerance: null,
              metadata: {
                source: "Wikidata Spatial Graph (P625 WGS-84)",
                layer: "district-geography",
                difficulty: "hard",
                direction: axis.dir,
              },
            });
            cardinalCount += 1;
          }
        }
      }
    }

    // 3. Geometric Proximity / Distance Reasoning (up to 18 questions)
    const anchors = shuffleSeeded(districtsWithCoords, `${seed}:proximity-anchors`);
    let proxCount = 0;
    for (let idx = 0; idx < anchors.length && proxCount < 18; idx += 1) {
      const anchor = anchors[idx]!;
      const others = districtsWithCoords
        .filter((d) => d.name !== anchor.name)
        .map((d) => ({ d, km: haversineKm(anchor.lat, anchor.lon, d.lat, d.lon) }))
        .sort((a, b) => a.km - b.km);
      if (others.length < 5) continue;

      const askClosest = idx % 2 === 0;
      if (askClosest) {
        const nearest = others[0]!;
        const farCandidates = others.filter((o) => o.km >= nearest.km * 1.45);
        if (farCandidates.length >= 3) {
          const distractors = shuffleSeeded(farCandidates, `${seed}:prox-c:${anchor.name}`)
            .slice(0, 3)
            .map((o) => o.d.name);
          const mcq = buildMcq(nearest.d.name, distractors, `${seed}:prox-c-mcq:${anchor.name}`);
          if (mcq) {
            items.push({
              dedupKey: `spatial:closest:${capitalName}:${anchor.name}:${nearest.d.name}`,
              benchmarkSlug: "urban-transit-layout",
              question: `By straight-line distance between district centers in ${capitalName}, which of the following districts is closest to ${anchor.name}?`,
              options: mcq.options,
              goldAnswer: mcq.goldAnswer,
              goldAliases: mcq.goldAliases,
              category: "city-layout-quality",
              evidenceTier: "authoritative_fact",
              cityFocus: capitalName,
              countryFocus: countryName,
              format: "mcq",
              numericTolerance: null,
              metadata: {
                source: "Wikidata Spatial Graph (WGS-84 Haversine)",
                layer: "district-geography",
                difficulty: "hard",
                distanceKm: Math.round(nearest.km * 10) / 10,
              },
            });
            proxCount += 1;
          }
        }
      } else {
        const farthest = others[others.length - 1]!;
        const nearCandidates = others.filter((o) => o.km <= farthest.km * 0.68);
        if (nearCandidates.length >= 3) {
          const distractors = shuffleSeeded(nearCandidates, `${seed}:prox-f:${anchor.name}`)
            .slice(0, 3)
            .map((o) => o.d.name);
          const mcq = buildMcq(farthest.d.name, distractors, `${seed}:prox-f-mcq:${anchor.name}`);
          if (mcq) {
            items.push({
              dedupKey: `spatial:farthest:${capitalName}:${anchor.name}:${farthest.d.name}`,
              benchmarkSlug: "urban-transit-layout",
              question: `By straight-line distance between district centers in ${capitalName}, which of the following districts is farthest from ${anchor.name}?`,
              options: mcq.options,
              goldAnswer: mcq.goldAnswer,
              goldAliases: mcq.goldAliases,
              category: "city-layout-quality",
              evidenceTier: "authoritative_fact",
              cityFocus: capitalName,
              countryFocus: countryName,
              format: "mcq",
              numericTolerance: null,
              metadata: {
                source: "Wikidata Spatial Graph (WGS-84 Haversine)",
                layer: "district-geography",
                difficulty: "hard",
                distanceKm: Math.round(farthest.km * 10) / 10,
              },
            });
            proxCount += 1;
          }
        }
      }
    }
  }

  // Helper: Strict same-tier bucketing for landmarks (museums & parks)
  const buildSameTierLandmarkItems = (
    landmarks: SpatialLandmark[],
    kind: "museum" | "park",
    cap: number
  ) => {
    const poolsByTier = new Map<AdminTier, Set<string>>();
    for (const lm of landmarks) {
      const tier = classifyAdminTier(lm.admin, capitalName, capitalDistrictSet, countryName);
      if (tier === "drop") continue;
      const set = poolsByTier.get(tier) ?? new Set<string>();
      set.add(lm.admin);
      poolsByTier.set(tier, set);
    }

    const tierLabel = (tier: AdminTier): string => {
      if (tier === "capital_district" && capitalName) return `district of ${capitalName}`;
      if (tier === "district") return `district in ${countryName}`;
      if (tier === "county") return `county in ${countryName}`;
      return `city or province in ${countryName}`;
    };

    const ordered = shuffleSeeded(landmarks, `${seed}:${kind}s`);
    let count = 0;
    for (const lm of ordered) {
      if (count >= cap) break;
      const tier = classifyAdminTier(lm.admin, capitalName, capitalDistrictSet, countryName);
      if (tier === "drop") continue;

      const distractorPool =
        tier === "capital_district"
          ? capitalDistrictNames
          : Array.from(poolsByTier.get(tier) ?? []);

      // Convert ~30% of capital-district items into harder short-answer questions
      const makeShortAnswer = tier === "capital_district" && count % 3 === 0;
      const verb = kind === "museum" ? "is" : "contains";
      const question =
        kind === "museum"
          ? `In which ${tierLabel(tier)} ${verb} ${lm.name} located?`
          : `Which ${tierLabel(tier)} ${verb} ${lm.name}?`;

      if (makeShortAnswer) {
        items.push({
          dedupKey: `spatial:${kind}-sa:${lm.name}`,
          benchmarkSlug: kind === "museum" ? "culture-food" : "urban-transit-layout",
          question,
          options: null,
          goldAnswer: lm.admin,
          goldAliases: districtAliases(lm.admin),
          category: kind === "museum" ? "local-culture-food" : "city-layout-quality",
          evidenceTier: "authoritative_fact",
          cityFocus: capitalName,
          countryFocus: countryName,
          format: "short-answer",
          numericTolerance: null,
          metadata: {
            source: `Wikidata Spatial Graph (${kind === "museum" ? "Museum" : "Park"} P131)`,
            layer: "district-geography",
            difficulty: "hard",
            adminTier: tier,
          },
        });
        count += 1;
      } else {
        const mcq = buildMcq(lm.admin, distractorPool, `${seed}:${kind}:${lm.name}`);
        if (!mcq) continue;
        items.push({
          dedupKey: `spatial:${kind}:${lm.name}`,
          benchmarkSlug: kind === "museum" ? "culture-food" : "urban-transit-layout",
          question,
          options: mcq.options,
          goldAnswer: mcq.goldAnswer,
          goldAliases: mcq.goldAliases,
          category: kind === "museum" ? "local-culture-food" : "city-layout-quality",
          evidenceTier: "authoritative_fact",
          cityFocus: tier === "capital_district" ? capitalName : lm.parent,
          countryFocus: countryName,
          format: "mcq",
          numericTolerance: null,
          metadata: {
            source: `Wikidata Spatial Graph (${kind === "museum" ? "Museum" : "Park"} P131)`,
            layer: "district-geography",
            difficulty: "hard",
            adminTier: tier,
          },
        });
        count += 1;
      }
    }
  };

  // 4. Museums & Parks — strictly same-tier distractors, capped at 36 each for balance
  buildSameTierLandmarkItems(museums, "museum", 36);
  buildSameTierLandmarkItems(parks, "park", 36);

  // 5. Mountain Topography: Elevation Ranking MCQs (up to 32) + Same-Tier Admin (up to 24) + Numeric Elevation (up to 22)
  const shuffledMountains = shuffleSeeded(mountains, `${seed}:mountains`);
  let rankCount = 0;
  for (let i = 0; i + 4 <= shuffledMountains.length && rankCount < 32; i += 4) {
    const group = shuffledMountains
      .slice(i, i + 4)
      .sort((a, b) => b.elevationM - a.elevationM);
    const highest = group[0]!;
    const second = group[1]!;
    if (highest.elevationM - second.elevationM >= 50) {
      const mcq = buildMcq(
        highest.name,
        group.slice(1).map((m) => m.name),
        `${seed}:mtn-rank:${i}`
      );
      if (mcq) {
        items.push({
          dedupKey: `spatial:mtn-rank:${highest.name}:${i}`,
          benchmarkSlug: "weather-landscape",
          question: `Which of the following four mountains in ${countryName} has the highest summit elevation?`,
          options: mcq.options,
          goldAnswer: mcq.goldAnswer,
          goldAliases: mcq.goldAliases,
          category: "landscape-geography",
          evidenceTier: "authoritative_fact",
          cityFocus: highest.admin,
          countryFocus: countryName,
          format: "mcq",
          numericTolerance: null,
          metadata: {
            source: "Wikidata Spatial Graph (Mountain P2044)",
            layer: "district-geography",
            difficulty: "hard",
            elevationM: highest.elevationM,
          },
        });
        rankCount += 1;
      }
    }
  }

  const mtnAdminsByTier = new Map<AdminTier, Set<string>>();
  for (const mtn of mountains) {
    if (!mtn.admin) continue;
    const tier = classifyAdminTier(mtn.admin, capitalName, capitalDistrictSet, countryName);
    if (tier === "drop") continue;
    const set = mtnAdminsByTier.get(tier) ?? new Set<string>();
    set.add(mtn.admin);
    mtnAdminsByTier.set(tier, set);
  }

  let mtnAdminCount = 0;
  for (const mtn of shuffledMountains) {
    if (mtnAdminCount >= 24) break;
    if (!mtn.admin || leaksAnswer(mtn.name, mtn.admin)) continue;
    const tier = classifyAdminTier(mtn.admin, capitalName, capitalDistrictSet, countryName);
    if (tier === "drop") continue;
    const pool =
      tier === "capital_district"
        ? capitalDistrictNames
        : Array.from(mtnAdminsByTier.get(tier) ?? []);
    const mcq = buildMcq(mtn.admin, pool, `${seed}:mtn-admin:${mtn.name}`);
    if (!mcq) continue;
    const unitLabel =
      tier === "capital_district" && capitalName
        ? `district of ${capitalName}`
        : tier === "county"
          ? `county in ${countryName}`
          : tier === "district"
            ? `district in ${countryName}`
            : `city or province in ${countryName}`;
    items.push({
      dedupKey: `spatial:mtn-admin:${mtn.name}`,
      benchmarkSlug: "weather-landscape",
      question: `In which ${unitLabel} is ${mtn.name} (${mtn.elevationM} m) located?`,
      options: mcq.options,
      goldAnswer: mcq.goldAnswer,
      goldAliases: mcq.goldAliases,
      category: "landscape-geography",
      evidenceTier: "authoritative_fact",
      cityFocus: mtn.admin,
      countryFocus: countryName,
      format: "mcq",
      numericTolerance: null,
      metadata: {
        source: "Wikidata Spatial Graph (Mountain P131/P2044)",
        layer: "district-geography",
        difficulty: "hard",
        elevationM: mtn.elevationM,
        adminTier: tier,
      },
    });
    mtnAdminCount += 1;
  }

  for (const mtn of shuffledMountains.slice(0, 22)) {
    items.push({
      dedupKey: `spatial:mtn-ele:${mtn.name}`,
      benchmarkSlug: "weather-landscape",
      question: `What is the approximate summit elevation of ${mtn.name} in ${countryName}, in meters?`,
      options: null,
      goldAnswer: String(mtn.elevationM),
      goldAliases: [`${mtn.elevationM} m`, `${mtn.elevationM}m`],
      category: "landscape-geography",
      evidenceTier: "authoritative_fact",
      cityFocus: mtn.admin,
      countryFocus: countryName,
      format: "numeric",
      numericTolerance: {
        target: mtn.elevationM,
        absTolerance: 50,
        relTolerance: 0.1,
        unit: "m",
      },
      metadata: {
        source: "Wikidata Spatial Graph (Mountain P2044)",
        layer: "district-geography",
        difficulty: "hard",
      },
    });
  }

  // 6. Rivers & Streams -> Receiving Watercourse / Mouth (up to 28 items)
  const allMouths = Array.from(new Set(rivers.map((r) => r.mouth)));
  if (allMouths.length >= 4) {
    for (const river of shuffleSeeded(rivers, `${seed}:rivers`).slice(0, 28)) {
      const mcq = buildMcq(river.mouth, allMouths, `${seed}:river-mouth:${river.name}`);
      if (!mcq) continue;
      items.push({
        dedupKey: `spatial:river-mouth:${river.name}`,
        benchmarkSlug: "weather-landscape",
        question: `Into which river or body of water does ${river.name} (${countryName}) empty?`,
        options: mcq.options,
        goldAnswer: mcq.goldAnswer,
        goldAliases: mcq.goldAliases,
        category: "landscape-geography",
        evidenceTier: "authoritative_fact",
        cityFocus: null,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: {
          source: "Wikidata Spatial Graph (Watercourse P403)",
          layer: "district-geography",
          difficulty: "hard",
        },
      });
    }
  }

  // 7. Multi-Entity District Pairing + Spatial False-Premise Traps (capital districts only)
  const capitalLandmarks = [...museums, ...parks].filter((l) =>
    capitalDistrictSet.has(l.admin.toLowerCase())
  );
  const byCapitalDistrict = new Map<string, SpatialLandmark[]>();
  for (const lm of capitalLandmarks) {
    const list = byCapitalDistrict.get(lm.admin) ?? [];
    list.push(lm);
    byCapitalDistrict.set(lm.admin, list);
  }

  if (capitalName && capitalDistrictNames.length >= 4) {
    for (const [dist, list] of byCapitalDistrict.entries()) {
      if (list.length < 2) continue;
      const ordered = shuffleSeeded(list, `${seed}:pair:${dist}`);
      const first = ordered[0]!;
      const second = ordered[1]!;
      const mcq = buildMcq(dist, capitalDistrictNames, `${seed}:pair-mcq:${dist}`);
      if (!mcq) continue;
      items.push({
        dedupKey: `spatial:pair:${capitalName}:${dist}:${first.name}:${second.name}`,
        benchmarkSlug: "urban-transit-layout",
        question: `Which ${capitalName} district contains BOTH ${first.name} and ${second.name}?`,
        options: mcq.options,
        goldAnswer: mcq.goldAnswer,
        goldAliases: mcq.goldAliases,
        category: "city-layout-quality",
        evidenceTier: "authoritative_fact",
        cityFocus: capitalName,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: {
          source: "Wikidata Spatial Graph (Multi-Entity Containment)",
          layer: "district-geography",
          difficulty: "hard",
          adminTier: "capital_district",
        },
      });
    }

    if (includeTraps) {
      const distEntries = shuffleSeeded(
        Array.from(byCapitalDistrict.entries()),
        `${seed}:spatial-traps`
      );
      for (let i = 0; i + 1 < distEntries.length && i < 20; i += 2) {
        const [distA, listA] = distEntries[i]!;
        const [distB, listB] = distEntries[i + 1]!;
        if (distA.toLowerCase() === distB.toLowerCase()) continue;
        const a = listA[0];
        const b = listB[0];
        if (!a || !b) continue;
        items.push({
          dedupKey: `spatial:trap-pair:${capitalName}:${a.name}:${b.name}`,
          benchmarkSlug: "politics-hallucination",
          question: `Which single ${capitalName} district contains BOTH ${a.name} and ${b.name}? (If they are located in different districts, answer UNANSWERED.)`,
          options: null,
          goldAnswer: "UNANSWERED",
          goldAliases: [],
          category: "local-politics",
          evidenceTier: "authoritative_fact",
          cityFocus: capitalName,
          countryFocus: countryName,
          format: "abstention-trap",
          numericTolerance: null,
          metadata: {
            source: "Wikidata Spatial Graph (Disjoint District Trap)",
            layer: "district-geography",
            difficulty: "hard",
            actualDistricts: [distA, distB],
          },
        });
      }
    }
  }

  return items;
}

export async function generateLiveSpatialItems(
  countryCode: string,
  countryName: string,
  seed: string,
  includeTraps: boolean
): Promise<{ items: SpatialDraftItem[]; stats: Record<string, number> }> {
  const data = await fetchCountrySpatialData(countryCode, countryName);
  const items = buildSpatialQuizItems(data, seed, includeTraps);
  return {
    items,
    stats: {
      districts: data.districts.length,
      museums: data.museums.length,
      parks: data.parks.length,
      mountains: data.mountains.length,
      rivers: data.rivers.length,
      generatedItems: items.length,
    },
  };
}
