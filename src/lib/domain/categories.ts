import type { CategoryDefinition, EvaluationCategory, EvidenceTier } from "./types";

export const EVALUATION_CATEGORIES: readonly CategoryDefinition[] = [
  {
    id: "flight-routing",
    label: "Flight routing",
    shortLabel: "Flights",
    description:
      "Airports, IATA/ICAO codes, multi-airport city disambiguation, hub connectivity, nonstop vs 1-stop routing, and great-circle flight geography.",
    evidenceSummary: "OpenFlights airports & routes graph (authoritative_fact)",
  },
  {
    id: "public-transportation",
    label: "Public transportation",
    shortLabel: "Transit",
    description:
      "Urban metro, rail, tram, ferry, and airport-to-downtown transit systems, network structure, and practical transit connectivity.",
    evidenceSummary: "Wikidata rapid transit & OSM/GTFS metadata (authoritative_fact / measured_index)",
  },
  {
    id: "city-layout-quality",
    label: "City layout & urban quality",
    shortLabel: "City Layout",
    description:
      "Measurable urban form and livability quality: protected bike lanes vs painted lanes, park/green-space share, walkability, street connectivity, and neighborhood structure.",
    evidenceSummary: "OSM urban form + PeopleForBikes / ITDP / OECD quality indices (measured_index / curated_rubric)",
  },
  {
    id: "landscape-geography",
    label: "Landscape & geography",
    shortLabel: "Landscape",
    description:
      "City topography, elevation, rivers, coastlines, surrounding mountains, climate zones, bordering regions, and spatial orientation.",
    evidenceSummary: "Wikidata & GeoNames geographic attributes (authoritative_fact)",
  },
  {
    id: "weather-climate",
    label: "Weather & climate",
    shortLabel: "Weather",
    description:
      "Historical monthly temperatures, rainfall patterns, monsoon/dry windows, seasonal comparisons, and practical climate expectations.",
    evidenceSummary: "Open-Meteo ERA5 multi-year historical reanalysis (authoritative_fact)",
  },
  {
    id: "cost-of-living",
    label: "Cost of living",
    shortLabel: "Cost of Living",
    description:
      "Relative price levels, purchasing power parity (PPP) affordability comparisons, and travel/living cost tiers across cities and countries.",
    evidenceSummary: "World Bank ICP PPP price level ratios & OECD Metro imports (measured_index)",
  },
  {
    id: "local-economy",
    label: "Local economy",
    shortLabel: "Economy",
    description:
      "GDP per capita (PPP), local currencies, major industrial/financial sectors, ports, trade specialization, and economic scale.",
    evidenceSummary: "World Bank WDI & REST Countries economic indicators (measured_index / authoritative_fact)",
  },
  {
    id: "local-politics",
    label: "Local politics & governance",
    shortLabel: "Politics",
    description:
      "Administrative structures (cantons, prefectures, federal districts, autonomous cities), capital vs commercial-hub distinctions, and local governance.",
    evidenceSummary: "Wikidata civic & administrative graph (authoritative_fact)",
  },
  {
    id: "local-culture-food",
    label: "Local culture & food",
    shortLabel: "Culture & Food",
    description:
      "Regional dishes and culinary heritage, UNESCO cultural sites, official languages, driving side, dining customs, and practical cultural travel norms.",
    evidenceSummary: "Wikidata cuisine/UNESCO + REST Countries + curated local JSONL (authoritative_fact / curated_rubric)",
  },
] as const;

export const CATEGORY_MAP: Record<EvaluationCategory, CategoryDefinition> =
  Object.fromEntries(
    EVALUATION_CATEGORIES.map((c) => [c.id, c])
  ) as Record<EvaluationCategory, CategoryDefinition>;

export const EVIDENCE_TIER_LABELS: Record<EvidenceTier, string> = {
  authoritative_fact: "Authoritative Fact",
  measured_index: "Measured Urban/Economic Index",
  curated_rubric: "Curated Local Rubric",
};

/**
 * Deterministic mapping from raw subject/topic labels (in upstream datasets or
 * user-imported JSONL files) into the 9 City & Travel Knowledge categories.
 */
export function mapSubjectToCategory(
  rawSubject: string | null | undefined,
  fallback: EvaluationCategory = "landscape-geography"
): EvaluationCategory {
  if (!rawSubject) return fallback;
  const s = rawSubject.trim().toLowerCase();

  if (
    s.includes("flight") ||
    s.includes("airport") ||
    s.includes("aviation") ||
    s.includes("iata") ||
    s.includes("airline") ||
    s.includes("route")
  ) {
    return "flight-routing";
  }
  if (
    s.includes("transit") ||
    s.includes("metro") ||
    s.includes("subway") ||
    s.includes("rail") ||
    s.includes("tram") ||
    s.includes("bus") ||
    s.includes("public transport")
  ) {
    return "public-transportation";
  }
  if (
    s.includes("layout") ||
    s.includes("park") ||
    s.includes("bike") ||
    s.includes("cycl") ||
    s.includes("walkab") ||
    s.includes("green space") ||
    s.includes("urban") ||
    s.includes("livab") ||
    s.includes("neighborhood")
  ) {
    return "city-layout-quality";
  }
  if (
    s.includes("weather") ||
    s.includes("climate") ||
    s.includes("rain") ||
    s.includes("temp") ||
    s.includes("monsoon") ||
    s.includes("season")
  ) {
    return "weather-climate";
  }
  if (
    s.includes("cost") ||
    s.includes("price") ||
    s.includes("ppp") ||
    s.includes("afford") ||
    s.includes("rent") ||
    s.includes("living")
  ) {
    return "cost-of-living";
  }
  if (
    s.includes("econom") ||
    s.includes("gdp") ||
    s.includes("industry") ||
    s.includes("currency") ||
    s.includes("trade") ||
    s.includes("finance")
  ) {
    return "local-economy";
  }
  if (
    s.includes("politic") ||
    s.includes("govern") ||
    s.includes("capital") ||
    s.includes("admin") ||
    s.includes("civic") ||
    s.includes("municipal") ||
    s.includes("federal")
  ) {
    return "local-politics";
  }
  if (
    s.includes("culture") ||
    s.includes("food") ||
    s.includes("cuisine") ||
    s.includes("dish") ||
    s.includes("etiquette") ||
    s.includes("heritage") ||
    s.includes("unesco") ||
    s.includes("language") ||
    s.includes("custom")
  ) {
    return "local-culture-food";
  }
  if (
    s.includes("landscape") ||
    s.includes("geo") ||
    s.includes("river") ||
    s.includes("mountain") ||
    s.includes("coast") ||
    s.includes("elevation") ||
    s.includes("topograph")
  ) {
    return "landscape-geography";
  }

  return fallback;
}
