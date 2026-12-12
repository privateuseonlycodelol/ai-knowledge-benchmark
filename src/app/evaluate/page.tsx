"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Pause,
  Play,
  Square,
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
import { BENCHMARKS } from "@/lib/domain/benchmarks";
import type { ProviderStatus } from "@/lib/providers/registry";
import type {
  BenchmarkDefinition,
  BenchmarkSlug,
  DatasetVersionRecord,
  DetailedEvaluationReport,
  EvaluationRunRecord,
  ProviderId,
  RunStatus,
} from "@/lib/domain/types";
import type { GeneratedPromptPack } from "@/lib/engine/pack";

interface ProvidersResponse {
  providers: ProviderStatus[];
}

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

interface EvaluationsResponse {
  runs: EvaluationRunRecord[];
}

interface CreateRunResponse {
  run: EvaluationRunRecord;
}

interface PackResponse {
  pack: GeneratedPromptPack;
}

interface ImportResponsesResponse {
  run: EvaluationRunRecord;
  parsedCount: number;
  missingCount: number;
  report: DetailedEvaluationReport;
}

type ZeroKeySourceMode = "web_interface" | "t3_code" | "manual_import";
type ZkSampleChoice = "3" | "5" | "10" | "20" | "all";
type EvalMode = "zero-key" | "direct";

const ZK_PROVIDER_FALLBACK: Array<{ id: ProviderId; label: string }> = [
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "gemini", label: "Gemini" },
  { id: "xai", label: "xAI" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "meta-llama", label: "Meta Llama" },
  { id: "mistral", label: "Mistral" },
  { id: "custom", label: "Custom" },
];

const STATUS_VARIANTS: Record<
  RunStatus,
  "verified" | "info" | "warning" | "error" | "neutral"
> = {
  queued: "neutral",
  running: "info",
  paused: "warning",
  completed: "verified",
  failed: "error",
  cancelled: "neutral",
};

const inputCls =
  "h-9 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 shadow-sm outline-none focus:ring-2 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:ring-neutral-500";
const labelCls =
  "mb-1.5 block text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400";

function formatInt(value: number): string {
  return value.toLocaleString("en-US");
}

function formatCost(value: number): string {
  return `$${value.toFixed(2)}`;
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

type SampleSizeChoice = "10" | "25" | "all";

interface FormState {
  providerId: ProviderId;
  modelId: string;
  modelDisplayName: string;
  modelFamily: string;
  modelVersion: string;
  customEndpoint: string;
  reasoningEnabled: boolean;
  reasoningEffort: "low" | "medium" | "high";
  sampleSize: SampleSizeChoice;
  temperature: string;
  maxTokens: string;
  seed: string;
  concurrency: string;
  apiKey: string;
  notes: string;
}

const initialForm: FormState = {
  providerId: "openai",
  modelId: "",
  modelDisplayName: "",
  modelFamily: "",
  modelVersion: "",
  customEndpoint: "",
  reasoningEnabled: false,
  reasoningEffort: "medium",
  sampleSize: "25",
  temperature: "0",
  maxTokens: "1024",
  seed: "",
  concurrency: "4",
  apiKey: "",
  notes: "",
};

function isActiveStatus(status: RunStatus): boolean {
  return status === "queued" || status === "running";
}

export default function EvaluatePage() {
  const [form, setForm] = useState<FormState>(initialForm);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [benchmarks, setBenchmarks] = useState<BenchmarkListEntry[]>([]);
  const [runs, setRuns] = useState<EvaluationRunRecord[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [selectedBenchmarks, setSelectedBenchmarks] = useState<BenchmarkSlug[]>(
    BENCHMARKS.map((b) => b.slug)
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const runsRef = useRef<EvaluationRunRecord[]>([]);

  // Zero-Key Mode state
  const [mode, setMode] = useState<EvalMode>("direct");
  const modeTouchedRef = useRef(false);
  const [zkBenchmarks, setZkBenchmarks] = useState<BenchmarkSlug[]>([]);
  const zkTouchedRef = useRef(false);
  const [zkSample, setZkSample] = useState<ZkSampleChoice>("5");
  const [pack, setPack] = useState<GeneratedPromptPack | null>(null);
  const [packGenerating, setPackGenerating] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [zkRawOutput, setZkRawOutput] = useState("");
  const [zkSourceMode, setZkSourceMode] =
    useState<ZeroKeySourceMode>("web_interface");
  const [zkProviderId, setZkProviderId] = useState<ProviderId>("openai");
  const [zkModelId, setZkModelId] = useState("");
  const [zkDisplayName, setZkDisplayName] = useState("");
  const [zkReasoning, setZkReasoning] = useState(false);
  const [zkNotes, setZkNotes] = useState("");
  const [zkImporting, setZkImporting] = useState(false);
  const [zkImportError, setZkImportError] = useState<string | null>(null);
  const [zkResult, setZkResult] = useState<ImportResponsesResponse | null>(null);

  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === form.providerId) ?? null,
    [providers, form.providerId]
  );

  const hasActiveRuns = useMemo(() => runs.some((run) => isActiveStatus(run.status)), [runs]);

  // Initial load of providers, benchmarks, and recent runs.
  useEffect(() => {
    let cancelled = false;
    async function loadMeta() {
      try {
        const [providersRes, benchmarksRes, runsRes] = await Promise.all([
          fetch("/api/providers"),
          fetch("/api/benchmarks"),
          fetch("/api/evaluations?limit=20"),
        ]);
        if (!providersRes.ok) throw new Error(`Providers request failed (${providersRes.status})`);
        if (!benchmarksRes.ok) throw new Error(`Benchmarks request failed (${benchmarksRes.status})`);
        if (!runsRes.ok) throw new Error(`Evaluations request failed (${runsRes.status})`);
        const providersJson: ProvidersResponse = await providersRes.json();
        const benchmarksJson: BenchmarksResponse = await benchmarksRes.json();
        const runsJson: EvaluationsResponse = await runsRes.json();
        if (!cancelled) {
          setProviders(providersJson.providers);
          setBenchmarks(benchmarksJson.benchmarks);
          setRuns(runsJson.runs);
          runsRef.current = runsJson.runs;
          setMetaError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setMetaError(err instanceof Error ? err.message : "Failed to load setup data.");
        }
      } finally {
        if (!cancelled) setLoadingMeta(false);
      }
    }
    void loadMeta();
    return () => {
      cancelled = true;
    };
  }, []);

  // Poll every 2.5s while any run is queued or running.
  useEffect(() => {
    if (!hasActiveRuns) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/evaluations?limit=20");
        if (!res.ok) throw new Error(`Polling failed (${res.status})`);
        const json: EvaluationsResponse = await res.json();
        if (!cancelled) {
          setRuns(json.runs);
          runsRef.current = json.runs;
          setMonitorError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setMonitorError(err instanceof Error ? err.message : "Polling failed.");
        }
      }
    }, 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasActiveRuns]);

  // Default to Zero-Key Mode when no provider has a server API key configured.
  useEffect(() => {
    if (modeTouchedRef.current) return;
    if (providers.length === 0) return;
    if (!providers.some((p) => p.configured)) setMode("zero-key");
  }, [providers]);

  // Pre-select every synced benchmark for the prompt pack (until user edits).
  useEffect(() => {
    if (zkTouchedRef.current) return;
    if (benchmarks.length === 0) return;
    const synced = benchmarks
      .filter((b) => (b.latestVersion?.itemCount ?? 0) > 0)
      .map((b) => b.definition.slug);
    if (synced.length > 0) setZkBenchmarks(synced);
  }, [benchmarks]);

  const syncedZkSlugs = useMemo(
    () =>
      benchmarks
        .filter((b) => (b.latestVersion?.itemCount ?? 0) > 0)
        .map((b) => b.definition.slug),
    [benchmarks]
  );

  const zkHallucinationPct = useMemo(() => {
    if (!zkResult) return null;
    let total = 0;
    let incorrect = 0;
    for (const score of zkResult.report.benchmarkScores) {
      total += score.total;
      incorrect += score.incorrect;
    }
    return total > 0 ? (incorrect / total) * 100 : null;
  }, [zkResult]);

  const benchmarkBySlug = useMemo(() => {
    const map = new Map<BenchmarkSlug, BenchmarkListEntry>();
    for (const entry of benchmarks) map.set(entry.definition.slug, entry);
    return map;
  }, [benchmarks]);

  function toggleBenchmark(slug: BenchmarkSlug, checked: boolean) {
    setSelectedBenchmarks((prev) =>
      checked ? [...new Set([...prev, slug])] : prev.filter((s) => s !== slug)
    );
  }

  function toggleZkBenchmark(slug: BenchmarkSlug, checked: boolean) {
    zkTouchedRef.current = true;
    setZkBenchmarks((prev) =>
      checked ? [...new Set([...prev, slug])] : prev.filter((s) => s !== slug)
    );
  }

  function selectAllSyncedZk() {
    zkTouchedRef.current = true;
    setZkBenchmarks(syncedZkSlugs);
  }

  function selectMode(next: EvalMode) {
    modeTouchedRef.current = true;
    setMode(next);
  }

  async function handleGeneratePack() {
    setPackError(null);
    setCopied(false);
    if (zkBenchmarks.length === 0) {
      setPackError("Select at least one synced benchmark.");
      return;
    }
    setPackGenerating(true);
    try {
      const res = await fetch("/api/evaluations/pack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          benchmarks: zkBenchmarks,
          sampleSizePerBenchmark:
            zkSample === "all" ? null : Number(zkSample),
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `Prompt pack failed (${res.status})${body ? `: ${body.slice(0, 300)}` : ""}`
        );
      }
      const payload: PackResponse = await res.json();
      setPack(payload.pack);
      setZkResult(null);
      setZkImportError(null);
    } catch (err) {
      setPackError(err instanceof Error ? err.message : "Failed to generate prompt pack.");
    } finally {
      setPackGenerating(false);
    }
  }

  async function handleCopyPack() {
    if (!pack) return;
    try {
      await navigator.clipboard.writeText(pack.promptText);
    } catch {
      const area = document.createElement("textarea");
      area.value = pack.promptText;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      document.body.removeChild(area);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  }

  function handleDownloadPack() {
    if (!pack) return;
    const blob = new Blob([pack.promptText], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `prompt-pack-${pack.packId.slice(0, 8)}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async function handleGradePack() {
    setZkImportError(null);
    if (!pack) {
      setZkImportError("Generate a prompt pack first.");
      return;
    }
    if (!zkModelId.trim()) {
      setZkImportError("Model Name / ID is required.");
      return;
    }
    if (!zkRawOutput.trim()) {
      setZkImportError("Paste the model's reply first.");
      return;
    }
    setZkImporting(true);
    try {
      const res = await fetch("/api/evaluations/import-responses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelId: zkModelId.trim(),
          ...(zkDisplayName.trim()
            ? { modelDisplayName: zkDisplayName.trim() }
            : {}),
          providerId: zkProviderId,
          sourceMode: zkSourceMode,
          reasoningEnabled: zkReasoning,
          benchmarks: pack.benchmarks,
          datasetVersions: pack.datasetVersions,
          itemIds: pack.items.map((item) => item.itemId),
          rawOutput: zkRawOutput,
          ...(zkNotes.trim() ? { notes: zkNotes.trim() } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `Grading failed (${res.status})${body ? `: ${body.slice(0, 300)}` : ""}`
        );
      }
      const payload: ImportResponsesResponse = await res.json();
      setZkResult(payload);
      setRuns((prev) => [payload.run, ...prev.filter((r) => r.id !== payload.run.id)]);
      runsRef.current = [payload.run, ...runsRef.current.filter((r) => r.id !== payload.run.id)];
    } catch (err) {
      setZkImportError(err instanceof Error ? err.message : "Failed to grade responses.");
    } finally {
      setZkImporting(false);
    }
  }

  function pickSampleModel(modelId: string) {
    setField("modelId", modelId);
    if (!form.modelDisplayName.trim()) setField("modelDisplayName", modelId);
  }

  async function handleLaunch() {
    setSubmitError(null);
    setSubmitSuccess(null);
    if (!form.modelId.trim()) {
      setSubmitError("Model ID is required.");
      return;
    }
    if (selectedBenchmarks.length === 0) {
      setSubmitError("Select at least one benchmark.");
      return;
    }
    const temperature = Number(form.temperature);
    const maxTokens = Number(form.maxTokens);
    const concurrency = Number(form.concurrency);
    if (Number.isNaN(temperature)) {
      setSubmitError("Temperature must be a number.");
      return;
    }
    if (Number.isNaN(maxTokens) || maxTokens <= 0) {
      setSubmitError("Max tokens must be a positive number.");
      return;
    }
    if (Number.isNaN(concurrency) || concurrency < 1) {
      setSubmitError("Concurrency must be at least 1.");
      return;
    }
    const seedValue = form.seed.trim() === "" ? undefined : Number(form.seed);
    if (seedValue !== undefined && Number.isNaN(seedValue)) {
      setSubmitError("Seed must be a number, or left blank.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: form.providerId,
          modelId: form.modelId.trim(),
          ...(form.modelDisplayName.trim()
            ? { modelDisplayName: form.modelDisplayName.trim() }
            : {}),
          ...(form.modelFamily.trim() ? { modelFamily: form.modelFamily.trim() } : {}),
          ...(form.modelVersion.trim() ? { modelVersion: form.modelVersion.trim() } : {}),
          ...(form.customEndpoint.trim()
            ? { customEndpoint: form.customEndpoint.trim() }
            : {}),
          benchmarks: selectedBenchmarks,
          sampleSizePerBenchmark:
            form.sampleSize === "all" ? null : Number(form.sampleSize),
          temperature,
          maxTokens,
          reasoningEnabled: form.reasoningEnabled,
          ...(form.reasoningEnabled ? { reasoningEffort: form.reasoningEffort } : {}),
          ...(seedValue !== undefined ? { seed: seedValue } : {}),
          concurrency,
          ...(form.apiKey.trim() ? { apiKey: form.apiKey } : {}),
          ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Launch failed (${res.status})${body ? `: ${body.slice(0, 300)}` : ""}`);
      }
      const payload: CreateRunResponse = await res.json();
      setSubmitSuccess(
        `Run queued for ${payload.run.modelDisplayName} (${payload.run.totalItems} items). Watch it in the Live Job Monitor below.`
      );
      // Never keep the one-time key in component state after submit.
      setForm((prev) => ({ ...prev, apiKey: "" }));
      setRuns((prev) => [payload.run, ...prev.filter((r) => r.id !== payload.run.id)]);
      runsRef.current = [payload.run, ...runsRef.current.filter((r) => r.id !== payload.run.id)];
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to launch evaluation.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleControl(runId: string, action: "pause" | "resume" | "cancel") {
    setMonitorError(null);
    try {
      const res = await fetch(`/api/evaluations/${runId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Control failed (${res.status})${body ? `: ${body.slice(0, 200)}` : ""}`);
      }
      const payload: CreateRunResponse = await res.json();
      setRuns((prev) => prev.map((run) => (run.id === runId ? payload.run : run)));
      runsRef.current = runsRef.current.map((run) =>
        run.id === runId ? payload.run : run
      );
    } catch (err) {
      setMonitorError(err instanceof Error ? err.message : "Failed to control run.");
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Run Evaluation"
        title="Run a real evaluation"
        description="Configure a provider, model, benchmarks, and evaluation condition, then launch. All model calls execute on the server and every result is stored for audit. Nothing here fabricates a score."
      />

      {metaError ? (
        <Card className="border-red-200 dark:border-red-900">
          <CardContent className="flex items-start gap-3 pt-5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" aria-hidden />
            <div>
              <p className="font-medium text-red-700 dark:text-red-300">
                Could not load evaluation setup
              </p>
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{metaError}</p>
              <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
                Make sure the API server is running, then refresh this page.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Evaluation mode">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "zero-key"}
          onClick={() => selectMode("zero-key")}
          className={
            mode === "zero-key"
              ? "rounded-lg border border-neutral-900 bg-neutral-900 px-4 py-2 text-sm font-semibold text-white shadow-sm dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
              : "rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-700 shadow-sm hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
          }
        >
          Zero-Key Mode (Web Chat / T3 Code)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "direct"}
          onClick={() => selectMode("direct")}
          className={
            mode === "direct"
              ? "rounded-lg border border-neutral-900 bg-neutral-900 px-4 py-2 text-sm font-semibold text-white shadow-sm dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
              : "rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-700 shadow-sm hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
          }
        >
          Direct API Mode (Automated Runner)
        </button>
      </div>

      {mode === "zero-key" ? (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Step 1 — Pick questions for the prompt pack</CardTitle>
              <CardDescription>
                No API key needed. Generate a prompt pack, paste it into any
                web chat or T3 Code, then paste the reply back below for
                deterministic grading.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Button size="sm" variant="secondary" onClick={selectAllSyncedZk}>
                    Select All Synced
                  </Button>
                  <span className="tnum text-xs text-neutral-500 dark:text-neutral-400">
                    {syncedZkSlugs.length} benchmark(s) synced · {zkBenchmarks.length} selected
                  </span>
                </div>
                {syncedZkSlugs.length === 0 && !loadingMeta ? (
                  <p className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                    No benchmarks are synced yet.
                    <Link href="/benchmarks" className="font-medium underline underline-offset-4">
                      Go to Benchmarks to sync data first
                    </Link>
                  </p>
                ) : null}
                <div className="grid gap-2 sm:grid-cols-2">
                  {BENCHMARKS.map((benchmark) => {
                    const entry = benchmarkBySlug.get(benchmark.slug);
                    const itemCount = entry?.latestVersion?.itemCount ?? 0;
                    const synced = itemCount > 0;
                    const checked = zkBenchmarks.includes(benchmark.slug);
                    return (
                      <label
                        key={benchmark.slug}
                        className={
                          synced
                            ? "flex cursor-pointer items-start gap-3 rounded-lg border border-neutral-200 px-3 py-2.5 dark:border-neutral-800"
                            : "flex cursor-not-allowed items-start gap-3 rounded-lg border border-neutral-200 px-3 py-2.5 opacity-60 dark:border-neutral-800"
                        }
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 rounded border-neutral-300 accent-neutral-900 dark:border-neutral-700"
                          checked={checked}
                          disabled={!synced}
                          onChange={(e) => toggleZkBenchmark(benchmark.slug, e.target.checked)}
                        />
                        <span>
                          <span className="block text-sm font-medium text-neutral-900 dark:text-neutral-50">
                            {benchmark.shortName}
                          </span>
                          <span className="tnum mt-0.5 block text-xs text-neutral-500 dark:text-neutral-400">
                            {synced
                              ? `${formatInt(itemCount)} synced items (${entry?.latestVersion?.version ?? ""})`
                              : "Not synced yet"}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <div className="w-56">
                  <label htmlFor="zk-sample" className={labelCls}>
                    Questions per benchmark
                  </label>
                  <select
                    id="zk-sample"
                    className={inputCls}
                    value={zkSample}
                    onChange={(e) => setZkSample(e.target.value as ZkSampleChoice)}
                  >
                    <option value="3">3 questions</option>
                    <option value="5">5 questions</option>
                    <option value="10">10 questions</option>
                    <option value="20">20 questions</option>
                    <option value="all">All synced questions</option>
                  </select>
                </div>
                {packError ? (
                  <p className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300" role="alert">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    {packError}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={() => void handleGeneratePack()} disabled={packGenerating || zkBenchmarks.length === 0}>
                    {packGenerating ? "Generating…" : "Generate Prompt Pack"}
                  </Button>
                  <span className="tnum text-xs text-neutral-500 dark:text-neutral-400">
                    {zkBenchmarks.length} benchmark(s) · {zkSample === "all" ? "all questions each" : `${zkSample} questions each`}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          {pack ? (
            <Card>
              <CardHeader>
                <CardTitle>Step 2 — Copy the prompt into any chat model</CardTitle>
                <CardDescription>
                  Paste into ChatGPT, Claude.ai, Gemini, DeepSeek web, or T3 Code (turn off web search for fair closed-book scoring).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <Badge variant="info">
                    <span className="tnum">{pack.itemCount} questions</span>
                  </Badge>
                  {Object.entries(pack.datasetVersions).map(([slug, versionId]) => (
                    <Badge key={slug} variant="neutral">
                      <span className="font-mono" title={versionId}>
                        {slug}: {versionId.slice(0, 8)}…
                      </span>
                    </Badge>
                  ))}
                </div>
                <pre className="max-h-96 overflow-auto rounded-lg bg-neutral-950 px-4 py-3 font-mono text-xs whitespace-pre-wrap text-neutral-100 dark:bg-neutral-900">
                  {pack.promptText}
                </pre>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Button onClick={() => void handleCopyPack()}>
                    {copied ? (
                      <CheckCircle2 className="h-4 w-4" aria-hidden />
                    ) : (
                      <Copy className="h-4 w-4" aria-hidden />
                    )}
                    {copied ? "Copied!" : "Copy Prompt Pack"}
                  </Button>
                  <Button variant="secondary" onClick={handleDownloadPack}>
                    <Download className="h-4 w-4" aria-hidden />
                    Download .txt
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Step 3 — Paste the reply and grade it</CardTitle>
              <CardDescription>
                Paste the full reply (including each [Qn | ITEM:...] header).
                Every question is graded deterministically against the pinned
                dataset version; missing answers count as unanswered.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div>
                  <label htmlFor="zk-raw" className={labelCls}>Model reply *</label>
                  <textarea
                    id="zk-raw"
                    className="min-h-48 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono text-xs text-neutral-900 shadow-sm outline-none focus:ring-2 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:ring-neutral-500"
                    value={zkRawOutput}
                    onChange={(e) => setZkRawOutput(e.target.value)}
                    placeholder={"[Q1 | ITEM:<itemId>]\nFINAL ANSWER: B"}
                    spellCheck={false}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="zk-source" className={labelCls}>Source</label>
                    <select id="zk-source" className={inputCls} value={zkSourceMode}
                      onChange={(e) => setZkSourceMode(e.target.value as ZeroKeySourceMode)}>
                      <option value="web_interface">Web Interface</option>
                      <option value="t3_code">T3 Code</option>
                      <option value="manual_import">Manual Import</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="zk-provider" className={labelCls}>Provider</label>
                    <select id="zk-provider" className={inputCls} value={zkProviderId}
                      onChange={(e) => setZkProviderId(e.target.value as ProviderId)}>
                      {providers.length > 0
                        ? providers.map((provider) => (
                            <option key={provider.id} value={provider.id}>
                              {provider.displayName}
                            </option>
                          ))
                        : ZK_PROVIDER_FALLBACK.map((provider) => (
                            <option key={provider.id} value={provider.id}>
                              {provider.label}
                            </option>
                          ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="zk-model" className={labelCls}>Model Name / ID *</label>
                    <input id="zk-model" className={inputCls} value={zkModelId}
                      onChange={(e) => setZkModelId(e.target.value)}
                      placeholder="e.g. gpt-5 (web) or claude-sonnet (T3 Code)" />
                  </div>
                  <div>
                    <label htmlFor="zk-display" className={labelCls}>Model display name (optional)</label>
                    <input id="zk-display" className={inputCls} value={zkDisplayName}
                      onChange={(e) => setZkDisplayName(e.target.value)}
                      placeholder="Defaults to Model Name / ID" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="flex items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-neutral-300 accent-neutral-900 dark:border-neutral-700"
                        checked={zkReasoning}
                        onChange={(e) => setZkReasoning(e.target.checked)}
                      />
                      Reasoning was enabled in the chat model
                    </label>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="zk-notes" className={labelCls}>Notes (optional)</label>
                    <input id="zk-notes" className={inputCls} value={zkNotes}
                      onChange={(e) => setZkNotes(e.target.value)}
                      placeholder="Stored with the run for audit context" />
                  </div>
                </div>
                {zkImportError ? (
                  <p className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300" role="alert">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    {zkImportError}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={() => void handleGradePack()} disabled={zkImporting || !pack}>
                    {zkImporting ? "Grading…" : "Grade & Save to Leaderboard"}
                  </Button>
                  {!pack ? (
                    <span className="text-xs text-neutral-500 dark:text-neutral-400">
                      Generate a prompt pack in Step 1 first.
                    </span>
                  ) : null}
                </div>
                {zkResult ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-4 dark:border-emerald-900 dark:bg-emerald-950/60" role="status">
                    <p className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                      Scored and saved to the leaderboard
                    </p>
                    <div className="tnum mt-3 grid gap-3 text-sm text-emerald-900 dark:text-emerald-100 sm:grid-cols-3">
                      <p>
                        Parsed {zkResult.parsedCount}/{zkResult.run.totalItems} items
                        {zkResult.missingCount > 0 ? ` (${zkResult.missingCount} missing)` : ""}
                      </p>
                      <p>
                        Overall Score:{" "}
                        {zkResult.report.aggregate.rawWeightedPct !== null
                          ? `${zkResult.report.aggregate.rawWeightedPct.toFixed(1)}%`
                          : "—"}
                        {zkResult.report.aggregate.ci95
                          ? ` (95% CI ${zkResult.report.aggregate.ci95.lower.toFixed(1)}–${zkResult.report.aggregate.ci95.upper.toFixed(1)}%)`
                          : ""}
                      </p>
                      <p>
                        Hallucination Rate:{" "}
                        {zkHallucinationPct !== null ? `${zkHallucinationPct.toFixed(1)}%` : "—"}
                      </p>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-4">
                      <Link
                        href={`/reports/${zkResult.run.id}`}
                        className="inline-flex items-center gap-1 text-sm font-medium text-emerald-900 underline-offset-4 hover:underline dark:text-emerald-100"
                      >
                        View Full Report {"->"}
                      </Link>
                      <Link
                        href="/compare"
                        className="inline-flex items-center gap-1 text-sm font-medium text-emerald-900 underline-offset-4 hover:underline dark:text-emerald-100"
                      >
                        Compare Models {"->"}
                      </Link>
                    </div>
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Evaluation Configuration</CardTitle>
            <CardDescription>
              Changing temperature, reasoning, seed, or prompt-relevant settings
              creates a new condition hash — a different measurement cohort.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-6">
              <fieldset>
                <legend className="mb-3 text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                  Provider &amp; model
                </legend>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label htmlFor="eval-provider" className={labelCls}>Provider</label>
                    <select id="eval-provider" className={inputCls} value={form.providerId}
                      onChange={(e) => setField("providerId", e.target.value as ProviderId)}>
                      {providers.length > 0 ? (
                        providers.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.displayName} —{" "}
                            {provider.configured ? "Server Key Configured" : "Needs Key"}
                          </option>
                        ))
                      ) : (
                        <option value="openai">OpenAI</option>
                      )}
                    </select>
                    {selectedProvider ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {selectedProvider.configured ? (
                          <Badge variant="verified">
                            <CheckCircle2 className="h-3 w-3" aria-hidden />
                            Server Key Configured
                          </Badge>
                        ) : (
                          <Badge variant="warning">Needs Key</Badge>
                        )}
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">
                          {selectedProvider.notes}
                        </span>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                        {loadingMeta ? "Loading provider status…" : "Provider status unavailable."}
                      </p>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="eval-model-id" className={labelCls}>Model ID *</label>
                    <input id="eval-model-id" className={inputCls} value={form.modelId}
                      onChange={(e) => setField("modelId", e.target.value)}
                      placeholder="e.g. gpt-4o-mini" />
                    {selectedProvider && selectedProvider.sampleModels.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {selectedProvider.sampleModels.map((modelId) => (
                          <button
                            key={modelId}
                            type="button"
                            onClick={() => pickSampleModel(modelId)}
                            className="rounded-full border border-neutral-300 px-2.5 py-1 font-mono text-xs text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                          >
                            {modelId}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <div>
                    <label htmlFor="eval-display" className={labelCls}>Model display name</label>
                    <input id="eval-display" className={inputCls} value={form.modelDisplayName}
                      onChange={(e) => setField("modelDisplayName", e.target.value)}
                      placeholder="Defaults to Model ID" />
                  </div>
                  <div>
                    <label htmlFor="eval-family" className={labelCls}>Model family</label>
                    <input id="eval-family" className={inputCls} value={form.modelFamily}
                      onChange={(e) => setField("modelFamily", e.target.value)}
                      placeholder="e.g. GPT-4" />
                  </div>
                  <div>
                    <label htmlFor="eval-version" className={labelCls}>Model version</label>
                    <input id="eval-version" className={inputCls} value={form.modelVersion}
                      onChange={(e) => setField("modelVersion", e.target.value)}
                      placeholder="e.g. 2024-05-13" />
                  </div>
                  <div>
                    <label htmlFor="eval-endpoint" className={labelCls}>
                      Custom base URL (optional)
                    </label>
                    <input id="eval-endpoint" className={inputCls} value={form.customEndpoint}
                      onChange={(e) => setField("customEndpoint", e.target.value)}
                      placeholder={selectedProvider?.defaultBaseUrl || "https://…"} />
                  </div>
                </div>
              </fieldset>

              <fieldset>
                <legend className="mb-3 text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                  Benchmarks to evaluate
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {BENCHMARKS.map((benchmark) => {
                    const entry = benchmarkBySlug.get(benchmark.slug);
                    const itemCount = entry?.latestVersion?.itemCount ?? 0;
                    const checked = selectedBenchmarks.includes(benchmark.slug);
                    return (
                      <label
                        key={benchmark.slug}
                        className="flex cursor-pointer items-start gap-3 rounded-lg border border-neutral-200 px-3 py-2.5 dark:border-neutral-800"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 rounded border-neutral-300 accent-neutral-900 dark:border-neutral-700"
                          checked={checked}
                          onChange={(e) => toggleBenchmark(benchmark.slug, e.target.checked)}
                        />
                        <span>
                          <span className="block text-sm font-medium text-neutral-900 dark:text-neutral-50">
                            {benchmark.shortName}
                            <span className="tnum ml-2 text-xs font-normal text-neutral-500 dark:text-neutral-400">
                              {(benchmark.weight * 100).toFixed(0)}% weight
                            </span>
                          </span>
                          <span className="tnum mt-0.5 block text-xs text-neutral-500 dark:text-neutral-400">
                            {itemCount > 0
                              ? `${formatInt(itemCount)} synced items (${entry?.latestVersion?.version ?? ""})`
                              : "Not synced yet — sync on Benchmarks first"}
                          </span>
                          {itemCount === 0 ? (
                            <Link
                              href="/benchmarks"
                              onClick={(e) => e.stopPropagation()}
                              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-amber-700 underline-offset-4 hover:underline dark:text-amber-300"
                            >
                              <AlertTriangle className="h-3 w-3" aria-hidden />
                              Sync this benchmark
                            </Link>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <fieldset>
                <legend className="mb-3 text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                  Evaluation condition &amp; sampling
                </legend>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="flex items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-neutral-300 accent-neutral-900 dark:border-neutral-700"
                        checked={form.reasoningEnabled}
                        onChange={(e) => setField("reasoningEnabled", e.target.checked)}
                      />
                      Reasoning enabled
                      {selectedProvider && !selectedProvider.supportsReasoning ? (
                        <span className="text-xs text-amber-700 dark:text-amber-300">
                          (provider metadata: reasoning not supported)
                        </span>
                      ) : null}
                    </label>
                  </div>
                  {form.reasoningEnabled ? (
                    <div>
                      <label htmlFor="eval-effort" className={labelCls}>Reasoning effort</label>
                      <select id="eval-effort" className={inputCls} value={form.reasoningEffort}
                        onChange={(e) =>
                          setField("reasoningEffort", e.target.value as FormState["reasoningEffort"])
                        }>
                        <option value="low">low</option>
                        <option value="medium">medium</option>
                        <option value="high">high</option>
                      </select>
                    </div>
                  ) : null}
                  <div>
                    <label htmlFor="eval-sample" className={labelCls}>
                      Sample size per benchmark
                    </label>
                    <select id="eval-sample" className={inputCls} value={form.sampleSize}
                      onChange={(e) => setField("sampleSize", e.target.value as SampleSizeChoice)}>
                      <option value="10">10 items</option>
                      <option value="25">25 items</option>
                      <option value="all">All synced items</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="eval-temp" className={labelCls}>Temperature</label>
                    <input id="eval-temp" type="number" min={0} max={2} step="0.1"
                      className={inputCls} value={form.temperature}
                      onChange={(e) => setField("temperature", e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="eval-max" className={labelCls}>Max tokens</label>
                    <input id="eval-max" type="number" min={1} step={1}
                      className={inputCls} value={form.maxTokens}
                      onChange={(e) => setField("maxTokens", e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="eval-seed" className={labelCls}>Seed (optional)</label>
                    <input id="eval-seed" type="number" step={1}
                      className={inputCls} value={form.seed}
                      onChange={(e) => setField("seed", e.target.value)}
                      placeholder="Provider-dependent; blank = null" />
                  </div>
                  <div>
                    <label htmlFor="eval-concurrency" className={labelCls}>Concurrency</label>
                    <input id="eval-concurrency" type="number" min={1} step={1}
                      className={inputCls} value={form.concurrency}
                      onChange={(e) => setField("concurrency", e.target.value)} />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="eval-notes" className={labelCls}>Run notes (optional)</label>
                    <input id="eval-notes" className={inputCls} value={form.notes}
                      onChange={(e) => setField("notes", e.target.value)}
                      placeholder="Stored with the run for audit context" />
                  </div>
                </div>
              </fieldset>

              <fieldset>
                <legend className="mb-3 flex items-center gap-2 text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                  <KeyRound className="h-4 w-4 text-neutral-400" aria-hidden />
                  One-time API key (optional)
                </legend>
                <label htmlFor="eval-key" className={labelCls}>API key for this run only</label>
                <input
                  id="eval-key"
                  type="password"
                  autoComplete="off"
                  className={inputCls}
                  value={form.apiKey}
                  onChange={(e) => setField("apiKey", e.target.value)}
                  placeholder="Leave blank to use the server-configured key"
                />
                <p className="mt-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs leading-relaxed text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
                  Transmitted directly to server memory for this run only — never
                  persisted or returned to the browser. If blank, the server uses
                  its configured environment key for the selected provider.
                </p>
              </fieldset>

              {submitError ? (
                <p className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300" role="alert">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {submitError}
                </p>
              ) : null}
              {submitSuccess ? (
                <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300" role="status">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {submitSuccess}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={() => void handleLaunch()} disabled={submitting}>
                  <Play className="h-4 w-4" aria-hidden />
                  {submitting ? "Launching…" : "Launch Evaluation"}
                </Button>
                <span className="tnum text-xs text-neutral-500 dark:text-neutral-400">
                  {selectedBenchmarks.length} benchmark(s) selected ·{" "}
                  {form.sampleSize === "all" ? "full datasets" : `${form.sampleSize} items each`}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="lg:col-span-2">
          <Card className="lg:sticky lg:top-6">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Live Job Monitor</CardTitle>
                {hasActiveRuns ? (
                  <Badge variant="info">polling every 2.5s</Badge>
                ) : (
                  <Badge variant="neutral">idle</Badge>
                )}
              </div>
              <CardDescription>
                Recent runs with progress, latency, tokens, and cost. Polling
                runs automatically while any job is queued or running.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {monitorError ? (
                <p className="mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {monitorError}
                </p>
              ) : null}
              {runs.length === 0 ? (
                <EmptyState
                  title="No runs yet"
                  description="Launched evaluations appear here with live progress."
                />
              ) : (
                <ul className="space-y-4">
                  {runs.map((run) => {
                    const progress =
                      run.totalItems > 0
                        ? Math.round((run.completedItems / run.totalItems) * 100)
                        : 0;
                    const tokens =
                      run.totalPromptTokens +
                      run.totalCompletionTokens +
                      run.totalReasoningTokens;
                    return (
                      <li
                        key={run.id}
                        className="rounded-lg border border-neutral-200 px-4 py-3 dark:border-neutral-800"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <Link
                              href={`/reports/${run.id}`}
                              className="text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                            >
                              {run.modelDisplayName}
                            </Link>
                            <p className="tnum mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                              {run.providerId} · {formatDateTime(run.createdAt)}
                            </p>
                          </div>
                          <Badge variant={STATUS_VARIANTS[run.status]}>{run.status}</Badge>
                        </div>
                        <div className="tnum mt-3">
                          <div
                            className="h-2 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800"
                            role="progressbar"
                            aria-valuenow={progress}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={`Progress for ${run.modelDisplayName}`}
                          >
                            <div
                              className="h-full bg-neutral-900 transition-all dark:bg-neutral-100"
                              style={{ width: `${progress}%` }}
                            />
                          </div>
                          <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                            {formatInt(run.completedItems)} / {formatInt(run.totalItems)}{" "}
                            items · {progress}% · {formatInt(run.errorItems)} errors
                          </p>
                          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                            Avg latency {formatInt(Math.round(run.avgLatencyMs))} ms ·{" "}
                            {formatInt(tokens)} tokens · {formatCost(run.estimatedCostUsd)}
                          </p>
                        </div>
                        {run.lastError ? (
                          <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
                            {run.lastError}
                          </p>
                        ) : null}
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {run.status === "running" || run.status === "queued" ? (
                            <Button size="sm" variant="secondary"
                              onClick={() => void handleControl(run.id, "pause")}>
                              <Pause className="h-3.5 w-3.5" aria-hidden />
                              Pause
                            </Button>
                          ) : null}
                          {run.status === "paused" ? (
                            <Button size="sm" variant="secondary"
                              onClick={() => void handleControl(run.id, "resume")}>
                              <Play className="h-3.5 w-3.5" aria-hidden />
                              Resume
                            </Button>
                          ) : null}
                          {isActiveStatus(run.status) || run.status === "paused" ? (
                            <Button size="sm" variant="danger"
                              onClick={() => void handleControl(run.id, "cancel")}>
                              <Square className="h-3.5 w-3.5" aria-hidden />
                              Cancel
                            </Button>
                          ) : null}
                          <Link
                            href={`/reports/${run.id}`}
                            className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-50"
                          >
                            Open report
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                          </Link>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="mt-4 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                Pausing a run stops new model calls after the current batch.
                Resuming continues with the same condition hash; cancelling
                keeps already-scored results for audit but marks the run
                cancelled.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
      )}
    </div>
  );
}



