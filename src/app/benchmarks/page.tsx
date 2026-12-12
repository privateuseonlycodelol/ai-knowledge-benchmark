"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileUp,
  RefreshCw,
  Search,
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
} from "@/components/ui/primitives";
import { BENCHMARK_MAP, BENCHMARK_SLUGS } from "@/lib/domain/benchmarks";
import {
  CATEGORY_MAP,
  EVALUATION_CATEGORIES,
  EVIDENCE_TIER_LABELS,
} from "@/lib/domain/categories";
import type {
  BenchmarkDefinition,
  BenchmarkItem,
  BenchmarkSlug,
  DatasetVersionRecord,
  EvaluationCategory,
  EvidenceTier,
} from "@/lib/domain/types";

interface BenchmarkListEntry {
  definition: BenchmarkDefinition;
  versions: DatasetVersionRecord[];
  latestVersion: DatasetVersionRecord | null;
  categoryCounts: Record<string, number>;
  evidenceTierCounts: Record<string, number>;
}

interface BenchmarksResponse {
  benchmarks: BenchmarkListEntry[];
}

interface ItemsResponse {
  version: DatasetVersionRecord | null;
  items: BenchmarkItem[];
  total: number;
}

const inputCls =
  "h-9 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 shadow-sm outline-none focus:ring-2 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:ring-neutral-500";
const labelCls =
  "mb-1.5 block text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400";

const TIER_ORDER: EvidenceTier[] = [
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
];

function tierBadgeVariant(tier: EvidenceTier): "verified" | "info" | "warning" {
  if (tier === "authoritative_fact") return "verified";
  if (tier === "measured_index") return "info";
  return "warning";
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
    hour: "numeric",
    minute: "2-digit",
  });
}

function shortChecksum(sha256: string): string {
  return sha256.length > 16 ? `${sha256.slice(0, 16)}…` : sha256;
}

function statusMessage(ok: boolean, text: string): { variant: "verified" | "error"; text: string } {
  return { variant: ok ? "verified" : "error", text };
}

// ---------------------------------------------------------------------------
// Dataset Item Inspector
// ---------------------------------------------------------------------------

const PAGE_SIZE = 25;

function ItemInspector({ benchmarks }: { benchmarks: BenchmarkListEntry[] }) {
  const [slug, setSlug] = useState<BenchmarkSlug>("flight-routing");
  const [category, setCategory] = useState<string>("");
  const [evidenceTier, setEvidenceTier] = useState<string>("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<ItemsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const entry = benchmarks.find((b) => b.definition.slug === slug);
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        params.set("limit", String(PAGE_SIZE));
        params.set("offset", String(offset));
        if (category) params.set("category", category);
        if (evidenceTier) params.set("evidenceTier", evidenceTier);
        const res = await fetch(`/api/benchmarks/${slug}/items?${params.toString()}`);
        if (!res.ok) throw new Error(`Items request failed (${res.status})`);
        const json: ItemsResponse = await res.json();
        if (!cancelled) setData(json);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load items.");
          setData(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [slug, category, evidenceTier, offset]);

  function changeFilters(nextSlug: BenchmarkSlug, nextCategory: string, nextTier: string) {
    setSlug(nextSlug);
    setCategory(nextCategory);
    setEvidenceTier(nextTier);
    setOffset(0);
    setExpandedId(null);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Search className="h-5 w-5 text-neutral-400" aria-hidden />
          Dataset Item Inspector
        </CardTitle>
        <CardDescription>
          Inspect exact upstream items from the latest synced version: question,
          options, gold answer, category, evidence tier, and metadata.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-5 grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="inspector-benchmark" className={labelCls}>Benchmark</label>
            <select id="inspector-benchmark" className={inputCls} value={slug}
              onChange={(e) => changeFilters(e.target.value as BenchmarkSlug, category, evidenceTier)}>
              {benchmarks.map((b) => (
                <option key={b.definition.slug} value={b.definition.slug}>
                  {b.definition.shortName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="inspector-category" className={labelCls}>Category</label>
            <select id="inspector-category" className={inputCls} value={category}
              onChange={(e) => changeFilters(slug, e.target.value, evidenceTier)}>
              <option value="">All categories</option>
              {EVALUATION_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="inspector-tier" className={labelCls}>Evidence tier</label>
            <select id="inspector-tier" className={inputCls} value={evidenceTier}
              onChange={(e) => changeFilters(slug, category, e.target.value)}>
              <option value="">All tiers</option>
              {TIER_ORDER.map((tier) => (
                <option key={tier} value={tier}>{EVIDENCE_TIER_LABELS[tier]}</option>
              ))}
            </select>
          </div>
        </div>

        {error ? (
          <p className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        ) : null}

        {loading && !data ? (
          <p className="py-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
            Loading items…
          </p>
        ) : data && data.items.length === 0 ? (
          <p className="py-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
            {entry?.latestVersion
              ? "No items match these filters in the latest synced version."
              : "This benchmark has not been synced yet. Use Sync Live Open Data above, then inspect items here."}
          </p>
        ) : (
          <>
            <p className="tnum mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              Showing{" "}
              {data ? Math.min(offset + PAGE_SIZE, total) : 0} of {formatInt(total)} items
              {data?.version ? (
                <>
                  {" "}· version{" "}
                  <span className="font-mono">{data.version.version}</span> (
                  <span className="font-mono">{shortChecksum(data.version.sha256)}</span>)
                </>
              ) : null}
              {loading ? " · refreshing…" : ""}
            </p>
            <div className="space-y-3">
              {(data?.items ?? []).map((item) => {
                const expanded = expandedId === item.id;
                return (
                  <div
                    key={item.id}
                    className="rounded-lg border border-neutral-200 px-4 py-3 dark:border-neutral-800"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-neutral-900 dark:text-neutral-50">
                          {item.question}
                        </p>
                        <p className="mt-1 font-mono text-xs break-all text-neutral-500 dark:text-neutral-400">
                          {item.upstreamId}
                        </p>
                      </div>
                      <Badge variant={tierBadgeVariant(item.evidenceTier)}>
                        {EVIDENCE_TIER_LABELS[item.evidenceTier]}
                      </Badge>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                      <span>
                        Category:{" "}
                        <span className="font-medium text-neutral-700 dark:text-neutral-200">
                          {CATEGORY_MAP[item.category]?.label ?? item.category}
                        </span>
                      </span>
                      {item.cityFocus || item.countryFocus ? (
                        <span>
                          Focus:{" "}
                          <span className="font-medium text-neutral-700 dark:text-neutral-200">
                            {[item.cityFocus, item.countryFocus].filter(Boolean).join(", ")}
                          </span>
                        </span>
                      ) : null}
                      <span>
                        Format: <span className="font-medium text-neutral-700 dark:text-neutral-200">{item.format}</span>
                      </span>
                      <span>
                        Gold:{" "}
                        <span className="tnum font-medium text-neutral-700 dark:text-neutral-200">
                          {item.goldAnswer}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      className="mt-2 text-xs font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                      onClick={() => setExpandedId(expanded ? null : item.id)}
                      aria-expanded={expanded}
                    >
                      {expanded ? "Hide details" : "Show options & metadata"}
                    </button>
                    {expanded ? (
                      <div className="mt-3 space-y-3 border-t border-neutral-100 pt-3 dark:border-neutral-800">
                        {item.options && item.options.length > 0 ? (
                          <div>
                            <p className="mb-1 text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                              Options
                            </p>
                            <ol className="list-decimal space-y-1 pl-5 text-sm text-neutral-700 dark:text-neutral-300">
                              {item.options.map((option, index) => (
                                <li key={index}>{option}</li>
                              ))}
                            </ol>
                          </div>
                        ) : null}
                        {item.goldAliases.length > 0 ? (
                          <p className="text-sm text-neutral-600 dark:text-neutral-300">
                            <span className="font-medium">Accepted aliases: </span>
                            {item.goldAliases.join(", ")}
                          </p>
                        ) : null}
                        {item.numericTolerance ? (
                          <p className="tnum text-sm text-neutral-600 dark:text-neutral-300">
                            <span className="font-medium">Numeric tolerance: </span>
                            target {item.numericTolerance.target}
                            {item.numericTolerance.unit ? ` ${item.numericTolerance.unit}` : ""}
                            {item.numericTolerance.absTolerance !== undefined
                              ? `, ±${item.numericTolerance.absTolerance} absolute`
                              : ""}
                            {item.numericTolerance.relTolerance !== undefined
                              ? `, ±${(item.numericTolerance.relTolerance * 100).toFixed(0)}% relative`
                              : ""}
                          </p>
                        ) : null}
                        <div>
                          <p className="mb-1 text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                            Metadata
                          </p>
                          <pre className="overflow-x-auto rounded-lg bg-neutral-950 px-3 py-2 font-mono text-xs text-neutral-100 dark:bg-neutral-900">
                            {JSON.stringify(item.metadata, null, 2)}
                          </pre>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <div className="mt-4 flex items-center justify-between">
              <Button size="sm" variant="secondary" disabled={offset <= 0 || loading}
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}>
                Previous
              </Button>
              <span className="tnum text-xs text-neutral-500 dark:text-neutral-400">
                Page {Math.floor(offset / PAGE_SIZE) + 1} of {pageCount}
              </span>
              <Button size="sm" variant="secondary"
                disabled={offset + PAGE_SIZE >= total || loading}
                onClick={() => setOffset((o) => o + PAGE_SIZE)}>
                Next
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Import JSONL panel
// ---------------------------------------------------------------------------

function ImportPanel({
  benchmarks,
  onImported,
}: {
  benchmarks: BenchmarkListEntry[];
  onImported: () => void;
}) {
  const [slug, setSlug] = useState<BenchmarkSlug>("urban-transit-layout");
  const [jsonl, setJsonl] = useState("");
  const [version, setVersion] = useState("");
  const [source, setSource] = useState("");
  const [split, setSplit] = useState("");
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleImport() {
    if (!jsonl.trim()) {
      setFeedback({ ok: false, text: "Paste JSONL content or choose a .jsonl file first." });
      return;
    }
    setImporting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/benchmarks/${slug}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonl,
          ...(version.trim() ? { version: version.trim() } : {}),
          ...(source.trim() ? { source: source.trim() } : {}),
          ...(split.trim() ? { split: split.trim() } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Import failed (${res.status})${body ? `: ${body.slice(0, 300)}` : ""}`);
      }
      const payload: { version: DatasetVersionRecord } = await res.json();
      setFeedback({
        ok: true,
        text: `Imported ${formatInt(payload.version.itemCount)} items as version ${payload.version.version} (sha256 ${shortChecksum(payload.version.sha256)}).`,
      });
      onImported();
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Import failed.",
      });
    } finally {
      setImporting(false);
    }
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    setJsonl(text);
    setFeedback({ ok: true, text: `Loaded ${file.name} (${formatInt(text.length)} characters). Review, then import.` });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileUp className="h-5 w-5 text-neutral-400" aria-hidden />
          Import JSONL Dataset
        </CardTitle>
        <CardDescription>
          For curated local and urban-quality datasets that have no live sync —
          PeopleForBikes, ITDP, OECD Metro, Wikivoyage, or your own versioned
          JSONL. One JSON object per line, following the benchmark item shape.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 sm:grid-cols-4">
          <div>
            <label htmlFor="import-benchmark" className={labelCls}>Target benchmark</label>
            <select id="import-benchmark" className={inputCls} value={slug}
              onChange={(e) => setSlug(e.target.value as BenchmarkSlug)}>
              {benchmarks.map((b) => (
                <option key={b.definition.slug} value={b.definition.slug}>
                  {b.definition.shortName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="import-version" className={labelCls}>Version (optional)</label>
            <input id="import-version" className={inputCls} value={version}
              onChange={(e) => setVersion(e.target.value)} placeholder="e.g. 2026.1-copenhagen" />
          </div>
          <div>
            <label htmlFor="import-source" className={labelCls}>Source (optional)</label>
            <input id="import-source" className={inputCls} value={source}
              onChange={(e) => setSource(e.target.value)} placeholder="e.g. ITDP City Ranking" />
          </div>
          <div>
            <label htmlFor="import-split" className={labelCls}>Split (optional)</label>
            <input id="import-split" className={inputCls} value={split}
              onChange={(e) => setSplit(e.target.value)} placeholder="e.g. curated" />
          </div>
        </div>
        <div className="mt-4">
          <label htmlFor="import-jsonl" className={labelCls}>JSONL content</label>
          <textarea
            id="import-jsonl"
            className="min-h-40 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono text-xs text-neutral-900 shadow-sm outline-none focus:ring-2 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:ring-neutral-500"
            value={jsonl}
            onChange={(e) => setJsonl(e.target.value)}
            placeholder={'{"upstreamId":"…","question":"…","goldAnswer":"…","category":"city-layout-quality","evidenceTier":"curated_rubric"}'}
            spellCheck={false}
          />
          <p className="tnum mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            {jsonl.trim() ? `${jsonl.split("\n").filter((l) => l.trim()).length} non-empty lines` : "No content yet."}
          </p>
        </div>
        {feedback ? (
          <p
            className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
              feedback.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300"
                : "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300"
            }`}
            role="status"
          >
            {feedback.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            )}
            {feedback.text}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={() => void handleImport()} disabled={importing}>
            <FileUp className="h-4 w-4" aria-hidden />
            {importing ? "Importing…" : "Import Dataset"}
          </Button>
          <label className="text-sm text-neutral-600 dark:text-neutral-400">
            or choose a{" "}
            <span className="font-mono text-xs">.jsonl</span> file:{" "}
            <input
              type="file"
              accept=".jsonl,application/json,text/plain"
              className="mt-1 block text-xs sm:inline sm:mt-0"
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />
          </label>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Benchmarks page
// ---------------------------------------------------------------------------

const SYNC_LIMIT_OPTIONS = [20, 40, 60] as const;

export default function BenchmarksPage() {
  const [benchmarks, setBenchmarks] = useState<BenchmarkListEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncLimits, setSyncLimits] = useState<Partial<Record<BenchmarkSlug, number>>>({});
  const [syncingSlug, setSyncingSlug] = useState<BenchmarkSlug | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<
    Partial<Record<BenchmarkSlug, { ok: boolean; text: string }>>
  >({});
  const [refreshTick, setRefreshTick] = useState(0);
  const [syncAllLimit, setSyncAllLimit] = useState(20);
  const [syncAllRunning, setSyncAllRunning] = useState(false);
  const [syncAllProgress, setSyncAllProgress] = useState<string | null>(null);
  const [syncAllFeedback, setSyncAllFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/benchmarks");
        if (!res.ok) throw new Error(`Benchmarks request failed (${res.status})`);
        const json: BenchmarksResponse = await res.json();
        if (!cancelled) {
          setBenchmarks(json.benchmarks);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load benchmarks.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const syncedCount = useMemo(
    () => benchmarks.filter((b) => (b.latestVersion?.itemCount ?? 0) > 0).length,
    [benchmarks]
  );

  async function handleSyncAll() {
    if (syncAllRunning) return;
    setSyncAllRunning(true);
    setSyncAllFeedback(null);
    let okCount = 0;
    const failures: string[] = [];
    try {
      for (const [index, slug] of BENCHMARK_SLUGS.entries()) {
        const definition = BENCHMARK_MAP[slug];
        const label = definition?.name ?? slug;
        setSyncAllProgress(`Syncing ${index + 1}/6: ${label}...`);
        setSyncingSlug(slug);
        try {
          const res = await fetch(`/api/benchmarks/${slug}/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ limit: syncAllLimit }),
          });
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            throw new Error(
              `Sync failed (${res.status})${body ? `: ${body.slice(0, 200)}` : ""}`
            );
          }
          const payload: { version: DatasetVersionRecord } = await res.json();
          okCount += 1;
          setSyncFeedback((prev) => ({
            ...prev,
            [slug]: statusMessage(
              true,
              `Synced ${formatInt(payload.version.itemCount)} items · version ${payload.version.version} · sha256 ${shortChecksum(payload.version.sha256)}`
            ),
          }));
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Sync failed.";
          failures.push(`${definition?.shortName ?? slug}: ${message}`);
          setSyncFeedback((prev) => ({
            ...prev,
            [slug]: statusMessage(false, message),
          }));
        }
      }
      setRefreshTick((t) => t + 1);
      setSyncAllFeedback(
        failures.length === 0
          ? {
              ok: true,
              text: `All 6 benchmarks synced (${okCount}/6) with a limit of ${syncAllLimit} items each.`,
            }
          : {
              ok: false,
              text: `Synced ${okCount}/6 benchmarks. Failed: ${failures.join("; ")}`,
            }
      );
    } finally {
      setSyncAllProgress(null);
      setSyncingSlug(null);
      setSyncAllRunning(false);
    }
  }

  async function handleSync(slug: BenchmarkSlug) {
    if (syncAllRunning) return;
    const limit = syncLimits[slug] ?? 40;
    setSyncingSlug(slug);
    setSyncFeedback((prev) => ({ ...prev, [slug]: undefined }));
    try {
      const res = await fetch(`/api/benchmarks/${slug}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Sync failed (${res.status})${body ? `: ${body.slice(0, 300)}` : ""}`);
      }
      const payload: { version: DatasetVersionRecord } = await res.json();
      setSyncFeedback((prev) => ({
        ...prev,
        [slug]: statusMessage(
          true,
          `Synced ${formatInt(payload.version.itemCount)} items · version ${payload.version.version} · sha256 ${shortChecksum(payload.version.sha256)}`
        ),
      }));
      setRefreshTick((t) => t + 1);
    } catch (err) {
      setSyncFeedback((prev) => ({
        ...prev,
        [slug]: statusMessage(
          false,
          err instanceof Error ? err.message : "Sync failed."
        ),
      }));
    } finally {
      setSyncingSlug(null);
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Benchmarks &amp; datasets"
        title="Benchmarks &amp; Dataset Management"
        description="All six City &amp; Travel suites with weights, evidence tiers, live sources, and limitations. Sync open data to create a versioned, checksummed dataset, or import a curated JSONL file."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-36">
              <label htmlFor="sync-all-limit" className={labelCls}>
                Per-benchmark limit
              </label>
              <select
                id="sync-all-limit"
                className={inputCls}
                value={syncAllLimit}
                disabled={syncAllRunning}
                onChange={(e) => setSyncAllLimit(Number(e.target.value))}
              >
                {SYNC_LIMIT_OPTIONS.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
            </div>
            <Button onClick={() => void handleSyncAll()} disabled={syncAllRunning || loading}>
              <RefreshCw className={`h-4 w-4 ${syncAllRunning ? "animate-spin" : ""}`} aria-hidden />
              {syncAllRunning ? "Syncing all…" : "Sync All 6 Benchmarks"}
            </Button>
          </div>
        }
      >
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge variant="neutral">
            <span className="tnum">{syncedCount} of {benchmarks.length || 6} synced</span>
          </Badge>
          <Badge variant="verified">SHA-256 versioned snapshots</Badge>
        </div>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
          Syncing downloads real open-data questions from OpenFlights,
          Open-Meteo, World Bank, Wikidata, and OpenStreetMap into your
          local database.
        </p>
        {syncAllProgress ? (
          <p className="mt-2 text-sm font-medium text-neutral-900 dark:text-neutral-50" role="status" aria-live="polite">
            {syncAllProgress}
          </p>
        ) : null}
        {syncAllFeedback ? (
          <p
            className={`mt-2 flex max-w-3xl items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
              syncAllFeedback.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300"
                : "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300"
            }`}
            role="status"
          >
            {syncAllFeedback.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            )}
            {syncAllFeedback.text}
          </p>
        ) : null}
      </PageHeader>

      {error ? (
        <Card className="border-red-200 dark:border-red-900">
          <CardContent className="flex items-start gap-3 pt-5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" aria-hidden />
            <div>
              <p className="font-medium text-red-700 dark:text-red-300">
                Could not load benchmarks
              </p>
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{error}</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {loading && benchmarks.length === 0 ? (
        <p className="py-16 text-center text-sm text-neutral-500 dark:text-neutral-400">
          Loading benchmarks…
        </p>
      ) : null}

      <div className="space-y-6">
        {benchmarks.map((entry) => {
          const def = entry.definition;
          const latest = entry.latestVersion;
          const syncing = syncingSlug === def.slug;
          const feedback = syncFeedback[def.slug];
          const limit = syncLimits[def.slug] ?? 40;
          const definition = BENCHMARK_MAP[def.slug] ?? def;
          return (
            <Card key={def.slug}>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle>{def.name}</CardTitle>
                    <p className="mt-1 font-mono text-xs text-neutral-400 dark:text-neutral-500">
                      {def.slug}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={tierBadgeVariant(def.evidenceTier)}>
                      {EVIDENCE_TIER_LABELS[def.evidenceTier]}
                    </Badge>
                    <Badge variant="neutral">
                      <span className="tnum">Weight {(def.weight * 100).toFixed(0)}%</span>
                    </Badge>
                    <Badge variant="neutral">{def.format}</Badge>
                    {def.liveSyncSupported ? (
                      <Badge variant="verified">live sync</Badge>
                    ) : (
                      <Badge variant="warning">import only</Badge>
                    )}
                  </div>
                </div>
                <CardDescription>{def.description}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-5 lg:grid-cols-2">
                  <div>
                    <h4 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                      Live data sources
                    </h4>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                      {def.dataSources.map((source) => (
                        <li key={source}>{source}</li>
                      ))}
                    </ul>
                    <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-300">
                      <span className="font-medium text-neutral-900 dark:text-neutral-100">
                        Official source:{" "}
                      </span>
                      <span className="break-words">{def.officialSource}</span>
                    </p>
                    <p className="tnum mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                      Chance baseline {(def.chanceBaseline * 100).toFixed(0)}% · {def.license}
                    </p>
                    <h4 className="mt-4 text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                      Limitations
                    </h4>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                      {definition.limitations.map((limitation) => (
                        <li key={limitation}>{limitation}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                      Latest dataset version
                    </h4>
                    {latest ? (
                      <dl className="mt-2 space-y-2 text-sm">
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-neutral-500 dark:text-neutral-400">Version</dt>
                          <dd className="tnum font-mono text-xs font-medium text-neutral-900 dark:text-neutral-50">
                            {latest.version}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-neutral-500 dark:text-neutral-400">Items</dt>
                          <dd className="tnum font-medium text-neutral-900 dark:text-neutral-50">
                            {formatInt(latest.itemCount)}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-neutral-500 dark:text-neutral-400">SHA-256</dt>
                          <dd className="tnum max-w-56 truncate font-mono text-xs text-neutral-700 dark:text-neutral-300" title={latest.sha256}>
                            {latest.sha256}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-neutral-500 dark:text-neutral-400">Source / split</dt>
                          <dd className="text-right text-neutral-700 dark:text-neutral-300">
                            {latest.source} · {latest.split}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-neutral-500 dark:text-neutral-400">Imported</dt>
                          <dd className="tnum text-neutral-700 dark:text-neutral-300">
                            {formatDate(latest.importedAt)}
                          </dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="mt-2 flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300">
                        <Database className="h-4 w-4 shrink-0" aria-hidden />
                        Not synced yet. Sync live open data to create the first version.
                      </p>
                    )}
                    <div className="mt-4">
                      <h4 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                        Synced composition
                      </h4>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <div className="rounded-lg border border-neutral-200 px-3 py-2 dark:border-neutral-800">
                          <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                            By evidence tier
                          </p>
                          {TIER_ORDER.map((tier) => (
                            <p key={tier} className="tnum mt-1 flex items-center justify-between text-sm text-neutral-700 dark:text-neutral-300">
                              <span>{EVIDENCE_TIER_LABELS[tier]}</span>
                              <span className="font-medium">
                                {formatInt(entry.evidenceTierCounts[tier] ?? 0)}
                              </span>
                            </p>
                          ))}
                        </div>
                        <div className="rounded-lg border border-neutral-200 px-3 py-2 dark:border-neutral-800">
                          <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                            Top categories
                          </p>
                          {EVALUATION_CATEGORIES.slice(0, 4).map((category) => (
                            <p key={category.id} className="tnum mt-1 flex items-center justify-between text-sm text-neutral-700 dark:text-neutral-300">
                              <span className="truncate">{category.shortLabel}</span>
                              <span className="font-medium">
                                {formatInt(entry.categoryCounts[category.id] ?? 0)}
                              </span>
                            </p>
                          ))}
                        </div>
                      </div>
                    </div>
                    {entry.versions.length > 1 ? (
                      <p className="tnum mt-3 text-xs text-neutral-500 dark:text-neutral-400">
                        {entry.versions.length} versions recorded. Evaluations pin
                        the exact version they used.
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="mt-5 border-t border-neutral-100 pt-4 dark:border-neutral-800">
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="w-36">
                      <label htmlFor={`sync-limit-${def.slug}`} className={labelCls}>
                        Item limit
                      </label>
                      <select
                        id={`sync-limit-${def.slug}`}
                        className={inputCls}
                        value={limit}
                        disabled={syncing || !def.liveSyncSupported}
                        onChange={(e) =>
                          setSyncLimits((prev) => ({
                            ...prev,
                            [def.slug]: Number(e.target.value),
                          }))
                        }
                      >
                        {SYNC_LIMIT_OPTIONS.map((option) => (
                          <option key={option} value={option}>{option}</option>
                        ))}
                      </select>
                    </div>
                    <Button
                      onClick={() => void handleSync(def.slug)}
                      disabled={syncing || syncAllRunning || !def.liveSyncSupported}
                    >
                      <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} aria-hidden />
                      {syncing ? "Syncing…" : "Sync Live Open Data"}
                    </Button>
                    {!def.liveSyncSupported ? (
                      <span className="pb-2 text-xs text-neutral-500 dark:text-neutral-400">
                        Live sync is not supported for this benchmark — use the
                        JSONL import panel below.
                      </span>
                    ) : null}
                  </div>
                  {feedback ? (
                    <p
                      className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
                        feedback.ok
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300"
                      }`}
                      role="status"
                    >
                      {feedback.ok ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      )}
                      {feedback.text}
                    </p>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          );
        })}

        {benchmarks.length === 0 && !loading ? (
          <EmptyState
            icon={<Database className="h-10 w-10" aria-hidden />}
            title="No benchmarks returned"
            description="The server returned no benchmark definitions. Check that the API is running, then refresh."
          />
        ) : null}
      </div>

      {benchmarks.length > 0 ? (
        <ImportPanel
          benchmarks={benchmarks}
          onImported={() => setRefreshTick((t) => t + 1)}
        />
      ) : null}

      {benchmarks.length > 0 ? <ItemInspector benchmarks={benchmarks} /> : null}

      <Card>
        <CardHeader>
          <CardTitle>How syncing and imports work</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
            <li>
              <span className="font-medium text-neutral-900 dark:text-neutral-100">Sync</span>{" "}
              fetches live open data (OpenFlights, Wikidata, Overpass, ERA5,
              World Bank, REST Countries), generates items parametrically, and
              stores a new version with a SHA-256 checksum. Re-syncing never
              overwrites history.
            </li>
            <li>
              <span className="font-medium text-neutral-900 dark:text-neutral-100">Import</span>{" "}
              accepts curated JSONL for quality indices and cultural rubrics
              with no single API. Tag every item with its evidence tier so
              curated judgement is never presented as measured fact.
            </li>
            <li>
              Evaluations pin the exact dataset version per benchmark. A new
              sync starts a new cohort; old scores remain auditable against
              the version they used.
            </li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}


