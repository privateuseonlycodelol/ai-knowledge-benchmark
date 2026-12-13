import type {
  PublishedBenchmarkPack,
  PublishedModelRow,
} from "@/app/api/published-benchmarks/route";

export interface ModelFamilyInfo {
  id: string;
  lab: string;
  monogram: string;
  color: string;
  darkColor: string;
  textOnBar: string;
}

const FAMILY_RULES: ReadonlyArray<{
  match: RegExp;
  info: ModelFamilyInfo;
}> = [
  {
    match: /gemini|google|gemma/i,
    info: {
      id: "google",
      lab: "Google",
      monogram: "G",
      color: "#0284c7",
      darkColor: "#38bdf8",
      textOnBar: "#ffffff",
    },
  },
  {
    match: /claude|anthropic/i,
    info: {
      id: "anthropic",
      lab: "Anthropic",
      monogram: "A",
      color: "#9a5b32",
      darkColor: "#c87d4b",
      textOnBar: "#ffffff",
    },
  },
  {
    match: /muse/i,
    info: {
      id: "muse",
      lab: "Muse",
      monogram: "M",
      color: "#7c42fe",
      darkColor: "#a78bfa",
      textOnBar: "#ffffff",
    },
  },
  {
    match: /deepseek/i,
    info: {
      id: "deepseek",
      lab: "DeepSeek",
      monogram: "D",
      color: "#2563eb",
      darkColor: "#60a5fa",
      textOnBar: "#ffffff",
    },
  },
  {
    match: /\bgpt\b|openai|\bo1\b|\bo3\b|\bo4\b|chatgpt/i,
    info: {
      id: "openai",
      lab: "OpenAI",
      monogram: "O",
      color: "#1f2937",
      darkColor: "#e5e7eb",
      textOnBar: "#ffffff",
    },
  },
  {
    match: /llama|meta/i,
    info: {
      id: "meta",
      lab: "Meta",
      monogram: "L",
      color: "#4f46e5",
      darkColor: "#818cf8",
      textOnBar: "#ffffff",
    },
  },
  {
    match: /qwen|alibaba/i,
    info: {
      id: "alibaba",
      lab: "Alibaba",
      monogram: "Q",
      color: "#9333ea",
      darkColor: "#c084fc",
      textOnBar: "#ffffff",
    },
  },
  {
    match: /grok|xai/i,
    info: {
      id: "xai",
      lab: "xAI",
      monogram: "X",
      color: "#334155",
      darkColor: "#94a3b8",
      textOnBar: "#ffffff",
    },
  },
  {
    match: /mistral|mixtral|codestral/i,
    info: {
      id: "mistral",
      lab: "Mistral",
      monogram: "Mi",
      color: "#ea580c",
      darkColor: "#fb923c",
      textOnBar: "#ffffff",
    },
  },
];

export function resolveModelFamily(modelIdOrLabel: string): ModelFamilyInfo {
  const input = (modelIdOrLabel ?? "").trim();
  for (const rule of FAMILY_RULES) {
    if (rule.match.test(input)) return rule.info;
  }
  const initial = input.replace(/[^a-zA-Z0-9]/g, "").slice(0, 1).toUpperCase() || "?";
  return {
    id: "other",
    lab: "Other",
    monogram: initial,
    color: "#52525b",
    darkColor: "#a1a1aa",
    textOnBar: "#ffffff",
  };
}

export function parseNumericMetric(
  formatted: string | null | undefined
): number | null {
  if (!formatted) return null;
  const trimmed = formatted.trim();
  if (!trimmed || trimmed === "—" || trimmed === "-" || trimmed === "N/A") {
    return null;
  }
  const match = trimmed.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
}

export function parseSliceFraction(
  fraction: string
): { correct: number; total: number; pct: number } | null {
  const match = (fraction ?? "").trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) return null;
  const correct = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isFinite(correct) || !Number.isFinite(total) || total <= 0) {
    return null;
  }
  return { correct, total, pct: (correct / total) * 100 };
}

export function formatEffortShort(effort: string): string {
  const cleaned = (effort ?? "")
    .split(":")
    .pop()
    ?.trim()
    .replace(/[()]/g, "")
    .replace(/\s+/g, " ") ?? "";
  if (!cleaned) return "";
  if (/^medium$/i.test(cleaned)) return "med";
  return cleaned;
}

export function dedupeBestPerModel(
  rows: readonly PublishedModelRow[],
  mode: "higher" | "lower" = "higher",
  getValue: (row: PublishedModelRow) => number | null = (row) => row.accuracyPct
): PublishedModelRow[] {
  const bestByModel = new Map<
    string,
    { row: PublishedModelRow; value: number; order: number }
  >();

  rows.forEach((row, index) => {
    const value = getValue(row);
    if (value === null || !Number.isFinite(value)) return;
    const key = row.modelId || row.label;
    const existing = bestByModel.get(key);
    if (!existing) {
      bestByModel.set(key, { row, value, order: index });
      return;
    }
    const isBetter =
      mode === "higher" ? value > existing.value : value < existing.value;
    if (isBetter) {
      bestByModel.set(key, { row, value, order: existing.order });
    }
  });

  return [...bestByModel.values()]
    .sort((a, b) =>
      mode === "higher" ? b.value - a.value : a.value - b.value
    )
    .map((entry) => entry.row);
}

export function computeParetoFrontier<T extends { x: number; y: number }>(
  points: readonly T[],
  xBetter: "lower" | "higher" = "lower",
  yBetter: "higher" | "lower" = "higher"
): T[] {
  const valid = points.filter(
    (p) => Number.isFinite(p.x) && Number.isFinite(p.y)
  );
  if (valid.length <= 1) return [...valid];

  // Sort by best x first, breaking ties by best y
  const sorted = [...valid].sort((a, b) => {
    const dx = xBetter === "lower" ? a.x - b.x : b.x - a.x;
    if (dx !== 0) return dx;
    return yBetter === "higher" ? b.y - a.y : a.y - b.y;
  });

  const frontier: T[] = [];
  let bestY = yBetter === "higher" ? -Infinity : Infinity;

  for (const point of sorted) {
    const improvesY =
      yBetter === "higher" ? point.y > bestY : point.y < bestY;
    if (improvesY) {
      frontier.push(point);
      bestY = point.y;
    }
  }

  // Return sorted by ascending x for clean left-to-right SVG polyline drawing
  return frontier.sort((a, b) => a.x - b.x);
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildPackCsv(pack: PublishedBenchmarkPack): string {
  const headers = [
    "Rank",
    "Model",
    "Model ID",
    "Effort",
    "Accuracy %",
    "Correct",
    "Total",
    "CI95 Low",
    "CI95 High",
    pack.secondaryHeader,
    ...pack.sliceHeaders,
  ];
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of pack.models) {
    const cells = [
      row.rank,
      row.label,
      row.modelId,
      row.effort,
      row.accuracyPct.toFixed(1),
      row.correct,
      row.total,
      row.ci95.lower.toFixed(1),
      row.ci95.upper.toFixed(1),
      row.secondaryMetricValue,
      ...row.slices.map((s) => s.value),
    ];
    lines.push(cells.map(escapeCsvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}
