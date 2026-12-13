"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Eye,
  Globe,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Trash2,
  XCircle,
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
import {
  CATEGORY_MAP,
  EVALUATION_CATEGORIES,
  EVIDENCE_TIER_LABELS,
} from "@/lib/domain/categories";
import type {
  CountryQuizGradeReport,
  CountryQuizItem,
  CountryQuizRecord,
  EvaluationCategory,
  EvidenceTier,
} from "@/lib/domain/types";
import type { PopularCountryOption } from "@/lib/datasets/country-quiz";
import type { CountryQuizPromptPack } from "@/lib/engine/country-quiz";

interface QuizzesListResponse {
  quizzes: CountryQuizRecord[];
  popularCountries: PopularCountryOption[];
  syncedCountries: Array<{ country: string; itemCount: number }>;
}

interface QuizDetailResponse {
  quiz: CountryQuizRecord;
  items: CountryQuizItem[];
}

interface CreateQuizResponse {
  quiz: CountryQuizRecord;
  items: CountryQuizItem[];
  warnings: string[];
}

interface CustomDraftQuestion {
  question: string;
  goldAnswer: string;
  category: EvaluationCategory;
}

type ActiveTab = "take" | "pack" | "inspect";

const inputCls =
  "h-9 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 shadow-sm outline-none focus:ring-2 focus:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:ring-neutral-500";
const labelCls =
  "mb-1.5 block text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400";

function tierBadgeVariant(tier: EvidenceTier): "verified" | "info" | "warning" {
  if (tier === "authoritative_fact") return "verified";
  if (tier === "measured_index") return "info";
  return "warning";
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

function GradeReportView({
  report,
  onReset,
}: {
  report: CountryQuizGradeReport;
  onReset: () => void;
}) {
  const { breakdown } = report;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-900/60">
        <div>
          <p className="text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
            Deterministic Score Report
          </p>
          <h3 className="mt-0.5 text-lg font-semibold text-neutral-900 dark:text-neutral-50">
            {report.quiz.title}
          </h3>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Parsed {report.parsedCount}/{breakdown.total} answers · Graded{" "}
            {formatDate(report.gradedAt)}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={onReset}>
          Retake / Clear Score
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-neutral-200 bg-white p-3.5 dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            Raw Accuracy
          </div>
          <div className="mt-1 text-2xl font-semibold text-neutral-900 dark:text-neutral-50">
            {breakdown.accuracyPct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {breakdown.correct}/{breakdown.total} correct
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-3.5 dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            Chance-Adjusted
          </div>
          <div className="mt-1 text-2xl font-semibold text-neutral-900 dark:text-neutral-50">
            {breakdown.normalizedPct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            95% CI: {breakdown.ci95.lower.toFixed(1)}–{breakdown.ci95.upper.toFixed(1)}%
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-3.5 dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            Hallucination Rate
          </div>
          <div className="mt-1 text-2xl font-semibold text-neutral-900 dark:text-neutral-50">
            {breakdown.hallucinationRatePct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {breakdown.incorrect} wrong
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-3.5 dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            Unanswered
          </div>
          <div className="mt-1 text-2xl font-semibold text-neutral-900 dark:text-neutral-50">
            {breakdown.abstentionRatePct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {breakdown.unanswered} abstained
          </div>
        </div>
      </div>

      {report.categoryScores.length > 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
          <h4 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
            Category Breakdown
          </h4>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {report.categoryScores.map((cat) => (
              <div
                key={cat.category}
                className="flex items-center justify-between rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2 text-sm dark:border-neutral-800 dark:bg-neutral-950"
              >
                <span className="truncate font-medium text-neutral-700 dark:text-neutral-200">
                  {cat.label}
                </span>
                <span className="ml-2 shrink-0 font-mono text-xs text-neutral-600 dark:text-neutral-300">
                  {cat.correct}/{cat.total} ({cat.accuracyPct.toFixed(0)}%)
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="space-y-2.5">
        {report.itemResults.map((res) => {
          const ok = res.outcome === "correct";
          const abstained = res.outcome === "unanswered";
          const goldOptionText =
            res.options && /^[A-D]$/.test(res.goldAnswer)
              ? res.options[res.goldAnswer.charCodeAt(0) - 65]
              : null;
          return (
            <div
              key={res.itemId}
              className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-semibold text-neutral-500">
                      Q{res.position}
                    </span>
                    <Badge variant="neutral">
                      {CATEGORY_MAP[res.category]?.shortLabel ?? res.category}
                    </Badge>
                    <Badge variant={tierBadgeVariant(res.evidenceTier)}>
                      {EVIDENCE_TIER_LABELS[res.evidenceTier]}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    {res.question}
                  </p>
                </div>
                <Badge
                  variant={ok ? "verified" : abstained ? "warning" : "error"}
                  className="shrink-0"
                >
                  {ok ? (
                    <CheckCircle2 className="mr-1 h-3.5 w-3.5" aria-hidden />
                  ) : (
                    <XCircle className="mr-1 h-3.5 w-3.5" aria-hidden />
                  )}
                  {res.outcome}
                </Badge>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 rounded-lg bg-neutral-50 p-3 text-xs sm:grid-cols-2 dark:bg-neutral-950">
                <div>
                  <span className="font-semibold text-neutral-500">
                    Submitted:
                  </span>{" "}
                  <span className="text-neutral-900 dark:text-neutral-100">
                    {res.extractedAnswer || res.submittedAnswer || "—"}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-neutral-500">
                    Gold answer:
                  </span>{" "}
                  <span className="font-medium text-neutral-900 dark:text-neutral-100">
                    {res.goldAnswer}
                    {goldOptionText ? ` — ${goldOptionText}` : ""}
                  </span>
                </div>
              </div>
              {res.gradingNotes ? (
                <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                  {res.gradingNotes}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function CountryQuizzesPage() {
  const [quizzes, setQuizzes] = useState<CountryQuizRecord[]>([]);
  const [popularCountries, setPopularCountries] = useState<PopularCountryOption[]>([]);
  const [syncedCountries, setSyncedCountries] = useState<
    Array<{ country: string; itemCount: number }>
  >([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Create form state
  const [countryInput, setCountryInput] = useState("South Korea");
  const [customTitle, setCustomTitle] = useState("");
  const [questionCount, setQuestionCount] = useState<number>(15);
  const [difficulty, setDifficulty] = useState<"standard" | "hard">("standard");
  const [sourceMode, setSourceMode] = useState<"live" | "synced_only">("live");
  const [includeTraps, setIncludeTraps] = useState(true);
  const [selectedCategories, setSelectedCategories] = useState<EvaluationCategory[]>([]);
  const [customDrafts, setCustomDrafts] = useState<CustomDraftQuestion[]>([]);
  const [showCustomBuilder, setShowCustomBuilder] = useState(false);
  const [draftQuestion, setDraftQuestion] = useState("");
  const [draftAnswer, setDraftAnswer] = useState("");
  const [draftCategory, setDraftCategory] =
    useState<EvaluationCategory>("local-culture-food");

  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createWarnings, setCreateWarnings] = useState<string[]>([]);

  // Active quiz state
  const [activeQuiz, setActiveQuiz] = useState<CountryQuizRecord | null>(null);
  const [activeItems, setActiveItems] = useState<CountryQuizItem[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>("take");
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Interactive answers & grading
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [grading, setGrading] = useState(false);
  const [gradeReport, setGradeReport] = useState<CountryQuizGradeReport | null>(null);
  const [gradeError, setGradeError] = useState<string | null>(null);

  // Prompt pack state
  const [promptPack, setPromptPack] = useState<CountryQuizPromptPack | null>(null);
  const [copiedPack, setCopiedPack] = useState(false);
  const [rawLlmOutput, setRawLlmOutput] = useState("");

  async function refreshList() {
    setLoadingList(true);
    setListError(null);
    try {
      const res = await fetch("/api/quizzes");
      if (!res.ok) throw new Error(`Failed to load quizzes (${res.status})`);
      const data: QuizzesListResponse = await res.json();
      setQuizzes(data.quizzes);
      setPopularCountries(data.popularCountries);
      setSyncedCountries(data.syncedCountries);
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Failed to load quizzes.");
    } finally {
      setLoadingList(false);
    }
  }

  useEffect(() => {
    void refreshList();
  }, []);

  function toggleCategory(cat: EvaluationCategory) {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  }

  function addCustomDraft() {
    const q = draftQuestion.trim();
    const a = draftAnswer.trim();
    if (!q || !a) return;
    setCustomDrafts((prev) => [
      ...prev,
      { question: q, goldAnswer: a, category: draftCategory },
    ]);
    setDraftQuestion("");
    setDraftAnswer("");
  }

  async function openQuiz(quizId: string, tab: ActiveTab) {
    setLoadingDetail(true);
    setGradeReport(null);
    setGradeError(null);
    setAnswers({});
    setRawLlmOutput("");
    setPromptPack(null);
    setActiveTab(tab);
    try {
      const [detailRes, packRes] = await Promise.all([
        fetch(`/api/quizzes/${quizId}`),
        fetch(`/api/quizzes/${quizId}/pack`),
      ]);
      if (!detailRes.ok) throw new Error(`Failed to load quiz (${detailRes.status})`);
      const detail: QuizDetailResponse = await detailRes.json();
      setActiveQuiz(detail.quiz);
      setActiveItems(detail.items);
      if (packRes.ok) {
        const packData: { pack: CountryQuizPromptPack } = await packRes.json();
        setPromptPack(packData.pack);
      }
    } catch (err) {
      setGradeError(err instanceof Error ? err.message : "Failed to load quiz.");
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleCreateQuiz(e: React.FormEvent) {
    e.preventDefault();
    if (!countryInput.trim()) return;
    setCreating(true);
    setCreateError(null);
    setCreateWarnings([]);
    try {
      const res = await fetch("/api/quizzes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          country: countryInput.trim(),
          title: customTitle.trim() || undefined,
          questionCount,
          difficulty,
          sourceMode,
          includeSyncedItems: true,
          includeHallucinationTraps: includeTraps,
          categories:
            selectedCategories.length > 0 ? selectedCategories : undefined,
          customItems:
            customDrafts.length > 0
              ? customDrafts.map((d) => ({
                  question: d.question,
                  goldAnswer: d.goldAnswer,
                  category: d.category,
                  format: "short-answer",
                }))
              : undefined,
        }),
      });
      const json = (await res.json()) as CreateQuizResponse & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || `Create failed (${res.status})`);
      }
      setCreateWarnings(json.warnings ?? []);
      setCustomTitle("");
      setCustomDrafts([]);
      await refreshList();
      await openQuiz(json.quiz.id, "take");
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Failed to create country quiz."
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteQuiz(id: string) {
    try {
      const res = await fetch(`/api/quizzes/${id}`, { method: "DELETE" });
      if (!res.ok) return;
      if (activeQuiz?.id === id) {
        setActiveQuiz(null);
        setActiveItems([]);
        setGradeReport(null);
        setPromptPack(null);
      }
      await refreshList();
    } catch {
      // ignore transient error
    }
  }

  async function handleGradeInteractive() {
    if (!activeQuiz) return;
    setGrading(true);
    setGradeError(null);
    try {
      const answerPayload = activeItems.map((item) => ({
        itemId: item.id,
        answer: answers[item.id] ?? "",
      }));
      const res = await fetch(`/api/quizzes/${activeQuiz.id}/grade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: answerPayload }),
      });
      const json = (await res.json()) as {
        report?: CountryQuizGradeReport;
        error?: string;
      };
      if (!res.ok || !json.report) {
        throw new Error(json.error || `Grading failed (${res.status})`);
      }
      setGradeReport(json.report);
    } catch (err) {
      setGradeError(err instanceof Error ? err.message : "Failed to grade quiz.");
    } finally {
      setGrading(false);
    }
  }

  async function handleGradeRawOutput() {
    if (!activeQuiz || !rawLlmOutput.trim()) return;
    setGrading(true);
    setGradeError(null);
    try {
      const res = await fetch(`/api/quizzes/${activeQuiz.id}/grade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawOutput: rawLlmOutput }),
      });
      const json = (await res.json()) as {
        report?: CountryQuizGradeReport;
        error?: string;
      };
      if (!res.ok || !json.report) {
        throw new Error(json.error || `Grading failed (${res.status})`);
      }
      setGradeReport(json.report);
    } catch (err) {
      setGradeError(
        err instanceof Error ? err.message : "Failed to grade model output."
      );
    } finally {
      setGrading(false);
    }
  }

  async function copyPromptPack() {
    if (!promptPack) return;
    try {
      await navigator.clipboard.writeText(promptPack.promptText);
      setCopiedPack(true);
      setTimeout(() => setCopiedPack(false), 2000);
    } catch {
      // clipboard blocked
    }
  }

  const answeredCount = useMemo(
    () =>
      activeItems.filter((item) => (answers[item.id] ?? "").trim().length > 0)
        .length,
    [activeItems, answers]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Country-Specific Knowledge Quizzes"
        description="Generate verifiable, country-focused quizzes from live open data (REST Countries, OpenFlights, Open-Meteo ERA5, curated city facts, and synced benchmark items). Take quizzes interactively or export closed-book prompt packs to benchmark any LLM."
      />

      {/* Quiz Builder */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-neutral-400" aria-hidden />
            Create a Country Quiz
          </CardTitle>
          <CardDescription>
            Enter any country name or ISO code (e.g., Japan, Sweden, Brazil, MA)
            and choose how many questions to build.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateQuiz} className="space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="country-input" className={labelCls}>
                  Country Name or ISO Code
                </label>
                <input
                  id="country-input"
                  type="text"
                  value={countryInput}
                  onChange={(e) => setCountryInput(e.target.value)}
                  placeholder="e.g. South Korea, Japan, Sweden, KR"
                  className={inputCls}
                  required
                />
              </div>
              <div>
                <label htmlFor="quiz-difficulty" className={labelCls}>
                  Difficulty / Depth
                </label>
                <select
                  id="quiz-difficulty"
                  value={difficulty}
                  onChange={(e) =>
                    setDifficulty(e.target.value as "standard" | "hard")
                  }
                  className={inputCls}
                >
                  <option value="standard">Standard (Balanced Country Mix)</option>
                  <option value="hard">
                    Hard (District Topography, Rivers, Parks & Museums)
                  </option>
                </select>
              </div>
              <div>
                <label htmlFor="quiz-count" className={labelCls}>
                  Question Count
                </label>
                <select
                  id="quiz-count"
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Number(e.target.value))}
                  className={inputCls}
                >
                  <option value={5}>5 questions (quick check)</option>
                  <option value={10}>10 questions</option>
                  <option value={15}>15 questions (balanced)</option>
                  <option value={25}>25 questions</option>
                  <option value={50}>50 questions (standard suite)</option>
                  <option value={100}>100 questions (country benchmark)</option>
                  <option value={200}>200 questions (full spatial suite)</option>
                  <option value={300}>300 questions (statistical grade)</option>
                  <option value={500}>500 questions (max benchmark)</option>
                </select>
              </div>
              <div>
                <label htmlFor="source-mode" className={labelCls}>
                  Data Sources
                </label>
                <select
                  id="source-mode"
                  value={sourceMode}
                  onChange={(e) =>
                    setSourceMode(e.target.value as "live" | "synced_only")
                  }
                  className={inputCls}
                >
                  <option value="live">
                    Live Open Data + Curated + Synced DB
                  </option>
                  <option value="synced_only">
                    Offline (Synced DB + Curated City Facts)
                  </option>
                </select>
              </div>
            </div>

            {/* Quick-pick countries */}
            <div>
              <span className={labelCls}>Quick-Pick Countries</span>
              <div className="flex flex-wrap gap-1.5">
                {popularCountries.slice(0, 18).map((c) => {
                  const selected =
                    countryInput.trim().toLowerCase() === c.name.toLowerCase() ||
                    countryInput.trim().toUpperCase() === c.code;
                  return (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => setCountryInput(c.name)}
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                        selected
                          ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
                          : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                      }`}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
              {syncedCountries.length > 0 ? (
                <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                  Local synced DB has rich item pools for:{" "}
                  {syncedCountries
                    .slice(0, 8)
                    .map((s) => `${s.country} (${s.itemCount})`)
                    .join(", ")}
                  .
                </p>
              ) : null}
            </div>

            {/* Categories */}
            <div>
              <span className={labelCls}>
                Categories (leave all unchecked for balanced mix)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {EVALUATION_CATEGORIES.map((cat) => {
                  const active = selectedCategories.includes(cat.id);
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => toggleCategory(cat.id)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
                          : "border-neutral-200 bg-neutral-50 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                      }`}
                    >
                      {cat.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="quiz-title" className={labelCls}>
                  Custom Title (optional)
                </label>
                <input
                  id="quiz-title"
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Auto-generated if left blank"
                  className={inputCls}
                />
              </div>
              <div className="flex items-end gap-4 pb-1">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
                  <input
                    type="checkbox"
                    checked={includeTraps}
                    onChange={(e) => setIncludeTraps(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300"
                  />
                  Include false-premise hallucination traps
                </label>
              </div>
            </div>

            {/* Optional Custom Questions */}
            <div className="rounded-xl border border-neutral-200 bg-neutral-50/70 p-3.5 dark:border-neutral-800 dark:bg-neutral-900/50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wide text-neutral-600 uppercase dark:text-neutral-300">
                  Custom Country Questions ({customDrafts.length})
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowCustomBuilder((v) => !v)}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" aria-hidden />
                  {showCustomBuilder ? "Hide" : "Add Custom Question"}
                </Button>
              </div>
              {showCustomBuilder ? (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <input
                    type="text"
                    value={draftQuestion}
                    onChange={(e) => setDraftQuestion(e.target.value)}
                    placeholder="Question text..."
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={draftAnswer}
                    onChange={(e) => setDraftAnswer(e.target.value)}
                    placeholder="Gold answer..."
                    className={inputCls}
                  />
                  <div className="flex gap-2">
                    <select
                      value={draftCategory}
                      onChange={(e) =>
                        setDraftCategory(e.target.value as EvaluationCategory)
                      }
                      className={inputCls}
                    >
                      {EVALUATION_CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.shortLabel}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={addCustomDraft}
                    >
                      Add
                    </Button>
                  </div>
                </div>
              ) : null}
              {customDrafts.length > 0 ? (
                <ul className="mt-3 space-y-1.5 text-xs">
                  {customDrafts.map((d, idx) => (
                    <li
                      key={`${d.question}-${idx}`}
                      className="flex items-center justify-between rounded-lg border border-neutral-200 bg-white px-3 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
                    >
                      <span className="truncate">
                        <strong>Q:</strong> {d.question} →{" "}
                        <strong>A:</strong> {d.goldAnswer}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setCustomDrafts((prev) =>
                            prev.filter((_, i) => i !== idx)
                          )
                        }
                        className="ml-2 text-neutral-400 hover:text-red-500"
                        aria-label="Remove custom question"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            {createError ? (
              <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                {createError}
              </div>
            ) : null}

            {createWarnings.length > 0 ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                {createWarnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            ) : null}

            <div className="flex items-center gap-3">
              <Button type="submit" disabled={creating || !countryInput.trim()}>
                {creating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                    Generating Quiz…
                  </>
                ) : (
                  <>
                    <Globe className="mr-2 h-4 w-4" aria-hidden />
                    Generate Country Quiz
                  </>
                )}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Active Quiz Workspace */}
      {loadingDetail ? (
        <Card>
          <CardContent className="flex items-center justify-center py-12 text-sm text-neutral-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading quiz…
          </CardContent>
        </Card>
      ) : activeQuiz ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="info">{activeQuiz.countryCode}</Badge>
                  <Badge variant="neutral">{activeQuiz.itemCount} items</Badge>
                  <span className="font-mono text-xs text-neutral-400">
                    sha256:{activeQuiz.sha256.slice(0, 12)}
                  </span>
                </div>
                <CardTitle className="mt-1.5">{activeQuiz.title}</CardTitle>
                <CardDescription>
                  {activeQuiz.sourceSummary} · Created{" "}
                  {formatDate(activeQuiz.createdAt)}
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={activeTab === "take" ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => setActiveTab("take")}
                >
                  <Play className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  Take Quiz
                </Button>
                <Button
                  variant={activeTab === "pack" ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => setActiveTab("pack")}
                >
                  <ClipboardCopy className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  LLM Prompt Pack
                </Button>
                <Button
                  variant={activeTab === "inspect" ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => setActiveTab("inspect")}
                >
                  <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  Answer Key
                </Button>
                <a
                  href={`/api/quizzes/${activeQuiz.id}/pack?format=jsonl`}
                  download
                  className="inline-flex h-8 items-center rounded-lg border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700 shadow-sm hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  JSONL
                </a>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {gradeError ? (
              <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                {gradeError}
              </div>
            ) : null}

            {gradeReport && activeTab !== "inspect" ? (
              <GradeReportView
                report={gradeReport}
                onReset={() => setGradeReport(null)}
              />
            ) : activeTab === "take" ? (
              <div className="space-y-4">
                {activeItems.map((item) => {
                  const currentVal = answers[item.id] ?? "";
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-neutral-200 bg-neutral-50/60 p-4 dark:border-neutral-800 dark:bg-neutral-900/40"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-neutral-500">
                          Q{item.position}
                        </span>
                        <Badge variant="neutral">
                          {CATEGORY_MAP[item.category]?.shortLabel ?? item.category}
                        </Badge>
                        <Badge variant={tierBadgeVariant(item.evidenceTier)}>
                          {EVIDENCE_TIER_LABELS[item.evidenceTier]}
                        </Badge>
                        {item.format === "abstention-trap" ? (
                          <Badge variant="warning">False-premise check</Badge>
                        ) : null}
                      </div>
                      <p className="mt-2 text-sm font-medium text-neutral-900 dark:text-neutral-100">
                        {item.question}
                      </p>

                      {item.options && item.options.length > 0 ? (
                        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {item.options.map((opt, idx) => {
                            const letter = String.fromCharCode(65 + idx);
                            const selected = currentVal === letter;
                            return (
                              <button
                                key={letter}
                                type="button"
                                onClick={() =>
                                  setAnswers((prev) => ({
                                    ...prev,
                                    [item.id]: letter,
                                  }))
                                }
                                className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${
                                  selected
                                    ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
                                    : "border-neutral-200 bg-white text-neutral-800 hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
                                }`}
                              >
                                <span className="font-mono text-xs font-bold">
                                  {letter}.
                                </span>
                                <span>{opt}</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                          <input
                            type="text"
                            value={currentVal}
                            onChange={(e) =>
                              setAnswers((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            placeholder="Type your answer (or UNANSWERED if false premise)"
                            className={inputCls}
                          />
                          <Button
                            type="button"
                            variant={
                              currentVal === "UNANSWERED" ? "primary" : "secondary"
                            }
                            size="sm"
                            onClick={() =>
                              setAnswers((prev) => ({
                                ...prev,
                                [item.id]: "UNANSWERED",
                              }))
                            }
                            className="shrink-0"
                          >
                            UNANSWERED
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    Answered {answeredCount} of {activeItems.length} questions
                  </span>
                  <Button
                    type="button"
                    onClick={handleGradeInteractive}
                    disabled={grading || answeredCount === 0}
                  >
                    {grading ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Grading…
                      </>
                    ) : (
                      "Submit & Grade Quiz"
                    )}
                  </Button>
                </div>
              </div>
            ) : activeTab === "pack" ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-neutral-600 dark:text-neutral-300">
                    Copy this closed-book prompt pack into any AI model (ChatGPT,
                    Claude, Gemini, etc.), then paste its response below for
                    deterministic grading.
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={copyPromptPack}
                    disabled={!promptPack}
                  >
                    <ClipboardCopy className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                    {copiedPack ? "Copied!" : "Copy Prompt Pack"}
                  </Button>
                </div>
                <textarea
                  readOnly
                  value={promptPack?.promptText ?? ""}
                  rows={10}
                  className="w-full rounded-xl border border-neutral-200 bg-neutral-50 p-3 font-mono text-xs text-neutral-800 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-200"
                />
                <div>
                  <label htmlFor="llm-raw-output" className={labelCls}>
                    Paste Model Output to Grade
                  </label>
                  <textarea
                    id="llm-raw-output"
                    value={rawLlmOutput}
                    onChange={(e) => setRawLlmOutput(e.target.value)}
                    rows={8}
                    placeholder="Paste the LLM response containing [Q1 | ITEM:...] / FINAL ANSWER: ... lines (or numbered answers / JSON array)"
                    className="w-full rounded-xl border border-neutral-300 bg-white p-3 font-mono text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <Button
                  type="button"
                  onClick={handleGradeRawOutput}
                  disabled={grading || !rawLlmOutput.trim()}
                >
                  {grading ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Grading…
                    </>
                  ) : (
                    "Grade Model Response"
                  )}
                </Button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {activeItems.map((item) => {
                  const goldText =
                    item.options && /^[A-D]$/.test(item.goldAnswer)
                      ? item.options[item.goldAnswer.charCodeAt(0) - 65]
                      : null;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-neutral-200 bg-neutral-50/60 p-3.5 dark:border-neutral-800 dark:bg-neutral-900/40"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-neutral-500">
                          Q{item.position}
                        </span>
                        <Badge variant="neutral">
                          {CATEGORY_MAP[item.category]?.shortLabel ?? item.category}
                        </Badge>
                        <Badge variant={tierBadgeVariant(item.evidenceTier)}>
                          {EVIDENCE_TIER_LABELS[item.evidenceTier]}
                        </Badge>
                        <Badge variant="neutral">{item.format}</Badge>
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-neutral-900 dark:text-neutral-100">
                        {item.question}
                      </p>
                      {item.options ? (
                        <ul className="mt-2 grid grid-cols-1 gap-1 text-xs text-neutral-600 sm:grid-cols-2 dark:text-neutral-300">
                          {item.options.map((opt, idx) => {
                            const letter = String.fromCharCode(65 + idx);
                            const isGold = letter === item.goldAnswer;
                            return (
                              <li
                                key={letter}
                                className={
                                  isGold
                                    ? "font-semibold text-emerald-700 dark:text-emerald-400"
                                    : ""
                                }
                              >
                                {letter}. {opt}
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                      <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400">
                        <strong>Gold:</strong> {item.goldAnswer}
                        {goldText ? ` (${goldText})` : ""}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Saved Country Quizzes */}
      <Card>
        <CardHeader>
          <CardTitle>Saved Country Quizzes ({quizzes.length})</CardTitle>
          <CardDescription>
            Every quiz is stored locally with its SHA-256 content hash for
            reproducible human or LLM evaluation.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {listError ? (
            <div className="text-sm text-red-600 dark:text-red-400">
              {listError}
            </div>
          ) : loadingList ? (
            <div className="flex items-center gap-2 py-8 text-sm text-neutral-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading saved quizzes…
            </div>
          ) : quizzes.length === 0 ? (
            <EmptyState
              icon={<Globe className="h-6 w-6" aria-hidden />}
              title="No country quizzes yet"
              description="Use the form above to generate your first country-specific knowledge quiz."
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {quizzes.map((q) => {
                const isSelected = activeQuiz?.id === q.id;
                return (
                  <div
                    key={q.id}
                    className={`rounded-xl border p-4 transition-colors ${
                      isSelected
                        ? "border-neutral-900 bg-neutral-50 dark:border-neutral-200 dark:bg-neutral-900"
                        : "border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="info">{q.countryCode}</Badge>
                          <Badge variant="neutral">{q.itemCount} Qs</Badge>
                        </div>
                        <h3 className="mt-1.5 truncate text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                          {q.title}
                        </h3>
                        <p className="mt-0.5 truncate text-xs text-neutral-500 dark:text-neutral-400">
                          {q.sourceSummary}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteQuiz(q.id)}
                        className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-100 hover:text-red-600 dark:hover:bg-neutral-800"
                        aria-label={`Delete ${q.title}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        onClick={() => openQuiz(q.id, "take")}
                      >
                        <Play className="mr-1 h-3.5 w-3.5" aria-hidden />
                        Take Quiz
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => openQuiz(q.id, "pack")}
                      >
                        <ClipboardCopy className="mr-1 h-3.5 w-3.5" aria-hidden />
                        LLM Pack
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => openQuiz(q.id, "inspect")}
                      >
                        <Eye className="mr-1 h-3.5 w-3.5" aria-hidden />
                        Inspect
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
