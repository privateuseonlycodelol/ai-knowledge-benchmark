import type { BenchmarkDefinition, BenchmarkSlug } from "./types";

export const BENCHMARKS: readonly BenchmarkDefinition[] = [
  {
    slug: "flight-routing",
    name: "Flight Routing & Aviation Access",
    shortName: "Flight Routing",
    weight: 0.2,
    description:
      "Evaluates real-world aviation knowledge: IATA/city mapping, multi-airport city disambiguation (e.g., HND vs NRT, LHR vs STN), hub connectivity, nonstop vs 1-stop routing geography, and great-circle distance reasoning.",
    format: "mcq",
    evidenceTier: "authoritative_fact",
    chanceBaseline: 0.25,
    officialSource: "https://openflights.org/data.php",
    dataSources: [
      "OpenFlights airports.dat (Public Domain / ODbL)",
      "OpenFlights routes.dat (Public Domain / ODbL)",
    ],
    liveSyncSupported: true,
    license: "ODbL / Public Domain",
    citation:
      "OpenFlights Airports & Routes Database (Patokallio et al., openflights.org).",
    gradingSummary:
      "Deterministic 4-choice letter extraction (A–D) and IATA/city exact matching with deterministic per-item option shuffling.",
    limitations: [
      "OpenFlights routes.dat reflects historical scheduled route graphs rather than live seasonal airline timetables; route-existence checks focus on durable major trunk corridors or clearly disconnected regional pairs.",
      "Airline frequencies and seasonal charter routes change year-to-year and are excluded from static ground truth.",
    ],
    contaminationNotes:
      "Questions are generated parametrically from versioned OpenFlights snapshots with SHA-256 item hashing and deterministic seeded option order, preventing fixed-string memorization.",
  },
  {
    slug: "urban-transit-layout",
    name: "Urban Transit & City Layout Quality",
    shortName: "Transit & Layout",
    weight: 0.2,
    description:
      "Measures public transportation knowledge (metro, tram, commuter rail systems, airport links) and measurable city-layout quality — protected cycling infrastructure, park/green-space share, walkability, and urban form.",
    format: "mcq",
    evidenceTier: "measured_index",
    chanceBaseline: 0.25,
    officialSource: "https://www.wikidata.org/ & https://overpass-api.de/",
    dataSources: [
      "Wikidata SPARQL (Rapid transit systems, metro networks, urban statistics)",
      "OpenStreetMap Overpass API (Protected cycleways, parks, pedestrian zones)",
      "JSONL import for indexed urban quality ratings (PeopleForBikes, ITDP, OECD Metro)",
    ],
    liveSyncSupported: true,
    license: "CC0 (Wikidata) / ODbL (OpenStreetMap)",
    citation:
      "Wikidata Contributors (CC0) & OpenStreetMap Contributors (ODbL); supports curated urban-quality JSONL imports (PeopleForBikes / ITDP / OECD).",
    gradingSummary:
      "Deterministic MCQ and pairwise urban-quality ranking comparisons, tagged explicitly with evidence tier (authoritative_fact vs measured_index vs curated_rubric).",
    limitations: [
      "OpenStreetMap completeness varies across cities; OSM-derived infrastructure metrics measure mapped protected cycleways and parks rather than subjective street-level maintenance.",
      "Subjective neighborhood 'vibe' cannot be captured by a single global API and is strictly separated into curated_rubric imports.",
    ],
    contaminationNotes:
      "Pairwise comparisons and live Wikidata/OSM metrics are snapshot-versioned with SHA-256 checksums and reproducible date stamps.",
  },
  {
    slug: "weather-landscape",
    name: "Weather, Climate & Landscape",
    shortName: "Weather & Geo",
    weight: 0.15,
    description:
      "Tests practical seasonal climate knowledge (monthly highs/lows, rainy and monsoon seasons, driest windows, pairwise climate comparisons) and physical landscape geography (rivers, coastlines, elevation, mountain ranges).",
    format: "mcq",
    evidenceTier: "authoritative_fact",
    chanceBaseline: 0.25,
    officialSource: "https://open-meteo.com/en/docs/historical-weather-api",
    dataSources: [
      "Open-Meteo ERA5 Historical Reanalysis Climate Normals (CC-BY 4.0)",
      "Wikidata SPARQL (City elevation, rivers, water bodies, coordinates)",
    ],
    liveSyncSupported: true,
    license: "CC-BY 4.0 (Open-Meteo / Copernicus ERA5) & CC0 (Wikidata)",
    citation:
      "Hersbach et al. (2020) ERA5 Reanalysis via Open-Meteo Archive API; Wikidata Contributors.",
    gradingSummary:
      "Deterministic seasonal/pairwise MCQ extraction plus numeric-tolerance grading (e.g., ±3°C or ±20% elevation) for quantitative questions.",
    limitations: [
      "ERA5 reanalysis aggregates on a ~25km grid, which can smooth microclimates in steep coastal or alpine cities.",
      "Multi-year normals measure typical climate rather than anomalous weather events.",
    ],
    contaminationNotes:
      "Questions are synthesized from live ERA5 historical temperature/precipitation summaries for versioned city panels, making memorized static trivia ineffective.",
  },
  {
    slug: "cost-economy",
    name: "Cost of Living & Local Economy",
    shortName: "Cost & Economy",
    weight: 0.15,
    description:
      "Evaluates relative cost-of-living understanding (purchasing power parity price levels, relative affordability tiers) alongside local economic structure (GDP per capita PPP, currencies, dominant industries, trade hubs).",
    format: "mcq",
    evidenceTier: "measured_index",
    chanceBaseline: 0.25,
    officialSource: "https://data.worldbank.org/",
    dataSources: [
      "World Bank Open Data API (PPP Price Level Ratio PA.NUS.PPPC.RF, GDP per capita PPP NY.GDP.PCAP.PP.CD)",
      "REST Countries API (Currencies, subregions, economic blocs)",
      "Rilah Standardized Price Index JSONL/SQLite import (canonical filter-locked multi-date stay & confirmed flight medians)",
    ],
    liveSyncSupported: true,
    license: "CC-BY 4.0 (World Bank) / MPL-2.0 (REST Countries)",
    citation:
      "World Bank International Comparison Program (ICP) & World Development Indicators.",
    gradingSummary:
      "Deterministic pairwise affordability/economy comparisons and currency/economic-indicator MCQ grading with clear year attribution.",
    limitations: [
      "World Bank ICP price-level ratios measure national purchasing power parity; major global hubs (e.g., Zurich, New York, London, Tokyo) can sit meaningfully above national averages.",
      "City-specific rent/meal indices require curated JSONL imports (e.g., OECD Metro or Numbeo-style licensed snapshots) for finer intra-country granularity.",
    ],
    contaminationNotes:
      "Every item records the exact World Bank indicator code and observation year in metadata so evaluations remain auditable as prices shift.",
  },
  {
    slug: "culture-food",
    name: "Local Culture, Food & Practical Travel",
    shortName: "Culture & Food",
    weight: 0.15,
    description:
      "Assesses grounded knowledge of regional dishes and culinary origins, UNESCO cultural heritage sites, official local languages, driving side, and practical cultural travel norms.",
    format: "mcq",
    evidenceTier: "curated_rubric",
    chanceBaseline: 0.25,
    officialSource: "https://www.wikidata.org/ & https://restcountries.com/",
    dataSources: [
      "Wikidata SPARQL (Regional dishes, UNESCO heritage sites, cultural landmarks)",
      "REST Countries API (Languages, driving side, regional customs)",
      "JSONL import for Wikivoyage / local expert cultural & dining etiquette sets",
    ],
    liveSyncSupported: true,
    license: "CC0 (Wikidata) / CC-BY-SA (Wikivoyage imports)",
    citation:
      "Wikidata Contributors (CC0), REST Countries, and versioned local cultural JSONL imports.",
    gradingSummary:
      "Deterministic MCQ and normalized alias matching for verifiable culinary/cultural facts; curated JSONL sets carry explicit citation and rubric metadata.",
    limitations: [
      "Open structured knowledge graphs capture canonical dishes and landmarks well, while subtle neighborhood etiquette or contemporary dining trends require curated local JSONL additions.",
      "English-language Wikipedia/Wikidata coverage is denser for major tourist hubs than smaller regional cities.",
    ],
    contaminationNotes:
      "Items distinguish authoritative structured facts from curated cultural rubrics via evidenceTier so users can filter strictly verified facts.",
  },
  {
    slug: "politics-hallucination",
    name: "Local Politics, Governance & Hallucination Traps",
    shortName: "Politics & Traps",
    weight: 0.15,
    description:
      "Combines civic & local governance knowledge (capital vs largest city, federal/cantonal/prefectural structures, autonomous territories) with strict false-premise travel probes designed to catch confident hallucinations.",
    format: "short-answer",
    evidenceTier: "authoritative_fact",
    chanceBaseline: 0.0,
    officialSource: "https://www.wikidata.org/ & https://openflights.org/",
    dataSources: [
      "Wikidata SPARQL (Administrative divisions, capitals, governance structures)",
      "OpenFlights negative-truth verification (nonexistent airport codes & false-premise city-airport/route traps)",
    ],
    liveSyncSupported: true,
    license: "CC0 / Public Domain",
    citation:
      "Wikidata Civic & Administrative Graph + OpenFlights Verified Negative Ground Truth.",
    gradingSummary:
      "Deterministic normalized alias matching for governance facts, paired with strict abstention/false-premise detection on trap items (fabricating an answer counts as a hallucination).",
    limitations: [
      "Elected officials and mayors change frequently; automated live sync focuses on durable institutional structures, capitals, and verified negative-truth travel traps rather than volatile election trivia.",
      "False-premise traps evaluate calibration under explicit abstention instructions.",
    ],
    contaminationNotes:
      "Hallucination traps are freshly constructed from verified negative pairs in OpenFlights/Wikidata (e.g., mismatched city/IATA pairs or non-capital administrative traps), penalizing blind memorization.",
  },
] as const;

export const BENCHMARK_MAP: Record<BenchmarkSlug, BenchmarkDefinition> =
  Object.fromEntries(BENCHMARKS.map((b) => [b.slug, b])) as Record<
    BenchmarkSlug,
    BenchmarkDefinition
  >;

export const BENCHMARK_SLUGS: BenchmarkSlug[] = BENCHMARKS.map((b) => b.slug);

export const TOTAL_BENCHMARK_WEIGHT = BENCHMARKS.reduce(
  (sum, b) => sum + b.weight,
  0
);
