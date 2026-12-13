/**
 * Generates a self-contained, theme-aware HTML visual dashboard from:
 *  - benchmarks/seoul-livability-v1.json
 *  - benchmarks/seoul-livability-v1/neighbourhood-ranking.json
 *
 * Output: benchmarks/seoul-livability-v1/dashboard.html
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

interface RankedDong {
  id: string;
  name: string;
  gu: string;
  inUserGuide: boolean;
  guideRank: number | null;
  elevationM: number;
  relief1kmM: number;
  osm: {
    parksAndForests1km: number;
    viewpointsAndPeaks1500m: number;
    cafes800m: number;
    pedestrianAndCycleways1km: number;
    subwayStations1km: number;
  };
  commuteToHoegi: { minMinutes: number; maxMinutes: number; transfers: number };
  supplyTier: string;
  scores: {
    nature: number;
    views: number;
    community: number;
    walkability: number;
    safety: number;
    commuteToHoegi: number;
    lifestyleFit: number;
    exchangeBalancedFit: number;
  };
}

const bench = JSON.parse(
  readFileSync(path.resolve("benchmarks/seoul-livability-v1.json"), "utf8")
) as {
  results: Array<{
    rank: number;
    model: string;
    accuracyPct: number;
    hallucinationRatePct: number;
    bySlice: Record<string, { correct: number; total: number }>;
  }>;
};

const ranking = JSON.parse(
  readFileSync(
    path.resolve("benchmarks/seoul-livability-v1/neighbourhood-ranking.json"),
    "utf8"
  )
) as {
  rankedAll30ByLifestyle: RankedDong[];
  rankedGuide18ByExchangeBalanced: RankedDong[];
};

// Build SVG scatter plot for the 18 guide areas (x = avg commute min, y = lifestyleFit)
const guide18 = ranking.rankedGuide18ByExchangeBalanced;
const W = 680;
const H = 310;
const padL = 52;
const padR = 24;
const padT = 22;
const padB = 42;
const plotW = W - padL - padR;
const plotH = H - padT - padB;

const xMin = 0;
const xMax = 65;
const yMin = 2.9;
const yMax = 4.4;

const xScale = (min: number) => padL + ((min - xMin) / (xMax - xMin)) * plotW;
const yScale = (score: number) => padT + ((yMax - score) / (yMax - yMin)) * plotH;

const supplyColor = (tier: string) => {
  if (tier === "high") return "var(--chart-1)";
  if (tier === "medium") return "var(--chart-2)";
  return "var(--chart-4)";
};

const labelOffsets: Record<string, [number, number]> = {
  hoegi: [8, -6],
  imun: [8, 4],
  jegi: [8, 12],
  changsin: [8, -6],
  hyehwa: [-4, -10],
  samseon: [8, -6],
  "jongno-euljiro": [8, -6],
  seochon: [8, -6],
  "jangchung-pildong": [8, 4],
  "wonseo-bukchon": [8, 12],
  anam: [8, 4],
  seongsu: [8, 4],
  "hwayang-kondae": [8, 4],
  "huam-hbc": [8, -6],
  hannam: [8, 12],
  "yeonnam-mangwon": [-64, -10],
  yeonhui: [-56, -8],
  buam: [-58, -8],
};

const shortName = (n: string) =>
  n
    .replace(" / Daehangno", "")
    .replace(" / Seongbuk-dong edge", " / Seongbuk")
    .replace(" / Bukchon edge", " / Bukchon")
    .replace(" / Haebangchon", " / HBC")
    .replace(" / Mangwon", "")
    .replace(" / Kondae", "")
    .replace(" / Pildong", "")
    .replace("-dong", "");

const dotsSvg = guide18
  .map((d) => {
    const avgMin = (d.commuteToHoegi.minMinutes + d.commuteToHoegi.maxMinutes) / 2;
    const cx = xScale(avgMin).toFixed(1);
    const cy = yScale(d.scores.lifestyleFit).toFixed(1);
    const [dx, dy] = labelOffsets[d.id] ?? [8, 4];
    const color = supplyColor(d.supplyTier);
    return `
      <circle cx="${cx}" cy="${cy}" r="6" fill="${color}" fill-opacity="0.88" stroke="var(--background)" stroke-width="1.5" />
      <text x="${(Number(cx) + dx).toFixed(1)}" y="${(Number(cy) + dy).toFixed(1)}" font-size="10.5" fill="var(--foreground)" font-weight="${d.scores.exchangeBalancedFit >= 3.74 ? "600" : "400"}">${shortName(d.name)}</text>
    `;
  })
  .join("\n");

const xTicks = [10, 20, 30, 40, 50, 60]
  .map((v) => {
    const x = xScale(v).toFixed(1);
    return `
      <line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="var(--border)" stroke-dasharray="3 3" />
      <text x="${x}" y="${H - padB + 16}" text-anchor="middle" font-size="10" fill="var(--muted-foreground)">${v}m</text>
    `;
  })
  .join("");

const yTicks = [3.0, 3.3, 3.6, 3.9, 4.2]
  .map((v) => {
    const y = yScale(v).toFixed(1);
    return `
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3" />
      <text x="${padL - 8}" y="${(Number(y) + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted-foreground)">${v.toFixed(1)}</text>
    `;
  })
  .join("");

const top10Rows = ranking.rankedGuide18ByExchangeBalanced
  .slice(0, 10)
  .map(
    (d, i) => `
    <tr>
      <td class="num">${i + 1}</td>
      <td><strong>${d.name}</strong><div class="sub">${d.gu} · guide #${d.guideRank}</div></td>
      <td class="num"><strong>${d.scores.exchangeBalancedFit.toFixed(2)}</strong></td>
      <td class="num">${d.scores.lifestyleFit.toFixed(2)}</td>
      <td class="num">${d.scores.nature.toFixed(1)}</td>
      <td class="num">${d.scores.views.toFixed(1)}</td>
      <td class="num">${d.scores.community.toFixed(1)}</td>
      <td class="num">${d.scores.safety.toFixed(1)}</td>
      <td class="num">${d.commuteToHoegi.minMinutes}–${d.commuteToHoegi.maxMinutes}m</td>
      <td class="num">${d.relief1kmM}m</td>
      <td class="num">${d.osm.parksAndForests1km} / ${d.osm.viewpointsAndPeaks1500m} / ${d.osm.cafes800m}</td>
    </tr>`
  )
  .join("");

const modelBars = bench.results
  .map(
    (r, idx) => `
    <div class="bar-row">
      <div class="bar-label">
        <span><strong>#${r.rank} ${r.model}</strong></span>
        <span class="mono">${r.accuracyPct.toFixed(1)}% · Hallucination ${r.hallucinationRatePct.toFixed(1)}% · Traps ${r.bySlice["abstention-trap"].correct}/10</span>
      </div>
      <div class="bar-track">
        <div class="bar-fill" style="width:${r.accuracyPct}%; background:var(--chart-${idx + 1});"></div>
      </div>
    </div>`
  )
  .join("");

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: var(--font-sans, system-ui, sans-serif); color: var(--foreground); font-size: 13px; line-height: 1.45; }
  .section { margin-bottom: 18px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius, 10px); padding: 16px; }
  h2 { margin: 0 0 4px 0; font-size: 15px; font-weight: 650; }
  .desc { margin: 0 0 12px 0; font-size: 12px; color: var(--muted-foreground); }
  .legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 11px; color: var(--muted-foreground); margin-bottom: 8px; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 999px; margin-right: 5px; vertical-align: middle; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { padding: 7px 8px; border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; }
  th { font-size: 11px; color: var(--muted-foreground); font-weight: 600; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .sub { font-size: 10.5px; color: var(--muted-foreground); }
  .bar-row { margin-bottom: 10px; }
  .bar-row:last-child { margin-bottom: 0; }
  .bar-label { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; margin-bottom: 4px; flex-wrap: wrap; }
  .mono { font-family: var(--font-mono, ui-monospace, monospace); font-size: 11px; color: var(--muted-foreground); }
  .bar-track { height: 10px; background: var(--secondary); border-radius: 999px; overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 999px; }
  svg { width: 100%; height: auto; display: block; }
</style>
</head>
<body>
  <div class="section card">
    <h2>Seoul Livability & Spatial Benchmark v1 (100 Questions · Matched High Effort)</h2>
    <p class="desc">Closed-book evaluation across all 25 gu & 30 dongs (live Wikidata, Open-Meteo DEM, OSM Overpass, Seoul Metro, KNPA safety & 10 false-premise traps).</p>
    ${modelBars}
  </div>

  <div class="section card">
    <h2>Your 18 Kyung Hee Candidate Areas: Lifestyle Fit vs. Commute Time</h2>
    <p class="desc">Lifestyle Fit weights your priorities: Nature 25% · Views 20% · Community 25% · Walkability 15% · Safety 15% (measured from OSM + Open-Meteo DEM + KNPA).</p>
    <div class="legend">
      <span><i class="dot" style="background:var(--chart-1)"></i>High student room supply</span>
      <span><i class="dot" style="background:var(--chart-2)"></i>Medium supply</span>
      <span><i class="dot" style="background:var(--chart-4)"></i>Low / scarce budget supply</span>
    </div>
    <svg viewBox="0 0 ${W} ${H}" style="height: 310px;">
      ${xTicks}
      ${yTicks}
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="var(--border)" />
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="var(--border)" />
      <text x="${(padL + W - padR) / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted-foreground)">Estimated Commute to Kyung Hee / Hoegi (minutes, lower is closer)</text>
      <text x="14" y="${(padT + H - padB) / 2}" text-anchor="middle" font-size="11" fill="var(--muted-foreground)" transform="rotate(-90 14 ${(padT + H - padB) / 2})">Lifestyle Fit Score (/5)</text>
      ${dotsSvg}
    </svg>
  </div>

  <div class="card">
    <h2>Top 10 Candidate Areas Ranked for Your Priorities (75% Lifestyle + 25% Commute)</h2>
    <p class="desc">Relief = 1 km DEM max-min slope (higher = hillier). OSM column = Parks (1 km) / Viewpoints & Peaks (1.5 km) / Cafés (800 m).</p>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th class="num">#</th>
            <th>Neighbourhood</th>
            <th class="num">Balanced</th>
            <th class="num">Lifestyle</th>
            <th class="num">Nat</th>
            <th class="num">Views</th>
            <th class="num">Comm</th>
            <th class="num">Safe</th>
            <th class="num">Commute</th>
            <th class="num">Relief</th>
            <th class="num">OSM (P / V / C)</th>
          </tr>
        </thead>
        <tbody>
          ${top10Rows}
        </tbody>
      </table>
    </div>
  </div>
</body>
</html>
`;

const outPath = path.resolve("benchmarks/seoul-livability-v1/dashboard.html");
writeFileSync(outPath, html);
console.log(`Generated ${outPath}`);
