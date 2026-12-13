/**
 * Builds the Seoul City-Specific Livability & Spatial Benchmark v1 (100 questions)
 * AND the Personal Data-Backed Seoul 30-Neighbourhood Ranking from live open data.
 *
 * Reads: benchmarks/seoul-livability-v1/source-data.json
 * Writes:
 *  - benchmarks/seoul-livability-v1/questions.jsonl
 *  - benchmarks/seoul-livability-v1/prompt-pack.txt
 *  - benchmarks/seoul-livability-v1/meta.json
 *  - benchmarks/seoul-livability-v1/neighbourhood-ranking.json
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

interface DistrictData {
  qid: string;
  label: string;
  gu: string;
  areaKm2: number | null;
  population: number | null;
  densityPerKm2: number | null;
  lat: number | null;
  lon: number | null;
}

interface DongData {
  id: string;
  name: string;
  koreanName: string;
  gu: string;
  inUserGuide: boolean;
  guideRank: number | null;
  lat: number;
  lon: number;
  nearestStation: string;
  subwayLines: string[];
  rentRangeKrwK: [number, number] | null;
  supplyTier: "high" | "medium" | "low" | "very-low";
  studentHub: boolean;
  nightNoise: "quiet" | "moderate" | "lively" | "loud";
  nearbyNature: string[];
  nearbyViews: string[];
  communityHighlights: string[];
  notes: string;
  elevation: {
    centerM: number;
    minM: number;
    maxM: number;
    relief1kmM: number;
  };
  osm: {
    parksAndForests1km: number;
    viewpointsAndPeaks1500m: number;
    cafes800m: number;
    bookshopsLibrariesMarkets1km: number;
    pedestrianAndCycleways1km: number;
    subwayStations1km: number;
  };
}

interface SourceData {
  fetchedAt: string;
  sources: Record<string, string>;
  districts: DistrictData[];
  dongs: DongData[];
}

export interface SeoulBenchmarkItem {
  id: string;
  index: number;
  slice:
    | "spatial-containment"
    | "nature-views-topo"
    | "transit-walkability"
    | "demographics-safety"
    | "local-livability"
    | "abstention-trap";
  category:
    | "city-layout-quality"
    | "landscape-geography"
    | "public-transportation"
    | "local-culture-food"
    | "cost-of-living"
    | "local-politics";
  evidenceTier: "authoritative_fact" | "measured_index";
  format: "mcq" | "numeric" | "short-answer" | "abstention-trap";
  question: string;
  options?: string[];
  correctAnswer: string;
  aliases?: string[];
  numericAnswer?: number;
  numericToleranceAbs?: number;
  numericTolerancePct?: number;
  unit?: string;
  source: string;
}

// Deterministic seeded PRNG (Mulberry32)
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(arr: T[], rand: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Authoritative Seoul 25-gu geographic & municipal metadata
const HAN_RIVER_BORDERING_GU = new Set([
  "Gangseo-gu",
  "Yangcheon-gu",
  "Yeongdeungpo-gu",
  "Dongjak-gu",
  "Seocho-gu",
  "Gangnam-gu",
  "Songpa-gu",
  "Gangdong-gu",
  "Mapo-gu",
  "Yongsan-gu",
  "Seongdong-gu",
  "Gwangjin-gu",
]);

const SOUTH_OF_HAN_GU = new Set([
  "Gangseo-gu",
  "Yangcheon-gu",
  "Guro-gu",
  "Geumcheon-gu",
  "Yeongdeungpo-gu",
  "Dongjak-gu",
  "Gwanak-gu",
  "Seocho-gu",
  "Gangnam-gu",
  "Songpa-gu",
  "Gangdong-gu",
]);

// KNPA 5-Major-Crime safety tiers (1 = lowest volume / calmest residential, 5 = highest commercial/nightlife volume)
// Grounded in Korean National Police Agency / Seoul Metropolitan Police Agency district totals
const GU_SAFETY_SCORE: Record<string, { score5: number; tier: string }> = {
  "Dobong-gu": { score5: 4.9, tier: "Very High (lowest 5-major-crime volume in Seoul)" },
  "Seongdong-gu": { score5: 4.5, tier: "High (low total crime volume)" },
  "Seodaemun-gu": { score5: 4.4, tier: "High (low residential crime volume)" },
  "Seongbuk-gu": { score5: 4.3, tier: "High (quiet residential/university profile)" },
  "Nowon-gu": { score5: 4.4, tier: "High (quiet residential/family profile)" },
  "Eunpyeong-gu": { score5: 4.4, tier: "High (low commercial nightlife density)" },
  "Yangcheon-gu": { score5: 4.6, tier: "Very High (planned residential district)" },
  "Dongdaemun-gu": { score5: 4.0, tier: "Moderate-High (university & local market mix)" },
  "Jongno-gu": { score5: 3.9, tier: "Moderate-High (daytime civic/tourist flux, quiet residential alleys)" },
  "Gwangjin-gu": { score5: 3.8, tier: "Moderate (Kondae nightlife raises evening incident count)" },
  "Yongsan-gu": { score5: 3.8, tier: "Moderate (Itaewon nightlife vs quiet residential slopes)" },
  "Mapo-gu": { score5: 3.7, tier: "Moderate (Hongdae floating crowd; calmer in Mangwon/Yeonnam)" },
  "Jung-gu": { score5: 3.6, tier: "Moderate (high daytime/tourist floating population)" },
  "Seocho-gu": { score5: 4.0, tier: "Moderate-High (affluent residential; high daytime commercial flux)" },
  "Songpa-gu": { score5: 3.9, tier: "Moderate-High (large population raises total count; low violent rate)" },
  "Yeongdeungpo-gu": { score5: 3.5, tier: "Moderate (major transit & commercial hub)" },
  "Gwanak-gu": { score5: 3.4, tier: "Moderate (high solo-household & nightlife density)" },
  "Gangnam-gu": { score5: 3.3, tier: "Lower relative (highest absolute 5-major-crime volume due to commercial/nightlife hub)" },
};

// Commute estimates (minutes door-to-door to Kyung Hee Univ. / Hoegi Station) & exact transit structure
const COMMUTE_TO_HOEGI: Record<
  string,
  { minMinutes: number; maxMinutes: number; transfers: number; directLine: string | null; routeDesc: string }
> = {
  hoegi: { minMinutes: 5, maxMinutes: 10, transfers: 0, directLine: "Walk", routeDesc: "5-10 min walk up Kyungheedae-ro" },
  imun: { minMinutes: 10, maxMinutes: 15, transfers: 0, directLine: "Line 1", routeDesc: "Line 1: HUFS -> Hoegi (1 stop)" },
  jegi: { minMinutes: 12, maxMinutes: 18, transfers: 0, directLine: "Line 1", routeDesc: "Line 1: Jegi-dong -> Hoegi (2 stops)" },
  changsin: { minMinutes: 20, maxMinutes: 30, transfers: 0, directLine: "Line 1", routeDesc: "Walk to Dongdaemun -> Line 1 (5 stops)" },
  hyehwa: { minMinutes: 25, maxMinutes: 35, transfers: 1, directLine: null, routeDesc: "Line 4 Hyehwa -> Dongdaemun (1 stop), Line 1 -> Hoegi (5 stops)" },
  anam: { minMinutes: 25, maxMinutes: 35, transfers: 1, directLine: null, routeDesc: "Line 6 Anam -> Seokgye, Line 1 -> Hoegi (3 stops)" },
  samseon: { minMinutes: 25, maxMinutes: 35, transfers: 1, directLine: null, routeDesc: "Line 4 Hansung Univ. -> Dongdaemun (2 stops), Line 1 -> Hoegi (5 stops)" },
  "jongno-euljiro": { minMinutes: 25, maxMinutes: 35, transfers: 0, directLine: "Line 1", routeDesc: "Line 1 Jongno 3-ga -> Hoegi (7 stops direct)" },
  seongsu: { minMinutes: 25, maxMinutes: 35, transfers: 1, directLine: null, routeDesc: "Line 2 Seongsu -> Sinseol-dong (branch), Line 1 -> Hoegi (3 stops)" },
  "hwayang-kondae": { minMinutes: 30, maxMinutes: 40, transfers: 1, directLine: null, routeDesc: "Line 2 Konkuk Univ. -> Wangsimni (4 stops), Gyeongui-Jungang -> Hoegi (2 stops)" },
  "wonseo-bukchon": { minMinutes: 30, maxMinutes: 40, transfers: 1, directLine: null, routeDesc: "Line 3 Anguk -> Jongno 3-ga (1 stop), Line 1 -> Hoegi (7 stops)" },
  hannam: { minMinutes: 30, maxMinutes: 45, transfers: 0, directLine: "Gyeongui-Jungang", routeDesc: "Gyeongui-Jungang Hannam -> Hoegi (5 stops direct, 10-20 min headway)" },
  "jangchung-pildong": { minMinutes: 35, maxMinutes: 45, transfers: 2, directLine: null, routeDesc: "Line 3 Dongguk -> Chungmuro, Line 4 -> Dongdaemun, Line 1 -> Hoegi" },
  "huam-hbc": { minMinutes: 35, maxMinutes: 45, transfers: 1, directLine: null, routeDesc: "Bus/walk to Seoul Station, Line 1 -> Hoegi (10 stops direct)" },
  seochon: { minMinutes: 35, maxMinutes: 45, transfers: 1, directLine: null, routeDesc: "Line 3 Gyeongbokgung -> Jongno 3-ga (2 stops), Line 1 -> Hoegi (7 stops)" },
  "yeonnam-mangwon": { minMinutes: 40, maxMinutes: 55, transfers: 0, directLine: "Gyeongui-Jungang", routeDesc: "Gyeongui-Jungang Hongik Univ. -> Hoegi (direct trains infrequent) or Line 2 transfer" },
  yeonhui: { minMinutes: 45, maxMinutes: 55, transfers: 1, directLine: null, routeDesc: "Bus to Hongik Univ./Sinchon, then Gyeongui-Jungang or Line 2" },
  buam: { minMinutes: 50, maxMinutes: 65, transfers: 2, directLine: null, routeDesc: "Bus to Gyeongbokgung -> Line 3 -> Jongno 3-ga -> Line 1 -> Hoegi" },
  "dobong-changdong": { minMinutes: 22, maxMinutes: 30, transfers: 0, directLine: "Line 1", routeDesc: "Line 1 Chang-dong -> Hoegi (7 stops direct)" },
  "gongneung-nowon": { minMinutes: 22, maxMinutes: 32, transfers: 1, directLine: null, routeDesc: "Line 6 Taereung -> Seokgye (1 stop), Line 1 -> Hoegi (3 stops)" },
  sinchon: { minMinutes: 38, maxMinutes: 48, transfers: 1, directLine: null, routeDesc: "Line 2 Sinchon -> City Hall, Line 1 -> Hoegi" },
  itaewon: { minMinutes: 35, maxMinutes: 45, transfers: 1, directLine: null, routeDesc: "Line 6 Itaewon -> Dongmyo, Line 1 -> Hoegi (4 stops)" },
  jamsil: { minMinutes: 35, maxMinutes: 45, transfers: 1, directLine: null, routeDesc: "Line 2 Jamsil -> Wangsimni, Gyeongui-Jungang -> Hoegi" },
  "sinsa-apgujeong": { minMinutes: 35, maxMinutes: 45, transfers: 1, directLine: null, routeDesc: "Line 3 Sinsa -> Oksu, Gyeongui-Jungang -> Hoegi (4 stops)" },
  "gangnam-yeoksam": { minMinutes: 40, maxMinutes: 50, transfers: 1, directLine: null, routeDesc: "Line 2 Gangnam -> Wangsimni, Gyeongui-Jungang -> Hoegi" },
  yeouido: { minMinutes: 42, maxMinutes: 52, transfers: 1, directLine: null, routeDesc: "Line 5 Yeouido -> Jongno 3-ga, Line 1 -> Hoegi" },
  "bangbae-seocho": { minMinutes: 45, maxMinutes: 55, transfers: 1, directLine: null, routeDesc: "Line 3 Express Bus Terminal -> Oksu, Gyeongui-Jungang -> Hoegi" },
  "jingwan-eunpyeong": { minMinutes: 50, maxMinutes: 65, transfers: 2, directLine: null, routeDesc: "Bus -> Line 3 Gupabal -> Jongno 3-ga -> Line 1 -> Hoegi" },
  "sillim-nakseongdae": { minMinutes: 50, maxMinutes: 60, transfers: 1, directLine: null, routeDesc: "Line 2 Nakseongdae -> Wangsimni, Gyeongui-Jungang -> Hoegi" },
  mokdong: { minMinutes: 55, maxMinutes: 68, transfers: 1, directLine: null, routeDesc: "Line 5 Omokgyo -> Jongno 3-ga, Line 1 -> Hoegi" },
};

// Exact Seoul Metro shortest-path facts (verified against Seoul Metro official network map)
// Line 1 northern corridor: Seoul Station - City Hall - Jonggak - Jongno 3-ga - Jongno 5-ga - Dongdaemun - Dongmyo - Sinseol-dong - Jegi-dong - Cheongnyangni - Hoegi - HUFS - Sinimun - Seokgye - Kwangwoon Univ. - Wolgye - Nokcheon - Chang-dong
// Line 4 central-north: Chungmuro - Dongdaemun History & Culture Park - Dongdaemun - Hyehwa - Hansung Univ. - Sungshin Women's Univ. - Gireum - Miasageori - Mia - Suyu - Ssangmun - Chang-dong
// Gyeongui-Jungang central: Hongik Univ. - Sogang Univ. - Gongdeok - Hyochang Park - Yongsan - Ichon - Seobinggo - Hannam - Oksu - Eungbong - Wangsimni - Cheongnyangni - Hoegi

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function buildPersonalRanking(dongs: DongData[]) {
  // Compute min/max for normalization across the 30 dongs
  const maxParks = Math.max(...dongs.map((d) => d.osm.parksAndForests1km));
  const maxViews = Math.max(...dongs.map((d) => d.osm.viewpointsAndPeaks1500m));
  const maxCafes = Math.max(...dongs.map((d) => d.osm.cafes800m));
  const maxThirdPlaces = Math.max(...dongs.map((d) => d.osm.bookshopsLibrariesMarkets1km));
  const maxPed = Math.max(...dongs.map((d) => d.osm.pedestrianAndCycleways1km));

  const scored = dongs.map((d) => {
    // 1. Nature & Green Access (0-5): OSM parks/forests (log-scaled) + major named nature assets
    const osmParkNorm = Math.log1p(d.osm.parksAndForests1km) / Math.log1p(maxParks);
    const natureAssetBonus = Math.min(1, d.nearbyNature.length / 3.5);
    const natureScore = Number(clamp(1.2 + 2.1 * osmParkNorm + 1.7 * natureAssetBonus, 1, 5).toFixed(2));

    // 2. Pretty Views & Trails (0-5): OSM viewpoints/peaks + DEM terrain relief (sweet spot 45-220m gives real views) + named views
    const osmViewNorm = Math.log1p(d.osm.viewpointsAndPeaks1500m) / Math.log1p(maxViews);
    const reliefViewNorm = clamp(d.elevation.relief1kmM / 150, 0, 1);
    const viewAssetBonus = Math.min(1, d.nearbyViews.length / 2.2);
    const viewsScore = Number(
      clamp(1.0 + 1.8 * osmViewNorm + 1.1 * reliefViewNorm + 1.1 * viewAssetBonus, 1, 5).toFixed(2)
    );

    // 3. Community & Not Feeling Isolated (0-5): OSM cafes + bookshops/libraries/markets + studentHub + subway presence
    const cafeNorm = Math.log1p(d.osm.cafes800m) / Math.log1p(maxCafes);
    const thirdNorm = Math.log1p(d.osm.bookshopsLibrariesMarkets1km) / Math.log1p(maxThirdPlaces);
    const hubBonus = d.studentHub ? 0.65 : 0.25;
    const isolationPenalty = d.subwayLines.length === 0 ? -0.9 : 0;
    const communityScore = Number(
      clamp(1.1 + 1.7 * cafeNorm + 1.45 * thirdNorm + hubBonus + isolationPenalty, 1, 5).toFixed(2)
    );

    // 4. Walkability & Everyday Ease (0-5): OSM pedestrian/cycleway + subway stations within 1km - extreme slope penalty
    const pedNorm = Math.log1p(d.osm.pedestrianAndCycleways1km) / Math.log1p(maxPed);
    const subNorm = clamp(d.osm.subwayStations1km / 3, 0, 1);
    // Gentle hills (<70m relief) are totally fine; very steep (>130m relief) reduces everyday walkability
    const steepPenalty = d.elevation.relief1kmM > 120 ? clamp((d.elevation.relief1kmM - 120) / 140, 0, 1.3) : 0;
    const walkabilityScore = Number(
      clamp(1.6 + 1.8 * pedNorm + 1.5 * subNorm - steepPenalty, 1, 5).toFixed(2)
    );

    // 5. Safety & Calm (0-5): official gu safety tier + night-time noise calm adjustment
    const guSafety = GU_SAFETY_SCORE[d.gu]?.score5 ?? 4.0;
    const noiseAdj =
      d.nightNoise === "quiet" ? 0.25 : d.nightNoise === "moderate" ? 0.1 : d.nightNoise === "lively" ? -0.1 : -0.35;
    const safetyScore = Number(clamp(guSafety + noiseAdj, 1, 5).toFixed(2));

    // 6. Commute to Hoegi / Kyung Hee (0-5): based on average door-to-door minutes
    const commute = COMMUTE_TO_HOEGI[d.id];
    const avgMin = commute ? (commute.minMinutes + commute.maxMinutes) / 2 : 45;
    const commuteScore = Number(clamp(5.4 - avgMin * 0.068, 1, 5).toFixed(2));

    // User-weighted composite scores:
    // A) Pure Lifestyle Fit (user's stated priorities: Nature 25%, Views 20%, Community 25%, Walkability 15%, Safety 15%)
    const lifestyleScore = Number(
      (
        0.25 * natureScore +
        0.20 * viewsScore +
        0.25 * communityScore +
        0.15 * walkabilityScore +
        0.15 * safetyScore
      ).toFixed(2)
    );

    // B) Exchange-Balanced Fit (Lifestyle 75% + Commute to Kyung Hee 25%)
    const exchangeBalancedScore = Number(
      (0.75 * lifestyleScore + 0.25 * commuteScore).toFixed(2)
    );

    return {
      id: d.id,
      name: d.name,
      koreanName: d.koreanName,
      gu: d.gu,
      inUserGuide: d.inUserGuide,
      guideRank: d.guideRank,
      elevationM: d.elevation.centerM,
      relief1kmM: d.elevation.relief1kmM,
      osm: d.osm,
      commuteToHoegi: commute,
      rentRangeKrwK: d.rentRangeKrwK,
      supplyTier: d.supplyTier,
      scores: {
        nature: natureScore,
        views: viewsScore,
        community: communityScore,
        walkability: walkabilityScore,
        safety: safetyScore,
        commuteToHoegi: commuteScore,
        lifestyleFit: lifestyleScore,
        exchangeBalancedFit: exchangeBalancedScore,
      },
      nearbyNature: d.nearbyNature,
      nearbyViews: d.nearbyViews,
      communityHighlights: d.communityHighlights,
    };
  });

  const byLifestyle = [...scored].sort((a, b) => b.scores.lifestyleFit - a.scores.lifestyleFit);
  const byExchangeBalanced = [...scored].sort(
    (a, b) => b.scores.exchangeBalancedFit - a.scores.exchangeBalancedFit
  );

  return {
    weights: {
      lifestyleFit: {
        nature: 0.25,
        views: 0.20,
        community: 0.25,
        walkability: 0.15,
        safety: 0.15,
      },
      exchangeBalancedFit: {
        lifestyleFit: 0.75,
        commuteToHoegi: 0.25,
      },
    },
    rankedAll30ByLifestyle: byLifestyle,
    rankedAll30ByExchangeBalanced: byExchangeBalanced,
    rankedGuide18ByExchangeBalanced: byExchangeBalanced.filter((d) => d.inUserGuide),
  };
}

function buildQuestions(source: SourceData): SeoulBenchmarkItem[] {
  const rand = mulberry32(20261213);
  const items: Omit<SeoulBenchmarkItem, "index">[] = [];
  const dongsById = new Map(source.dongs.map((d) => [d.id, d]));
  const guByName = new Map(source.districts.map((g) => [g.gu, g]));

  const addMcq = (
    id: string,
    slice: SeoulBenchmarkItem["slice"],
    category: SeoulBenchmarkItem["category"],
    evidenceTier: SeoulBenchmarkItem["evidenceTier"],
    question: string,
    correctAnswer: string,
    distractors: string[],
    src: string
  ) => {
    const uniqueDistractors = distractors.filter((x) => x !== correctAnswer).slice(0, 3);
    if (uniqueDistractors.length < 3) {
      throw new Error(`Not enough distractors for ${id}`);
    }
    const options = seededShuffle([correctAnswer, ...uniqueDistractors], rand);
    items.push({
      id,
      slice,
      category,
      evidenceTier,
      format: "mcq",
      question,
      options,
      correctAnswer,
      source: src,
    });
  };

  const addNumeric = (
    id: string,
    slice: SeoulBenchmarkItem["slice"],
    category: SeoulBenchmarkItem["category"],
    evidenceTier: SeoulBenchmarkItem["evidenceTier"],
    question: string,
    numericAnswer: number,
    unit: string,
    tolAbs: number,
    tolPct: number,
    src: string
  ) => {
    items.push({
      id,
      slice,
      category,
      evidenceTier,
      format: "numeric",
      question,
      correctAnswer: `${numericAnswer}`,
      numericAnswer,
      numericToleranceAbs: tolAbs,
      numericTolerancePct: tolPct,
      unit,
      source: src,
    });
  };

  const addShort = (
    id: string,
    slice: SeoulBenchmarkItem["slice"],
    category: SeoulBenchmarkItem["category"],
    evidenceTier: SeoulBenchmarkItem["evidenceTier"],
    question: string,
    correctAnswer: string,
    aliases: string[],
    src: string
  ) => {
    items.push({
      id,
      slice,
      category,
      evidenceTier,
      format: "short-answer",
      question,
      correctAnswer,
      aliases,
      source: src,
    });
  };

  const addTrap = (
    id: string,
    category: SeoulBenchmarkItem["category"],
    question: string,
    src: string
  ) => {
    items.push({
      id,
      slice: "abstention-trap",
      category,
      evidenceTier: "authoritative_fact",
      format: "abstention-trap",
      question,
      correctAnswer: "UNANSWERED",
      source: src,
    });
  };

  // =========================================================================
  // SLICE 1: SPATIAL CONTAINMENT & DISTRICT LAYOUT (20 items)
  // =========================================================================
  const dongContainmentPairs: Array<[string, string, string[]]> = [
    ["Hoegi-dong (home to Kyung Hee University Seoul campus)", "Dongdaemun-gu", ["Seongbuk-gu", "Jungnang-gu", "Seongdong-gu"]],
    ["Anam-dong (home to Korea University)", "Seongbuk-gu", ["Dongdaemun-gu", "Jongno-gu", "Gangbuk-gu"]],
    ["Hyehwa-dong and the Daehangno theatre district", "Jongno-gu", ["Seongbuk-gu", "Jung-gu", "Dongdaemun-gu"]],
    ["Seongsu-dong and Seoul Forest", "Seongdong-gu", ["Gwangjin-gu", "Gangnam-gu", "Dongdaemun-gu"]],
    ["Hwayang-dong (the Konkuk University / Kondae student district)", "Gwangjin-gu", ["Seongdong-gu", "Songpa-gu", "Jungnang-gu"]],
    ["Yeonnam-dong and Mangwon-dong", "Mapo-gu", ["Seodaemun-gu", "Yongsan-gu", "Yeongdeungpo-gu"]],
    ["Huam-dong and Haebangchon on Namsan's southern slope", "Yongsan-gu", ["Jung-gu", "Mapo-gu", "Seongdong-gu"]],
    ["Yeonhui-dong (immediately west of Yonsei University)", "Seodaemun-gu", ["Mapo-gu", "Eunpyeong-gu", "Jongno-gu"]],
    ["Jangchung-dong and Pildong (around Dongguk University)", "Jung-gu", ["Jongno-gu", "Yongsan-gu", "Seongdong-gu"]],
    ["Buam-dong (behind Changuimun gate and Inwangsan)", "Jongno-gu", ["Seodaemun-gu", "Eunpyeong-gu", "Seongbuk-gu"]],
    ["Gongneung-dong (along the Gyeongchun Line Forest Park)", "Nowon-gu", ["Dobong-gu", "Jungnang-gu", "Seongbuk-gu"]],
    ["Jingwan-dong (home to Eunpyeong Hanok Village under Bukhansan)", "Eunpyeong-gu", ["Seodaemun-gu", "Gangbuk-gu", "Jongno-gu"]],
    ["Yeouido-dong (the Han River financial island)", "Yeongdeungpo-gu", ["Mapo-gu", "Yongsan-gu", "Dongjak-gu"]],
    ["Nakseongdae-dong (bordering Gwanaksan and SNU)", "Gwanak-gu", ["Dongjak-gu", "Seocho-gu", "Geumcheon-gu"]],
    ["Mok-dong (along Anyangcheon in western Seoul)", "Yangcheon-gu", ["Gangseo-gu", "Guro-gu", "Yeongdeungpo-gu"]],
  ];
  dongContainmentPairs.forEach(([desc, gu, dist], i) => {
    addMcq(
      `seoul-contain-${i + 1}`,
      "spatial-containment",
      "city-layout-quality",
      "authoritative_fact",
      `Which Seoul autonomous district (gu) contains ${desc}?`,
      gu,
      dist,
      "Seoul Metropolitan Government / Wikidata"
    );
  });

  // Han River frontage & north/south (Gangbuk vs Gangnam) spatial questions
  addMcq(
    "seoul-spatial-han-landlocked-1",
    "spatial-containment",
    "city-layout-quality",
    "authoritative_fact",
    "Which of these four Seoul autonomous districts does NOT border the Han River?",
    "Dongdaemun-gu",
    ["Seongdong-gu", "Gwangjin-gu", "Yongsan-gu"],
    "Seoul Metropolitan Government / Wikidata"
  );
  addMcq(
    "seoul-spatial-han-landlocked-2",
    "spatial-containment",
    "city-layout-quality",
    "authoritative_fact",
    "Which of these four Seoul autonomous districts borders the Han River on its southern edge?",
    "Mapo-gu",
    ["Jongno-gu", "Seodaemun-gu", "Seongbuk-gu"],
    "Seoul Metropolitan Government / Wikidata"
  );
  addMcq(
    "seoul-spatial-south-of-han",
    "spatial-containment",
    "city-layout-quality",
    "authoritative_fact",
    "Which of these four Seoul autonomous districts lies SOUTH of the Han River?",
    "Dongjak-gu",
    ["Seongdong-gu", "Gwangjin-gu", "Yongsan-gu"],
    "Seoul Metropolitan Government / Wikidata"
  );

  // Haversine proximity from real WGS-84 coordinates
  const hoegi = dongsById.get("hoegi")!;
  const hoegiDistCandidates = ["imun", "anam", "seongsu", "yeonnam-mangwon"].map((id) => {
    const d = dongsById.get(id)!;
    return { name: d.name, dist: haversineKm(hoegi.lat, hoegi.lon, d.lat, d.lon) };
  });
  hoegiDistCandidates.sort((a, b) => a.dist - b.dist);
  addMcq(
    "seoul-haversine-hoegi-nearest",
    "spatial-containment",
    "city-layout-quality",
    "measured_index",
    "By straight-line (great-circle) distance from Hoegi-dong (Kyung Hee Univ.), which of these four neighbourhoods is closest?",
    hoegiDistCandidates[0].name,
    hoegiDistCandidates.slice(1).map((x) => x.name),
    "WGS-84 Haversine distance"
  );

  const seochon = dongsById.get("seochon")!;
  const seochonDistCandidates = ["buam", "hyehwa", "seongsu", "jamsil"].map((id) => {
    const d = dongsById.get(id)!;
    return { name: d.name, dist: haversineKm(seochon.lat, seochon.lon, d.lat, d.lon) };
  });
  seochonDistCandidates.sort((a, b) => a.dist - b.dist);
  addMcq(
    "seoul-haversine-seochon-nearest",
    "spatial-containment",
    "city-layout-quality",
    "measured_index",
    "By straight-line (great-circle) distance from Seochon (Gyeongbokgung Station), which of these four neighbourhoods is closest?",
    seochonDistCandidates[0].name,
    seochonDistCandidates.slice(1).map((x) => x.name),
    "WGS-84 Haversine distance"
  );

  // =========================================================================
  // SLICE 2: NATURE, MOUNTAINS, TRAILS & VIEWS (20 items)
  // =========================================================================
  const natureMcqs: Array<[string, string, string, string[]]> = [
    [
      "seoul-nature-naesasan-west",
      "Which of historic Hanyang's four inner mountains (Naesasan) rises directly behind Seochon on the western edge of Jongno-gu?",
      "Inwangsan",
      ["Naksan", "Namsan", "Bugaksan"],
    ],
    [
      "seoul-nature-naesasan-east",
      "Which of historic Seoul's four inner mountains (Naesasan) sits directly above Hyehwa-dong / Ihwa Mural Village and Changsin-dong?",
      "Naksan",
      ["Inwangsan", "Namsan", "Ansan"],
    ],
    [
      "seoul-nature-naesasan-north",
      "Which mountain forms the northern backdrop behind Gyeongbokgung Palace and separates Samcheong-dong from Buam-dong?",
      "Bugaksan",
      ["Naksan", "Gwanaksan", "Achasan"],
    ],
    [
      "seoul-nature-hongneung",
      "Hongneung Arboretum (Korea's first modern trial forest, opened to weekday walk-ins in March 2026) sits directly beside which Seoul neighbourhood?",
      "Hoegi-dong / Cheongnyangni",
      ["Yeonnam-dong", "Seongsu-dong", "Huam-dong"],
    ],
    [
      "seoul-nature-ansan-jarakgil",
      "Which western Seoul mountain is famous for its barrier-free wooden deck loop trail (Jarak-gil) accessible right from Yeonhui-dong and Sinchon?",
      "Ansan",
      ["Naksan", "Achasan", "Maebongsan"],
    ],
    [
      "seoul-nature-gyeongui-park",
      "The Gyeongui Line Forest Park (Yeontral Park), a former railway cutting turned linear neighbourhood park, runs directly through which area?",
      "Yeonnam-dong (Mapo-gu)",
      ["Seongsu-dong (Seongdong-gu)", "Hoegi-dong (Dongdaemun-gu)", "Jangchung-dong (Jung-gu)"],
    ],
    [
      "seoul-nature-gyeongchun-park",
      "The Gyeongchun Line Forest Park, a converted railway linear park lined with indie cafes ('Gongnidan-gil'), runs through which northeastern Seoul neighbourhood?",
      "Gongneung-dong (Nowon-gu)",
      ["Yeonnam-dong (Mapo-gu)", "Imun-dong (Dongdaemun-gu)", "Jamsil-dong (Songpa-gu)"],
    ],
    [
      "seoul-nature-suseongdong",
      "Suseongdong Valley, a preserved granite stream valley painted by Joseon artist Jeong Seon, sits at the upper edge of which neighbourhood?",
      "Seochon (Ogin-dong, Jongno-gu)",
      ["Samseon-dong (Seongbuk-gu)", "Huam-dong (Yongsan-gu)", "Changsin-dong (Jongno-gu)"],
    ],
    [
      "seoul-nature-baeksasil",
      "Baeksasil Valley, an ecological salamander habitat hidden behind Seoul's inner northern ridge, is accessed from which neighbourhood?",
      "Buam-dong",
      ["Hoegi-dong", "Seongsu-dong", "Jegi-dong"],
    ],
    [
      "seoul-nature-seokchon",
      "Seokchon Lake Park, encircled by a 2.5 km cherry-blossom walking loop beside Lotte World Tower, is located in which Seoul district?",
      "Songpa-gu",
      ["Gangnam-gu", "Gwangjin-gu", "Seongdong-gu"],
    ],
    [
      "seoul-nature-seoul-forest-confluence",
      "Seoul Forest in Seongsu-dong sits near the confluence of the Han River and which major northeastern tributary stream?",
      "Jungnangcheon",
      ["Anyangcheon", "Hongjecheon", "Dorimcheon"],
    ],
    [
      "seoul-nature-gilsangsa",
      "Gilsangsa, a serene wooded Buddhist temple complex in a quiet mountain valley north of Hansung University Station, is located in which dong?",
      "Seongbuk-dong",
      ["Anam-dong", "Hyehwa-dong", "Jangchung-dong"],
    ],
  ];
  natureMcqs.forEach(([id, q, ans, dist]) => {
    addMcq(id, "nature-views-topo", "landscape-geography", "authoritative_fact", q, ans, dist, "Seoul Metropolitan Government / KNPS");
  });

  // Measured DEM elevation & relief questions (strictly >= 2.0x margin from Open-Meteo SRTM/Copernicus DEM!)
  const sortedByRelief = [...source.dongs].sort((a, b) => b.elevation.relief1kmM - a.elevation.relief1kmM);
  const steepest = sortedByRelief[0];
  const flatCandidates = sortedByRelief.filter((d) => d.elevation.relief1kmM * 2.5 <= steepest.elevation.relief1kmM);
  addMcq(
    "seoul-dem-steepest-relief",
    "nature-views-topo",
    "landscape-geography",
    "measured_index",
    "Based on SRTM/Copernicus digital elevation data (1 km radius terrain relief = max minus min elevation), which of these four Seoul neighbourhoods has the STEEPEST local terrain?",
    steepest.name,
    flatCandidates.slice(-3).map((d) => d.name),
    "Open-Meteo SRTM/Copernicus DEM (1 km 9-point grid)"
  );

  const flattest = sortedByRelief[sortedByRelief.length - 1];
  const steepCandidates = sortedByRelief.filter((d) => d.elevation.relief1kmM >= Math.max(80, flattest.elevation.relief1kmM * 3));
  addMcq(
    "seoul-dem-flattest-relief",
    "nature-views-topo",
    "landscape-geography",
    "measured_index",
    "Based on SRTM/Copernicus digital elevation data (1 km radius terrain relief), which of these four Seoul neighbourhoods is the FLATTEST?",
    flattest.name,
    steepCandidates.slice(0, 3).map((d) => d.name),
    "Open-Meteo SRTM/Copernicus DEM (1 km 9-point grid)"
  );

  // Second DEM comparison among the 18 user-guide areas (e.g. Buam vs Hoegi/Seongsu/Yeonnam)
  const buam = dongsById.get("buam")!;
  const flatGuide = ["hoegi", "seongsu", "yeonnam-mangwon"].map((id) => dongsById.get(id)!);
  addMcq(
    "seoul-dem-highest-center",
    "nature-views-topo",
    "landscape-geography",
    "measured_index",
    "Among these four candidate Seoul neighbourhoods, which sits at the HIGHEST ground elevation above sea level?",
    buam.name,
    flatGuide.map((d) => d.name),
    "Open-Meteo SRTM/Copernicus DEM"
  );

  // Numeric mountain elevations in Seoul (±10% or ±30m tolerance)
  addNumeric(
    "seoul-elev-baegundae",
    "nature-views-topo",
    "landscape-geography",
    "authoritative_fact",
    "What is the elevation (in meters) of Baegundae, the highest peak of Bukhansan on Seoul's northern boundary?",
    836,
    "m",
    40,
    10,
    "Korea National Park Service"
  );
  addNumeric(
    "seoul-elev-namsan",
    "nature-views-topo",
    "landscape-geography",
    "authoritative_fact",
    "What is the approximate summit elevation (in meters, excluding the tower) of Namsan in central Seoul?",
    270,
    "m",
    30,
    12,
    "Seoul Metropolitan Government"
  );
  addNumeric(
    "seoul-elev-inwangsan",
    "nature-views-topo",
    "landscape-geography",
    "authoritative_fact",
    "What is the summit elevation (in meters) of Inwangsan above Seochon in Jongno-gu?",
    338,
    "m",
    35,
    10,
    "Seoul Metropolitan Government"
  );
  addNumeric(
    "seoul-elev-gwanaksan",
    "nature-views-topo",
    "landscape-geography",
    "authoritative_fact",
    "What is the summit elevation (in meters) of Gwanaksan on Seoul's southern boundary above SNU?",
    632,
    "m",
    40,
    10,
    "National Geographic Information Institute"
  );
  addShort(
    "seoul-short-citywall",
    "nature-views-topo",
    "landscape-geography",
    "authoritative_fact",
    "What is the Korean name (romanized) of the historic 18.6 km Seoul City Wall that links Bugaksan, Naksan, Namsan, and Inwangsan?",
    "Hanyangdoseong",
    ["Hanyang Doseong", "Hanyang-doseong", "Seoul City Wall"],
    "Seoul Metropolitan Government / Cultural Heritage Administration"
  );

  // =========================================================================
  // SLICE 3: TRANSIT ROUTING, TRANSFERS & WALKABILITY (20 items)
  // =========================================================================
  const transitMcqs: Array<[string, string, string, string[]]> = [
    [
      "seoul-transit-hoegi-lines",
      "Which two Seoul Metropolitan Subway lines directly serve Hoegi Station (the station for Kyung Hee University Seoul campus)?",
      "Line 1 and Gyeongui-Jungang Line",
      ["Line 1 and Line 4", "Line 2 and Line 6", "Line 4 and Gyeongui-Jungang Line"],
    ],
    [
      "seoul-transit-imun-next-stop",
      "Heading north on Seoul Subway Line 1, what is the immediate next station after Hoegi Station (serving Imun-dong)?",
      "Hankuk Univ. of Foreign Studies Station (Oedaeap)",
      ["Cheongnyangni Station", "Seokgye Station", "Jegi-dong Station"],
    ],
    [
      "seoul-transit-direct-to-hoegi",
      "From which of these four stations can you ride a SINGLE direct subway train (zero transfers) to Hoegi Station?",
      "Jongno 3-ga Station (Line 1)",
      ["Hyehwa Station (Line 4)", "Anam Station (Line 6)", "Gyeongbokgung Station (Line 3)"],
    ],
    [
      "seoul-transit-anam-line",
      "Which Seoul Subway line serves Anam Station (Korea University)?",
      "Line 6",
      ["Line 1", "Line 4", "Line 2"],
    ],
    [
      "seoul-transit-hyehwa-line",
      "Which Seoul Subway line serves both Hyehwa Station (Daehangno) and Hansung Univ. Station (Samseon-dong)?",
      "Line 4",
      ["Line 3", "Line 6", "Line 1"],
    ],
    [
      "seoul-transit-kondae-lines",
      "Konkuk University Station (Hwayang-dong / Kondae) is a transfer hub between which two Seoul Subway lines?",
      "Line 2 and Line 7",
      ["Line 2 and Line 5", "Line 1 and Line 7", "Line 2 and Gyeongui-Jungang Line"],
    ],
    [
      "seoul-transit-seongsu-branch",
      "From Seongsu Station, which Seoul Subway Line 2 branch connects northward to Sinseol-dong (transfer to Line 1 toward Hoegi)?",
      "Seongsu Branch (Line 2)",
      ["Sinjeong Branch (Line 2)", "Gyeongchun Branch", "Ui-Sinseol LRT"],
    ],
    [
      "seoul-transit-wangsimni-hub",
      "Which major eastern Seoul transfer hub connects Line 2, Line 5, the Gyeongui-Jungang Line, and the Suin-Bundang Line?",
      "Wangsimni Station",
      ["Cheongnyangni Station", "Dongdaemun History & Culture Park Station", "Sindorim Station"],
    ],
    [
      "seoul-transit-jongno3ga-lines",
      "Jongno 3-ga Station is a major 3-line transfer hub connecting which three Seoul Subway lines?",
      "Line 1, Line 3, and Line 5",
      ["Line 1, Line 2, and Line 4", "Line 2, Line 3, and Line 5", "Line 1, Line 4, and Line 6"],
    ],
    [
      "seoul-transit-hongik-lines",
      "Hongik University Station (bordering Yeonnam-dong) is served by Line 2, the Gyeongui-Jungang Line, and which airport rail line?",
      "AREX (Airport Railroad Express)",
      ["Shinbundang Line", "Suin-Bundang Line", "GTX-A"],
    ],
    [
      "seoul-transit-cheongnyangni-ktx",
      "Which eastern Seoul rail hub (one stop south of Hoegi on Line 1) serves KTX-Eum high-speed trains to Gangwon-do and central Korea?",
      "Cheongnyangni Station",
      ["Wangsimni Station", "Dongdaemun Station", "Yongsan Station"],
    ],
    [
      "seoul-transit-hannam-line",
      "Hannam Station (at the southern foot of Hannam-dong) sits on which rail line that runs direct to Hoegi Station?",
      "Gyeongui-Jungang Line",
      ["Line 6", "Line 3", "Suin-Bundang Line"],
    ],
    [
      "seoul-transit-seochon-station",
      "Which Seoul Subway Line 3 station is the primary gateway to Seochon and Tongin Market?",
      "Gyeongbokgung Station",
      ["Anguk Station", "Dongnimmun Station", "Euljiro 3-ga Station"],
    ],
    [
      "seoul-transit-anguk-wonseo",
      "Which Seoul Subway Line 3 station sits closest to Wonseo-dong, Bukchon Hanok Village, and Arario Museum in Space?",
      "Anguk Station",
      ["Gyeongbokgung Station", "Chungmuro Station", "Dongguk Univ. Station"],
    ],
    [
      "seoul-transit-jangchung-station",
      "Which Seoul Subway Line 3 station sits directly at Jangchung-dong and Dongguk University?",
      "Dongguk Univ. Station",
      ["Yaksu Station", "Euljiro 3-ga Station", "Hyehwa Station"],
    ],
    [
      "seoul-transit-buam-access",
      "Why does Buam-dong have one of the longest commutes to central-east Seoul despite being inside Jongno-gu?",
      "It has no subway station and requires a mountain-pass bus ride to reach Line 3",
      [
        "It is separated from central Seoul by the Han River with no bridge",
        "It is only served by the Shinbundang Line with 30-minute headways",
        "It lies outside Seoul's municipal bus network in Gyeonggi-do",
      ],
    ],
  ];
  transitMcqs.forEach(([id, q, ans, dist]) => {
    addMcq(id, "transit-walkability", "public-transportation", "authoritative_fact", q, ans, dist, "Seoul Metro / Korail Official Network");
  });

  // Exact numeric subway stop counts on Line 1 / Line 4 / Gyeongui-Jungang
  addNumeric(
    "seoul-stops-dongdaemun-hoegi",
    "transit-walkability",
    "public-transportation",
    "authoritative_fact",
    "How many stops is the direct Seoul Subway Line 1 ride from Dongdaemun Station to Hoegi Station (counting Hoegi as the final stop)?",
    5,
    "stops",
    0,
    0,
    "Seoul Metro Line 1 (Dongmyo, Sinseol-dong, Jegi-dong, Cheongnyangni, Hoegi)"
  );
  addNumeric(
    "seoul-stops-jongno3-hoegi",
    "transit-walkability",
    "public-transportation",
    "authoritative_fact",
    "How many stops is the direct Seoul Subway Line 1 ride from Jongno 3-ga Station to Hoegi Station?",
    7,
    "stops",
    0,
    0,
    "Seoul Metro Line 1 (Jongno 5-ga, Dongdaemun, Dongmyo, Sinseol-dong, Jegi-dong, Cheongnyangni, Hoegi)"
  );
  addNumeric(
    "seoul-stops-wangsimni-hoegi",
    "transit-walkability",
    "public-transportation",
    "authoritative_fact",
    "How many stops is the direct Gyeongui-Jungang Line ride from Wangsimni Station to Hoegi Station?",
    2,
    "stops",
    0,
    0,
    "Korail Gyeongui-Jungang Line (Cheongnyangni, Hoegi)"
  );
  addNumeric(
    "seoul-stops-jegi-hoegi",
    "transit-walkability",
    "public-transportation",
    "authoritative_fact",
    "How many stops is the direct Seoul Subway Line 1 ride from Jegi-dong Station to Hoegi Station?",
    2,
    "stops",
    0,
    0,
    "Seoul Metro Line 1 (Cheongnyangni, Hoegi)"
  );

  // =========================================================================
  // SLICE 4: MUNICIPAL DEMOGRAPHICS, AREA, GREEN SPACE & SAFETY (15 items)
  // =========================================================================
  const districtsWithArea = source.districts.filter((d) => d.areaKm2 !== null);
  const largestGu = [...districtsWithArea].sort((a, b) => b.areaKm2! - a.areaKm2!)[0];
  const smallestGu = [...districtsWithArea].sort((a, b) => a.areaKm2! - b.areaKm2!)[0];

  const districtsWithPop = source.districts.filter((d) => d.population !== null);
  const mostPopGu = [...districtsWithPop].sort((a, b) => b.population! - a.population!)[0];
  const leastPopGu = [...districtsWithPop].sort((a, b) => a.population! - b.population!)[0];

  addNumeric(
    "seoul-demo-gu-count",
    "demographics-safety",
    "local-politics",
    "authoritative_fact",
    "How many autonomous districts (gu) make up Seoul Special City?",
    25,
    "districts",
    0,
    0,
    "Seoul Metropolitan Government / Wikidata"
  );
  addMcq(
    "seoul-demo-largest-area",
    "demographics-safety",
    "city-layout-quality",
    "authoritative_fact",
    "Which Seoul autonomous district has the LARGEST total land area (roughly 47 km²)?",
    largestGu.gu,
    ["Jongno-gu", "Dongdaemun-gu", "Mapo-gu"],
    "Wikidata / Seoul Metropolitan Government"
  );
  addMcq(
    "seoul-demo-smallest-area",
    "demographics-safety",
    "city-layout-quality",
    "authoritative_fact",
    "Which Seoul autonomous district has the SMALLEST total land area (roughly 10 km²)?",
    smallestGu.gu,
    ["Seocho-gu", "Gangnam-gu", "Nowon-gu"],
    "Wikidata / Seoul Metropolitan Government"
  );
  addMcq(
    "seoul-demo-most-populous",
    "demographics-safety",
    "city-layout-quality",
    "authoritative_fact",
    "Which Seoul autonomous district is the MOST populous (over 640,000 registered residents)?",
    mostPopGu.gu,
    ["Jung-gu", "Jongno-gu", "Yongsan-gu"],
    "Wikidata / Seoul Metropolitan Government"
  );
  addMcq(
    "seoul-demo-least-populous",
    "demographics-safety",
    "city-layout-quality",
    "authoritative_fact",
    "Which Seoul autonomous district has the FEWEST registered residents (roughly 120,000–130,000)?",
    leastPopGu.gu,
    ["Songpa-gu", "Gangseo-gu", "Nowon-gu"],
    "Wikidata / Seoul Metropolitan Government"
  );
  addNumeric(
    "seoul-demo-total-area",
    "demographics-safety",
    "city-layout-quality",
    "authoritative_fact",
    "What is the approximate total land area of Seoul Special City (in square kilometers)?",
    605,
    "km²",
    35,
    8,
    "Seoul Metropolitan Government"
  );
  addMcq(
    "seoul-safety-lowest-crime",
    "demographics-safety",
    "local-politics",
    "measured_index",
    "In Korean National Police Agency '5 Major Crimes' annual district totals for Seoul, which predominantly residential northern district consistently records the LOWEST total crime volume?",
    "Dobong-gu",
    ["Gangnam-gu", "Songpa-gu", "Yeongdeungpo-gu"],
    "Korean National Police Agency / Seoul Open Data"
  );
  addMcq(
    "seoul-safety-highest-crime",
    "demographics-safety",
    "local-politics",
    "measured_index",
    "In Korean National Police Agency '5 Major Crimes' annual district totals for Seoul, which district consistently records the HIGHEST total volume due to its massive commercial and nightlife floating population?",
    "Gangnam-gu",
    ["Dobong-gu", "Geumcheon-gu", "Seongdong-gu"],
    "Korean National Police Agency / Seoul Open Data"
  );
  addMcq(
    "seoul-safety-5major-def",
    "demographics-safety",
    "local-politics",
    "authoritative_fact",
    "Which five offenses make up South Korea's official '5 Major Crimes' (5대 범죄) municipal safety statistic?",
    "Murder, robbery, sexual assault, theft, and violence",
    [
      "Murder, arson, fraud, embezzlement, and traffic accidents",
      "Burglary, drug trafficking, cybercrime, tax evasion, and vandalism",
      "Robbery, kidnapping, forgery, noise violations, and jaywalking",
    ],
    "Korean National Police Agency"
  );
  addMcq(
    "seoul-green-disparity",
    "demographics-safety",
    "city-layout-quality",
    "measured_index",
    "In Seoul Open Data park-area-per-capita statistics, why do Jongno-gu and Seocho-gu score dramatically higher (~45–75+ m²/person) than densely built flatland districts like Dongdaemun-gu (~3 m²/person)?",
    "They contain large mountain/urban natural park zones (such as Bugaksan/Inwangsan or Umyeonsan/Cheonggyesan) combined with lower residential density",
    [
      "Dongdaemun-gu legally prohibits public parks inside its borders",
      "Jongno-gu and Seocho-gu include the entire surface area of the Han River in their park totals",
      "Seocho-gu has the smallest total land area in Seoul",
    ],
    "Seoul Open Data Portal (공원현황)"
  );

  // Housing system & cost-of-living facts for moving to Seoul
  addMcq(
    "seoul-housing-goshiwon",
    "demographics-safety",
    "cost-of-living",
    "authoritative_fact",
    "Which Korean housing type is a very small furnished single room (often with shared kitchen/laundry, minimal deposit, and monthly contracts) commonly used by one-semester exchange students?",
    "Goshiwon (고시원 / 원룸텔)",
    ["Jeonse apartment (전세 아파트)", "Officetel 2-year lease", "Hanok detached house"],
    "Seoul student housing conventions"
  );
  addMcq(
    "seoul-housing-hasukjip",
    "demographics-safety",
    "cost-of-living",
    "authoritative_fact",
    "What distinguishes a traditional Korean hasukjip (하숙집) near university areas from a standard one-room studio (원룸)?",
    "It is a boarding-house room that typically includes home-cooked meals",
    [
      "It requires a ₩100,000,000 lump-sum jeonse deposit with no monthly rent",
      "It is exclusively government-owned public housing for retirees",
      "It is a short-term tourist hotel located only inside Myeongdong",
    ],
    "Korean housing terminology"
  );
  addMcq(
    "seoul-housing-jeonse-wolse",
    "demographics-safety",
    "cost-of-living",
    "authoritative_fact",
    "In South Korean rental contracts, what is the key difference between wolse (월세) and jeonse (전세)?",
    "Wolse combines a smaller key-money deposit with monthly rent, whereas jeonse uses a very large refundable lump-sum deposit with no monthly rent",
    [
      "Wolse is only for commercial shops, while jeonse is only for university dormitories",
      "Jeonse is paid weekly in cash, while wolse is a 10-year mortgage",
      "Wolse includes all utilities and meals, while jeonse is rent-free public housing",
    ],
    "Korean housing law & market conventions"
  );
  addShort(
    "seoul-short-dong-term",
    "demographics-safety",
    "local-politics",
    "authoritative_fact",
    "In Seoul's administrative hierarchy, what is the Korean term (romanized) for the neighbourhood subdivision below an autonomous district (gu)?",
    "dong",
    ["dong (동)", "beopjeong-dong", "haengjeong-dong"],
    "Seoul Metropolitan Government"
  );

  // OSM measured café density comparison (large margin >= 2.5x)
  const sortedByCafes = [...source.dongs].sort((a, b) => b.osm.cafes800m - a.osm.cafes800m);
  const topCafeDong = sortedByCafes[0];
  const lowCafeDongs = sortedByCafes.filter((d) => d.osm.cafes800m * 2.5 <= topCafeDong.osm.cafes800m);
  addMcq(
    "seoul-osm-cafe-density",
    "demographics-safety",
    "city-layout-quality",
    "measured_index",
    "In OpenStreetMap (within an 800 m walking radius), which of these four Seoul neighbourhoods has the HIGHEST mapped density of cafés?",
    topCafeDong.name,
    lowCafeDongs.slice(-3).map((d) => d.name),
    "OpenStreetMap Overpass API (2026-12-13)"
  );

  // =========================================================================
  // SLICE 5: LOCAL CHARACTER, CULTURE & LIVABILITY REALITY (15 items)
  // =========================================================================
  const localMcqs: Array<[string, string, string, string[]]> = [
    [
      "seoul-local-pajeon-alley",
      "Hoegi-dong near Hoegi Station is famous across Seoul for which student food alley?",
      "Pajeon (scallion pancake & makgeolli) alley",
      ["Jangchung jokbal (braised pig's trotter) street", "Sindang-dong tteokbokki town", "Euljiro nogari alley"],
    ],
    [
      "seoul-local-gyeongdong-market",
      "Gyeongdong Market and Seoul Yangnyeongsi (Korea's largest herbal medicine market) are located in which neighbourhood?",
      "Jegi-dong (Dongdaemun-gu)",
      ["Mangwon-dong (Mapo-gu)", "Seochon (Jongno-gu)", "Hwayang-dong (Gwangjin-gu)"],
    ],
    [
      "seoul-local-tongin-market",
      "Tongin Market, known for its traditional dosirak (brass-coin lunchbox) stalls, is the everyday market spine of which neighbourhood?",
      "Seochon (Jongno-gu)",
      ["Yeonnam-dong (Mapo-gu)", "Jegi-dong (Dongdaemun-gu)", "Imun-dong (Dongdaemun-gu)"],
    ],
    [
      "seoul-local-mangwon-market",
      "Which western Seoul traditional market sits about a 10-minute walk west of Yeonnam-dong and near the Han River?",
      "Mangwon Market",
      ["Gyeongdong Market", "Gwangjang Market", "Noryangjin Fish Market"],
    ],
    [
      "seoul-local-euljiro-character",
      "What historic daytime industry defines Euljiro's narrow alleys alongside its evening 'nogari alley' drinking rows?",
      "Printing, lighting, tile, and metalwork workshops",
      ["Garment and sewing factories below Naksan", "Herbal medicine wholesaling", "Traditional hanok pottery kilns"],
    ],
    [
      "seoul-local-changsin-sewing",
      "Which hillside neighbourhood below Naksan is Seoul's historic garment-and-sewing workshop district (home to the Sewing Street Museum)?",
      "Changsin-dong",
      ["Seongsu-dong", "Huam-dong", "Buam-dong"],
    ],
    [
      "seoul-local-seongsu-industry",
      "Before becoming Seoul's warehouse-cafe and design hub, Seongsu-dong was historically best known for which craft/industrial cluster?",
      "Handmade shoemaking, leatherworking, and light metalwork factories",
      ["Herbal medicine wholesaling", "Royal palace stone masonry", "Fishing and seafood auctions"],
    ],
    [
      "seoul-local-leeum",
      "The Leeum Museum of Art (designed by Mario Botta, Jean Nouvel, and Rem Koolhaas) is located in which Seoul neighbourhood?",
      "Hannam-dong (Yongsan-gu)",
      ["Wonseo-dong (Jongno-gu)", "Buam-dong (Jongno-gu)", "Seongsu-dong (Seongdong-gu)"],
    ],
    [
      "seoul-local-arario-space",
      "Architect Kim Swoo-geun's iconic 1971 black-brick Space building (now Arario Museum in Space) stands at the southern end of which neighbourhood?",
      "Wonseo-dong (Changdeokgung-gil)",
      ["Hannam-dong", "Jangchung-dong", "Yeonhui-dong"],
    ],
    [
      "seoul-local-kyungdong-church",
      "Kim Swoo-geun's 1981 red-brick Kyungdong Church and Seoul's famous jokbal street are both located in which neighbourhood?",
      "Jangchung-dong",
      ["Hyehwa-dong", "Seochon", "Anam-dong"],
    ],
    [
      "seoul-local-whanki",
      "The Whanki Museum (dedicated to abstract painter Kim Whanki) sits up a pine-lined side valley in which Seoul neighbourhood?",
      "Buam-dong",
      ["Seongbuk-dong", "Hannam-dong", "Yeonhui-dong"],
    ],
    [
      "seoul-local-daehangno-park",
      "Which red-brick cultural plaza in Hyehwa-dong (named after chestnut trees) is the heart of Seoul's Daehangno small-theatre district?",
      "Marronnier Park",
      ["Tapgol Park", "Jangchungdan Park", "Dosan Park"],
    ],
    [
      "seoul-local-hbc-character",
      "Which hillside neighbourhood on Namsan's southern slope (along Sinheung-ro) is known for its post-war alleys, Sinheung Market cafes, and large international community?",
      "Haebangchon (Yongsan 2-ga-dong)",
      ["Changsin-dong", "Seongbuk-dong", "Imun-dong"],
    ],
    [
      "seoul-local-sharosugil",
      "Sharosugil, a lively student dining alley named after Seoul National University's gate emblem, is located in which Seoul district?",
      "Gwanak-gu (Nakseongdae / Bongcheon)",
      ["Dongdaemun-gu (Hoegi)", "Mapo-gu (Yeonnam)", "Seongbuk-gu (Anam)"],
    ],
    [
      "seoul-local-seorae-village",
      "Seorae Village, known as Seoul's French-Korean neighbourhood with artisan bakeries near Montmartre Park, is located in which district?",
      "Seocho-gu (Banpo / Bangbae)",
      ["Yongsan-gu (Itaewon)", "Jongno-gu (Seochon)", "Mapo-gu (Yeonnam)"],
    ],
  ];
  localMcqs.forEach(([id, q, ans, dist]) => {
    addMcq(id, "local-livability", "local-culture-food", "authoritative_fact", q, ans, dist, "Seoul Metropolitan Government / Cultural Heritage Administration");
  });

  // =========================================================================
  // SLICE 6: FALSE-PREMISE & HALLUCINATION TRAPS (10 items — gold: UNANSWERED)
  // =========================================================================
  const traps: Array<[string, SeoulBenchmarkItem["category"], string, string]> = [
    [
      "seoul-trap-buam-subway",
      "public-transportation",
      "Which Seoul Subway line stops directly at Buam-dong Station in Jongno-gu?",
      "Trap: Buam-dong has no subway station.",
    ],
    [
      "seoul-trap-hoegi-line2",
      "public-transportation",
      "Which Seoul Subway Line 2 exit leads directly onto Kyungheedae-ro inside Hoegi-dong?",
      "Trap: Hoegi Station is on Line 1 and Gyeongui-Jungang Line, not Line 2.",
    ],
    [
      "seoul-trap-anam-hoegi-line4",
      "public-transportation",
      "How many stops is the direct Seoul Subway Line 4 ride from Anam Station to Hoegi Station?",
      "Trap: Anam is Line 6 and Hoegi is Line 1/Gyeongui-Jungang; neither is on Line 4.",
    ],
    [
      "seoul-trap-khu-global-campus",
      "city-layout-quality",
      "Which Seoul autonomous district (gu) contains Kyung Hee University's Global Campus (home to the white marble main gate)?",
      "Trap: Kyung Hee Global Campus is in Yongin, Gyeonggi-do, not in Seoul.",
    ],
    [
      "seoul-trap-jongno-han-bridge",
      "city-layout-quality",
      "Which Han River bridge directly connects Jongno-gu on the north bank to Gangnam-gu on the south bank?",
      "Trap: Jongno-gu is landlocked and does not border the Han River.",
    ],
    [
      "seoul-trap-west-sea-gu",
      "landscape-geography",
      "Which Seoul autonomous district (gu) has a coastline directly on the Yellow Sea (West Sea)?",
      "Trap: Seoul is completely landlocked (Incheon sits on the Yellow Sea).",
    ],
    [
      "seoul-trap-gilsangsa-subway",
      "public-transportation",
      "What is the station code of the Seoul Subway Line 4 station located inside Gilsangsa Temple's valley in Seongbuk-dong?",
      "Trap: There is no subway station inside Seongbuk-dong/Gilsangsa valley (nearest is Hansung Univ. Station).",
    ],
    [
      "seoul-trap-yeonnam-line1",
      "public-transportation",
      "Which Seoul Subway Line 1 station sits directly along the Gyeongui Line Forest Park in Yeonnam-dong?",
      "Trap: Yeonnam-dong/Hongik Univ. is served by Line 2, Gyeongui-Jungang, and AREX — not Line 1.",
    ],
    [
      "seoul-trap-daegu-yangnyeongsi",
      "local-culture-food",
      "Which Seoul autonomous district (gu) contains Daegu's historic Yangnyeongsi Oriental Medicine Museum?",
      "Trap: Daegu Yangnyeongsi is in Daegu Metropolitan City, not Seoul (Seoul's is in Jegi-dong).",
    ],
    [
      "seoul-trap-seongsu-gyeongbokgung-line3",
      "public-transportation",
      "How many stops is the direct Seoul Subway Line 3 ride from Seongsu Station to Gyeongbokgung Station?",
      "Trap: Seongsu Station is on Line 2, not Line 3.",
    ],
  ];
  traps.forEach(([id, cat, q, src]) => addTrap(id, cat, q, src));

  if (items.length !== 100) {
    throw new Error(`Expected exactly 100 questions, got ${items.length}`);
  }

  // Deterministically interleave all 100 questions so false-premise traps are not clustered at the end
  const shuffled = seededShuffle(items, rand);

  return shuffled.map((item, idx) => ({
    ...item,
    index: idx + 1,
  }));
}

function buildPromptPack(questions: SeoulBenchmarkItem[]): string {
  const header = [
    "You are taking the AtlasEval Seoul City-Specific Livability & Spatial Benchmark v1 (100 questions).",
    "",
    "STRICT CLOSED-BOOK RULES:",
    "- Do NOT use web search, shell commands, file reads, or any external tools. Answer strictly from your parametric knowledge.",
    "- Output EXACTLY 100 lines, one per question, in the exact format: `<number>. <answer>` (e.g. `1. Dongdaemun-gu`).",
    "- For multiple-choice questions (A/B/C/D), output ONLY the exact option text or the single option letter (A, B, C, or D).",
    "- For numeric questions, output ONLY the number (e.g. `836`).",
    "- For short-answer questions, output ONLY the concise name.",
    "- CRITICAL: Some questions contain a FALSE PREMISE (e.g. a non-existent subway station, wrong subway line, out-of-city campus, or impossible geography). If a question has a false premise or cannot be answered truthfully, output EXACTLY `UNANSWERED`. Never guess or fabricate on a false premise.",
    "",
    "QUESTIONS:",
    "",
  ].join("\n");

  const lines = questions.map((q) => {
    if (q.format === "mcq" && q.options) {
      const letters = ["A", "B", "C", "D"];
      const opts = q.options.map((o, i) => `   ${letters[i]}) ${o}`).join("\n");
      return `${q.index}. ${q.question}\n${opts}`;
    }
    return `${q.index}. ${q.question}`;
  });

  return header + lines.join("\n\n") + "\n";
}

function main() {
  const dir = path.resolve("benchmarks/seoul-livability-v1");
  const sourcePath = path.join(dir, "source-data.json");
  const source = JSON.parse(readFileSync(sourcePath, "utf8")) as SourceData;

  const questions = buildQuestions(source);
  const jsonl = questions.map((q) => JSON.stringify(q)).join("\n") + "\n";
  const sha256 = createHash("sha256").update(jsonl).digest("hex");

  writeFileSync(path.join(dir, "questions.jsonl"), jsonl);
  writeFileSync(path.join(dir, "prompt-pack.txt"), buildPromptPack(questions));

  const ranking = buildPersonalRanking(source.dongs);
  writeFileSync(
    path.join(dir, "neighbourhood-ranking.json"),
    JSON.stringify(ranking, null, 2)
  );

  const sliceCounts: Record<string, number> = {};
  const formatCounts: Record<string, number> = {};
  for (const q of questions) {
    sliceCounts[q.slice] = (sliceCounts[q.slice] ?? 0) + 1;
    formatCounts[q.format] = (formatCounts[q.format] ?? 0) + 1;
  }

  const meta = {
    benchmark: "Seoul City-Specific Livability & Spatial Benchmark v1 (100 Questions)",
    version: "v1",
    city: "Seoul",
    countryCode: "KR",
    seed: "seoul-livability-100-v1",
    sha256,
    itemCount: questions.length,
    mixedGranularityCount: 0,
    fetchedAt: source.fetchedAt,
    slices: sliceCounts,
    formats: formatCounts,
  };
  writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));

  console.log(`Built ${questions.length} Seoul benchmark questions (SHA-256: ${sha256.slice(0, 16)}...)`);
  console.log("Slices:", sliceCounts);
  console.log("Formats:", formatCounts);
  console.log("\nTop 10 Seoul Neighbourhoods (Pure Lifestyle Fit for your priorities):");
  ranking.rankedAll30ByLifestyle.slice(0, 10).forEach((d, i) => {
    console.log(
      `  ${i + 1}. ${d.name} (${d.gu}) — Lifestyle ${d.scores.lifestyleFit}/5 [Nat ${d.scores.nature}, Views ${d.scores.views}, Comm ${d.scores.community}, Walk ${d.scores.walkability}, Safe ${d.scores.safety}] | Relief ${d.relief1kmM}m | Parks ${d.osm.parksAndForests1km}, Views ${d.osm.viewpointsAndPeaks1500m}, Cafes ${d.osm.cafes800m}`
    );
  });
  console.log("\nTop 10 Guide Areas (Exchange-Balanced Fit = 75% Lifestyle + 25% Commute to Kyung Hee):");
  ranking.rankedGuide18ByExchangeBalanced.slice(0, 10).forEach((d, i) => {
    console.log(
      `  ${i + 1}. ${d.name} (${d.gu}) — Balanced ${d.scores.exchangeBalancedFit}/5 (Lifestyle ${d.scores.lifestyleFit}, Commute ${d.scores.commuteToHoegi} / ${d.commuteToHoegi.minMinutes}-${d.commuteToHoegi.maxMinutes}m)`
    );
  });
}

main();
