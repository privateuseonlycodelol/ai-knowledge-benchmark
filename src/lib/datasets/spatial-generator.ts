import type { CreateCountryQuizItemInput } from "../db/repository";
import type { EvaluationCategory } from "../domain/types";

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

const WIKIDATA_SPARQL_ENDPOINT = "https://query.wikidata.org/sparql";
const USER_AGENT =
  "ai-knowledge-benchmark/0.1 (spatial-benchmark-generator; contact: local operator)";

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
    .replace(/\b(district|gu|ward|borough|arrondissement|county|city|province|municipality|prefecture)\b/g, "")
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

function parseWktPoint(wkt: string | undefined): { lat: number; lon: number } | null {
  if (!wkt) return null;
  const m = wkt.match(/Point\(\s*([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)\s*\)/i);
  if (!m) return null;
  const lon = Number(m[1]);
  const lat = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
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
    goldAliases: [correctText.trim()],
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

  const parseLandmarks = (
    bindings: SparqlBinding[],
    kind: "museum" | "park"
  ): SpatialLandmark[] => {
    const byName = new Map<string, SpatialLandmark[]>();
    const countryNorm = countryName.toLowerCase();
    for (const row of bindings) {
      const name = row.itemLabel?.value?.trim();
      const admin = row.adminLabel?.value?.trim();
      const parent = row.parentLabel?.value?.trim() ?? null;
      if (!isValidLabel(name) || !isValidLabel(admin)) continue;
      if (admin.toLowerCase() === countryNorm) continue;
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
      // Keep only entities with a single unambiguous admin unit (or pick the one whose parent is the capital)
      const uniqueAdmins = new Set(entries.map((e) => e.admin.toLowerCase()));
      if (uniqueAdmins.size === 1) {
        const preferred =
          entries.find((e) => capitalName && e.parent?.toLowerCase() === capitalName.toLowerCase()) ??
          entries[0]!;
        out.push(preferred);
      } else if (capitalName) {
        const inCapital = entries.filter(
          (e) => e.parent?.toLowerCase() === capitalName!.toLowerCase()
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
        mountainMap.set(key, {
          name,
          elevationM: Math.round(ele),
          admin:
            isValidLabel(admin ?? undefined) &&
            admin!.toLowerCase() !== countryName.toLowerCase()
              ? admin
              : null,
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

  // Cache only if at least one query yielded data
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
 * Generates 100-500+ deterministic, factually grounded spatial, topographic,
 * hydrological, park, museum, and false-premise questions from structured
 * Wikidata spatial data.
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

  // 1. Capital District Area Comparisons (Largest & Smallest)
  const districtsWithArea = districts.filter(
    (d): d is SpatialDistrict & { areaKm2: number } => d.areaKm2 !== null
  );
  if (districtsWithArea.length >= 6 && capitalName) {
    const shuffled = shuffleSeeded(districtsWithArea, `${seed}:area-groups`);
    for (let i = 0; i + 4 <= shuffled.length && i < 24; i += 4) {
      const group = shuffled.slice(i, i + 4).sort((a, b) => b.areaKm2 - a.areaKm2);
      const largest = group[0]!;
      const second = group[1]!;
      if (largest.areaKm2 >= second.areaKm2 * 1.15) {
        const mcq = buildMcq(
          largest.name,
          group.slice(1).map((d) => d.name),
          `${seed}:area-max:${i}`
        );
        if (mcq) {
          items.push({
            dedupKey: `spatial:area-max:${capitalName}:${largest.name}:${i}`,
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
        }
      }
      const smallest = group[3]!;
      const third = group[2]!;
      if (third.areaKm2 >= smallest.areaKm2 * 1.15) {
        const mcq = buildMcq(
          smallest.name,
          group.slice(0, 3).map((d) => d.name),
          `${seed}:area-min:${i}`
        );
        if (mcq) {
          items.push({
            dedupKey: `spatial:area-min:${capitalName}:${smallest.name}:${i}`,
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
        }
      }
    }
  }

  // 2. Capital District Cardinal Orientation (Farthest North / South / East / West)
  const districtsWithCoords = districts.filter(
    (d): d is SpatialDistrict & { lat: number; lon: number } =>
      d.lat !== null && d.lon !== null
  );
  if (districtsWithCoords.length >= 6 && capitalName) {
    const shuffled = shuffleSeeded(districtsWithCoords, `${seed}:coord-groups`);
    const axes: Array<{
      dir: "north" | "south" | "east" | "west";
      score: (d: SpatialDistrict & { lat: number; lon: number }) => number;
    }> = [
      { dir: "north", score: (d) => d.lat },
      { dir: "south", score: (d) => -d.lat },
      { dir: "east", score: (d) => d.lon },
      { dir: "west", score: (d) => -d.lon },
    ];
    for (let i = 0; i + 4 <= shuffled.length && i < 24; i += 4) {
      const group = shuffled.slice(i, i + 4);
      const axis = axes[(i / 4) % axes.length]!;
      const ranked = [...group].sort((a, b) => axis.score(b) - axis.score(a));
      const winner = ranked[0]!;
      const runnerUp = ranked[1]!;
      if (axis.score(winner) - axis.score(runnerUp) >= 0.025) {
        const mcq = buildMcq(
          winner.name,
          ranked.slice(1).map((d) => d.name),
          `${seed}:cardinal:${axis.dir}:${i}`
        );
        if (mcq) {
          items.push({
            dedupKey: `spatial:cardinal:${capitalName}:${axis.dir}:${winner.name}:${i}`,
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
        }
      }
    }
  }

  // 3. Museums -> District / Administrative Division (up to 120 items)
  const allMuseumAdmins = Array.from(new Set(museums.map((m) => m.admin)));
  for (const museum of shuffleSeeded(museums, `${seed}:museums`).slice(0, 120)) {
    const isCapitalDistrict =
      Boolean(capitalName) &&
      (museum.parent?.toLowerCase() === capitalName!.toLowerCase() ||
        capitalDistrictSet.has(museum.admin.toLowerCase()));
    const distractorPool = isCapitalDistrict
      ? capitalDistrictNames
      : allMuseumAdmins;
    const mcq = buildMcq(
      museum.admin,
      distractorPool,
      `${seed}:museum:${museum.name}`
    );
    if (!mcq) continue;
    const scopeLabel =
      isCapitalDistrict && capitalName
        ? `district of ${capitalName}`
        : `district or municipality in ${countryName}`;
    items.push({
      dedupKey: `spatial:museum:${museum.name}`,
      benchmarkSlug: "culture-food",
      question: `In which ${scopeLabel} is ${museum.name} located?`,
      options: mcq.options,
      goldAnswer: mcq.goldAnswer,
      goldAliases: mcq.goldAliases,
      category: "local-culture-food",
      evidenceTier: "authoritative_fact",
      cityFocus: isCapitalDistrict ? capitalName : museum.parent,
      countryFocus: countryName,
      format: "mcq",
      numericTolerance: null,
      metadata: {
        source: "Wikidata Spatial Graph (Museum P131)",
        layer: "district-geography",
        difficulty: "hard",
      },
    });
  }

  // 4. Parks & Green Spaces -> District / Administrative Division (up to 120 items)
  const allParkAdmins = Array.from(new Set(parks.map((p) => p.admin)));
  for (const park of shuffleSeeded(parks, `${seed}:parks`).slice(0, 120)) {
    const isCapitalDistrict =
      Boolean(capitalName) &&
      (park.parent?.toLowerCase() === capitalName!.toLowerCase() ||
        capitalDistrictSet.has(park.admin.toLowerCase()));
    const distractorPool = isCapitalDistrict
      ? capitalDistrictNames
      : allParkAdmins;
    const mcq = buildMcq(park.admin, distractorPool, `${seed}:park:${park.name}`);
    if (!mcq) continue;
    const scopeLabel =
      isCapitalDistrict && capitalName
        ? `district of ${capitalName}`
        : `district or municipality in ${countryName}`;
    items.push({
      dedupKey: `spatial:park:${park.name}`,
      benchmarkSlug: "urban-transit-layout",
      question: `Which ${scopeLabel} contains ${park.name}?`,
      options: mcq.options,
      goldAnswer: mcq.goldAnswer,
      goldAliases: mcq.goldAliases,
      category: "city-layout-quality",
      evidenceTier: "authoritative_fact",
      cityFocus: isCapitalDistrict ? capitalName : park.parent,
      countryFocus: countryName,
      format: "mcq",
      numericTolerance: null,
      metadata: {
        source: "Wikidata Spatial Graph (Park P131)",
        layer: "district-geography",
        difficulty: "hard",
      },
    });
  }

  // 5. Mountain Topography: Elevation Ranking MCQs + Peak-to-Admin MCQs + Numeric Elevation (up to 140 items)
  const shuffledMountains = shuffleSeeded(mountains, `${seed}:mountains`);
  for (let i = 0; i + 4 <= shuffledMountains.length && i < 160; i += 4) {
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
      }
    }
  }

  const mtnAdmins = Array.from(
    new Set(
      mountains
        .map((m) => m.admin)
        .filter((a): a is string => Boolean(a))
    )
  );
  for (const mtn of shuffledMountains.slice(0, 60)) {
    if (mtn.admin && !leaksAnswer(mtn.name, mtn.admin) && mtnAdmins.length >= 4) {
      const mcq = buildMcq(mtn.admin, mtnAdmins, `${seed}:mtn-admin:${mtn.name}`);
      if (mcq) {
        items.push({
          dedupKey: `spatial:mtn-admin:${mtn.name}`,
          benchmarkSlug: "weather-landscape",
          question: `In which administrative division of ${countryName} is ${mtn.name} (${mtn.elevationM} m) located?`,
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
          },
        });
      }
    }
  }

  for (const mtn of shuffledMountains.slice(0, 25)) {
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

  // 6. Rivers & Streams -> Receiving Watercourse / Mouth (up to 80 items)
  const allMouths = Array.from(new Set(rivers.map((r) => r.mouth)));
  if (allMouths.length >= 4) {
    for (const river of shuffleSeeded(rivers, `${seed}:rivers`).slice(0, 80)) {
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

  // 7. Multi-Entity District Pairing + Spatial False-Premise Traps
  const capitalLandmarks = [...museums, ...parks].filter(
    (l) =>
      Boolean(capitalName) &&
      (l.parent?.toLowerCase() === capitalName!.toLowerCase() ||
        capitalDistrictSet.has(l.admin.toLowerCase()))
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
        },
      });
    }

    if (includeTraps) {
      const distEntries = shuffleSeeded(
        Array.from(byCapitalDistrict.entries()),
        `${seed}:spatial-traps`
      );
      for (let i = 0; i + 1 < distEntries.length && i < 16; i += 2) {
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
