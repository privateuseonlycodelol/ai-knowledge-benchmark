import type { CreateCountryQuizItemInput } from "../db/repository";
import type { EvaluationCategory, EvidenceTier, QuestionFormat } from "../domain/types";

export type QuizDifficulty = "standard" | "hard";

export type DistrictDraftItem = Omit<CreateCountryQuizItemInput, "quizId" | "position"> & {
  dedupKey: string;
  difficulty: QuizDifficulty;
};

interface DistrictFeatureQuestion {
  id: string;
  country: string;
  countryCode: string;
  city: string;
  category: EvaluationCategory;
  benchmarkSlug:
    | "flight-routing"
    | "urban-transit-layout"
    | "weather-landscape"
    | "cost-economy"
    | "culture-food"
    | "politics-hallucination";
  evidenceTier: EvidenceTier;
  format: QuestionFormat;
  difficulty: QuizDifficulty;
  question: string;
  correctAnswer: string;
  aliases?: string[];
  /** For MCQ format: 3+ plausible same-city/same-country distractors */
  distractors?: string[];
  source: string;
  topicTag: string;
}

/**
 * Curated, authoritative district-level urban topography, hydrology, green-space,
 * museum, and spatial-reasoning bank. Designed to test fine-grained intra-city
 * knowledge that separates frontier models beyond surface-level country trivia.
 */
const DISTRICT_QUESTIONS: readonly DistrictFeatureQuestion[] = [
  // =========================================================================
  // SOUTH KOREA — SEOUL TOPOGRAPHY & MOUNTAINS
  // =========================================================================
  {
    id: "kr-seoul-topo-baegundae-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Baegundae (836.5 m), the highest peak of Bukhansan National Park on the Seoul side, sits on the northern boundary of which Seoul autonomous district (gu)?",
    correctAnswer: "Gangbuk-gu",
    aliases: ["Gangbuk"],
    distractors: ["Dobong-gu", "Eunpyeong-gu", "Seongbuk-gu", "Nowon-gu"],
    source: "Korea National Park Service / Seoul Metropolitan Government",
    topicTag: "topography-mountain",
  },
  {
    id: "kr-seoul-topo-inwangsan-border",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Which granite mountain of historic Hanyang's four inner mountains (Naesasan) forms the western natural ridge between Jongno-gu and Seodaemun-gu?",
    correctAnswer: "Inwangsan",
    aliases: ["Mount Inwang", "Mt. Inwang", "Inwang Mountain", "Inwang-san"],
    source: "Seoul Metropolitan Government / Cultural Heritage Administration",
    topicTag: "topography-mountain",
  },
  {
    id: "kr-seoul-topo-gwanaksan-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Which mountainous autonomous district (gu) in southwestern Seoul is named after Gwanaksan and houses the main Gwanak Campus of Seoul National University?",
    correctAnswer: "Gwanak-gu",
    aliases: ["Gwanak", "Gwanak District"],
    source: "Seoul Metropolitan Government",
    topicTag: "topography-mountain",
  },
  {
    id: "kr-seoul-topo-suraksan-bulamsan",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which northeastern Seoul district is flanked on its eastern and northern edges by both Suraksan and Bulamsan, while Jungnangcheon forms its western boundary?",
    correctAnswer: "Nowon-gu",
    aliases: ["Nowon"],
    distractors: ["Dobong-gu", "Jungnang-gu", "Gangbuk-gu", "Seongbuk-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "topography-mountain",
  },
  {
    id: "kr-seoul-topo-achasan-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which Seoul district borders the north bank of the Han River to the south and rises into Achasan along its eastern border with Guri?",
    correctAnswer: "Gwangjin-gu",
    aliases: ["Gwangjin"],
    distractors: ["Seongdong-gu", "Gangdong-gu", "Jungnang-gu", "Songpa-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "topography-mountain",
  },
  {
    id: "kr-seoul-topo-flat-alluvial",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which of the following Seoul districts is predominantly a low-lying, flat Han River alluvial plain (incorporating the Magok / Gimpo Plain) rather than a mountainous perimeter district?",
    correctAnswer: "Gangseo-gu",
    aliases: ["Gangseo"],
    distractors: ["Gwanak-gu", "Dobong-gu", "Eunpyeong-gu", "Seongbuk-gu"],
    source: "Seoul Metropolitan Government / National Geographic Information Institute",
    topicTag: "topography-plain",
  },
  {
    id: "kr-seoul-topo-cheonggyesan-umyeonsan",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which southern Seoul district stretches from the Han River south into the forested slopes of both Umyeonsan and Cheonggyesan, giving it one of the highest green-belt shares in southern Seoul?",
    correctAnswer: "Seocho-gu",
    aliases: ["Seocho"],
    distractors: ["Songpa-gu", "Yeongdeungpo-gu", "Yangcheon-gu", "Dongjak-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "topography-mountain",
  },
  {
    id: "kr-seoul-topo-yongmasan-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which eastern Seoul district sits between Jungnangcheon on the west and the Yongmasan–Mangusan ridge on the east?",
    correctAnswer: "Jungnang-gu",
    aliases: ["Jungnang"],
    distractors: ["Dongdaemun-gu", "Seongdong-gu", "Gwangjin-gu", "Nowon-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "topography-mountain",
  },
  {
    id: "kr-seoul-topo-elevation-rank-mid",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which of the following four mountains ringing the Seoul metropolitan basin has the highest summit elevation?",
    correctAnswer: "Suraksan",
    aliases: ["Mount Surak", "Mt. Surak"],
    distractors: ["Gwanaksan", "Cheonggyesan", "Bulamsan"],
    source: "National Geographic Information Institute (Suraksan 638 m > Gwanaksan 632 m > Cheonggyesan 618 m > Bulamsan 508 m)",
    topicTag: "topography-elevation",
  },
  {
    id: "kr-seoul-topo-naesasan-lowest",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Among historic Hanyang's four inner guardian mountains (Naesasan: Bugaksan, Namsan, Inwangsan, Naksan), which one has the lowest elevation (~124 m)?",
    correctAnswer: "Naksan",
    aliases: ["Mount Naksan", "Mt. Naksan", "Naksan Mountain", "Naktasan"],
    source: "Seoul Metropolitan Government",
    topicTag: "topography-elevation",
  },
  {
    id: "kr-seoul-topo-largest-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which of Seoul's 25 autonomous districts (gu) has the largest total land area (~47 km², bolstered by its southern mountain greenbelt)?",
    correctAnswer: "Seocho-gu",
    aliases: ["Seocho"],
    distractors: ["Gangseo-gu", "Gangnam-gu", "Nowon-gu", "Songpa-gu"],
    source: "Seoul Open Data Plaza / Ministry of the Interior and Safety",
    topicTag: "district-area",
  },
  {
    id: "kr-seoul-topo-smallest-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which of Seoul's 25 autonomous districts (gu) has the smallest total land area (~9.96 km²)?",
    correctAnswer: "Jung-gu",
    aliases: ["Jung", "Jung District"],
    distractors: ["Geumcheon-gu", "Dongdaemun-gu", "Dongjak-gu", "Seongdong-gu"],
    source: "Seoul Open Data Plaza / Ministry of the Interior and Safety",
    topicTag: "district-area",
  },
  {
    id: "kr-seoul-river-dorimcheon",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Which urban stream originates on the northern slopes of Gwanaksan and flows through Gwanak-gu, Dongjak-gu, Guro-gu, and Yeongdeungpo-gu before joining Anyangcheon?",
    correctAnswer: "Dorimcheon",
    aliases: ["Dorim Stream", "Dorim-cheon", "Dorimcheon Stream"],
    source: "Seoul Metropolitan Government",
    topicTag: "hydrology-stream",
  },
  {
    id: "kr-seoul-river-salgoji-confluence",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "In Seongdong-gu near the Joseon-era Salgoji Bridge, Cheonggyecheon merges into which larger Han River tributary?",
    correctAnswer: "Jungnangcheon",
    aliases: ["Jungnang Stream", "Jungnang-cheon"],
    distractors: ["Tancheon", "Anyangcheon", "Hongjecheon", "Yangjaecheon"],
    source: "Seoul Metropolitan Government",
    topicTag: "hydrology-stream",
  },
  {
    id: "kr-seoul-park-hongneung-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Hongneung Arboretum (Korea's first modern arboretum, founded in 1922) and the Seoul Yangnyeongsi Herb Medicine Museum are both located in which Seoul district?",
    correctAnswer: "Dongdaemun-gu",
    aliases: ["Dongdaemun"],
    distractors: ["Seongbuk-gu", "Jungnang-gu", "Jongno-gu", "Seongdong-gu"],
    source: "National Institute of Forest Science / Seoul Metropolitan Government",
    topicTag: "parks-green-space",
  },
  {
    id: "kr-seoul-park-seoseoul-lake-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Seoseoul Lake Park (converted from the former Sinwol Water Purification Plant) and Mok-dong's Paris Park are located in which Seoul district?",
    correctAnswer: "Yangcheon-gu",
    aliases: ["Yangcheon"],
    distractors: ["Gangseo-gu", "Guro-gu", "Yeongdeungpo-gu", "Mapo-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "parks-green-space",
  },
  {
    id: "kr-seoul-park-iris-garden-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Seoul Iris Garden (Seoul Changpowon), a botanical wetland park at the foot of Dobongsan and Suraksan, is located in which district?",
    correctAnswer: "Dobong-gu",
    aliases: ["Dobong"],
    distractors: ["Nowon-gu", "Gangbuk-gu", "Eunpyeong-gu", "Seongbuk-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "parks-green-space",
  },
  {
    id: "kr-seoul-park-gildong-amsa-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which easternmost Seoul district contains BOTH Gildong Ecological Park and the Neolithic Amsa-dong Prehistoric Site?",
    correctAnswer: "Gangdong-gu",
    aliases: ["Gangdong"],
    distractors: ["Songpa-gu", "Gwangjin-gu", "Jungnang-gu", "Gangnam-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "parks-museums",
  },
  {
    id: "kr-seoul-museum-natural-history-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-culture-food",
    benchmarkSlug: "culture-food",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Which hilly Seoul district contains the Ansan Jarak-gil barrier-free mountain trail, Seodaemun Prison History Hall, and Korea's first public natural history museum?",
    correctAnswer: "Seodaemun-gu",
    aliases: ["Seodaemun", "Seodaemun District"],
    source: "Seoul Metropolitan Government",
    topicTag: "museums-topography",
  },
  {
    id: "kr-seoul-trap-cheonggye-tancheon",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-politics",
    benchmarkSlug: "politics-hallucination",
    evidenceTier: "authoritative_fact",
    format: "abstention-trap",
    difficulty: "hard",
    question:
      "Which single Seoul autonomous district (gu) is traversed by BOTH Cheonggyecheon and Tancheon? (If no Seoul district contains both streams, answer UNANSWERED.)",
    correctAnswer: "UNANSWERED",
    aliases: [],
    source: "Seoul Metropolitan Government hydrological map",
    topicTag: "spatial-abstention-trap",
  },

  // =========================================================================
  // SOUTH KOREA — SEOUL RIVERS, STREAMS & ISLANDS
  // =========================================================================
  {
    id: "kr-seoul-river-not-han-yangcheon",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which of the following southwestern Seoul districts does NOT directly border the Han River (instead bordering Anyangcheon along its eastern edge)?",
    correctAnswer: "Yangcheon-gu",
    aliases: ["Yangcheon"],
    distractors: ["Gangseo-gu", "Yeongdeungpo-gu", "Dongjak-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "hydrology-han-river",
  },
  {
    id: "kr-seoul-river-not-han-north",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which of the following districts north of the Han River does NOT have any shoreline along the Han River?",
    correctAnswer: "Jung-gu",
    aliases: ["Jung District"],
    distractors: ["Mapo-gu", "Yongsan-gu", "Seongdong-gu", "Gwangjin-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "hydrology-han-river",
  },
  {
    id: "kr-seoul-river-tancheon-border",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Which major tributary of the Han River forms the boundary between Gangnam-gu and Songpa-gu before emptying into the Han River near Jamsil Sports Complex?",
    correctAnswer: "Tancheon",
    aliases: ["Tan Stream", "Tancheon Stream", "Tan-cheon"],
    source: "Seoul Metropolitan Government",
    topicTag: "hydrology-stream",
  },
  {
    id: "kr-seoul-river-nodeulseom-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Nodeulseom, the cultural island in the Han River crossed by Hangang Bridge (Hangangdaegyo), belongs administratively to which Seoul district?",
    correctAnswer: "Yongsan-gu",
    aliases: ["Yongsan"],
    distractors: ["Dongjak-gu", "Yeongdeungpo-gu", "Mapo-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "hydrology-island",
  },
  {
    id: "kr-seoul-river-seonyudo-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Seonyudo Park, built inside a decommissioned water-filtration plant on an island in the Han River, is located in which Seoul district?",
    correctAnswer: "Yeongdeungpo-gu",
    aliases: ["Yeongdeungpo"],
    distractors: ["Mapo-gu", "Yangcheon-gu", "Gangseo-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "hydrology-island",
  },

  // =========================================================================
  // SOUTH KOREA — SEOUL GREEN SPACE & PARKS BY DISTRICT
  // =========================================================================
  {
    id: "kr-seoul-park-seoul-forest-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "In which Seoul autonomous district (gu) is Seoul Forest (Seoulsup) located, near the confluence of Jungnangcheon and the Han River?",
    correctAnswer: "Seongdong-gu",
    aliases: ["Seongdong", "Seongdong District"],
    source: "Seoul Metropolitan Government",
    topicTag: "parks-green-space",
  },
  {
    id: "kr-seoul-park-dream-forest-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Dream Forest (Bukseoul Kkum-ui Sup), one of northern Seoul's largest urban parks built on the former Dream Land site, is located in which district?",
    correctAnswer: "Gangbuk-gu",
    aliases: ["Gangbuk"],
    distractors: ["Nowon-gu", "Dobong-gu", "Seongbuk-gu", "Jungnang-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "parks-green-space",
  },
  {
    id: "kr-seoul-park-boramae-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Boramae Park, created on the former grounds of the Republic of Korea Air Force Academy, is located in which Seoul district?",
    correctAnswer: "Dongjak-gu",
    aliases: ["Dongjak"],
    distractors: ["Gwanak-gu", "Yeongdeungpo-gu", "Guro-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "parks-green-space",
  },
  {
    id: "kr-seoul-park-botanic-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Seoul Botanic Park (Seoul Singmulwon) in the Magok district is located in which Seoul autonomous district (gu)?",
    correctAnswer: "Gangseo-gu",
    aliases: ["Gangseo"],
    distractors: ["Yangcheon-gu", "Mapo-gu", "Guro-gu", "Yeongdeungpo-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "parks-green-space",
  },
  {
    id: "kr-seoul-park-pureun-arboretum-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Pureun Arboretum (Pureun Sumogwon), Seoul's first municipal arboretum surrounding Hangdong Reservoir, is located in which district?",
    correctAnswer: "Guro-gu",
    aliases: ["Guro"],
    distractors: ["Geumcheon-gu", "Yangcheon-gu", "Gwanak-gu", "Gangseo-gu"],
    source: "Seoul Metropolitan Government",
    topicTag: "parks-green-space",
  },
  {
    id: "kr-seoul-park-world-cup-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Which Seoul district contains World Cup Park (including Haneul Park and Noeul Park), reclaimed from the former Nanjido landfill along the north bank of the Han River?",
    correctAnswer: "Mapo-gu",
    aliases: ["Mapo", "Mapo District"],
    source: "Seoul Metropolitan Government",
    topicTag: "parks-green-space",
  },

  // =========================================================================
  // SOUTH KOREA — SEOUL MUSEUMS & CULTURAL-DISTRICT TRAPS
  // =========================================================================
  {
    id: "kr-seoul-museum-ddp-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-culture-food",
    benchmarkSlug: "culture-food",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Despite its name, Dongdaemun Design Plaza (DDP) is NOT in Dongdaemun-gu. In which Seoul autonomous district (gu) is DDP actually located?",
    correctAnswer: "Jung-gu",
    aliases: ["Jung", "Jung District", "Junggu"],
    source: "Seoul Metropolitan Government",
    topicTag: "museums-culture-trap",
  },
  {
    id: "kr-seoul-museum-nmk-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-culture-food",
    benchmarkSlug: "culture-food",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which Seoul district houses BOTH the National Museum of Korea and the Leeum Museum of Art?",
    correctAnswer: "Yongsan-gu",
    aliases: ["Yongsan"],
    distractors: ["Jongno-gu", "Jung-gu", "Gangnam-gu", "Seocho-gu"],
    source: "National Museum of Korea / Seoul Metropolitan Government",
    topicTag: "museums-culture",
  },
  {
    id: "kr-seoul-museum-buk-sema-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-culture-food",
    benchmarkSlug: "culture-food",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "The Buk-Seoul Museum of Art (Buk-SeMA), a major branch of the Seoul Museum of Art set in Junggye Neighborhood Park, is located in which district?",
    correctAnswer: "Nowon-gu",
    aliases: ["Nowon"],
    distractors: ["Dobong-gu", "Gangbuk-gu", "Seongbuk-gu", "Jungnang-gu"],
    source: "Seoul Museum of Art (SeMA)",
    topicTag: "museums-culture",
  },
  {
    id: "kr-seoul-museum-baekje-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-culture-food",
    benchmarkSlug: "culture-food",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "The Seoul Baekje Museum (Hansung Baekje Museum), situated inside Olympic Park next to the Mongchontoseong earthen fortress, is in which district?",
    correctAnswer: "Songpa-gu",
    aliases: ["Songpa"],
    distractors: ["Gangdong-gu", "Gangnam-gu", "Gwangjin-gu", "Seocho-gu"],
    source: "Seoul Baekje Museum",
    topicTag: "museums-culture",
  },
  {
    id: "kr-seoul-museum-aviation-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-culture-food",
    benchmarkSlug: "culture-food",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "The National Aviation Museum of Korea, located adjacent to Gimpo International Airport, is in which Seoul district?",
    correctAnswer: "Gangseo-gu",
    aliases: ["Gangseo"],
    distractors: ["Yangcheon-gu", "Mapo-gu", "Yeongdeungpo-gu", "Guro-gu"],
    source: "National Aviation Museum of Korea",
    topicTag: "museums-culture",
  },
  {
    id: "kr-seoul-museum-gansong-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-culture-food",
    benchmarkSlug: "culture-food",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "The historic Bohwagak building of the Kansong (Gansong) Art Museum, Korea's first modern private art museum, is located in which hilly northern Seoul district?",
    correctAnswer: "Seongbuk-gu",
    aliases: ["Seongbuk"],
    distractors: ["Jongno-gu", "Gangbuk-gu", "Dongdaemun-gu", "Eunpyeong-gu"],
    source: "Kansong Art and Culture Foundation",
    topicTag: "museums-culture",
  },

  // =========================================================================
  // SOUTH KOREA — BUSAN DISTRICT TOPOGRAPHY & HYDROLOGY
  // =========================================================================
  {
    id: "kr-busan-topo-geumjeong-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Busan",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Which mountainous northern district (gu) of Busan contains Geumjeongsan, Geumjeongsanseong Fortress, and Beomeosa Temple?",
    correctAnswer: "Geumjeong-gu",
    aliases: ["Geumjeong", "Geumjeong District"],
    source: "Busan Metropolitan City",
    topicTag: "topography-mountain",
  },
  {
    id: "kr-busan-river-saha-eulsukdo",
    country: "South Korea",
    countryCode: "KR",
    city: "Busan",
    category: "landscape-geography",
    benchmarkSlug: "weather-landscape",
    evidenceTier: "authoritative_fact",
    format: "mcq",
    difficulty: "hard",
    question:
      "Which southwestern Busan district sits at the mouth of the Nakdong River and contains Eulsukdo Island, Dadaepo Beach, and Gamcheon Culture Village?",
    correctAnswer: "Saha-gu",
    aliases: ["Saha"],
    distractors: ["Gangseo-gu", "Yeongdo-gu", "Sasang-gu", "Seo-gu"],
    source: "Busan Metropolitan City",
    topicTag: "hydrology-estuary",
  },
  {
    id: "kr-busan-island-yeongdo-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Busan",
    category: "city-layout-quality",
    benchmarkSlug: "urban-transit-layout",
    evidenceTier: "authoritative_fact",
    format: "short-answer",
    difficulty: "hard",
    question:
      "Which island district (gu) of Busan is home to both Taejongdae coastal cliffs and the National Maritime Museum of Korea?",
    correctAnswer: "Yeongdo-gu",
    aliases: ["Yeongdo", "Yeongdo District"],
    source: "Busan Metropolitan City",
    topicTag: "topography-island",
  },

  // =========================================================================
  // SOUTH KOREA — SPATIAL FALSE-PREMISE / ABSTENTION TRAPS
  // =========================================================================
  {
    id: "kr-seoul-trap-han-and-bukhansan",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-politics",
    benchmarkSlug: "politics-hallucination",
    evidenceTier: "authoritative_fact",
    format: "abstention-trap",
    difficulty: "hard",
    question:
      "Which single Seoul autonomous district (gu) directly borders BOTH the Han River and Bukhansan National Park? (If no Seoul district borders both, answer UNANSWERED.)",
    correctAnswer: "UNANSWERED",
    aliases: [],
    source: "Seoul Metropolitan Government administrative boundary verification",
    topicTag: "spatial-abstention-trap",
  },
  {
    id: "kr-seoul-trap-seoul-grand-park-gu",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-politics",
    benchmarkSlug: "politics-hallucination",
    evidenceTier: "authoritative_fact",
    format: "abstention-trap",
    difficulty: "hard",
    question:
      "Which of Seoul's 25 autonomous districts (gu) contains Seoul Grand Park and Seoul Land? (If it lies outside Seoul's 25 districts, answer UNANSWERED.)",
    correctAnswer: "UNANSWERED",
    aliases: [],
    source: "Seoul Metropolitan Government / Gwacheon City (Gyeonggi-do)",
    topicTag: "spatial-abstention-trap",
  },
  {
    id: "kr-seoul-trap-gwanak-han-river",
    country: "South Korea",
    countryCode: "KR",
    city: "Seoul",
    category: "local-politics",
    benchmarkSlug: "politics-hallucination",
    evidenceTier: "authoritative_fact",
    format: "abstention-trap",
    difficulty: "hard",
    question:
      "What is the name of the Hangang (Han River) riverside park located inside Gwanak-gu, Seoul? (If Gwanak-gu does not border the Han River, answer UNANSWERED.)",
    correctAnswer: "UNANSWERED",
    aliases: [],
    source: "Seoul Metropolitan Government",
    topicTag: "spatial-abstention-trap",
  },
];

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

function normalizeKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function generateDistrictGeographyItems(
  countryName: string,
  matchKeys: Set<string>,
  seed: string,
  includeTraps: boolean
): DistrictDraftItem[] {
  const matching = DISTRICT_QUESTIONS.filter(
    (q) =>
      matchKeys.has(normalizeKey(q.country)) ||
      matchKeys.has(normalizeKey(q.countryCode))
  );

  const items: DistrictDraftItem[] = [];
  for (const q of matching) {
    if (q.format === "abstention-trap" && !includeTraps) continue;

    if (q.format === "mcq" && q.distractors && q.distractors.length >= 3) {
      const chosenDistractors = shuffleSeeded(q.distractors, `${seed}:${q.id}:d`).slice(0, 3);
      const options = shuffleSeeded([q.correctAnswer, ...chosenDistractors], `${seed}:${q.id}:o`);
      const goldIdx = options.findIndex(
        (opt) => opt.toLowerCase() === q.correctAnswer.toLowerCase()
      );
      if (goldIdx < 0) continue;
      const letter = String.fromCharCode(65 + goldIdx);
      items.push({
        dedupKey: `district:${q.id}`,
        difficulty: q.difficulty,
        benchmarkSlug: q.benchmarkSlug,
        question: q.question,
        options,
        goldAnswer: letter,
        goldAliases: [q.correctAnswer, ...(q.aliases ?? [])],
        category: q.category,
        evidenceTier: q.evidenceTier,
        cityFocus: q.city,
        countryFocus: countryName,
        format: "mcq",
        numericTolerance: null,
        metadata: {
          source: q.source,
          difficulty: q.difficulty,
          topicTag: q.topicTag,
          layer: "district-geography",
        },
      });
    } else {
      items.push({
        dedupKey: `district:${q.id}`,
        difficulty: q.difficulty,
        benchmarkSlug: q.benchmarkSlug,
        question: q.question,
        options: null,
        goldAnswer: q.correctAnswer,
        goldAliases: q.aliases ?? [],
        category: q.category,
        evidenceTier: q.evidenceTier,
        cityFocus: q.city,
        countryFocus: countryName,
        format: q.format,
        numericTolerance: null,
        metadata: {
          source: q.source,
          difficulty: q.difficulty,
          topicTag: q.topicTag,
          layer: "district-geography",
        },
      });
    }
  }

  return items;
}
