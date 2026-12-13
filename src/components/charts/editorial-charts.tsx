"use client";

import { useMemo, useState } from "react";
import { Compass } from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { cn } from "@/components/ui/primitives";
import {
  computeParetoFrontier,
  formatEffortShort,
  resolveModelFamily,
} from "@/lib/ui/model-families";

/* ------------------------------------------------------------------ */
/* Shared Types & Formatting                                           */
/* ------------------------------------------------------------------ */

export interface EditorialBarDatum {
  key: string;
  label: string;
  modelId: string;
  effort?: string;
  value: number;
  valueLabel?: string;
  subtext?: string;
  ci95?: { lower: number; upper: number };
  correct?: number;
  total?: number;
}

export interface FrontierScatterDatum {
  key: string;
  label: string;
  modelId: string;
  effort?: string;
  x: number;
  y: number;
  correct?: number;
  total?: number;
  ci95?: { lower: number; upper: number };
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`;
}

function niceCeiling(maxVal: number, unit: string): number {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return unit === "%" ? 100 : 10;
  if (unit === "%" && maxVal > 60) return 100;
  if (maxVal <= 10) return Math.ceil(maxVal / 2) * 2 + 2;
  if (maxVal <= 40) return Math.ceil(maxVal / 10) * 10;
  if (maxVal <= 100) return Math.min(100, Math.ceil(maxVal / 10) * 10);
  return Math.ceil(maxVal * 1.15);
}

function formatShortVal(val: number, unit: string): string {
  const rounded = val >= 100 || Number.isInteger(val) ? val.toFixed(0) : val.toFixed(1);
  return unit === "%" ? `${rounded}%` : `${rounded}${unit}`;
}

function ChartWatermark() {
  return (
    <div className="pointer-events-none inline-flex items-center gap-1 text-[11px] font-medium text-neutral-400/90 select-none dark:text-neutral-500">
      <Compass className="h-3 w-3 text-[#7c42fe]/80" aria-hidden />
      <span>AtlasEval</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* MiniSummaryBarChart (3-up Hero Summary Cards)                       */
/* ------------------------------------------------------------------ */

export interface MiniSummaryBarChartProps {
  data: readonly EditorialBarDatum[];
  unit?: string;
  maxDomain?: number;
  lowerIsBetter?: boolean;
  height?: number;
  emptyMessage?: string;
}

export function MiniSummaryBarChart({
  data,
  unit = "%",
  maxDomain,
  height = 176,
  emptyMessage = "No data recorded yet.",
}: MiniSummaryBarChartProps) {
  const { theme } = useTheme();
  const dark = theme === "dark";
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  if (data.length === 0) {
    return (
      <div
        style={{ height }}
        className="flex items-center justify-center rounded-lg border border-dashed border-neutral-200 px-4 text-center text-xs text-neutral-500 dark:border-neutral-800 dark:text-neutral-400"
      >
        {emptyMessage}
      </div>
    );
  }

  const maxDataVal = Math.max(...data.map((d) => d.value), 1);
  const ceiling = maxDomain ?? niceCeiling(maxDataVal, unit);
  const viewWidth = 340;
  const padTop = 18;
  const padBottom = 62;
  const padX = 12;
  const plotHeight = height - padTop - padBottom;
  const plotWidth = viewWidth - padX * 2;
  const step = plotWidth / Math.max(data.length, 1);
  const barWidth = Math.min(34, Math.max(14, step * 0.68));
  const hovered = hoveredKey ? data.find((d) => d.key === hoveredKey) : null;

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${viewWidth} ${height}`}
        className="h-auto w-full overflow-visible"
        role="img"
        aria-label="Summary benchmark chart"
      >
        {/* Baseline */}
        <line
          x1={padX}
          y1={padTop + plotHeight}
          x2={viewWidth - padX}
          y2={padTop + plotHeight}
          stroke={dark ? "#27272a" : "#e5e5e5"}
          strokeWidth={1}
        />

        {data.map((datum, idx) => {
          const family = resolveModelFamily(`${datum.modelId} ${datum.label}`);
          const barColor = dark ? family.darkColor : family.color;
          const ratio = Math.max(0, Math.min(1, datum.value / ceiling));
          const barH = Math.max(datum.value > 0 ? 4 : 2, ratio * plotHeight);
          const x = padX + idx * step + (step - barWidth) / 2;
          const y = padTop + plotHeight - barH;
          const isHovered = hoveredKey === datum.key;
          const dimmed = hoveredKey !== null && !isHovered;
          const showInside = barH >= 26 && barWidth >= 22;
          const displayVal =
            datum.valueLabel ??
            (datum.value >= 100 || Number.isInteger(datum.value)
              ? datum.value.toFixed(0)
              : datum.value.toFixed(1));
          const shortName = truncateText(
            datum.label.replace(/^Gemini\s+/i, "Gem ").replace(/^Claude\s+/i, "Cl "),
            13
          );

          return (
            <g
              key={datum.key}
              className="cursor-pointer transition-opacity duration-150"
              style={{ opacity: dimmed ? 0.35 : 1 }}
              onMouseEnter={() => setHoveredKey(datum.key)}
              onMouseLeave={() => setHoveredKey(null)}
            >
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={barH}
                rx={3}
                ry={3}
                fill={barColor}
              />
              {showInside ? (
                <text
                  x={x + barWidth / 2}
                  y={y + 13}
                  textAnchor="middle"
                  fill={dark && family.id === "openai" ? "#0a0a0c" : "#ffffff"}
                  fontSize={9.5}
                  fontWeight={700}
                  className="tnum"
                >
                  {displayVal}
                </text>
              ) : (
                <text
                  x={x + barWidth / 2}
                  y={Math.max(10, y - 4)}
                  textAnchor="middle"
                  fill={dark ? "#d4d4d8" : "#404040"}
                  fontSize={9}
                  fontWeight={600}
                  className="tnum"
                >
                  {displayVal}
                </text>
              )}

              <text
                x={x + barWidth / 2}
                y={padTop + plotHeight + 10}
                textAnchor="end"
                transform={`rotate(-42 ${x + barWidth / 2} ${padTop + plotHeight + 10})`}
                fill={dark ? "#a1a1aa" : "#525252"}
                fontSize={9}
                fontWeight={isHovered ? 600 : 400}
              >
                {shortName}
              </text>
            </g>
          );
        })}
      </svg>

      {hovered ? (
        <div className="pointer-events-none absolute top-1 right-1 z-20 rounded-lg border border-neutral-200 bg-white/95 px-2.5 py-1.5 text-[11px] shadow-md backdrop-blur-xs dark:border-neutral-700 dark:bg-neutral-900/95">
          <div className="font-semibold text-neutral-950 dark:text-neutral-50">
            {hovered.label}
            {hovered.effort ? (
              <span className="ml-1 font-mono text-[10px] font-normal text-neutral-500">
                ({formatEffortShort(hovered.effort)})
              </span>
            ) : null}
          </div>
          <div className="tnum mt-0.5 font-semibold text-[#741a67] dark:text-purple-300">
            {formatShortVal(hovered.value, unit)}
            {hovered.correct !== undefined && hovered.total !== undefined ? (
              <span className="ml-1.5 font-normal text-neutral-500 dark:text-neutral-400">
                ({hovered.correct}/{hovered.total})
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* EditorialBarChart (Signature Full-Width AA Vertical Bar Chart)      */
/* ------------------------------------------------------------------ */

export interface EditorialBarChartProps {
  data: readonly EditorialBarDatum[];
  unit?: string;
  maxDomain?: number;
  lowerIsBetter?: boolean;
  height?: number;
  showLegend?: boolean;
  emptyMessage?: string;
  className?: string;
}

export function EditorialBarChart({
  data,
  unit = "%",
  maxDomain,
  lowerIsBetter = false,
  height = 330,
  showLegend = true,
  emptyMessage = "No benchmark results available to chart.",
  className,
}: EditorialBarChartProps) {
  const { theme } = useTheme();
  const dark = theme === "dark";
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [activeLab, setActiveLab] = useState<string | null>(null);

  const labs = useMemo(() => {
    const map = new Map<string, ReturnType<typeof resolveModelFamily>>();
    for (const datum of data) {
      const fam = resolveModelFamily(`${datum.modelId} ${datum.label}`);
      if (!map.has(fam.id)) map.set(fam.id, fam);
    }
    return [...map.values()];
  }, [data]);

  const visibleData = useMemo(() => {
    if (!activeLab) return data;
    return data.filter(
      (d) => resolveModelFamily(`${d.modelId} ${d.label}`).id === activeLab
    );
  }, [data, activeLab]);

  if (data.length === 0) {
    return (
      <div
        style={{ height: 200 }}
        className="flex items-center justify-center rounded-lg border border-dashed border-neutral-200 px-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400"
      >
        {emptyMessage}
      </div>
    );
  }

  const maxVal = Math.max(...visibleData.map((d) => d.value), 1);
  const ceiling = maxDomain ?? niceCeiling(maxVal, unit);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(ceiling * t));

  const minBarSlot = visibleData.length > 10 ? 50 : visibleData.length > 6 ? 76 : 120;
  const viewWidth = Math.max(720, visibleData.length * minBarSlot + 70);
  const padLeft = 44;
  const padRight = 18;
  const padTop = 26;
  const padBottom = 104;
  const plotWidth = viewWidth - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;
  const step = plotWidth / Math.max(visibleData.length, 1);
  const barWidth = Math.min(46, Math.max(22, step * 0.62));
  const hovered = hoveredKey
    ? visibleData.find((d) => d.key === hoveredKey) ?? null
    : null;

  return (
    <div className={cn("w-full", className)}>
      {/* Top Bar: Interactive Lab Legend + Direction Hint + Watermark */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {showLegend ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {labs.map((lab) => {
              const selected = activeLab === lab.id;
              return (
                <button
                  key={lab.id}
                  type="button"
                  onClick={() =>
                    setActiveLab((prev) => (prev === lab.id ? null : lab.id))
                  }
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all",
                    selected
                      ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-950"
                      : activeLab
                        ? "border-neutral-200 bg-white text-neutral-400 opacity-60 hover:opacity-100 dark:border-neutral-800 dark:bg-neutral-950"
                        : "border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
                  )}
                >
                  <span
                    className="inline-block h-2 w-2 rounded-[2px]"
                    style={{ backgroundColor: dark ? lab.darkColor : lab.color }}
                    aria-hidden
                  />
                  {lab.lab}
                </button>
              );
            })}
            {activeLab ? (
              <button
                type="button"
                onClick={() => setActiveLab(null)}
                className="px-1.5 text-[11px] font-medium text-[#741a67] hover:underline dark:text-purple-300"
              >
                Reset
              </button>
            ) : null}
          </div>
        ) : (
          <div />
        )}

        <div className="flex items-center gap-3">
          <span className="text-[11px] text-neutral-400 dark:text-neutral-500">
            {lowerIsBetter ? "Lower is better ↓" : "Higher is better ↑"}
          </span>
          <ChartWatermark />
        </div>
      </div>

      {/* Chart Canvas */}
      <div className="relative overflow-x-auto pb-1">
        <div style={{ minWidth: visibleData.length > 9 ? 640 : undefined }}>
          <svg
            viewBox={`0 0 ${viewWidth} ${height}`}
            className="h-auto w-full select-none"
            role="img"
            aria-label="Editorial benchmark comparison chart"
          >
            {/* Horizontal gridlines + Y-axis labels */}
            {ticks.map((tickVal) => {
              const y = padTop + plotHeight - (tickVal / ceiling) * plotHeight;
              return (
                <g key={tickVal}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={viewWidth - padRight}
                    y2={y}
                    stroke={
                      tickVal === 0
                        ? dark
                          ? "#3f3f46"
                          : "#d4d4d8"
                        : dark
                          ? "#1f1f23"
                          : "#efefef"
                    }
                    strokeWidth={tickVal === 0 ? 1.2 : 1}
                    strokeDasharray={tickVal === 0 ? undefined : "3 3"}
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fill={dark ? "#71717a" : "#737373"}
                    fontSize={10.5}
                    className="tnum"
                  >
                    {unit === "%" ? `${tickVal}%` : tickVal}
                  </text>
                </g>
              );
            })}

            {/* Bars + Value Labels + Provider Badges + Angled Model Names */}
            {visibleData.map((datum, idx) => {
              const fam = resolveModelFamily(`${datum.modelId} ${datum.label}`);
              const barColor = dark ? fam.darkColor : fam.color;
              const ratio = Math.max(0, Math.min(1, datum.value / ceiling));
              const barH = Math.max(datum.value > 0 ? 5 : 2, ratio * plotHeight);
              const x = padLeft + idx * step + (step - barWidth) / 2;
              const y = padTop + plotHeight - barH;
              const cx = x + barWidth / 2;
              const isHovered = hoveredKey === datum.key;
              const dimmed = hoveredKey !== null && !isHovered;
              const showInside = barH >= 28;
              const valueStr =
                datum.valueLabel ??
                (datum.value >= 100 || Number.isInteger(datum.value)
                  ? datum.value.toFixed(0)
                  : datum.value.toFixed(1));
              const effortShort = datum.effort ? formatEffortShort(datum.effort) : "";
              const axisLabel = truncateText(
                effortShort && visibleData.length > 4
                  ? `${datum.label} (${effortShort})`
                  : datum.label,
                22
              );

              return (
                <g
                  key={datum.key}
                  className="cursor-pointer transition-opacity duration-150"
                  style={{ opacity: dimmed ? 0.35 : 1 }}
                  onMouseEnter={() => setHoveredKey(datum.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                >
                  {/* Hover column backdrop */}
                  {isHovered ? (
                    <rect
                      x={padLeft + idx * step + 2}
                      y={padTop}
                      width={Math.max(0, step - 4)}
                      height={plotHeight}
                      rx={4}
                      fill={dark ? "rgba(255,255,255,0.04)" : "rgba(124,66,254,0.05)"}
                    />
                  ) : null}

                  {/* Vertical Bar */}
                  <rect
                    x={x}
                    y={y}
                    width={barWidth}
                    height={barH}
                    rx={3.5}
                    ry={3.5}
                    fill={barColor}
                  />

                  {/* Value Label inside top of bar (or above short bar) */}
                  {showInside ? (
                    <text
                      x={cx}
                      y={y + 15}
                      textAnchor="middle"
                      fill={dark && fam.id === "openai" ? "#0a0a0c" : "#ffffff"}
                      fontSize={11}
                      fontWeight={700}
                      className="tnum"
                    >
                      {valueStr}
                    </text>
                  ) : (
                    <text
                      x={cx}
                      y={Math.max(14, y - 6)}
                      textAnchor="middle"
                      fill={dark ? "#e4e4e7" : "#262626"}
                      fontSize={10.5}
                      fontWeight={600}
                      className="tnum"
                    >
                      {valueStr}
                    </text>
                  )}

                  {/* Provider Monogram Badge below baseline (AA-style lab icon) */}
                  <circle
                    cx={cx}
                    cy={padTop + plotHeight + 13}
                    r={7.5}
                    fill={dark ? "#18181b" : "#ffffff"}
                    stroke={barColor}
                    strokeWidth={1.5}
                  />
                  <text
                    x={cx}
                    y={padTop + plotHeight + 16.2}
                    textAnchor="middle"
                    fill={barColor}
                    fontSize={8.5}
                    fontWeight={700}
                  >
                    {fam.monogram}
                  </text>

                  {/* 45-degree rotated model label */}
                  <text
                    x={cx + 3}
                    y={padTop + plotHeight + 29}
                    textAnchor="end"
                    transform={`rotate(-40 ${cx + 3} ${padTop + plotHeight + 29})`}
                    fill={
                      isHovered
                        ? dark
                          ? "#ffffff"
                          : "#0a0a0c"
                        : dark
                          ? "#a1a1aa"
                          : "#404040"
                    }
                    fontSize={10.5}
                    fontWeight={isHovered ? 600 : 500}
                  >
                    {axisLabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Floating Hover Inspector */}
        {hovered ? (
          <div className="pointer-events-none absolute top-2 right-3 z-20 min-w-48 rounded-xl border border-neutral-200 bg-white/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-xs dark:border-neutral-700 dark:bg-neutral-900/95">
            <div className="flex items-center gap-2">
              <span
                className="inline-block h-2.5 w-2.5 rounded-[2px]"
                style={{
                  backgroundColor: resolveModelFamily(
                    `${hovered.modelId} ${hovered.label}`
                  ).color,
                }}
              />
              <span className="font-semibold text-neutral-950 dark:text-neutral-50">
                {hovered.label}
              </span>
              {hovered.effort ? (
                <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                  {formatEffortShort(hovered.effort)}
                </span>
              ) : null}
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-4">
              <span className="text-neutral-500 dark:text-neutral-400">Score</span>
              <span className="tnum text-sm font-bold text-neutral-950 dark:text-neutral-50">
                {formatShortVal(hovered.value, unit)}
              </span>
            </div>
            {hovered.correct !== undefined && hovered.total !== undefined ? (
              <div className="mt-1 flex items-baseline justify-between gap-4">
                <span className="text-neutral-500 dark:text-neutral-400">Items</span>
                <span className="tnum font-medium text-neutral-700 dark:text-neutral-200">
                  {hovered.correct} / {hovered.total}
                </span>
              </div>
            ) : null}
            {hovered.ci95 ? (
              <div className="mt-1 flex items-baseline justify-between gap-4">
                <span className="text-neutral-500 dark:text-neutral-400">
                  95% Wilson CI
                </span>
                <span className="tnum font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
                  {hovered.ci95.lower.toFixed(1)}% – {hovered.ci95.upper.toFixed(1)}%
                </span>
              </div>
            ) : null}
            {hovered.subtext ? (
              <p className="mt-1.5 border-t border-neutral-100 pt-1.5 text-[11px] text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
                {hovered.subtext}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* FrontierScatterChart (AA-style Accuracy vs. Error Pareto Chart)     */
/* ------------------------------------------------------------------ */

export interface FrontierScatterChartProps {
  data: readonly FrontierScatterDatum[];
  xLabel: string;
  yLabel: string;
  xUnit?: string;
  yUnit?: string;
  xBetter?: "lower" | "higher";
  yBetter?: "higher" | "lower";
  height?: number;
}

export function FrontierScatterChart({
  data,
  xLabel,
  yLabel,
  xUnit = "%",
  yUnit = "%",
  xBetter = "lower",
  yBetter = "higher",
  height = 330,
}: FrontierScatterChartProps) {
  const { theme } = useTheme();
  const dark = theme === "dark";
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const frontier = useMemo(
    () => computeParetoFrontier(data, xBetter, yBetter),
    [data, xBetter, yBetter]
  );
  const frontierKeys = useMemo(() => new Set(frontier.map((p) => p.key)), [frontier]);

  if (data.length === 0) {
    return (
      <div
        style={{ height: 220 }}
        className="flex items-center justify-center rounded-lg border border-dashed border-neutral-200 px-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400"
      >
        Not enough paired metric points to render a frontier chart.
      </div>
    );
  }

  const viewWidth = 760;
  const padLeft = 56;
  const padRight = 28;
  const padTop = 24;
  const padBottom = 48;
  const plotW = viewWidth - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const xs = data.map((d) => d.x);
  const ys = data.map((d) => d.y);
  const minX = Math.max(0, Math.floor((Math.min(...xs) - 2) / 5) * 5);
  const maxX = Math.ceil((Math.max(...xs) + 3) / 5) * 5;
  const minY = Math.max(0, Math.floor((Math.min(...ys) - 5) / 10) * 10);
  const maxY = Math.min(100, Math.ceil((Math.max(...ys) + 5) / 10) * 10);
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);

  const toX = (x: number) => padLeft + ((x - minX) / spanX) * plotW;
  const toY = (y: number) => padTop + plotH - ((y - minY) / spanY) * plotH;

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) =>
    Math.round(minX + spanX * t)
  );
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) =>
    Math.round(minY + spanY * t)
  );

  const frontierPath = frontier
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${toX(pt.x).toFixed(1)} ${toY(pt.y).toFixed(1)}`)
    .join(" ");

  const hovered = hoveredKey ? data.find((d) => d.key === hoveredKey) ?? null : null;

  return (
    <div className="relative w-full">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs bg-emerald-500/20 ring-1 ring-emerald-500/40" />
            Most attractive quadrant (higher accuracy, lower error)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-4 border-t border-dashed border-neutral-500" />
            Pareto frontier
          </span>
        </div>
        <ChartWatermark />
      </div>

      <svg
        viewBox={`0 0 ${viewWidth} ${height}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label={`${yLabel} vs ${xLabel} frontier scatter plot`}
      >
        {/* Top-left attractive quadrant shading */}
        <rect
          x={padLeft}
          y={padTop}
          width={plotW * 0.45}
          height={plotH * 0.45}
          fill={dark ? "rgba(16,185,129,0.08)" : "rgba(16,185,129,0.07)"}
        />

        {/* Gridlines */}
        {yTicks.map((val) => {
          const y = toY(val);
          return (
            <g key={`y-${val}`}>
              <line
                x1={padLeft}
                y1={y}
                x2={padLeft + plotW}
                y2={y}
                stroke={dark ? "#1f1f23" : "#ececef"}
                strokeDasharray="3 3"
              />
              <text
                x={padLeft - 8}
                y={y + 3.5}
                textAnchor="end"
                fill={dark ? "#71717a" : "#737373"}
                fontSize={10.5}
                className="tnum"
              >
                {val}
                {yUnit}
              </text>
            </g>
          );
        })}

        {xTicks.map((val) => {
          const x = toX(val);
          return (
            <g key={`x-${val}`}>
              <line
                x1={x}
                y1={padTop}
                x2={x}
                y2={padTop + plotH}
                stroke={dark ? "#1f1f23" : "#ececef"}
                strokeDasharray="3 3"
              />
              <text
                x={x}
                y={padTop + plotH + 16}
                textAnchor="middle"
                fill={dark ? "#71717a" : "#737373"}
                fontSize={10.5}
                className="tnum"
              >
                {val}
                {xUnit}
              </text>
            </g>
          );
        })}

        {/* Axis border */}
        <rect
          x={padLeft}
          y={padTop}
          width={plotW}
          height={plotH}
          fill="none"
          stroke={dark ? "#27272a" : "#d4d4d8"}
        />

        {/* Axis titles */}
        <text
          x={padLeft + plotW / 2}
          y={height - 8}
          textAnchor="middle"
          fill={dark ? "#a1a1aa" : "#525252"}
          fontSize={11}
          fontWeight={500}
        >
          {xLabel}
        </text>
        <text
          x={14}
          y={padTop + plotH / 2}
          textAnchor="middle"
          transform={`rotate(-90 14 ${padTop + plotH / 2})`}
          fill={dark ? "#a1a1aa" : "#525252"}
          fontSize={11}
          fontWeight={500}
        >
          {yLabel}
        </text>

        {/* Pareto frontier line */}
        {frontier.length >= 2 ? (
          <path
            d={frontierPath}
            fill="none"
            stroke={dark ? "#a1a1aa" : "#52525b"}
            strokeWidth={1.5}
            strokeDasharray="5 4"
          />
        ) : null}

        {/* Data points */}
        {data.map((pt) => {
          const fam = resolveModelFamily(`${pt.modelId} ${pt.label}`);
          const color = dark ? fam.darkColor : fam.color;
          const cx = toX(pt.x);
          const cy = toY(pt.y);
          const isFrontier = frontierKeys.has(pt.key);
          const isHovered = hoveredKey === pt.key;
          const dimmed = hoveredKey !== null && !isHovered;
          const effortShort = pt.effort ? formatEffortShort(pt.effort) : "";
          const showLabel = isFrontier || isHovered || data.length <= 6;

          return (
            <g
              key={pt.key}
              className="cursor-pointer transition-opacity duration-150"
              style={{ opacity: dimmed ? 0.3 : 1 }}
              onMouseEnter={() => setHoveredKey(pt.key)}
              onMouseLeave={() => setHoveredKey(null)}
            >
              {isHovered ? (
                <circle cx={cx} cy={cy} r={11} fill={color} fillOpacity={0.18} />
              ) : null}
              <circle
                cx={cx}
                cy={cy}
                r={isHovered ? 6.5 : isFrontier ? 5.5 : 4.5}
                fill={color}
                stroke={dark ? "#0a0a0c" : "#ffffff"}
                strokeWidth={1.8}
              />
              {showLabel ? (
                <text
                  x={cx + 8}
                  y={cy + 3.5}
                  fill={dark ? "#e4e4e7" : "#171717"}
                  fontSize={10}
                  fontWeight={isFrontier || isHovered ? 600 : 400}
                >
                  {truncateText(pt.label, 18)}
                  {effortShort ? ` (${effortShort})` : ""}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>

      {hovered ? (
        <div className="pointer-events-none absolute top-9 right-4 z-20 min-w-48 rounded-xl border border-neutral-200 bg-white/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-xs dark:border-neutral-700 dark:bg-neutral-900/95">
          <p className="font-semibold text-neutral-950 dark:text-neutral-50">
            {hovered.label}
            {hovered.effort ? (
              <span className="ml-1.5 font-mono text-[10px] font-normal text-neutral-500">
                {formatEffortShort(hovered.effort)}
              </span>
            ) : null}
          </p>
          <div className="mt-1.5 space-y-1">
            <div className="flex justify-between gap-4">
              <span className="text-neutral-500 dark:text-neutral-400">
                {yLabel}
              </span>
              <span className="tnum font-semibold text-neutral-950 dark:text-neutral-50">
                {hovered.y.toFixed(1)}
                {yUnit}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-neutral-500 dark:text-neutral-400">
                {xLabel}
              </span>
              <span className="tnum font-semibold text-neutral-950 dark:text-neutral-50">
                {hovered.x.toFixed(1)}
                {xUnit}
              </span>
            </div>
            {hovered.ci95 ? (
              <div className="flex justify-between gap-4">
                <span className="text-neutral-500 dark:text-neutral-400">
                  95% Wilson CI
                </span>
                <span className="tnum font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                  {hovered.ci95.lower.toFixed(1)}–{hovered.ci95.upper.toFixed(1)}%
                </span>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* SmallMultipleSliceCard (2-Column Benchmarks Grid Card)              */
/* ------------------------------------------------------------------ */

export interface SmallMultipleSliceCardProps {
  title: string;
  subtitle: string;
  packBadge: string;
  data: readonly EditorialBarDatum[];
}

export function SmallMultipleSliceCard({
  title,
  subtitle,
  packBadge,
  data,
}: SmallMultipleSliceCardProps) {
  return (
    <div className="rounded-xl border border-neutral-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-colors hover:border-neutral-300 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:border-neutral-700">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="truncate text-sm font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
            {title}
          </h4>
          <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
            {subtitle}
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[10px] font-medium text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
          {packBadge}
        </span>
      </div>
      <MiniSummaryBarChart
        data={data}
        unit="%"
        maxDomain={100}
        height={158}
        emptyMessage="No slice scores."
      />
    </div>
  );
}
