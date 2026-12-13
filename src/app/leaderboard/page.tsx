"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ExternalLink,
  Scale,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  cn,
} from "@/components/ui/primitives";
import { BENCHMARKS, BENCHMARK_MAP } from "@/lib/domain/benchmarks";
import { PublishedBenchmarksSection } from "@/components/published-benchmarks-section";
import type {
  BenchmarkSlug,
  ExternalReportedResult,
  LeaderboardEntry,
  ProviderId,
} from "@/lib/domain/types";

interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  externalResults: ExternalReportedResult[];
  availableProviders: ProviderId[];
  availableFamilies: string[];
  conditionHashes: string[];
}

type SortKey = "overall" | BenchmarkSlug;
type ScoreMode = "raw" | "normalized";

interface ExternalFormState {
  modelId: string;
  modelDisplayName: string;
  modelFamily: string;
  modelVersion: string;
  providerId: ProviderId;
  reportedDate: string;
  sourceName: string;
  sourceUrl: string;
  reasoningEnabled: boolean;
  notes: string;
}

const PROVIDER_OPTIONS: ProviderId[] = [
  "openai",
  "anthropic",
  "gemini",
  "xai",
  "deepseek",
  "meta-llama",
  "mistral",
  "custom",
];

const inputCls =
  "h-9 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 shadow-sm outline-none focus:ring-2 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:ring-neutral-500";
const labelCls =
  "mb-1.5 block text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400";
const thCls =
  "tnum px-3 py-2.5 text-right text-xs font-semibold tracking-wide whitespace-nowrap text-neutral-500 uppercase dark:text-neutral-400";
const thLeftCls =
  "px-3 py-2.5 text-left text-xs font-semibold tracking-wide whitespace-nowrap text-neutral-500 uppercase dark:text-neutral-400";
const tdCls =
  "tnum px-3 py-3 align-top text-sm text-neutral-700 dark:text-neutral-300";

function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value.toFixed(1)}%`;
}

function formatInt(value: number): string {
  return value.toLocaleString("en-US");
}

function formatDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function shortHash(hash: string): string {
  return hash.length > 10 ? `${hash.slice(0, 10)}…` : hash;
}

function overallOf(entry: LeaderboardEntry, mode: ScoreMode): number | null {
  return mode === "raw" ? entry.aggregate.rawWeightedPct : entry.aggregate.normalizedWeightedPct;
}

function benchmarkOf(
  entry: LeaderboardEntry,
  slug: BenchmarkSlug,
  mode: ScoreMode
): number | null {
  const summary = entry.benchmarks[slug];
  if (!summary) return null;
  return mode === "raw" ? summary.accuracyPct : summary.normalizedPct;
}

function DeltaBadge({ delta }: { delta: number }) {
  const positive = delta >= 0;
  const Icon = positive ? TrendingUp : TrendingDown;
  return (
    <Badge variant={positive ? "verified" : "error"}>
      <Icon className="h-3 w-3" aria-hidden />
      <span className="tnum">
        {positive ? "+" : ""}
        {delta.toFixed(1)}%
      </span>
    </Badge>
  );
}

// ---------------------------------------------------------------------------
// Externally reported result form
// ---------------------------------------------------------------------------

const emptyExternalForm: ExternalFormState = {
  modelId: "",
  modelDisplayName: "",
  modelFamily: "",
  modelVersion: "",
  providerId: "openai",
  reportedDate: new Date().toISOString().slice(0, 10),
  sourceName: "",
  sourceUrl: "",
  reasoningEnabled: false,
  notes: "",
};

function ExternalResultForm({
  onSubmitted,
}: {
  onSubmitted: () => void;
}) {
  const [form, setForm] = useState<ExternalFormState>(emptyExternalForm);
  const [scores, setScores] = useState<Partial<Record<BenchmarkSlug, string>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function setField<K extends keyof ExternalFormState>(key: K, value: ExternalFormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    setSaved(false);
    try {
      const parsedScores: ExternalReportedResult["scores"] = {};
      for (const benchmark of BENCHMARKS) {
        const raw = scores[benchmark.slug];
        if (raw === undefined || raw.trim() === "") continue;
        const value = Number(raw);
        if (Number.isNaN(value)) {
          throw new Error(`Score for ${benchmark.shortName} must be a number.`);
        }
        parsedScores[benchmark.slug] = { accuracyPct: value };
      }
      if (Object.keys(parsedScores).length === 0) {
        throw new Error("Enter at least one benchmark score before submitting.");
      }
      if (!form.sourceUrl.trim()) {
        throw new Error("A source URL is required for externally reported results.");
      }
      if (!form.sourceName.trim()) {
        throw new Error("A source name (attribution) is required.");
      }
      const res = await fetch("/api/external-results", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelId: form.modelId.trim(),
          modelDisplayName: form.modelDisplayName.trim(),
          modelFamily: form.modelFamily.trim(),
          modelVersion: form.modelVersion.trim(),
          providerId: form.providerId,
          reportedDate: form.reportedDate,
          sourceName: form.sourceName.trim(),
          sourceUrl: form.sourceUrl.trim(),
          reasoningEnabled: form.reasoningEnabled,
          scores: parsedScores,
          notes: form.notes.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Request failed (${res.status})${body ? `: ${body.slice(0, 200)}` : ""}`);
      }
      setSaved(true);
      setForm(emptyExternalForm);
      setScores({});
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save result.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
        Log a score reported by an external source. These results are shown in
        a separate, clearly labelled section and are never blended with
        independently verified AtlasEval runs. A source URL and attribution
        name are required.
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label htmlFor="ext-model-id" className={labelCls}>Model ID *</label>
          <input id="ext-model-id" className={inputCls} value={form.modelId}
            onChange={(e) => setField("modelId", e.target.value)} placeholder="e.g. gpt-4o" />
        </div>
        <div>
          <label htmlFor="ext-display" className={labelCls}>Display name *</label>
          <input id="ext-display" className={inputCls} value={form.modelDisplayName}
            onChange={(e) => setField("modelDisplayName", e.target.value)} placeholder="e.g. GPT-4o" />
        </div>
        <div>
          <label htmlFor="ext-family" className={labelCls}>Model family</label>
          <input id="ext-family" className={inputCls} value={form.modelFamily}
            onChange={(e) => setField("modelFamily", e.target.value)} placeholder="e.g. GPT-4" />
        </div>
        <div>
          <label htmlFor="ext-version" className={labelCls}>Model version</label>
          <input id="ext-version" className={inputCls} value={form.modelVersion}
            onChange={(e) => setField("modelVersion", e.target.value)} placeholder="e.g. 2024-05-13" />
        </div>
        <div>
          <label htmlFor="ext-provider" className={labelCls}>Provider</label>
          <select id="ext-provider" className={inputCls} value={form.providerId}
            onChange={(e) => setField("providerId", e.target.value as ProviderId)}>
            {PROVIDER_OPTIONS.map((id) => (
              <option key={id} value={id}>{id}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ext-date" className={labelCls}>Reported date *</label>
          <input id="ext-date" type="date" className={inputCls} value={form.reportedDate}
            onChange={(e) => setField("reportedDate", e.target.value)} />
        </div>
        <div>
          <label htmlFor="ext-source-name" className={labelCls}>Source name (attribution) *</label>
          <input id="ext-source-name" className={inputCls} value={form.sourceName}
            onChange={(e) => setField("sourceName", e.target.value)} placeholder="e.g. Artificial Analysis" />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="ext-source-url" className={labelCls}>Source URL *</label>
          <input id="ext-source-url" type="url" className={inputCls} value={form.sourceUrl}
            onChange={(e) => setField("sourceUrl", e.target.value)} placeholder="https://…" />
        </div>
      </div>
      <fieldset>
        <legend className={labelCls}>Benchmark scores (%) — leave blank if not reported</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {BENCHMARKS.map((benchmark) => (
            <div key={benchmark.slug}>
              <label htmlFor={`ext-score-${benchmark.slug}`} className="mb-1 block text-xs text-neutral-600 dark:text-neutral-400">
                {benchmark.shortName}
              </label>
              <input
                id={`ext-score-${benchmark.slug}`}
                type="number"
                min={0}
                max={100}
                step="0.1"
                className={inputCls}
                value={scores[benchmark.slug] ?? ""}
                onChange={(e) =>
                  setScores((prev) => ({ ...prev, [benchmark.slug]: e.target.value }))
                }
                placeholder="—"
              />
            </div>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-neutral-300 accent-neutral-900 dark:border-neutral-700"
            checked={form.reasoningEnabled}
            onChange={(e) => setField("reasoningEnabled", e.target.checked)}
          />
          Reasoning was enabled on the reported run
        </label>
        <div>
          <label htmlFor="ext-notes" className={labelCls}>Notes</label>
          <input id="ext-notes" className={inputCls} value={form.notes}
            onChange={(e) => setField("notes", e.target.value)} placeholder="Optional context" />
        </div>
      </div>
      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
          {error}
        </p>
      ) : null}
      {saved ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
          External result saved. It appears in the externally reported section below.
        </p>
      ) : null}
      <div>
        <Button onClick={() => void handleSubmit()} disabled={submitting}>
          {submitting ? "Saving…" : "Save External Result"}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Leaderboard page
// ---------------------------------------------------------------------------

function SortHeader({
  label,
  sortKey,
  activeKey,
  dir,
  onSort,
  align = "right",
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  dir: "asc" | "desc";
  onSort: (key: SortKey) => void;
  align?: "left" | "right";
}) {
  const active = activeKey === sortKey;
  const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th className={align === "right" ? thCls : thLeftCls}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "inline-flex items-center gap-1 uppercase hover:text-neutral-900 dark:hover:text-neutral-100",
          align === "right" && "flex-row-reverse",
          active && "text-neutral-900 dark:text-neutral-50"
        )}
        aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}
      >
        {label}
        <Icon className="h-3.5 w-3.5" aria-hidden />
      </button>
    </th>
  );
}

export default function LeaderboardPage() {
  const router = useRouter();
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [providerFilter, setProviderFilter] = useState<string>("");
  const [familyFilter, setFamilyFilter] = useState<string>("");
  const [showExternal, setShowExternal] = useState(false);
  const [scoreMode, setScoreMode] = useState<ScoreMode>("normalized");
  const [sortKey, setSortKey] = useState<SortKey>("overall");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [selected, setSelected] = useState<string[]>([]);
  const [showLogForm, setShowLogForm] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (providerFilter) params.set("provider", providerFilter);
        if (familyFilter) params.set("family", familyFilter);
        const qs = params.toString();
        const res = await fetch(qs ? `/api/leaderboard?${qs}` : "/api/leaderboard");
        if (!res.ok) throw new Error(`Leaderboard request failed (${res.status})`);
        const json: LeaderboardResponse = await res.json();
        if (!cancelled) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load leaderboard.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [providerFilter, familyFilter, refreshTick]);

  const sortedEntries = useMemo(() => {
    const entries = [...(data?.entries ?? [])];
    const valueOf = (entry: LeaderboardEntry): number | null =>
      sortKey === "overall" ? overallOf(entry, scoreMode) : benchmarkOf(entry, sortKey, scoreMode);
    entries.sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (av === null && bv === null) return a.rank - b.rank;
      if (av === null) return 1;
      if (bv === null) return -1;
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return entries;
  }, [data, sortKey, sortDir, scoreMode]);

  const distinctHashes = useMemo(() => {
    const fromData = data?.conditionHashes ?? [];
    if (fromData.length > 0) return fromData;
    return [...new Set(sortedEntries.map((e) => e.conditionHash))];
  }, [data, sortedEntries]);

  const mixedConditions = distinctHashes.length > 1;

  function handleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  function toggleSelected(runId: string, checked: boolean) {
    setSelected((prev) =>
      checked ? [...new Set([...prev, runId])] : prev.filter((id) => id !== runId)
    );
  }

  function goCompare() {
    if (selected.length === 0) return;
    router.push(`/compare?runIds=${selected.join(",")}`);
  }

  const externalResults = data?.externalResults ?? [];
  const providers = data?.availableProviders ?? PROVIDER_OPTIONS;
  const families = data?.availableFamilies ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Leaderboard"
        title="Verified model rankings"
        description="Independently verified AtlasEval runs only. Externally reported scores are kept in a separate section and are never blended into these rankings."
        actions={
          <Button variant="secondary" onClick={() => setShowLogForm((v) => !v)}>
            {showLogForm ? "Hide Form" : "Log Externally Reported Result"}
          </Button>
        }
      />

      <PublishedBenchmarksSection />

      {showLogForm ? (
        <Card>
          <CardHeader>
            <CardTitle>Log Externally Reported Result</CardTitle>
            <CardDescription>
              Saved separately and labelled as external. Never merged with
              verified rankings.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ExternalResultForm onSubmitted={() => setRefreshTick((t) => t + 1)} />
          </CardContent>
        </Card>
      ) : null}

      {error ? (
        <Card className="border-red-200 dark:border-red-900">
          <CardContent className="flex items-start gap-3 pt-5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" aria-hidden />
            <div>
              <p className="font-medium text-red-700 dark:text-red-300">
                Could not load leaderboard
              </p>
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{error}</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardContent className="pt-5">
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-44">
              <label htmlFor="lb-provider" className={labelCls}>Provider</label>
              <select id="lb-provider" className={inputCls} value={providerFilter}
                onChange={(e) => setProviderFilter(e.target.value)}>
                <option value="">All providers</option>
                {providers.map((id) => (
                  <option key={id} value={id}>{id}</option>
                ))}
              </select>
            </div>
            <div className="w-44">
              <label htmlFor="lb-family" className={labelCls}>Model family</label>
              <select id="lb-family" className={inputCls} value={familyFilter}
                onChange={(e) => setFamilyFilter(e.target.value)}>
                <option value="">All families</option>
                {families.map((family) => (
                  <option key={family} value={family}>{family}</option>
                ))}
              </select>
            </div>
            <fieldset>
              <legend className={labelCls}>Score display</legend>
              <div className="flex gap-2">
                <Button size="sm" variant={scoreMode === "normalized" ? "primary" : "secondary"}
                  onClick={() => setScoreMode("normalized")}>
                  Chance-Adjusted
                </Button>
                <Button size="sm" variant={scoreMode === "raw" ? "primary" : "secondary"}
                  onClick={() => setScoreMode("raw")}>
                  Raw Accuracy
                </Button>
              </div>
            </fieldset>
            <label className="flex items-center gap-2 pb-2 text-sm text-neutral-700 dark:text-neutral-300">
              <input type="checkbox" className="h-4 w-4 rounded border-neutral-300 accent-neutral-900 dark:border-neutral-700"
                checked={showExternal} onChange={(e) => setShowExternal(e.target.checked)} />
              Show externally reported results
            </label>
            {selected.length > 0 ? (
              <Button onClick={goCompare} className="ml-auto">
                <Scale className="h-4 w-4" aria-hidden />
                Compare Selected ({selected.length})
              </Button>
            ) : null}
          </div>
          {mixedConditions ? (
            <p className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Displayed runs used {distinctHashes.length} different evaluation
                conditions ({distinctHashes.map(shortHash).join(", ")}). Scores
                from different conditions are not strictly equivalent — open{" "}
                <Link href="/compare" className="font-medium underline underline-offset-4">
                  Model Comparison
                </Link>{" "}
                to check compatibility before ranking.
              </span>
            </p>
          ) : distinctHashes.length === 1 ? (
            <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
              Single evaluation condition:{" "}
              <span className="font-mono">{shortHash(distinctHashes[0] ?? "")}</span>
            </p>
          ) : null}
        </CardContent>
      </Card>

      {loading && !data ? (
        <p className="py-16 text-center text-sm text-neutral-500 dark:text-neutral-400">
          Loading leaderboard…
        </p>
      ) : null}

      {sortedEntries.length === 0 && !loading ? (
        <EmptyState
          title="No verified runs yet"
          description="Complete an evaluation to populate the leaderboard. Verified rankings appear here only after a run finishes scoring."
          action={
            <Link href="/evaluate">
              <Button>Run First Evaluation</Button>
            </Link>
          }
        />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px]">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800">
                  <th className={thLeftCls} aria-label="Select for comparison" />
                  <th className={thLeftCls}>Rank</th>
                  <th className={thLeftCls}>Model</th>
                  <SortHeader label="Overall Score (95% CI)" sortKey="overall"
                    activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                  {BENCHMARKS.map((benchmark) => (
                    <SortHeader key={benchmark.slug} label={benchmark.shortName}
                      sortKey={benchmark.slug} activeKey={sortKey} dir={sortDir}
                      onSort={handleSort} />
                  ))}
                  <th className={thCls}>Sample N</th>
                  <th className={thCls}>Date</th>
                  <th className={thCls}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedEntries.map((entry) => {
                  const overall = overallOf(entry, scoreMode);
                  const ci = entry.aggregate.ci95;
                  const isSelected = selected.includes(entry.runId);
                  return (
                    <tr
                      key={entry.runId}
                      className={cn(
                        "border-b border-neutral-100 last:border-0 dark:border-neutral-800/60",
                        isSelected && "bg-neutral-50 dark:bg-neutral-800/40"
                      )}
                    >
                      <td className="px-3 py-3 align-top">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-neutral-300 accent-neutral-900 dark:border-neutral-700"
                          checked={isSelected}
                          onChange={(e) => toggleSelected(entry.runId, e.target.checked)}
                          aria-label={`Select ${entry.modelDisplayName} for comparison`}
                        />
                      </td>
                      <td className="tnum px-3 py-3 align-top text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                        {entry.rank}
                      </td>
                      <td className="px-3 py-3 align-top text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/reports/${entry.runId}`}
                            className="font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                          >
                            {entry.modelDisplayName}
                          </Link>
                          <Badge variant="verified">verified</Badge>
                          {entry.reasoningEnabled ? (
                            <Badge variant="info">reasoning</Badge>
                          ) : null}
                          {entry.historicalDeltaPct !== null ? (
                            <DeltaBadge delta={entry.historicalDeltaPct} />
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                          {entry.modelFamily}
                          {entry.modelVersion ? ` · ${entry.modelVersion}` : ""} · {entry.providerId}
                        </p>
                        <p className="mt-0.5 font-mono text-xs text-neutral-400 dark:text-neutral-500">
                          cond {shortHash(entry.conditionHash)}
                        </p>
                        {!entry.aggregate.isFullCoverage ? (
                          <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">
                            Partial coverage ({entry.aggregate.coveragePct.toFixed(0)}% of weight)
                          </p>
                        ) : null}
                      </td>
                      <td className="tnum px-3 py-3 text-right align-top text-sm font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-50">
                        {formatPct(overall)}
                        {ci ? (
                          <span className="block text-xs font-normal text-neutral-500 dark:text-neutral-400">
                            [{ci.lower.toFixed(1)}–{ci.upper.toFixed(1)}]
                          </span>
                        ) : null}
                      </td>
                      {BENCHMARKS.map((benchmark) => {
                        const value = benchmarkOf(entry, benchmark.slug, scoreMode);
                        const summary = entry.benchmarks[benchmark.slug];
                        return (
                          <td key={benchmark.slug} className="tnum px-3 py-3 text-right align-top text-sm whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                            {formatPct(value)}
                            {summary ? (
                              <span className="block text-xs text-neutral-400 dark:text-neutral-500">
                                n={formatInt(summary.total)}
                              </span>
                            ) : null}
                          </td>
                        );
                      })}
                      <td className="tnum px-3 py-3 text-right align-top text-sm whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                        {formatInt(entry.totalSampleSize)}
                      </td>
                      <td className="tnum px-3 py-3 text-right align-top text-sm whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                        {formatDate(entry.evaluatedAt)}
                      </td>
                      <td className="px-3 py-3 text-right align-top whitespace-nowrap">
                        <Link
                          href={`/reports/${entry.runId}`}
                          className="text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                        >
                          Report
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="px-5 py-3 text-xs text-neutral-500 dark:text-neutral-400">
            {scoreMode === "normalized"
              ? "Scores are chance-adjusted (guessing scores 0). Intervals are 95% Wilson intervals; overlapping intervals are not meaningfully separated."
              : "Scores are raw accuracy percentages. Switch to Chance-Adjusted to remove the multiple-choice guessing baseline."}
          </p>
        </Card>
      )}

      {showExternal ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Externally Reported Results</CardTitle>
              <Badge variant="external">external — not verified</Badge>
            </div>
            <CardDescription>
              Scores published by third parties, shown with attribution and a
              link to the source. They use unknown conditions and are never
              ranked alongside verified runs above.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {externalResults.length === 0 ? (
              <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
                No externally reported results logged yet. Use the form above
                to add one with a source URL and attribution.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[880px]">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800">
                      <th className={thLeftCls}>Model</th>
                      {BENCHMARKS.map((benchmark) => (
                        <th key={benchmark.slug} className={thCls}>
                          {benchmark.shortName}
                        </th>
                      ))}
                      <th className={thLeftCls}>Source</th>
                      <th className={thCls}>Reported</th>
                    </tr>
                  </thead>
                  <tbody>
                    {externalResults.map((result) => (
                      <tr
                        key={result.id}
                        className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                      >
                        <td className="px-3 py-3 align-top text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-neutral-900 dark:text-neutral-50">
                              {result.modelDisplayName}
                            </span>
                            <Badge variant="external">external</Badge>
                            {result.reasoningEnabled ? (
                              <Badge variant="info">reasoning</Badge>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                            {result.modelFamily}
                            {result.modelVersion ? ` · ${result.modelVersion}` : ""} ·{" "}
                            {result.providerId}
                          </p>
                          {result.notes ? (
                            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                              {result.notes}
                            </p>
                          ) : null}
                        </td>
                        {BENCHMARKS.map((benchmark) => {
                          const score = result.scores[benchmark.slug];
                          return (
                            <td key={benchmark.slug} className={tdCls + " text-right whitespace-nowrap"}>
                              {score ? formatPct(score.accuracyPct) : "—"}
                            </td>
                          );
                        })}
                        <td className="px-3 py-3 align-top text-sm whitespace-nowrap">
                          <a
                            href={result.sourceUrl}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                          >
                            {result.sourceName}
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                          </a>
                        </td>
                        <td className={tdCls + " text-right whitespace-nowrap"}>
                          {formatDate(result.reportedDate)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
              Benchmark weights for reference:{" "}
              {BENCHMARKS.map((b) => `${BENCHMARK_MAP[b.slug].shortName} ${(b.weight * 100).toFixed(0)}%`).join(" · ")}.
              External sources may use different weights or conditions.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {selected.length >= 2 ? (
        <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-full border border-neutral-300 bg-white px-4 py-2 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
            <span className="tnum text-sm font-medium text-neutral-800 dark:text-neutral-100">
              {selected.length} selected
            </span>
            <Button size="sm" onClick={goCompare}>
              <Scale className="h-4 w-4" aria-hidden />
              Compare Selected ({selected.length})
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
              Clear
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}





