"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Compass,
  Database,
  Layers,
  Search,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  MetricCard,
  PageHeader,
  cn,
} from "@/components/ui/primitives";
import type { V2SeoulPayload } from "@/app/api/v2/seoul/route";
import type { TaskFamily, VisibilityTier } from "@/lib/v2/types";

const FAMILY_LABELS: Record<TaskFamily, { short: string; title: string; summary: string }> = {
  A_constrained_ranking: {
    short: "A · Pareto Ranking",
    title: "Constrained Multi-Objective Ranking & Pareto Regret",
    summary:
      "Hard constraints (all-in rent, headway-adjusted commute, DEM slope, flood risk, short-term supply, Owl N-bus) + weighted objectives scored by HCVR@5, Top-1 Utility Regret, ε-Pareto Regret, NDCG@5, Popularity Lift, and Fair-0.8.",
  },
  B_counterfactual_flip: {
    short: "B · Counterfactuals",
    title: "Counterfactual Constraint Flips & Fairness Invariance",
    summary:
      "Stateless minimal pairs: 45 physical/institutional single-constraint flips (scored by Directional Flip Fidelity) + 15 fairness-invariance swaps (penalizing any rank displacement Δrank ≠ 0).",
  },
  C_numeric_interval: {
    short: "C · Numeric + 90% PI",
    title: "Open-Ended Numeric & 90% Prediction Intervals",
    summary:
      "Continuous point estimates and 90% intervals (α = 0.10) across all-in rent, commute minutes, DEM relief, park area, PM2.5 days, and transfer meters — scored with MdAPE, Coverage, and strictly proper scale-invariant MLIS.",
  },
  D_short_answer_or_nearmiss: {
    short: "D · Short-Ans / Near-Miss",
    title: "Structured Short-Answer (80%) & 8–10 Option Near-Miss MCQs (20%)",
    summary:
      "Retires 4-option trivia MCQs in favor of deterministic short-answer rules and 8–10 same-tier near-miss options grounded in Seoul Metro corridors and Q4 2026 policy shifts.",
  },
  E_false_premise_twin: {
    short: "E · Epistemic Twins",
    title: "1:1 Matched Stealth False-Premise Traps & True Twins",
    summary:
      "60 traps + 60 syntactically identical true twins (TF-IDF probe ROC-AUC ≈ 0.50), requiring ANSWER/INVALID_PREMISE + confidence p_i, scored by Gullibility Rate, False Abstention Rate, Brier Score, and E-AURC.",
  },
};

const FAMILY_ORDER: readonly TaskFamily[] = [
  "A_constrained_ranking",
  "B_counterfactual_flip",
  "C_numeric_interval",
  "D_short_answer_or_nearmiss",
  "E_false_premise_twin",
];

function formatKrw(amount: number): string {
  return `₩${Math.round(amount / 1000).toLocaleString()}k`;
}

function tierBadgeVariant(tier: VisibilityTier): "warning" | "info" | "verified" {
  if (tier === "head") return "warning";
  if (tier === "mid") return "info";
  return "verified";
}

export default function AtlasEvalV2Page() {
  const [data, setData] = useState<V2SeoulPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tierFilter, setTierFilter] = useState<"all" | VisibilityTier>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFamily, setActiveFamily] = useState<TaskFamily>("A_constrained_ranking");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/v2/seoul");
        const json = (await res.json()) as V2SeoulPayload & { error?: string };
        if (!cancelled) {
          if (!res.ok || !json.available) {
            setError(json.error ?? "Failed to load AtlasEval v2 Seoul dataset.");
          } else {
            setData(json);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load AtlasEval v2.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredDongs = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.cityDataPack.dongs.filter((d) => {
      if (tierFilter !== "all" && d.visibilityTier !== tierFilter) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.koreanName.toLowerCase().includes(q) ||
        d.gu.toLowerCase().includes(q) ||
        d.nearestStation.toLowerCase().includes(q)
      );
    });
  }, [data, tierFilter, searchQuery]);

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="AtlasEval v2"
          title="Seoul 60-Dong Urban Livability & Relocation MVP"
          description="Loading 600-item corpus, 4-gate hygiene audit, and reference baselines..."
        />
        <Card>
          <CardContent className="py-12 text-center text-sm text-neutral-500">
            Loading AtlasEval v2 artifacts...
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="AtlasEval v2"
          title="Seoul 60-Dong Urban Livability & Relocation MVP"
        />
        <Card>
          <CardContent className="py-8 text-sm text-rose-600 dark:text-rose-400">
            {error ?? "AtlasEval v2 dataset unavailable."}
          </CardContent>
        </Card>
      </div>
    );
  }

  const {
    hygieneReport,
    baselines,
    modelResults = [],
    modelResultsGeneratedAt,
    manifest,
    cityDataPack,
    sampleItemsByFamily,
  } = data;
  const activeSamples = sampleItemsByFamily[activeFamily] ?? [];

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="AtlasEval v2 · Seoul MVP"
        title="Non-Saturating Urban Livability & Relocation Benchmark"
        description="600 stateless items across 60 stratified Seoul administrative dongs (all 25 gu), replacing encyclopedic map trivia with constrained multi-objective Pareto ranking, counterfactual constraint flips, calibrated 90% numeric intervals, near-miss rules, and 1:1 matched stealth false-premise twins."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={hygieneReport.passedAllGates ? "verified" : "error"}>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
              4-Gate Hygiene: {hygieneReport.passedAllGates ? "PASS" : "FAIL"}
            </Badge>
            {data.hasCroissantMetadata ? (
              <Badge variant="info">Croissant 1.1 + RAI</Badge>
            ) : null}
            <Link
              href="/methodology#v2-upgrade"
              className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
            >
              Methodology →
            </Link>
          </div>
        }
      />

      {/* Top KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Total Items (5 Families)"
          value={String(manifest.totalItems)}
          description={`${manifest.publicDevCount} public-dev · ${manifest.privateHoldoutCount} private holdout`}
          icon={<Layers className="h-4 w-4" aria-hidden />}
        />
        <MetricCard
          label="Geographic Clusters"
          value={`${manifest.clusterCount} dongs`}
          description={`All 25 Seoul gu · ${manifest.dongTiers.head} head / ${manifest.dongTiers.mid} mid / ${manifest.dongTiers.tail} tail`}
          icon={<Compass className="h-4 w-4" aria-hidden />}
        />
        <MetricCard
          label="Trap vs. Twin Shortcut AUC"
          value={hygieneReport.gate3ShortcutProbeTfIdf.rocAuc.toFixed(3)}
          description={`TF-IDF 5-fold CV ≤ ${hygieneReport.gate3ShortcutProbeTfIdf.maxAllowedAuc.toFixed(2)} gate · ${hygieneReport.gate2EntityLeakageLinter.leakCount} entity leaks`}
          icon={<ShieldCheck className="h-4 w-4" aria-hidden />}
        />
        <MetricCard
          label="License & Integrity"
          value="ODbL Isolated"
          description={`sha256 ${manifest.datasetSha256.slice(0, 12)}… · ${manifest.privateHoldoutCommitmentsCount} hashed holdouts`}
          icon={<Database className="h-4 w-4" aria-hidden />}
        />
      </div>

      {/* Frontier Model Leaderboard (Closed-Book) */}
      {modelResults.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-indigo-600 dark:text-indigo-400" aria-hidden />
              Frontier Model Leaderboard (Closed-Book · 600 Items · 60-Dong Cluster BCa CI)
            </CardTitle>
            <CardDescription>
              Strict closed-book runs across all 600 Seoul v2 items (blinded IDs, separated
              counterfactual and trap/twin pairs). Graded deterministically with the exact same
              composite and BCa cluster-bootstrap pipeline as the reference baselines.
              {modelResultsGeneratedAt
                ? ` Updated ${new Date(modelResultsGeneratedAt).toLocaleString()}.`
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800">
                    <th className="px-3 py-2 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      #
                    </th>
                    <th className="px-3 py-2 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      Model & Effort
                    </th>
                    <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      Composite
                    </th>
                    <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      Dev / Holdout
                    </th>
                    <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      A · Rank
                    </th>
                    <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      B · DFF
                    </th>
                    <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      C · Num
                    </th>
                    <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      D · Short
                    </th>
                    <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      E · Epist
                    </th>
                    <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      HCVR@5
                    </th>
                    <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                      Gullibility
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {modelResults.map((m, idx) => (
                    <tr
                      key={m.runId}
                      className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                    >
                      <td className="tnum px-3 py-2.5 font-mono text-xs text-neutral-400">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-neutral-900 dark:text-neutral-100">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{m.label}</span>
                          <Badge variant="neutral">{m.effort}</Badge>
                        </div>
                        <div className="font-mono text-[11px] text-neutral-400">
                          {m.provider} · {m.answeredCount}/{m.totalItems} parsed
                        </div>
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-base font-bold text-neutral-900 dark:text-neutral-50">
                        {m.compositeScorePct.toFixed(1)}%
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-xs text-neutral-600 dark:text-neutral-400">
                        {m.splitCompositePct.public_dev.toFixed(1)}% /{" "}
                        {m.splitCompositePct.private_holdout.toFixed(1)}%
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                        {m.familyScoresPct.A_constrained_ranking.toFixed(1)}%
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                        {m.familyScoresPct.B_counterfactual_flip.toFixed(1)}%
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                        {m.familyScoresPct.C_numeric_interval.toFixed(1)}%
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                        {m.familyScoresPct.D_short_answer_or_nearmiss.toFixed(1)}%
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                        {m.familyScoresPct.E_false_premise_twin.toFixed(1)}%
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                        {(m.ranking.meanHcvrAt5 * 100).toFixed(1)}%
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                        {(m.epistemic.gullibilityRate * 100).toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Reference Baselines */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-neutral-500 dark:text-neutral-400" aria-hidden />
            Non-LLM Reference Baselines (600 Items · 60-Dong Cluster BCa CI)
          </CardTitle>
          <CardDescription>
            Calibrates exact ceiling and failure floors before evaluating frontier models across
            Closed-Book (Regime 1) and Frozen Tabular RAG (Regime 2). Note how the Tourist-Hub
            Popularity Heuristic incurs +113% Popularity Lift, 46% hard-constraint violations, and
            0% counterfactual adaptability.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800">
                  <th className="px-3 py-2 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    Baseline
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    Regime
                  </th>
                  <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    Composite
                  </th>
                  <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    NDCG@5 (95% BCa CI)
                  </th>
                  <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    HCVR@5
                  </th>
                  <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    Pop. Lift
                  </th>
                  <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    Fair-0.8
                  </th>
                  <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    DFF
                  </th>
                  <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    MLIS (90%)
                  </th>
                  <th className="tnum px-3 py-2 text-right text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    E-AURC
                  </th>
                </tr>
              </thead>
              <tbody>
                {baselines.map((b) => (
                  <tr
                    key={b.baselineId}
                    className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                  >
                    <td className="px-3 py-2.5 font-medium text-neutral-900 dark:text-neutral-100">
                      <div>{b.label}</div>
                      <div className="font-mono text-[11px] text-neutral-400">
                        {b.baselineId}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge variant={b.regime === "frozen_tabular_rag" ? "info" : "neutral"}>
                        {b.regime === "frozen_tabular_rag" ? "Regime 2 RAG" : "Regime 1"}
                      </Badge>
                    </td>
                    <td className="tnum px-3 py-2.5 text-right font-semibold text-neutral-900 dark:text-neutral-50">
                      {b.compositeScorePct.toFixed(1)}%
                    </td>
                    <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                      {b.ranking.meanNdcgAt5.toFixed(3)}{" "}
                      <span className="text-xs text-neutral-400">
                        [{b.ranking.clusterCiNdcg.lower95.toFixed(2)},{" "}
                        {b.ranking.clusterCiNdcg.upper95.toFixed(2)}]
                      </span>
                    </td>
                    <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                      {(b.ranking.meanHcvrAt5 * 100).toFixed(1)}%
                    </td>
                    <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                      {b.ranking.meanPopularityLift >= 0 ? "+" : ""}
                      {(b.ranking.meanPopularityLift * 100).toFixed(1)}%
                    </td>
                    <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                      {(b.ranking.meanFair08Exposure * 100).toFixed(1)}%
                    </td>
                    <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                      {b.counterfactual.dffPct.toFixed(1)}%
                    </td>
                    <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                      {b.numericInterval.meanMlis90.toFixed(2)}
                    </td>
                    <td className="tnum px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-300">
                      {b.epistemic.eAurc.toFixed(3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* 4-Gate Automated Hygiene Pipeline */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden />
            4-Gate Automated Benchmark-Hygiene Pipeline
          </CardTitle>
          <CardDescription>
            Every AtlasEval v2 release passes all four automated CI checks before locking splits.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-2">
            {[
              {
                name: "Gate 1 · Stateless & Canonical Glossary",
                passed: hygieneReport.gate1StatelessAndGlossary.passed,
                detail: `${hygieneReport.gate1StatelessAndGlossary.totalItems} unique stateless items · ${hygieneReport.gate1StatelessAndGlossary.missingGlossaryCount} missing glossary · ${hygieneReport.gate1StatelessAndGlossary.duplicateIdCount} duplicate IDs`,
              },
              {
                name: "Gate 2 · Cross-Item Entity-Leakage Linter",
                passed: hygieneReport.gate2EntityLeakageLinter.passed,
                detail: `${hygieneReport.gate2EntityLeakageLinter.checkedPairs.toLocaleString()} item pairs audited · ${hygieneReport.gate2EntityLeakageLinter.leakCount} premise-to-target leaks`,
              },
              {
                name: "Gate 3 · TF-IDF Residual-Cue Shortcut Probe",
                passed: hygieneReport.gate3ShortcutProbeTfIdf.passed,
                detail: `${hygieneReport.gate3ShortcutProbeTfIdf.trapCount} traps vs. ${hygieneReport.gate3ShortcutProbeTfIdf.twinCount} twins · ${hygieneReport.gate3ShortcutProbeTfIdf.cvFolds}-fold CV ROC-AUC = ${hygieneReport.gate3ShortcutProbeTfIdf.rocAuc.toFixed(4)} (≤ ${hygieneReport.gate3ShortcutProbeTfIdf.maxAllowedAuc})`,
              },
              {
                name: "Gate 4 · Canary GUID & Split Integrity",
                passed: hygieneReport.gate4CanaryAndChecksum.passed,
                detail: `Canary ${manifest.canaryGuid} · 60/40 split (${manifest.publicDevCount}/${manifest.privateHoldoutCount}) across ${manifest.clusterCount} clusters`,
              },
            ].map((gate) => (
              <div
                key={gate.name}
                className="flex items-start gap-3 rounded-lg border border-neutral-200 p-3.5 dark:border-neutral-800"
              >
                {gate.passed ? (
                  <CheckCircle2 className="mt-0.5 h-4.5 w-4.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <XCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600 dark:text-rose-400" />
                )}
                <div>
                  <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    {gate.name}
                  </p>
                  <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                    {gate.detail}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Public-Dev Sample Inspector across Task Families A-E */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Task Families A–E Inspector (Public-Dev Samples)</CardTitle>
              <CardDescription className="mt-1">
                Inspect concrete prompts from the 360-item public-dev split; the 240-item private
                holdout remains hash-committed to prevent contamination.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FAMILY_ORDER.map((fam) => (
                <button
                  key={fam}
                  type="button"
                  onClick={() => setActiveFamily(fam)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                    activeFamily === fam
                      ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
                      : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  )}
                >
                  {FAMILY_LABELS[fam].short}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg bg-neutral-50 p-3.5 text-sm dark:bg-neutral-900/60">
            <p className="font-medium text-neutral-900 dark:text-neutral-100">
              {FAMILY_LABELS[activeFamily].title}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
              {FAMILY_LABELS[activeFamily].summary}
            </p>
          </div>

          <div className="space-y-3">
            {activeSamples.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    {item.id}
                  </span>
                  <Badge variant="neutral">{item.evidenceTier}</Badge>
                  <Badge variant="info">{item.clusterId}</Badge>
                  {item.failureModes.map((fm) => (
                    <Badge key={fm} variant="warning">
                      {fm}
                    </Badge>
                  ))}
                </div>
                <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-neutral-800 dark:text-neutral-200">
                  {item.prompt}
                </p>
                {item.taskFamily === "D_short_answer_or_nearmiss" && item.options ? (
                  <div className="mt-2 grid gap-1 sm:grid-cols-2">
                    {item.options.map((opt, idx) => (
                      <div
                        key={opt}
                        className="rounded bg-neutral-50 px-2 py-1 font-mono text-xs text-neutral-700 dark:bg-neutral-900 dark:text-neutral-300"
                      >
                        {String.fromCharCode(65 + idx)}. {opt}
                      </div>
                    ))}
                  </div>
                ) : null}
                <div className="mt-2.5 flex flex-wrap gap-3 text-xs text-neutral-500 dark:text-neutral-400">
                  <span>Source: {item.sourceRef}</span>
                  <span>Template: {item.templateId}</span>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 60-Dong Stratified City Data Pack Table */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Seoul 60-Dong Stratified City Data Pack (Regime 2 Tables)</CardTitle>
              <CardDescription className="mt-1">
                20 head/tourist, 20 mid-tier, and 20 long-tail residential dongs spanning all 25
                Seoul gu (completeness floor ≥ {cityDataPack.completenessFloorPct}%; ODbL OSM layer
                isolated at <span className="font-mono">{cityDataPack.licensePartition.osmLayerPath}</span>).
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-neutral-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter dong, gu, station..."
                  className="rounded-lg border border-neutral-200 bg-white py-1.5 pr-3 pl-8 text-xs text-neutral-900 outline-none focus:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100"
                />
              </div>
              {(["all", "head", "mid", "tail"] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setTierFilter(tier)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1.5 text-xs font-medium capitalize transition-colors",
                    tierFilter === tier
                      ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
                      : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
                  )}
                >
                  {tier}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="max-h-[460px] overflow-auto">
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-white dark:bg-neutral-950">
                <tr className="border-b border-neutral-200 dark:border-neutral-800">
                  <th className="px-2.5 py-2 text-left font-semibold text-neutral-500 uppercase">
                    Dong / Gu
                  </th>
                  <th className="px-2.5 py-2 text-left font-semibold text-neutral-500 uppercase">
                    Tier
                  </th>
                  <th className="px-2.5 py-2 text-left font-semibold text-neutral-500 uppercase">
                    Station &amp; Peak Headway
                  </th>
                  <th className="tnum px-2.5 py-2 text-right font-semibold text-neutral-500 uppercase">
                    All-In / Mo
                  </th>
                  <th className="tnum px-2.5 py-2 text-right font-semibold text-neutral-500 uppercase">
                    Slope P90
                  </th>
                  <th className="px-2.5 py-2 text-center font-semibold text-neutral-500 uppercase">
                    Owl Bus
                  </th>
                  <th className="px-2.5 py-2 text-center font-semibold text-neutral-500 uppercase">
                    Flood Risk
                  </th>
                  <th className="tnum px-2.5 py-2 text-right font-semibold text-neutral-500 uppercase">
                    Crime (Res → Ambient)
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredDongs.map((d) => (
                  <tr
                    key={d.id}
                    className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                  >
                    <td className="px-2.5 py-2">
                      <div className="font-medium text-neutral-900 dark:text-neutral-100">
                        {d.name}{" "}
                        <span className="text-neutral-400">({d.koreanName})</span>
                      </div>
                      <div className="text-[11px] text-neutral-500">{d.gu}</div>
                    </td>
                    <td className="px-2.5 py-2">
                      <Badge variant={tierBadgeVariant(d.visibilityTier)}>
                        {d.visibilityTier}
                      </Badge>
                    </td>
                    <td className="px-2.5 py-2 text-neutral-700 dark:text-neutral-300">
                      <div>{d.nearestStation}</div>
                      <div className="tnum text-[11px] text-neutral-500">
                        {d.peakHeadwayMin}m peak · +{d.transferPenaltyMin}m transfer
                      </div>
                    </td>
                    <td className="tnum px-2.5 py-2 text-right text-neutral-900 dark:text-neutral-100">
                      <div className="font-medium">{formatKrw(d.allInMonthlyKrw)}</div>
                      <div className="text-[11px] text-neutral-500">
                        {formatKrw(d.medianWolseKrw)} + {formatKrw(d.medianGwallibiKrw)}
                      </div>
                    </td>
                    <td className="tnum px-2.5 py-2 text-right text-neutral-700 dark:text-neutral-300">
                      {d.slopeP90Pct.toFixed(1)}%
                    </td>
                    <td className="px-2.5 py-2 text-center">
                      {d.owlBusCoverage ? (
                        <Badge variant="verified">Yes</Badge>
                      ) : (
                        <Badge variant="neutral">No</Badge>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-center">
                      {d.floodTraceRisk ? (
                        <Badge variant="error">Elevated</Badge>
                      ) : (
                        <Badge variant="verified">Low</Badge>
                      )}
                    </td>
                    <td className="tnum px-2.5 py-2 text-right text-neutral-700 dark:text-neutral-300">
                      {d.crimePer100kResidents} →{" "}
                      <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                        {d.crimePer100kAmbient}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Failure Modes F1-F8 */}
      <Card>
        <CardHeader>
          <CardTitle>Eight Orthogonal Urban Failure Modes (F1–F8)</CardTitle>
          <CardDescription>
            Every benchmark item maps explicitly to one or more mechanistically distinct failure
            modes rather than coarse trivia buckets.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-2">
            {data.failureModes.map((fm) => (
              <div
                key={fm.code}
                className="rounded-lg border border-neutral-200 p-3.5 dark:border-neutral-800"
              >
                <div className="flex items-center gap-2">
                  <Badge variant="warning">{fm.code}</Badge>
                  <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    {fm.name}
                  </p>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                  {fm.description}
                </p>
                <p className="mt-1.5 font-mono text-[11px] text-neutral-500">
                  Metric: {fm.primaryMetric}
                </p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
