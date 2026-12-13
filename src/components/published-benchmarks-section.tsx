"use client";

import { useEffect, useMemo, useState } from "react";
import { Award, CheckCircle2, Download } from "lucide-react";
import type { PublishedBenchmarkPack } from "@/app/api/published-benchmarks/route";
import {
  EditorialBarChart,
  type EditorialBarDatum,
} from "@/components/charts/editorial-charts";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  PillTabs,
  cn,
} from "@/components/ui/primitives";
import {
  buildPackCsv,
  dedupeBestPerModel,
  formatEffortShort,
  resolveModelFamily,
} from "@/lib/ui/model-families";

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function PublishedBenchmarksSection() {
  const [packs, setPacks] = useState<PublishedBenchmarkPack[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");
  const [runFilter, setRunFilter] = useState<"best" | "all">("all");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/published-benchmarks");
        if (!res.ok) return;
        const json: { packs: PublishedBenchmarkPack[] } = await res.json();
        if (!cancelled && Array.isArray(json.packs) && json.packs.length > 0) {
          setPacks(json.packs);
          setActiveId((prev) => prev || (json.packs[0]?.id ?? ""));
        }
      } catch {
        // Non-fatal: published packs are supplemental to live DB runs
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const active = useMemo(
    () => packs.find((p) => p.id === activeId) ?? packs[0] ?? null,
    [packs, activeId]
  );

  const visibleRows = useMemo(() => {
    if (!active) return [];
    return runFilter === "best"
      ? dedupeBestPerModel(active.models, "higher")
      : active.models;
  }, [active, runFilter]);

  const chartData = useMemo<EditorialBarDatum[]>(() => {
    return visibleRows.map((row, idx) => ({
      key: `${row.modelId}-${row.effort}-${row.rank}-${idx}`,
      label: row.label,
      modelId: row.modelId,
      effort: row.effort,
      value: row.accuracyPct,
      correct: row.correct,
      total: row.total,
      ci95: row.ci95,
      subtext: `${row.secondaryMetricLabel}: ${row.secondaryMetricValue}`,
    }));
  }, [visibleRows]);

  if (loading || !active) return null;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[#5c1cfe]" aria-hidden />
              <Award className="h-4 w-4 text-[#741a67] dark:text-purple-300" aria-hidden />
              Published Closed-Book Benchmark Packs
            </CardTitle>
            <CardDescription className="mt-1">
              Auditable, SHA-256 checksummed benchmark suites with verbatim raw
              model outputs committed in the repository.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {packs.map((pack) => {
              const selected = pack.id === active.id;
              return (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => setActiveId(pack.id)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    selected
                      ? "border-[#43003a] bg-[#43003a] text-white dark:border-purple-500 dark:bg-purple-600 dark:text-white"
                      : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  )}
                >
                  {pack.shortTitle}{" "}
                  <span className="tnum opacity-75">({pack.runCount})</span>
                </button>
              );
            })}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="verified">
              <CheckCircle2 className="h-3 w-3" aria-hidden />
              {active.evidenceBadge}
            </Badge>
            <Badge variant="neutral">
              <span className="tnum">{active.totalQuestions} questions</span>
            </Badge>
            <Badge variant="neutral">
              <span className="tnum">{active.runCount} runs</span>
            </Badge>
            <Badge variant="neutral">
              <span className="font-mono text-[11px]">
                sha256 {active.sha256.slice(0, 12)}…
              </span>
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <PillTabs
              size="sm"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { id: "chart", label: "Chart" },
                { id: "table", label: "Table" },
              ]}
            />
            {active.models.length > 3 ? (
              <PillTabs
                size="sm"
                value={runFilter}
                onChange={setRunFilter}
                options={[
                  { id: "best", label: "Best per Model" },
                  { id: "all", label: "All Runs" },
                ]}
              />
            ) : null}
            <button
              type="button"
              onClick={() => downloadCsv(`${active.id}.csv`, buildPackCsv(active))}
              className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
              CSV
            </button>
          </div>
        </div>

        <p className="mb-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
          {active.description}
        </p>

        {viewMode === "chart" ? (
          <EditorialBarChart data={chartData} unit="%" maxDomain={100} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800">
                  <th className="px-3 py-2 text-left text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
                    Rank
                  </th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
                    Model
                  </th>
                  <th className="tnum px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
                    Accuracy
                  </th>
                  <th className="tnum px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
                    95% Wilson CI
                  </th>
                  <th className="tnum px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
                    {active.secondaryHeader}
                  </th>
                  {active.sliceHeaders.map((header) => (
                    <th
                      key={header}
                      className="tnum px-3 py-2 text-right text-[11px] font-semibold tracking-wider whitespace-nowrap text-neutral-500 uppercase dark:text-neutral-400"
                    >
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                {visibleRows.map((row, idx) => {
                  const fam = resolveModelFamily(`${row.modelId} ${row.label}`);
                  return (
                    <tr
                      key={`${row.modelId}-${row.effort}-${row.rank}-${idx}`}
                      className="hover:bg-neutral-50 dark:hover:bg-neutral-900/50"
                    >
                      <td className="tnum px-3 py-2.5 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                        #{idx + 1}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]"
                            style={{ backgroundColor: fam.color }}
                            aria-hidden
                          />
                          <span className="font-medium text-neutral-950 dark:text-neutral-50">
                            {row.label}
                          </span>
                          <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                            {formatEffortShort(row.effort)}
                          </span>
                        </span>
                      </td>
                      <td className="tnum px-3 py-2.5 text-right whitespace-nowrap">
                        <span className="font-semibold text-neutral-950 dark:text-neutral-50">
                          {row.accuracyPct.toFixed(1)}%
                        </span>{" "}
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">
                          ({row.correct}/{row.total})
                        </span>
                      </td>
                      <td className="tnum px-3 py-2.5 text-right font-mono text-xs whitespace-nowrap text-neutral-500 dark:text-neutral-400">
                        {row.ci95.lower.toFixed(1)}% – {row.ci95.upper.toFixed(1)}%
                      </td>
                      <td className="tnum px-3 py-2.5 text-right font-medium whitespace-nowrap text-neutral-700 dark:text-neutral-200">
                        {row.secondaryMetricValue}
                      </td>
                      {row.slices.map((slice) => (
                        <td
                          key={slice.label}
                          className="tnum px-3 py-2.5 text-right text-xs whitespace-nowrap text-neutral-600 dark:text-neutral-300"
                        >
                          {slice.value}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
