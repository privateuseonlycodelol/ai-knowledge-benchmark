"use client";

import { useEffect, useState } from "react";
import { Award, CheckCircle2 } from "lucide-react";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
} from "@/components/ui/primitives";
import type { PublishedBenchmarkPack } from "@/app/api/published-benchmarks/route";

export function PublishedBenchmarksSection() {
  const [packs, setPacks] = useState<PublishedBenchmarkPack[]>([]);
  const [activeId, setActiveId] = useState<string>("");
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

  if (loading || packs.length === 0) return null;

  const active = packs.find((p) => p.id === activeId) ?? packs[0]!;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Award className="h-5 w-5 text-neutral-500 dark:text-neutral-400" aria-hidden />
              Published Closed-Book Benchmark Packs
            </CardTitle>
            <CardDescription className="mt-1">
              Auditable, SHA-256 checksummed benchmark suites with verbatim raw model
              outputs committed in the repository.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {packs.map((pack) => {
              const selected = pack.id === active.id;
              return (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => setActiveId(pack.id)}
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                    selected
                      ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
                      : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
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
        <div className="mb-4 flex flex-wrap items-center gap-2">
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
        <p className="mb-4 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
          {active.description}
        </p>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800">
                <th className="px-3 py-2 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                  Rank
                </th>
                <th className="px-3 py-2 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                  Model
                </th>
                <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                  Accuracy
                </th>
                <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                  95% Wilson CI
                </th>
                <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                  {active.secondaryHeader}
                </th>
                {active.sliceHeaders.map((header) => (
                  <th
                    key={header}
                    className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide whitespace-nowrap text-neutral-500 uppercase dark:text-neutral-400"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
              {active.models.map((row) => (
                <tr
                  key={`${row.modelId}-${row.effort}-${row.rank}`}
                  className="hover:bg-neutral-50 dark:hover:bg-neutral-900/50"
                >
                  <td className="tnum px-3 py-2.5 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                    #{row.rank}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span className="font-medium text-neutral-900 dark:text-neutral-50">
                      {row.label}
                    </span>{" "}
                    <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                      {row.effort}
                    </span>
                  </td>
                  <td className="tnum px-3 py-2.5 text-right whitespace-nowrap">
                    <span className="font-semibold text-neutral-900 dark:text-neutral-50">
                      {row.accuracyPct.toFixed(1)}%
                    </span>{" "}
                    <span className="text-xs text-neutral-500 dark:text-neutral-400">
                      ({row.correct}/{row.total})
                    </span>
                  </td>
                  <td className="tnum px-3 py-2.5 text-right text-xs whitespace-nowrap text-neutral-500 dark:text-neutral-400">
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
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
