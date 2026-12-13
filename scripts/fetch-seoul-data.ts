/**
 * Fetches live, authoritative open data for Seoul's 25 autonomous districts (gu)
 * and 30 key neighbourhoods (dongs) — including all 18 Kyung Hee / central-north
 * candidate areas + 12 major city-wide reference dongs.
 *
 * Live sources:
 * 1. Wikidata SPARQL — 25 Seoul gu (area km², population, WGS-84 coordinates)
 * 2. Open-Meteo Elevation API — SRTM/Copernicus DEM elevation & 1 km terrain relief
 * 3. OpenStreetMap Overpass API — measured counts of parks/forests, viewpoints/peaks,
 *    cafes/libraries/bookshops/markets, pedestrian/cycleways, and subway stations
 *
 * Output: benchmarks/seoul-livability-v1/source-data.json
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

interface DongSeed {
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
  /** Approximate monthly goshiwon/sharehouse range in KRW (thousands) from user guide / 2026 listings, null if unverified */
  rentRangeKrwK: [number, number] | null;
  supplyTier: "high" | "medium" | "low" | "very-low";
  studentHub: boolean;
  nightNoise: "quiet" | "moderate" | "lively" | "loud";
  nearbyNature: string[];
  nearbyViews: string[];
  communityHighlights: string[];
  notes: string;
}

export const SEOUL_DONGS: DongSeed[] = [
  // === 18 Areas from User's Kyung Hee / Seoul Neighbourhood Guide ===
  {
    id: "hoegi",
    name: "Hoegi-dong",
    koreanName: "회기동",
    gu: "Dongdaemun-gu",
    inUserGuide: true,
    guideRank: 1,
    lat: 37.5897,
    lon: 127.0576,
    nearestStation: "Hoegi Station",
    subwayLines: ["Line 1", "Gyeongui-Jungang"],
    rentRangeKrwK: [330, 550],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "moderate",
    nearbyNature: ["Hongneung Arboretum", "Cheonjangsan", "Jungnangcheon"],
    nearbyViews: ["Cheonjangsan ridge", "Kyung Hee Peace Hall hill"],
    communityHighlights: ["Kyung Hee Univ.", "Pajeon Alley", "Hoegi Station eateries"],
    notes: "5-10 min walk to Kyung Hee main gate; working university street.",
  },
  {
    id: "imun",
    name: "Imun-dong",
    koreanName: "이문동",
    gu: "Dongdaemun-gu",
    inUserGuide: true,
    guideRank: 2,
    lat: 37.5968,
    lon: 127.0631,
    nearestStation: "Hankuk Univ. of Foreign Studies Station",
    subwayLines: ["Line 1"],
    rentRangeKrwK: [310, 600],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "moderate",
    nearbyNature: ["Cheonjangsan", "Jungnangcheon"],
    nearbyViews: ["Cheonjangsan trail"],
    communityHighlights: ["HUFS Seoul Campus", "Imun-ro eateries", "student alleys"],
    notes: "1 stop north of Hoegi on Line 1; smaller-scale residential student area.",
  },
  {
    id: "hyehwa",
    name: "Hyehwa-dong / Daehangno",
    koreanName: "혜화동 / 대학로",
    gu: "Jongno-gu",
    inUserGuide: true,
    guideRank: 3,
    lat: 37.5821,
    lon: 127.0019,
    nearestStation: "Hyehwa Station",
    subwayLines: ["Line 4"],
    rentRangeKrwK: [300, 600],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "lively",
    nearbyNature: ["Naksan Park", "Marronnier Park", "Changgyeonggung"],
    nearbyViews: ["Naksan Park city wall sunset", "Ihwa Mural Village ridge"],
    communityHighlights: ["Daehangno theatres", "SKKU / SNU Yeongeon", "bookshops & cafes"],
    notes: "Theatre-and-student boulevard with immediate Naksan city wall trail access.",
  },
  {
    id: "jegi",
    name: "Jegi-dong",
    koreanName: "제기동",
    gu: "Dongdaemun-gu",
    inUserGuide: true,
    guideRank: 4,
    lat: 37.5782,
    lon: 127.0348,
    nearestStation: "Jegi-dong Station",
    subwayLines: ["Line 1"],
    rentRangeKrwK: [350, 550],
    supplyTier: "high",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Jeongneungcheon", "Cheonggyecheon"],
    nearbyViews: ["Cheongnyangni skyline"],
    communityHighlights: ["Gyeongdong Market", "Seoul Yangnyeongsi", "Cheongnyangni KTX hub"],
    notes: "2 stops from Hoegi on Line 1; working traditional market & Cheongnyangni hub.",
  },
  {
    id: "anam",
    name: "Anam-dong",
    koreanName: "안암동",
    gu: "Seongbuk-gu",
    inUserGuide: true,
    guideRank: 5,
    lat: 37.5863,
    lon: 127.0291,
    nearestStation: "Anam Station",
    subwayLines: ["Line 6"],
    rentRangeKrwK: [320, 680],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "lively",
    nearbyNature: ["Seongbukcheon", "Gaewunsan Park"],
    nearbyViews: ["Gaewunsan ridge"],
    communityHighlights: ["Korea University", "Anam 5-geori food strip", "student bakeries"],
    notes: "Dense Korea University student district; requires Line 6 -> Line 1 transfer to Hoegi.",
  },
  {
    id: "samseon",
    name: "Samseon-dong / Seongbuk-dong edge",
    koreanName: "삼선동 / 성북동",
    gu: "Seongbuk-gu",
    inUserGuide: true,
    guideRank: 6,
    lat: 37.5885,
    lon: 127.0063,
    nearestStation: "Hansung Univ. Station",
    subwayLines: ["Line 4"],
    rentRangeKrwK: [330, 550],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "quiet",
    nearbyNature: ["Bugaksan / Bukhansan foothills", "Seongbukcheon", "Naksan ridge", "Gilsangsa Valley"],
    nearbyViews: ["Hanyangdoseong Naksan-Hyehwamun wall", "Bukhansan backdrop along Seongbuk-ro"],
    communityHighlights: ["Samseon-gyo cafes", "Hansung Univ.", "Gilsangsa & Choi Sunu House"],
    notes: "Student-friendly station base with direct uphill walks into Seongbuk-dong nature & city wall.",
  },
  {
    id: "jongno-euljiro",
    name: "Jongno / Euljiro",
    koreanName: "종로 / 을지로",
    gu: "Jung-gu",
    inUserGuide: true,
    guideRank: 7,
    lat: 37.5663,
    lon: 126.9910,
    nearestStation: "Euljiro 3-ga / Jongno 3-ga",
    subwayLines: ["Line 1", "Line 2", "Line 3", "Line 5"],
    rentRangeKrwK: [250, 500],
    supplyTier: "low",
    studentHub: false,
    nightNoise: "loud",
    nearbyNature: ["Cheonggyecheon", "Jongmyo Shrine forest"],
    nearbyViews: ["Sewoon Sangga rooftop", "Namsan vistas"],
    communityHighlights: ["Euljiro printing & craft alleys", "Nogari alley", "Cheonggyecheon"],
    notes: "Direct Line 1 to Hoegi; huge historic/industrial character but scarce student housing.",
  },
  {
    id: "hwayang-kondae",
    name: "Hwayang-dong / Kondae",
    koreanName: "화양동 / 건대",
    gu: "Gwangjin-gu",
    inUserGuide: true,
    guideRank: 8,
    lat: 37.5404,
    lon: 127.0692,
    nearestStation: "Konkuk Univ. Station",
    subwayLines: ["Line 2", "Line 7"],
    rentRangeKrwK: [370, 550],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "loud",
    nearbyNature: ["Ilgamho Lake", "Children's Grand Park", "Ttukseom Hangang Park"],
    nearbyViews: ["Han River sunset at Ttukseom"],
    communityHighlights: ["Konkuk Univ. food & bar alleys", "Common Ground", "late-night student scene"],
    notes: "High-energy student nightlife hub; flat and walkable near Ttukseom Hangang Park.",
  },
  {
    id: "jangchung-pildong",
    name: "Jangchung-dong / Pildong",
    koreanName: "장충동 / 필동",
    gu: "Jung-gu",
    inUserGuide: true,
    guideRank: 9,
    lat: 37.5592,
    lon: 127.0053,
    nearestStation: "Dongguk Univ. Station",
    subwayLines: ["Line 3"],
    rentRangeKrwK: [370, 520],
    supplyTier: "medium",
    studentHub: true,
    nightNoise: "quiet",
    nearbyNature: ["Namsan Park", "Jangchungdan Park"],
    nearbyViews: ["Namsan Seoul City Wall", "N Seoul Tower trail"],
    communityHighlights: ["Dongguk Univ.", "Kyungdong Church", "Jangchung jokbal street"],
    notes: "Eastern foot of Namsan; quiet residential & architecture streets with Dongguk student supply.",
  },
  {
    id: "yeonnam-mangwon",
    name: "Yeonnam-dong / Mangwon",
    koreanName: "연남동 / 망원동",
    gu: "Mapo-gu",
    inUserGuide: true,
    guideRank: 10,
    lat: 37.5618,
    lon: 126.9242,
    nearestStation: "Hongik Univ. / Mangwon Station",
    subwayLines: ["Line 2", "Line 6", "Gyeongui-Jungang", "AREX"],
    rentRangeKrwK: [340, 520],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "moderate",
    nearbyNature: ["Gyeongui Line Forest Park", "Mangwon Hangang Park"],
    nearbyViews: ["Han River sunset from Mangwon Park"],
    communityHighlights: ["Yeonnam indie cafes", "Mangwon Market", "Hongdae creative community"],
    notes: "Flat, walkable linear park + riverside + indie cafe culture; longer commute to Hoegi.",
  },
  {
    id: "changsin",
    name: "Changsin-dong",
    koreanName: "창신동",
    gu: "Jongno-gu",
    inUserGuide: true,
    guideRank: 11,
    lat: 37.5738,
    lon: 127.0152,
    nearestStation: "Dongdaemun / Changsin Station",
    subwayLines: ["Line 1", "Line 4", "Line 6"],
    rentRangeKrwK: [350, 550],
    supplyTier: "low",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Naksan Park", "Sungin Neighborhood Park"],
    nearbyViews: ["Changsin Cliff / Quarry Observatory", "Naksan sunset"],
    communityHighlights: ["Sewing Street Museum", "Dongdaemun markets", "hillside cafes"],
    notes: "Working garment-district hillside below Naksan; dramatic views but steep slopes & quiet nights.",
  },
  {
    id: "seongsu",
    name: "Seongsu-dong",
    koreanName: "성수동",
    gu: "Seongdong-gu",
    inUserGuide: true,
    guideRank: 12,
    lat: 37.5446,
    lon: 127.0559,
    nearestStation: "Seongsu / Ttukseom Station",
    subwayLines: ["Line 2", "Suin-Bundang"],
    rentRangeKrwK: [370, 580],
    supplyTier: "medium",
    studentHub: false,
    nightNoise: "moderate",
    nearbyNature: ["Seoul Forest", "Ttukseom Hangang Park", "Jungnangcheon"],
    nearbyViews: ["Seoul Forest wetland & Han River bridges", "Eungbongsan across river"],
    communityHighlights: ["Warehouse cafes & design studios", "Seoul Forest", "Seongsu bakeries"],
    notes: "Flat, ultra-walkable creative hub beside Seoul Forest; pricier and fewer budget student rooms.",
  },
  {
    id: "huam-hbc",
    name: "Huam-dong / Haebangchon",
    koreanName: "후암동 / 해방촌",
    gu: "Yongsan-gu",
    inUserGuide: true,
    guideRank: 13,
    lat: 37.5453,
    lon: 126.9838,
    nearestStation: "Sookmyung Women's Univ. / Noksapyeong",
    subwayLines: ["Line 4", "Line 6"],
    rentRangeKrwK: [380, 500],
    supplyTier: "low",
    studentHub: false,
    nightNoise: "moderate",
    nearbyNature: ["Namsan Park", "Namsan Sowol-gil", "Yongsan Park"],
    nearbyViews: ["Namsan & Yongsan panoramic rooftops", "Sinheung Market rooftop views"],
    communityHighlights: ["International expat community", "Sinheung Market cafes", "bookshops"],
    notes: "Iconic Namsan southern slope views & international community, but steep climbs to transit.",
  },
  {
    id: "yeonhui",
    name: "Yeonhui-dong",
    koreanName: "연희동",
    gu: "Seodaemun-gu",
    inUserGuide: true,
    guideRank: 14,
    lat: 37.5678,
    lon: 126.9306,
    nearestStation: "Hongik Univ. / Gajwa Station (bus)",
    subwayLines: ["Gyeongui-Jungang"],
    rentRangeKrwK: [400, 600],
    supplyTier: "low",
    studentHub: true,
    nightNoise: "quiet",
    nearbyNature: ["Ansan Jarak-gil", "Hongjecheon", "Gungdong Park"],
    nearbyViews: ["Ansan Beacon Mound panoramic view"],
    communityHighlights: ["Yeonhui-mat-ro cafes & bakeries", "Yonsei Univ. edge", "low-rise village feel"],
    notes: "Calm, leafy low-rise neighbourhood beside Ansan's wooden trail; bus needed for subway.",
  },
  {
    id: "seochon",
    name: "Seochon",
    koreanName: "서촌",
    gu: "Jongno-gu",
    inUserGuide: true,
    guideRank: 15,
    lat: 37.5796,
    lon: 126.9708,
    nearestStation: "Gyeongbokgung Station",
    subwayLines: ["Line 3"],
    rentRangeKrwK: [390, 540],
    supplyTier: "low",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Inwangsan", "Suseongdong Valley", "Gyeongbokgung grounds"],
    nearbyViews: ["Inwangsan granite ridge", "Suseongdong valley trail"],
    communityHighlights: ["Tongin Market", "indie bookshops", "hanok galleries & cafes"],
    notes: "Historic hanok alleys right under Inwangsan's granite cliffs; quiet nights, scarce rooms.",
  },
  {
    id: "wonseo-bukchon",
    name: "Wonseo-dong / Bukchon edge",
    koreanName: "원서동 / 북촌",
    gu: "Jongno-gu",
    inUserGuide: true,
    guideRank: 16,
    lat: 37.5818,
    lon: 126.9889,
    nearestStation: "Anguk Station",
    subwayLines: ["Line 3"],
    rentRangeKrwK: [400, 600],
    supplyTier: "very-low",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Changdeokgung Secret Garden edge", "Bugaksan foothills"],
    nearbyViews: ["Palace wall & Bukchon hanok roofs"],
    communityHighlights: ["Changdeokgung-gil craft studios", "Arario Museum in Space", "Anguk cafes"],
    notes: "Serene palace-wall heritage lane with almost no budget rental supply.",
  },
  {
    id: "hannam",
    name: "Hannam-dong",
    koreanName: "한남동",
    gu: "Yongsan-gu",
    inUserGuide: true,
    guideRank: 17,
    lat: 37.5348,
    lon: 127.0024,
    nearestStation: "Hangangjin / Hannam Station",
    subwayLines: ["Line 6", "Gyeongui-Jungang"],
    rentRangeKrwK: [320, 580],
    supplyTier: "very-low",
    studentHub: false,
    nightNoise: "moderate",
    nearbyNature: ["Namsan Park", "Maebongsan", "Han River"],
    nearbyViews: ["Han River & Namsan hillside vistas"],
    communityHighlights: ["Leeum Museum", "design flagships", "international dining"],
    notes: "Affluent design & museum hillside; steep walk to Hannam Station and very scarce budget rooms.",
  },
  {
    id: "buam",
    name: "Buam-dong",
    koreanName: "부암동",
    gu: "Jongno-gu",
    inUserGuide: true,
    guideRank: 18,
    lat: 37.5944,
    lon: 126.9652,
    nearestStation: "Gyeongbokgung Station (bus only)",
    subwayLines: [],
    rentRangeKrwK: [450, 700],
    supplyTier: "very-low",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Bugaksan", "Inwangsan", "Baeksasil Valley"],
    nearbyViews: ["Bugak Skyway", "Changuimun city wall", "Inwangsan cliffs"],
    communityHighlights: ["Whanki Museum", "hillside cafes", "art galleries"],
    notes: "Mountain village inside Seoul with extraordinary nature & views, but no subway and isolated.",
  },

  // === 12 Additional City-Wide Seoul Reference Dongs (covering all major quadrants & gu) ===
  {
    id: "sinchon",
    name: "Sinchon-dong",
    koreanName: "신촌동",
    gu: "Seodaemun-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.5598,
    lon: 126.9423,
    nearestStation: "Sinchon Station",
    subwayLines: ["Line 2", "Gyeongui-Jungang"],
    rentRangeKrwK: [380, 620],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "loud",
    nearbyNature: ["Ansan Park", "Gyeongui Line Forest Park"],
    nearbyViews: ["Ansan Jarak-gil"],
    communityHighlights: ["Yonsei / Ewha / Sogang campuses", "student cafes", "bookshops"],
    notes: "Classic 3-university student hub in western Seoul.",
  },
  {
    id: "jamsil",
    name: "Jamsil-dong",
    koreanName: "잠실동",
    gu: "Songpa-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.5133,
    lon: 127.1001,
    nearestStation: "Jamsil Station",
    subwayLines: ["Line 2", "Line 8"],
    rentRangeKrwK: [450, 750],
    supplyTier: "medium",
    studentHub: false,
    nightNoise: "moderate",
    nearbyNature: ["Seokchon Lake", "Olympic Park", "Jamsil Hangang Park"],
    nearbyViews: ["Seokchon Lake cherry blossoms", "Lotte World Tower skyline"],
    communityHighlights: ["Songnidan-gil cafes", "lakeside running paths", "major malls"],
    notes: "Flat, super-safe, lakeside residential & commercial hub in Songpa-gu.",
  },
  {
    id: "yeouido",
    name: "Yeouido-dong",
    koreanName: "여의도동",
    gu: "Yeongdeungpo-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.5219,
    lon: 126.9245,
    nearestStation: "Yeouido Station",
    subwayLines: ["Line 5", "Line 9"],
    rentRangeKrwK: [500, 850],
    supplyTier: "low",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Yeouido Park", "Yeouido Hangang Park", "Saetgang Ecological Park"],
    nearbyViews: ["Han River island panorama", "63 Building & riverside sunsets"],
    communityHighlights: ["Financial district", "The Hyundai Seoul", "riverside picnic culture"],
    notes: "Han River island financial/civic hub; dead flat with huge riverfront parks.",
  },
  {
    id: "gangnam-yeoksam",
    name: "Yeoksam-dong (Gangnam)",
    koreanName: "역삼동",
    gu: "Gangnam-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.5007,
    lon: 127.0365,
    nearestStation: "Gangnam / Yeoksam Station",
    subwayLines: ["Line 2", "Shinbundang"],
    rentRangeKrwK: [500, 900],
    supplyTier: "high",
    studentHub: false,
    nightNoise: "loud",
    nearbyNature: ["Seonjeongneung Royal Tombs"],
    nearbyViews: ["Teheran-ro skyline"],
    communityHighlights: ["Tech & startup offices", "hagwon & coworking", "dense dining"],
    notes: "Commercial core of Gangnam-gu; dense transit & amenities, low nature.",
  },
  {
    id: "sinsa-apgujeong",
    name: "Sinsa-dong / Garosugil",
    koreanName: "신사동",
    gu: "Gangnam-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.5208,
    lon: 127.0227,
    nearestStation: "Sinsa Station",
    subwayLines: ["Line 3", "Shinbundang"],
    rentRangeKrwK: [500, 900],
    supplyTier: "medium",
    studentHub: false,
    nightNoise: "lively",
    nearbyNature: ["Jamwon Hangang Park", "Dosan Park"],
    nearbyViews: ["Han River at Jamwon"],
    communityHighlights: ["Garosugil & Serosugil cafes", "design boutiques", "galleries"],
    notes: "Upscale walkable boutique & cafe grid near Jamwon Hangang Park.",
  },
  {
    id: "itaewon",
    name: "Itaewon-dong",
    koreanName: "이태원동",
    gu: "Yongsan-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.5345,
    lon: 126.9946,
    nearestStation: "Itaewon Station",
    subwayLines: ["Line 6"],
    rentRangeKrwK: [420, 750],
    supplyTier: "medium",
    studentHub: false,
    nightNoise: "loud",
    nearbyNature: ["Namsan Park", "Yongsan Park"],
    nearbyViews: ["Namsan hillside"],
    communityHighlights: ["Global dining", "expat & international community", "nightlife"],
    notes: "Seoul's primary international district on Namsan's southern slope.",
  },
  {
    id: "sillim-nakseongdae",
    name: "Nakseongdae / Sillim",
    koreanName: "낙성대동 / 신림동",
    gu: "Gwanak-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.4769,
    lon: 126.9636,
    nearestStation: "Nakseongdae / Seoul Nat'l Univ. Station",
    subwayLines: ["Line 2"],
    rentRangeKrwK: [320, 550],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "moderate",
    nearbyNature: ["Gwanaksan", "Nakseongdae Park", "Dorimcheon"],
    nearbyViews: ["Gwanaksan mountain trails"],
    communityHighlights: ["SNU Gwanak Campus", "Sharosugil restaurants", "dense solo-student housing"],
    notes: "Direct Gwanaksan trailhead + Sharosugil student food strip on Line 2.",
  },
  {
    id: "jingwan-eunpyeong",
    name: "Jingwan-dong (Eunpyeong Hanok)",
    koreanName: "진관동",
    gu: "Eunpyeong-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.6412,
    lon: 126.9383,
    nearestStation: "Gupabal Station (bus)",
    subwayLines: ["Line 3"],
    rentRangeKrwK: [400, 650],
    supplyTier: "low",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Bukhansan National Park", "Jingwansa Valley", "Eunpyeong Dulle-gil"],
    nearbyViews: ["Bukhansan granite peaks above Hanok roofs"],
    communityHighlights: ["Eunpyeong Hanok Village", "Jingwansa Temple", "mountain cafes"],
    notes: "Dramatic Bukhansan mountain backdrop; peaceful outer-northwest valley.",
  },
  {
    id: "gongneung-nowon",
    name: "Gongneung-dong",
    koreanName: "공릉동",
    gu: "Nowon-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.6258,
    lon: 127.0729,
    nearestStation: "Gongneung / Taereung Station",
    subwayLines: ["Line 6", "Line 7"],
    rentRangeKrwK: [300, 520],
    supplyTier: "high",
    studentHub: true,
    nightNoise: "quiet",
    nearbyNature: ["Gyeongchun Line Forest Park", "Bulamsan", "Taereung Royal Tomb forest", "Jungnangcheon"],
    nearbyViews: ["Bulamsan trail", "Gyeongchun forest walk"],
    communityHighlights: ["Gongnidan-gil indie cafes", "SeoulTech Univ.", "quiet student community"],
    notes: "Underrated northeast cafe-trail neighbourhood along Gyeongchun Line Forest Park.",
  },
  {
    id: "bangbae-seocho",
    name: "Bangbae-dong / Seorae Village",
    koreanName: "방배동 / 서래마을",
    gu: "Seocho-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.4945,
    lon: 126.9968,
    nearestStation: "Naebang / Express Bus Terminal",
    subwayLines: ["Line 7", "Line 3", "Line 9"],
    rentRangeKrwK: [450, 750],
    supplyTier: "medium",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Seoripul Park", "Montmartre Park", "Umyeonsan", "Banpo Hangang Park"],
    nearbyViews: ["Seoripul ridge", "Banpo Bridge"],
    communityHighlights: ["Seorae Village French-Korean bakeries", "quiet leafy residential streets"],
    notes: "Leafy, safe, park-rich residential neighbourhood in Seocho-gu.",
  },
  {
    id: "mokdong",
    name: "Mok-dong",
    koreanName: "목동",
    gu: "Yangcheon-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.5261,
    lon: 126.8752,
    nearestStation: "Omokgyo / Mok-dong Station",
    subwayLines: ["Line 5"],
    rentRangeKrwK: [380, 600],
    supplyTier: "medium",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Anyangcheon", "Paris Park", "Yongwangsan"],
    nearbyViews: ["Yongwangsan pavilion view of Han River"],
    communityHighlights: ["Planned family apartments", "libraries", "Anyangcheon cherry-blossom bikeway"],
    notes: "Master-planned, very safe residential district along Anyangcheon.",
  },
  {
    id: "dobong-changdong",
    name: "Chang-dong / Dobong",
    koreanName: "창동 / 도봉동",
    gu: "Dobong-gu",
    inUserGuide: false,
    guideRank: null,
    lat: 37.6532,
    lon: 127.0477,
    nearestStation: "Chang-dong Station",
    subwayLines: ["Line 1", "Line 4"],
    rentRangeKrwK: [280, 480],
    supplyTier: "medium",
    studentHub: false,
    nightNoise: "quiet",
    nearbyNature: ["Dobongsan (Bukhansan NP)", "Jungnangcheon", "Choansan"],
    nearbyViews: ["Dobongsan granite spires"],
    communityHighlights: ["Chang-dong cultural hub", "direct Line 1 to Hoegi", "lowest crime volume gu"],
    notes: "Direct Line 1 access to Hoegi, Dobongsan hiking, and Seoul's lowest 5-major-crime volume gu.",
  },
];

async function fetchWikidata25Gu() {
  const query = `
    SELECT ?gu ?guLabel (SAMPLE(?area) AS ?areaKm2) (MAX(?pop) AS ?population) (SAMPLE(?coord) AS ?coord) WHERE {
      wd:Q8684 wdt:P150 ?gu.
      OPTIONAL { ?gu wdt:P2046 ?area. }
      OPTIONAL { ?gu wdt:P1082 ?pop. }
      OPTIONAL { ?gu wdt:P625 ?coord. }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }
    GROUP BY ?gu ?guLabel
    ORDER BY ?guLabel
  `;
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/sparql-results+json",
      "User-Agent": "AtlasEval/1.0 (Seoul Livability Benchmark)",
    },
  });
  if (!res.ok) throw new Error(`Wikidata failed: ${res.status}`);
  const data = (await res.json()) as {
    results: { bindings: Array<Record<string, { value: string }>> };
  };

  return data.results.bindings
    .map((b) => {
      const rawLabel = b.guLabel?.value ?? "";
      // Normalize "Gangnam District" -> "Gangnam-gu"
      const guName = rawLabel.endsWith(" District")
        ? rawLabel.replace(/ District$/, "-gu")
        : rawLabel;
      const coordMatch = b.coord?.value.match(/Point\(([-\d.]+)\s+([-\d.]+)\)/);
      const lon = coordMatch ? Number(coordMatch[1]) : null;
      const lat = coordMatch ? Number(coordMatch[2]) : null;
      const areaKm2 = b.areaKm2 ? Number(b.areaKm2.value) : null;
      const population = b.population ? Number(b.population.value) : null;
      return {
        qid: b.gu.value.split("/").pop() ?? "",
        label: rawLabel,
        gu: guName,
        areaKm2: areaKm2 ? Number(areaKm2.toFixed(2)) : null,
        population: population ? Math.round(population) : null,
        densityPerKm2:
          areaKm2 && population ? Math.round(population / areaKm2) : null,
        lat,
        lon,
      };
    })
    .filter((x) => x.gu.endsWith("-gu"));
}

async function fetchElevationsForDongs(dongs: DongSeed[]) {
  // For each dong, sample 9 points: center + 8 compass points at ~900m radius (~0.008 deg lat, ~0.010 deg lon)
  // This gives both exact center elevation AND real local terrain relief (max - min elevation within ~1 km).
  const offsets = [
    [0, 0],
    [0.008, 0],
    [-0.008, 0],
    [0, 0.01],
    [0, -0.01],
    [0.0056, 0.007],
    [0.0056, -0.007],
    [-0.0056, 0.007],
    [-0.0056, -0.007],
  ];

  const allLats: number[] = [];
  const allLons: number[] = [];
  for (const d of dongs) {
    for (const [dLat, dLon] of offsets) {
      allLats.push(Number((d.lat + dLat).toFixed(5)));
      allLons.push(Number((d.lon + dLon).toFixed(5)));
    }
  }

  // Open-Meteo supports ~100 coords per request; batch in chunks of 90 (10 dongs)
  const elevations: number[] = [];
  const batchSize = 90;
  for (let i = 0; i < allLats.length; i += batchSize) {
    const lats = allLats.slice(i, i + batchSize).join(",");
    const lons = allLons.slice(i, i + batchSize).join(",");
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Open-Meteo elevation failed: ${res.status}`);
    const json = (await res.json()) as { elevation: number[] };
    elevations.push(...json.elevation);
  }

  const out: Record<
    string,
    { centerM: number; minM: number; maxM: number; relief1kmM: number }
  > = {};
  dongs.forEach((d, idx) => {
    const slice = elevations.slice(idx * 9, idx * 9 + 9);
    const centerM = Math.round(slice[0]);
    const minM = Math.round(Math.min(...slice));
    const maxM = Math.round(Math.max(...slice));
    out[d.id] = {
      centerM,
      minM,
      maxM,
      relief1kmM: maxM - minM,
    };
  });
  return out;
}

interface OsmMetrics {
  parksAndForests1km: number;
  viewpointsAndPeaks1500m: number;
  cafes800m: number;
  bookshopsLibrariesMarkets1km: number;
  pedestrianAndCycleways1km: number;
  subwayStations1km: number;
}

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function queryOverpassPoints(filterClause: string): Promise<Array<{ lat: number; lon: number }>> {
  const bbox = "37.42,126.76,37.70,127.19";
  const query = `[out:json][timeout:45];(${filterClause.replaceAll("BBOX", bbox)});out center qt;`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("https://maps.mail.ru/osm/tools/overpass/api/interpreter", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ data: query }).toString(),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        elements: Array<{ lat?: number; lon?: number; center?: { lat: number; lon: number } }>;
      };
      return json.elements
        .map((e) => ({
          lat: e.lat ?? e.center?.lat,
          lon: e.lon ?? e.center?.lon,
        }))
        .filter((p): p is { lat: number; lon: number } => p.lat !== undefined && p.lon !== undefined);
    }
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
  throw new Error(`Overpass batch query failed for: ${filterClause}`);
}

async function fetchOsmMetricsAllDongs(dongs: DongSeed[]): Promise<Record<string, OsmMetrics>> {
  console.log("   Querying Seoul-wide OSM layers (6 fast bbox queries)...");
  const [parks, views, cafes, thirdPlaces, pedBike, subways] = await Promise.all([
    queryOverpassPoints(`nwr["leisure"~"park|garden|nature_reserve"](BBOX);nwr["landuse"="forest"](BBOX);`),
    queryOverpassPoints(`nwr["tourism"="viewpoint"](BBOX);node["natural"="peak"](BBOX);`),
    queryOverpassPoints(`node["amenity"="cafe"](BBOX);`),
    queryOverpassPoints(`nwr["shop"="books"](BBOX);nwr["amenity"~"library|marketplace|community_centre"](BBOX);`),
    queryOverpassPoints(`way["highway"~"pedestrian|cycleway"](BBOX);`),
    queryOverpassPoints(`node["railway"="station"]["station"="subway"](BBOX);`),
  ]);

  console.log(
    `   Loaded Seoul OSM layers: parks=${parks.length}, views/peaks=${views.length}, cafes=${cafes.length}, thirdPlaces=${thirdPlaces.length}, ped/bike=${pedBike.length}, subways=${subways.length}`
  );

  const countWithin = (pts: Array<{ lat: number; lon: number }>, lat: number, lon: number, radiusM: number) => {
    let c = 0;
    for (const p of pts) {
      if (Math.abs(p.lat - lat) > 0.02 || Math.abs(p.lon - lon) > 0.025) continue;
      if (haversineM(lat, lon, p.lat, p.lon) <= radiusM) c++;
    }
    return c;
  };

  const out: Record<string, OsmMetrics> = {};
  for (const d of dongs) {
    out[d.id] = {
      parksAndForests1km: countWithin(parks, d.lat, d.lon, 1000),
      viewpointsAndPeaks1500m: countWithin(views, d.lat, d.lon, 1500),
      cafes800m: countWithin(cafes, d.lat, d.lon, 800),
      bookshopsLibrariesMarkets1km: countWithin(thirdPlaces, d.lat, d.lon, 1000),
      pedestrianAndCycleways1km: countWithin(pedBike, d.lat, d.lon, 1000),
      subwayStations1km: countWithin(subways, d.lat, d.lon, 1000),
    };
  }
  return out;
}

async function main() {
  console.log("1. Fetching Seoul 25 autonomous districts from Wikidata SPARQL...");
  const districts = await fetchWikidata25Gu();
  console.log(`   Fetched ${districts.length} districts.`);

  console.log("2. Fetching SRTM/Copernicus DEM elevations & 1 km terrain relief from Open-Meteo...");
  const elevations = await fetchElevationsForDongs(SEOUL_DONGS);
  console.log(`   Fetched elevation profiles for ${Object.keys(elevations).length} dongs.`);

  console.log("3. Fetching OpenStreetMap Overpass urban & nature metrics for 30 Seoul dongs...");
  const osmByDong = await fetchOsmMetricsAllDongs(SEOUL_DONGS);

  const outDir = path.resolve("benchmarks/seoul-livability-v1");
  mkdirSync(outDir, { recursive: true });
  const payload = {
    fetchedAt: new Date().toISOString(),
    sources: {
      wikidata: "https://query.wikidata.org/sparql (wd:Q8684 wdt:P150)",
      openMeteoElevation: "https://api.open-meteo.com/v1/elevation (SRTM/Copernicus 9-point 1 km grid)",
      overpassOsm: "https://maps.mail.ru/osm/tools/overpass/api/interpreter (OpenStreetMap ODbL)",
    },
    districts,
    dongs: SEOUL_DONGS.map((d) => ({
      ...d,
      elevation: elevations[d.id],
      osm: osmByDong[d.id],
    })),
  };

  const outPath = path.join(outDir, "source-data.json");
  writeFileSync(outPath, JSON.stringify(payload, null, 2));
  console.log(`\nSaved live Seoul source data to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
