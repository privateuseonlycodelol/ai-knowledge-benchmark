"use client";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useTheme } from "@/components/theme-provider";
import { BENCHMARKS } from "@/lib/domain/benchmarks";
import {
  EVALUATION_CATEGORIES,
  EVIDENCE_TIER_LABELS,
} from "@/lib/domain/categories";
import type {
  BenchmarkSlug,
  EvaluationCategory,
  EvidenceTier,
} from "@/lib/domain/types";
import { cn } from "@/components/ui/primitives";

/* ------------------------------------------------------------------ */
/* Palette                                                             */
/* ------------------------------------------------------------------ */

export const MODEL_COLORS: readonly string[] = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#4d7c0f",
  "#dc2626",
  "#0f766e",
  "#9333ea",
];

export const BENCHMARK_COLORS: Record<BenchmarkSlug, string> = {
  "flight-routing": "#2563eb",
  "urban-transit-layout": "#059669",
  "weather-landscape": "#0891b2",
  "cost-economy": "#d97706",
  "culture-food": "#db2777",
  "politics-hallucination": "#7c3aed",
};

const HALLUCINATION_COLOR = "#dc2626";
const ACCURACY_LINE_COLOR = "#059669";
const COST_BAR_COLOR = "#d97706";
const LATENCY_BAR_COLOR = "#2563eb";

const EVIDENCE_TIER_ORDER: readonly EvidenceTier[] = [
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
];

function modelColor(index: number): string {
  return MODEL_COLORS[index % MODEL_COLORS.length] ?? "#2563eb";
}

/* ------------------------------------------------------------------ */
/* Theme-aware chart chrome                                            */
/* ------------------------------------------------------------------ */

interface ChartPalette {
  grid: string;
  tick: string;
  axisLine: string;
  cursorFill: string;
  cursorStroke: string;
}

function useChartPalette(): ChartPalette {
  const { theme } = useTheme();
  const dark = theme === "dark";
  return useMemo<ChartPalette>(
    () => ({
      grid: dark ? "#27272a" : "#e5e5e5",
      tick: dark ? "#a1a1aa" : "#525252",
      axisLine: dark ? "#3f3f46" : "#d4d4d4",
      cursorFill: dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)",
      cursorStroke: dark ? "#52525b" : "#a3a3a3",
    }),
    [dark]
  );
}

const tickStyle = { fontSize: 11 } as const;

function truncateLabel(value: string, maxLength = 16): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

function formatDateTick(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/* ------------------------------------------------------------------ */
/* Shared tooltip + empty state                                        */
/* ------------------------------------------------------------------ */

interface TooltipPayloadEntry {
  name?: string;
  value?: number | string;
  color?: string;
  payload?: unknown;
}

interface ChartTooltipProps {
  active?: boolean;
  label?: string;
  payload?: readonly TooltipPayloadEntry[];
  formatValue?: (value: number, name: string) => string;
}

function formatTooltipValue(
  value: number | string | undefined,
  name: string,
  formatValue?: (value: number, name: string) => string
): string {
  if (value === undefined || value === null || value === "") return "—";
  const numeric = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(numeric)) return String(value);
  if (formatValue) return formatValue(numeric, name);
  return `${numeric.toFixed(1)}%`;
}

function ChartTooltip({ active, label, payload, formatValue }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const visible = payload.filter(
    (entry) => entry.value !== undefined && entry.value !== null && entry.value !== ""
  );
  if (visible.length === 0) return null;
  return (
    <div className="min-w-44 rounded-lg border border-neutral-200 bg-white px-3 py-2 shadow-md dark:border-neutral-700 dark:bg-neutral-900">
      {label ? (
        <p className="mb-1.5 text-xs font-semibold text-neutral-900 dark:text-neutral-50">
          {label}
        </p>
      ) : null}
      <ul className="space-y-1">
        {visible.map((entry) => {
          const name = entry.name ?? "Value";
          return (
            <li
              key={name}
              className="flex items-center justify-between gap-4 text-xs"
            >
              <span className="flex items-center gap-1.5 text-neutral-500 dark:text-neutral-400">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: entry.color ?? "#2563eb" }}
                  aria-hidden
                />
                {name}
              </span>
              <span className="tnum font-medium text-neutral-900 dark:text-neutral-50">
                {formatTooltipValue(entry.value, name, formatValue)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ChartEmptyState({ height, message }: { height: number; message: string }) {
  return (
    <div
      style={{ height }}
      className="flex w-full items-center justify-center rounded-lg border border-dashed border-neutral-300 px-6 text-center dark:border-neutral-700"
    >
      <p className="text-sm text-neutral-500 dark:text-neutral-400">{message}</p>
    </div>
  );
}

function pctFormatter(value: number): string {
  return `${value.toFixed(1)}%`;
}

/* ------------------------------------------------------------------ */
/* BenchmarkComparisonBarChart                                         */
/* ------------------------------------------------------------------ */

export interface BenchmarkComparisonDatum {
  model: string;
  /** Chance-adjusted score (0–100) per benchmark; null when not evaluated. */
  scores: Partial<Record<BenchmarkSlug, number | null>>;
}

export interface BenchmarkComparisonBarChartProps {
  data: readonly BenchmarkComparisonDatum[];
  className?: string;
  height?: number;
}

export function BenchmarkComparisonBarChart({
  data,
  className,
  height = 340,
}: BenchmarkComparisonBarChartProps) {
  const palette = useChartPalette();
  const rows = useMemo(
    () =>
      data.map((datum) => {
        const row: Record<string, string | number | null> = { model: datum.model };
        for (const benchmark of BENCHMARKS) {
          row[benchmark.shortName] = datum.scores[benchmark.slug] ?? null;
        }
        return row;
      }),
    [data]
  );
  const hasValues = useMemo(
    () =>
      data.some((datum) =>
        BENCHMARKS.some((b) => typeof datum.scores[b.slug] === "number")
      ),
    [data]
  );

  if (!hasValues) {
    return (
      <ChartEmptyState
        height={height}
        message="No benchmark scores to chart yet. Evaluated models will appear here."
      />
    );
  }

  return (
    <div className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 12, bottom: 8, left: 0 }} barCategoryGap="22%">
          <CartesianGrid stroke={palette.grid} vertical={false} />
          <XAxis
            dataKey="model"
            tick={{ ...tickStyle, fill: palette.tick }}
            tickFormatter={(value: string) => truncateLabel(String(value))}
            axisLine={{ stroke: palette.axisLine }}
            tickLine={false}
          />
          <YAxis
            domain={[0, 100]}
            tick={{ ...tickStyle, fill: palette.tick }}
            tickFormatter={pctFormatter}
            axisLine={false}
            tickLine={false}
            width={44}
          />
          <Tooltip
            cursor={{ fill: palette.cursorFill }}
            content={<ChartTooltip formatValue={pctFormatter} />}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {BENCHMARKS.map((benchmark) => (
            <Bar
              key={benchmark.slug}
              dataKey={benchmark.shortName}
              name={benchmark.shortName}
              fill={BENCHMARK_COLORS[benchmark.slug]}
              radius={[4, 4, 0, 0]}
              maxBarSize={26}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* CategoryRadarChart                                                  */
/* ------------------------------------------------------------------ */

export interface CategoryRadarDatum {
  model: string;
  /** Chance-adjusted score (0–100) per category; null when not evaluated. */
  scores: Partial<Record<EvaluationCategory, number | null>>;
}

export interface CategoryRadarChartProps {
  data: readonly CategoryRadarDatum[];
  className?: string;
  height?: number;
}

export function CategoryRadarChart({
  data,
  className,
  height = 360,
}: CategoryRadarChartProps) {
  const palette = useChartPalette();
  const categories = EVALUATION_CATEGORIES;
  const rows = useMemo(
    () =>
      categories.map((category) => {
        const row: Record<string, string | number | null> = {
          category: category.shortLabel,
          fullLabel: category.label,
        };
        for (const datum of data) {
          row[datum.model] = datum.scores[category.id] ?? null;
        }
        return row;
      }),
    [categories, data]
  );
  const hasValues = useMemo(
    () =>
      data.some((datum) =>
        categories.some((c) => typeof datum.scores[c.id] === "number")
      ),
    [categories, data]
  );

  if (!hasValues) {
    return (
      <ChartEmptyState
        height={height}
        message="No category scores to chart yet. Evaluated models will appear here."
      />
    );
  }

  return (
    <div className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={rows} margin={{ top: 12, right: 24, bottom: 12, left: 24 }}>
          <PolarGrid stroke={palette.grid} />
          <PolarAngleAxis
            dataKey="category"
            tick={{ ...tickStyle, fill: palette.tick }}
          />
          <PolarRadiusAxis
            domain={[0, 100]}
            tick={{ ...tickStyle, fill: palette.tick }}
            tickFormatter={pctFormatter}
            axisLine={false}
          />
          <Tooltip content={<ChartTooltip formatValue={pctFormatter} />} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {data.map((datum, index) => (
            <Radar
              key={datum.model}
              name={datum.model}
              dataKey={datum.model}
              stroke={modelColor(index)}
              fill={modelColor(index)}
              fillOpacity={0.14}
              strokeWidth={2}
              dot={{ r: 2.5, fill: modelColor(index) }}
            />
          ))}
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* PerformanceTrendChart                                               */
/* ------------------------------------------------------------------ */

export interface PerformanceTrendPoint {
  model: string;
  /** ISO evaluation date (for example "2026-01-15"). */
  date: string;
  /** Overall chance-adjusted score (0–100); null when not evaluated. */
  score: number | null;
}

export interface PerformanceTrendChartProps {
  data: readonly PerformanceTrendPoint[];
  className?: string;
  height?: number;
}

export function PerformanceTrendChart({
  data,
  className,
  height = 320,
}: PerformanceTrendChartProps) {
  const palette = useChartPalette();
  const models = useMemo(() => {
    const seen: string[] = [];
    for (const point of data) {
      if (!seen.includes(point.model)) seen.push(point.model);
    }
    return seen;
  }, [data]);
  const rows = useMemo(() => {
    const dates = [...new Set(data.map((point) => point.date))].sort();
    return dates.map((date) => {
      const row: Record<string, string | number | null> = { date };
      for (const model of models) {
        const point = data.find((p) => p.model === model && p.date === date);
        row[model] = point ? point.score : null;
      }
      return row;
    });
  }, [data, models]);
  const hasValues = useMemo(
    () => data.some((point) => typeof point.score === "number"),
    [data]
  );

  if (!hasValues) {
    return (
      <ChartEmptyState
        height={height}
        message="No historical scores to chart yet. Completed evaluations will appear here over time."
      />
    );
  }

  return (
    <div className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
          <CartesianGrid stroke={palette.grid} vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ ...tickStyle, fill: palette.tick }}
            tickFormatter={(value: string) => formatDateTick(String(value))}
            axisLine={{ stroke: palette.axisLine }}
            tickLine={false}
          />
          <YAxis
            domain={[0, 100]}
            tick={{ ...tickStyle, fill: palette.tick }}
            tickFormatter={pctFormatter}
            axisLine={false}
            tickLine={false}
            width={44}
          />
          <Tooltip
            cursor={{ stroke: palette.cursorStroke, strokeDasharray: "4 4" }}
            content={<ChartTooltip formatValue={pctFormatter} />}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {models.map((model, index) => (
            <Line
              key={model}
              type="monotone"
              dataKey={model}
              name={model}
              stroke={modelColor(index)}
              strokeWidth={2}
              dot={{ r: 2.5, fill: modelColor(index) }}
              activeDot={{ r: 4 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* LatencyCostChart                                                    */
/* ------------------------------------------------------------------ */

export interface LatencyCostDatum {
  model: string;
  accuracyPct: number | null;
  avgLatencyMs: number;
  estimatedCostUsd: number;
}

export interface LatencyCostChartProps {
  data: readonly LatencyCostDatum[];
  className?: string;
  height?: number;
}

function formatLatencyCostValue(value: number, name: string): string {
  if (name.toLowerCase().includes("accuracy")) return pctFormatter(value);
  if (name.toLowerCase().includes("cost")) return `$${value.toFixed(2)}`;
  return `${Math.round(value).toLocaleString("en-US")} ms`;
}

export function LatencyCostChart({
  data,
  className,
  height = 340,
}: LatencyCostChartProps) {
  const palette = useChartPalette();
  const rows = useMemo(() => {
    const sorted = [...data].sort((a, b) => {
      const aScore = a.accuracyPct ?? -1;
      const bScore = b.accuracyPct ?? -1;
      return bScore - aScore;
    });
    return sorted.map((datum) => ({
      model: datum.model,
      "Avg latency": datum.avgLatencyMs,
      "Run cost": datum.estimatedCostUsd,
      Accuracy: datum.accuracyPct,
    }));
  }, [data]);
  const hasValues = useMemo(
    () =>
      data.some(
        (datum) =>
          datum.avgLatencyMs > 0 ||
          datum.estimatedCostUsd > 0 ||
          typeof datum.accuracyPct === "number"
      ),
    [data]
  );

  if (!hasValues) {
    return (
      <ChartEmptyState
        height={height}
        message="No latency or cost measurements to chart yet."
      />
    );
  }

  return (
    <div className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 52, bottom: 8, left: 0 }} barCategoryGap="28%">
          <CartesianGrid stroke={palette.grid} vertical={false} />
          <XAxis
            dataKey="model"
            tick={{ ...tickStyle, fill: palette.tick }}
            tickFormatter={(value: string) => truncateLabel(String(value))}
            axisLine={{ stroke: palette.axisLine }}
            tickLine={false}
          />
          <YAxis
            yAxisId="latency"
            tick={{ ...tickStyle, fill: palette.tick }}
            tickFormatter={(value: number) => `${Math.round(value)}`}
            axisLine={false}
            tickLine={false}
            width={48}
          />
          <YAxis
            yAxisId="cost"
            orientation="right"
            hide
          />
          <YAxis
            yAxisId="accuracy"
            orientation="right"
            domain={[0, 100]}
            tick={{ ...tickStyle, fill: ACCURACY_LINE_COLOR }}
            tickFormatter={pctFormatter}
            axisLine={false}
            tickLine={false}
            width={44}
          />
          <Tooltip
            cursor={{ fill: palette.cursorFill }}
            content={<ChartTooltip formatValue={formatLatencyCostValue} />}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar
            yAxisId="latency"
            dataKey="Avg latency"
            name="Avg latency (ms)"
            fill={LATENCY_BAR_COLOR}
            radius={[4, 4, 0, 0]}
            maxBarSize={26}
          />
          <Bar
            yAxisId="cost"
            dataKey="Run cost"
            name="Run cost (USD)"
            fill={COST_BAR_COLOR}
            fillOpacity={0.75}
            radius={[4, 4, 0, 0]}
            maxBarSize={26}
          />
          <Line
            yAxisId="accuracy"
            type="monotone"
            dataKey="Accuracy"
            name="Accuracy"
            stroke={ACCURACY_LINE_COLOR}
            strokeWidth={2.5}
            dot={{ r: 3, fill: ACCURACY_LINE_COLOR }}
            activeDot={{ r: 4.5 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* EvidenceTierBarChart                                                */
/* ------------------------------------------------------------------ */

export interface EvidenceTierDatum {
  model: string;
  tier: EvidenceTier;
  accuracyPct: number;
  /** Incorrect answers divided by total items, as a percentage. */
  hallucinationRatePct: number;
}

export interface EvidenceTierBarChartProps {
  data: readonly EvidenceTierDatum[];
  className?: string;
  height?: number;
}

export function EvidenceTierBarChart({
  data,
  className,
  height = 340,
}: EvidenceTierBarChartProps) {
  const palette = useChartPalette();
  const models = useMemo(() => {
    const seen: string[] = [];
    for (const datum of data) {
      if (!seen.includes(datum.model)) seen.push(datum.model);
    }
    return seen;
  }, [data]);
  const rows = useMemo(
    () =>
      EVIDENCE_TIER_ORDER.map((tier) => {
        const row: Record<string, string | number | null> = {
          tier: EVIDENCE_TIER_LABELS[tier],
        };
        for (const model of models) {
          const datum = data.find((d) => d.model === model && d.tier === tier);
          row[`${model} accuracy`] = datum ? datum.accuracyPct : null;
          row[`${model} hallucination`] = datum ? datum.hallucinationRatePct : null;
        }
        return row;
      }),
    [data, models]
  );
  const hasValues = data.length > 0;

  if (!hasValues) {
    return (
      <ChartEmptyState
        height={height}
        message="No evidence-tier breakdown to chart yet. Completed evaluations will appear here by tier."
      />
    );
  }

  return (
    <div className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 12, bottom: 8, left: 0 }} barCategoryGap="24%">
          <CartesianGrid stroke={palette.grid} vertical={false} />
          <XAxis
            dataKey="tier"
            tick={{ ...tickStyle, fill: palette.tick }}
            axisLine={{ stroke: palette.axisLine }}
            tickLine={false}
            interval={0}
          />
          <YAxis
            domain={[0, 100]}
            tick={{ ...tickStyle, fill: palette.tick }}
            tickFormatter={pctFormatter}
            axisLine={false}
            tickLine={false}
            width={44}
          />
          <Tooltip
            cursor={{ fill: palette.cursorFill }}
            content={<ChartTooltip formatValue={pctFormatter} />}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {models.map((model, index) => (
            <Bar
              key={`${model}-accuracy`}
              dataKey={`${model} accuracy`}
              name={`${model} accuracy`}
              fill={modelColor(index)}
              radius={[4, 4, 0, 0]}
              maxBarSize={22}
            />
          ))}
          {models.map((model, index) => (
            <Bar
              key={`${model}-hallucination`}
              dataKey={`${model} hallucination`}
              name={`${model} hallucination`}
              fill={HALLUCINATION_COLOR}
              fillOpacity={modelColor(index) === HALLUCINATION_COLOR ? 0.45 : 0.8}
              radius={[4, 4, 0, 0]}
              maxBarSize={22}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
