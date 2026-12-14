import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  MetricCard,
  PageHeader,
} from "@/components/ui/primitives";
import { BENCHMARKS } from "@/lib/domain/benchmarks";
import {
  EVALUATION_CATEGORIES,
  EVIDENCE_TIER_LABELS,
} from "@/lib/domain/categories";
import {
  PROMPT_TEMPLATE_VERSION,
  STANDARD_SYSTEM_PROMPTS,
  computeSystemPromptHash,
} from "@/lib/domain/prompts";
import type {
  BenchmarkDefinition,
  EvidenceTier,
  QuestionFormat,
} from "@/lib/domain/types";

export const metadata: Metadata = {
  title: "Methodology",
  description:
    "How AtlasEval measures city and travel knowledge: six weighted benchmarks, a three-tier evidence taxonomy, chance-adjusted scoring, Wilson confidence intervals, and false-premise hallucination traps — all grounded in authoritative open data.",
};

const EVIDENCE_TIER_ORDER: readonly EvidenceTier[] = [
  "authoritative_fact",
  "measured_index",
  "curated_rubric",
];

const EVIDENCE_TIER_DEFINITIONS: Record<
  EvidenceTier,
  { shortName: string; definition: string; examples: string }
> = {
  authoritative_fact: {
    shortName: "Authoritative Fact",
    definition:
      "A binary, independently checkable claim with a single correct answer in an authoritative open dataset. There is no expert judgement involved: the fact is either in the source record or it is not.",
    examples:
      "IATA code for a named airport, capital versus largest city, currency and driving side, city elevation, monthly climate normals from ERA5 reanalysis.",
  },
  measured_index: {
    shortName: "Measured Index",
    definition:
      "A quantitative measurement computable from open data by a published, reproducible method. The value depends on the measurement procedure, so the procedure, source vintage, and units are recorded with every item.",
    examples:
      "Share of mapped protected cycleways, park and green-space share, PPP price-level ratios, GDP per capita (PPP), transit-stop density.",
  },
  curated_rubric: {
    shortName: "Curated Rubric",
    definition:
      "A human-curated judgement that cannot be reduced to a single API field — street-level cultural nuance, neighbourhood character, dining etiquette. These items come only from versioned, cited local-expert JSONL imports and are always labelled as curated.",
    examples:
      "Neighbourhood 'vibe' and character, contemporary dining trends, subtle local customs that structured knowledge graphs do not capture.",
  },
};

const FORMAT_LABELS: Record<QuestionFormat, string> = {
  mcq: "Multiple choice (4 options)",
  "short-answer": "Short answer",
  numeric: "Numeric estimate",
  "abstention-trap": "Abstention trap (false premise)",
};

function formatPct(value: number): string {
  return `${(value * 100).toFixed(0)}%`;
}

function Section({
  id,
  eyebrow,
  title,
  description,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-24">
      <p className="text-xs font-semibold tracking-widest text-neutral-500 uppercase dark:text-neutral-400">
        {eyebrow}
      </p>
      <h2
        id={`${id}-heading`}
        className="mt-1.5 text-xl font-semibold tracking-tight text-neutral-900 sm:text-2xl dark:text-neutral-50"
      >
        {title}
      </h2>
      {description ? (
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-neutral-600 sm:text-base dark:text-neutral-400">
          {description}
        </p>
      ) : null}
      <div className="mt-5">{children}</div>
    </section>
  );
}

const thClass =
  "px-3 py-2.5 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400";
const tdClass =
  "px-3 py-3 align-top text-sm text-neutral-700 dark:text-neutral-300";

function tierBadgeVariant(
  tier: EvidenceTier
): "verified" | "info" | "warning" {
  if (tier === "authoritative_fact") return "verified";
  if (tier === "measured_index") return "info";
  return "warning";
}

function BenchmarkDetailCard({ benchmark }: { benchmark: BenchmarkDefinition }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>{benchmark.name}</CardTitle>
            <p className="mt-1 font-mono text-xs text-neutral-400 dark:text-neutral-500">
              {benchmark.slug}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={tierBadgeVariant(benchmark.evidenceTier)}>
              {EVIDENCE_TIER_LABELS[benchmark.evidenceTier]}
            </Badge>
            <Badge variant="neutral">
              Weight {formatPct(benchmark.weight)}
            </Badge>
            <Badge variant="neutral">{FORMAT_LABELS[benchmark.format]}</Badge>
          </div>
        </div>
        <CardDescription>{benchmark.description}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <h4 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
              Data sources
            </h4>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              {benchmark.dataSources.map((source) => (
                <li key={source}>{source}</li>
              ))}
            </ul>
            <dl className="mt-4 space-y-2 text-sm">
              <div>
                <dt className="font-medium text-neutral-900 dark:text-neutral-100">
                  Official source
                </dt>
                <dd className="mt-0.5 break-words text-neutral-500 dark:text-neutral-400">
                  {benchmark.officialSource}
                </dd>
              </div>
              <div>
                <dt className="font-medium text-neutral-900 dark:text-neutral-100">
                  License
                </dt>
                <dd className="mt-0.5 text-neutral-500 dark:text-neutral-400">
                  {benchmark.license}
                </dd>
              </div>
              <div>
                <dt className="font-medium text-neutral-900 dark:text-neutral-100">
                  Citation
                </dt>
                <dd className="mt-0.5 text-neutral-500 dark:text-neutral-400">
                  {benchmark.citation}
                </dd>
              </div>
            </dl>
          </div>
          <div>
            <h4 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
              Grading
            </h4>
            <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              {benchmark.gradingSummary}
            </p>
            <h4 className="mt-4 text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
              Limitations
            </h4>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              {benchmark.limitations.map((limitation) => (
                <li key={limitation}>{limitation}</li>
              ))}
            </ul>
            <h4 className="mt-4 text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
              Contamination safeguards
            </h4>
            <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              {benchmark.contaminationNotes}
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function MethodologyPage() {
  const systemPromptHash = computeSystemPromptHash();
  const totalWeight = BENCHMARKS.reduce((sum, b) => sum + b.weight, 0);
  const formatEntries = Object.entries(STANDARD_SYSTEM_PROMPTS) as [
    QuestionFormat,
    string,
  ][];

  return (
    <div className="space-y-14">
      <PageHeader
        eyebrow="Methodology"
        title="How AtlasEval measures city &amp; travel knowledge"
        description="Six weighted benchmarks, nine evaluation categories, and a three-tier evidence taxonomy — every item grounded in authoritative open data, scored by published formulas, and reproducible from a versioned evaluation condition. No score is ever fabricated, imputed, or filled in by hand."
      >
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge variant="verified">
            Authoritative Open Data • Zero Fabricated Scores
          </Badge>
          <Badge variant="neutral">
            Prompt template {PROMPT_TEMPLATE_VERSION}
          </Badge>
          <Badge variant="neutral" className="font-mono">
            system prompt sha256:{systemPromptHash}
          </Badge>
        </div>
      </PageHeader>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricCard
          label="Benchmarks"
          value={BENCHMARKS.length}
          description="Independently weighted suites"
        />
        <MetricCard
          label="Categories"
          value={EVALUATION_CATEGORIES.length}
          description="Scored breakdowns across every suite"
        />
        <MetricCard
          label="Evidence tiers"
          value={EVIDENCE_TIER_ORDER.length}
          description="Fact, measured index, curated rubric"
        />
        <MetricCard
          label="Total weight"
          value={formatPct(totalWeight)}
          description="Weights always sum to 100%"
        />
      </div>

      <Section
        id="benchmarks"
        eyebrow="Benchmark weights &amp; sources"
        title="The six benchmarks"
        description="Each benchmark contributes a fixed weight to the overall score. Weights never change silently: a weight change is a new methodology version, and historical runs keep the weights they were scored under."
      >
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-160">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800">
                  <th className={thClass}>Benchmark</th>
                  <th className={thClass}>Weight</th>
                  <th className={thClass}>Format &amp; chance baseline</th>
                  <th className={thClass}>Evidence tier</th>
                  <th className={thClass}>Live sync</th>
                </tr>
              </thead>
              <tbody>
                {BENCHMARKS.map((benchmark) => (
                  <tr
                    key={benchmark.slug}
                    className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                  >
                    <td className={tdClass}>
                      <p className="font-medium text-neutral-900 dark:text-neutral-50">
                        {benchmark.name}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-neutral-400 dark:text-neutral-500">
                        {benchmark.slug}
                      </p>
                    </td>
                    <td className={tdClass}>
                      <span className="tnum font-medium text-neutral-900 dark:text-neutral-50">
                        {formatPct(benchmark.weight)}
                      </span>
                      <span
                        className="mt-1.5 block h-1.5 w-24 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800"
                        role="img"
                        aria-label={`Weight ${formatPct(benchmark.weight)}`}
                      >
                        <span
                          className="block h-full bg-neutral-900 dark:bg-neutral-100"
                          style={{ width: `${benchmark.weight * 100}%` }}
                        />
                      </span>
                    </td>
                    <td className={tdClass}>
                      {FORMAT_LABELS[benchmark.format]}
                      <span className="tnum block text-xs text-neutral-400 dark:text-neutral-500">
                        chance baseline {(benchmark.chanceBaseline * 100).toFixed(0)}%
                      </span>
                    </td>
                    <td className={tdClass}>
                      <Badge variant={tierBadgeVariant(benchmark.evidenceTier)}>
                        {EVIDENCE_TIER_LABELS[benchmark.evidenceTier]}
                      </Badge>
                    </td>
                    <td className={tdClass}>
                      {benchmark.liveSyncSupported ? "Yes" : "No"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <p className="mt-4 max-w-3xl text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
          Live sources used across the suites: OpenFlights airports and routes
          for aviation graph facts; Wikidata for transit systems, civic
          structures, geography, and culture; the OpenStreetMap Overpass API
          for protected cycleways, parks, and pedestrian zones; Open-Meteo
          ERA5 historical reanalysis for climate normals; the World Bank ICP
          price-level ratios and World Development Indicators for cost and
          economy; and REST Countries for currencies, languages, and driving
          side. Full per-benchmark sources, licenses, and citations appear
          below.
        </p>
      </Section>

      <Section
        id="evidence-tiers"
        eyebrow="Evidence taxonomy"
        title="How we measure urban quality vs. subjective limits"
        description="Not every city question can be answered from an API. AtlasEval separates what can be measured objectively from what requires human judgement, and labels every item so readers can filter to strictly verified facts."
      >
        <div className="grid gap-4 lg:grid-cols-3">
          {EVIDENCE_TIER_ORDER.map((tier) => {
            const definition = EVIDENCE_TIER_DEFINITIONS[tier];
            return (
              <Card key={tier}>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle>{EVIDENCE_TIER_LABELS[tier]}</CardTitle>
                    <Badge variant={tierBadgeVariant(tier)}>
                      {definition.shortName}
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-xs text-neutral-400 dark:text-neutral-500">
                    {tier}
                  </p>
                </CardHeader>
                <CardContent>
                  <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                    {definition.definition}
                  </p>
                  <p className="mt-3 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                    <span className="font-semibold text-neutral-700 dark:text-neutral-200">
                      Examples:{" "}
                    </span>
                    {definition.examples}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Urban quality: measured, not vibed</CardTitle>
            <CardDescription>
              City-layout quality is scored only on signals that can be
              recomputed from open data. Subjective street-level nuance is
              isolated in curated rubrics and never blended into measured
              scores without a label.
            </CardDescription>
          </CardHeader>
          <div className="overflow-x-auto px-2 pb-4">
            <table className="w-full min-w-160">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800">
                  <th className={thClass}>Signal</th>
                  <th className={thClass}>How it is measured</th>
                  <th className={thClass}>Tier</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-neutral-100 dark:border-neutral-800/60">
                  <td className={tdClass}>Protected bike infrastructure</td>
                  <td className={tdClass}>
                    OpenStreetMap Overpass queries count cycleways mapped as
                    physically separated or track-level infrastructure,
                    distinguished from painted lanes.
                  </td>
                  <td className={tdClass}>
                    <Badge variant="info">Measured Index</Badge>
                  </td>
                </tr>
                <tr className="border-b border-neutral-100 dark:border-neutral-800/60">
                  <td className={tdClass}>Park &amp; green-space share</td>
                  <td className={tdClass}>
                    Mapped park and green-space land cover from OpenStreetMap
                    relative to built-up area.
                  </td>
                  <td className={tdClass}>
                    <Badge variant="info">Measured Index</Badge>
                  </td>
                </tr>
                <tr className="border-b border-neutral-100 dark:border-neutral-800/60">
                  <td className={tdClass}>Transit access</td>
                  <td className={tdClass}>
                    Wikidata rapid-transit systems and OSM/GTFS station
                    metadata: lines, stations, and airport-to-downtown links.
                  </td>
                  <td className={tdClass}>
                    <Badge variant="verified">Authoritative Fact</Badge>
                  </td>
                </tr>
                <tr>
                  <td className={tdClass}>Neighbourhood character &amp; etiquette</td>
                  <td className={tdClass}>
                    Versioned local-expert JSONL rubrics with explicit
                    citations. No single global API captures this, so it is
                    never presented as measured fact.
                  </td>
                  <td className={tdClass}>
                    <Badge variant="warning">Curated Rubric</Badge>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      </Section>

      <Section
        id="scoring"
        eyebrow="Scoring"
        title="Chance-adjusted normalization &amp; uncertainty"
        description="Raw accuracy rewards guessing on multiple-choice items. AtlasEval reports a chance-adjusted score so a model that guesses at random scores zero, and every score carries a 95% confidence interval."
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Chance-adjusted normalization</CardTitle>
              <CardDescription>
                Applied per benchmark using that benchmark&apos;s chance
                baseline: 25% for four-option multiple choice, 0% for
                short-answer, numeric, and abstention-trap items.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <pre className="overflow-x-auto rounded-lg bg-neutral-950 px-4 py-3 font-mono text-xs leading-relaxed text-neutral-100 dark:bg-neutral-900">
{`normalized = max(0, (accuracy - chance) / (1 - chance)) × 100`}
              </pre>
              <p className="mt-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                Accuracy at the chance baseline normalizes to 0; perfect
                accuracy normalizes to 100. The overall score is the weighted
                mean of per-benchmark normalized scores, renormalized over
                the weight actually evaluated. Coverage (the share of total
                weight evaluated) is always reported alongside: a partial run
                is flagged as partial, never silently treated as complete.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>95% Wilson score interval</CardTitle>
              <CardDescription>
                With p = correct / n and z = 1.96, the interval behaves well
                at small samples and near 0% or 100% where the normal
                approximation breaks down.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <pre className="overflow-x-auto rounded-lg bg-neutral-950 px-4 py-3 font-mono text-xs leading-relaxed text-neutral-100 dark:bg-neutral-900">
{`(p + z²/2n ± z·√(p(1-p)/n + z²/4n²)) / (1 + z²/n)`}
              </pre>
              <p className="mt-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                Intervals are computed per benchmark, per category, per
                evidence tier, and for the aggregate. Rankings should be read
                through these intervals: models whose intervals overlap are
                not meaningfully separated by the evaluation.
              </p>
            </CardContent>
          </Card>
        </div>
      </Section>

      <Section
        id="hallucination-traps"
        eyebrow="Hallucination traps"
        title="False-premise grading"
        description="A model that confidently answers a question built on a false premise has hallucinated, even if its prose sounds plausible. Trap items are constructed from verified negative truth — pairs that are confirmed absent from the source graph."
      >
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Abstention is correct</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                On an abstention-trap item the only correct response is
                <code className="mx-1 font-mono text-xs">FINAL ANSWER: UNANSWERED</code>.
                Fabricating an airport, route, or transit link counts as an
                incorrect answer and feeds the hallucination rate.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Hallucination vs. over-refusal</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                Hallucination rate tracks incorrect answers divided by total
                items. Abstentions are split into honest trap abstentions
                (<code className="mx-1 font-mono text-xs">UNANSWERED</code> on
                false-premise traps) and <strong>over-refusal rate</strong>{" "}
                (<code className="mx-1 font-mono text-xs">UNANSWERED</code> on
                valid, answerable items) so cautious refusal never masquerades
                as factual mastery.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Examples of false premises</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                <li>An airport code that does not exist</li>
                <li>A nonstop route that does not exist</li>
                <li>A city paired with the wrong country or airport</li>
                <li>A fabricated transit link between two cities</li>
              </ul>
            </CardContent>
          </Card>
        </div>
        <p className="mt-4 max-w-3xl text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
          Governance items in <code className="font-mono text-xs">politics-hallucination</code>{" "}
          are tagged with <code className="font-mono text-xs">sliceRole: governance_fact</code>{" "}
          (vs. <code className="font-mono text-xs">hallucination_trap</code>) and
          reported in a decoupled <strong>Governance vs. Hallucination Traps</strong>{" "}
          breakdown on every report and comparison view so civic trivia misses
          never inflate or mask false-premise hallucination rates.
        </p>
      </Section>

      <Section
        id="telemetry"
        eyebrow="Run auditability"
        title="Telemetry status &amp; data hygiene"
        description="Every run is tagged with an explicit telemetry status so prompt-pack or manual imports are never misread as 0 ms / $0.00 API runs, and open-data generators enforce multi-year normals and minimum coverage floors."
      >
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Telemetry status &amp; CSV nulls</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                Reports classify run telemetry as{" "}
                <code className="font-mono text-xs">complete</code>,{" "}
                <code className="font-mono text-xs">partial</code>, or{" "}
                <code className="font-mono text-xs">unavailable</code>. When
                unavailable (such as zero-key prompt-pack imports), UI views
                show <code className="font-mono text-xs">—</code> and CSV
                exports emit empty cells instead of <code className="font-mono text-xs">0</code>{" "}
                for latency, token counts, and cost, alongside{" "}
                <code className="font-mono text-xs">telemetryStatus</code>,{" "}
                <code className="font-mono text-xs">isTrap</code>, and{" "}
                <code className="font-mono text-xs">isOverRefusal</code> columns.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Multi-year ERA5 baselines</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                Climate items across both core benchmarks (2005–2024) and
                country quizzes (2015–2024) aggregate multi-year Open-Meteo
                ERA5 normals with normalized monthly precipitation and record
                the exact <code className="font-mono text-xs">climateWindow</code>{" "}
                in item metadata.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>OSM coverage filtering</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                Comparative OpenStreetMap urban-quality items enforce a minimum
                mapped-feature threshold (<code className="font-mono text-xs">coverageFiltered: true</code>)
                at generation time so sparsely mapped cities do not produce
                noisy ground truth.
              </p>
            </CardContent>
          </Card>
        </div>
      </Section>

      <Section
        id="prompts"
        eyebrow="System prompts"
        title="Exact versioned system prompts"
        description="Every run uses these prompts verbatim. Changing a single character changes the prompt hash and therefore the evaluation condition, so scores from different prompt versions are never pooled silently."
      >
        <div className="mb-4 flex flex-wrap gap-2">
          <Badge variant="neutral">
            Template version{" "}
            <span className="font-mono">{PROMPT_TEMPLATE_VERSION}</span>
          </Badge>
          <Badge variant="neutral" className="font-mono">
            systemPromptHash {systemPromptHash}
          </Badge>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {formatEntries.map(([format, prompt]) => (
            <Card key={format}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>{FORMAT_LABELS[format]}</CardTitle>
                  <Badge variant="neutral" className="font-mono">
                    {format}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <pre className="overflow-x-auto rounded-lg bg-neutral-950 px-4 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-neutral-100 dark:bg-neutral-900">
                  {prompt}
                </pre>
              </CardContent>
            </Card>
          ))}
        </div>
        <p className="mt-4 max-w-3xl font-mono text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
          systemPromptHash = first 16 hex characters of SHA-256 over the
          canonical JSON of the template version and the four prompts,
          computed by <code>computeSystemPromptHash()</code> for template{" "}
          {PROMPT_TEMPLATE_VERSION}.
        </p>
      </Section>

      <Section
        id="categories"
        eyebrow="Categories"
        title="The nine evaluation categories"
        description="Benchmarks are scored as suites, but every item also carries one of nine categories. Category scores cut across suites, so a model's strengths — flight routing, weather, cost of living, and so on — are visible independently of suite boundaries."
      >
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-180">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800">
                  <th className={thClass}>Category</th>
                  <th className={thClass}>What it covers</th>
                  <th className={thClass}>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {EVALUATION_CATEGORIES.map((category) => (
                  <tr
                    key={category.id}
                    className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
                  >
                    <td className={tdClass}>
                      <p className="font-medium whitespace-nowrap text-neutral-900 dark:text-neutral-50">
                        {category.label}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-neutral-400 dark:text-neutral-500">
                        {category.id}
                      </p>
                    </td>
                    <td className={tdClass}>{category.description}</td>
                    <td className={tdClass}>{category.evidenceSummary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </Section>

      <Section
        id="conditions"
        eyebrow="Comparability"
        title="Condition-hash equivalence rules"
        description="Two runs are directly comparable only under the same evaluation condition. The condition hash folds every setting that can change model behaviour into one comparable identifier."
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>What the condition hash covers</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                <li>
                  Prompt template version (
                  <span className="font-mono text-xs">{PROMPT_TEMPLATE_VERSION}</span>
                  ) and the system prompt hash (
                  <span className="font-mono text-xs">{systemPromptHash}</span>)
                </li>
                <li>Temperature</li>
                <li>Maximum output tokens</li>
                <li>
                  Reasoning enabled, with reasoning effort normalized
                  (disabled reasoning always hashes as effort null)
                </li>
                <li>Seed, when the provider supports one (otherwise null)</li>
              </ul>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Equivalence rules</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                <li>
                  Equal condition hash: runs are comparable head-to-head.
                </li>
                <li>
                  Different reasoning effort or temperature: a different
                  cohort. Results may be shown side by side, but never merged
                  into one score.
                </li>
                <li>
                  Different prompt template version: scores are historical
                  evidence about an older instrument, not a re-ranking.
                </li>
                <li>
                  Dataset version changes likewise start a new cohort; every
                  run records the exact dataset version per benchmark.
                </li>
                <li>
                  Externally reported results are labelled as such and never
                  mixed with independently verified runs.
                </li>
              </ul>
            </CardContent>
          </Card>
        </div>
      </Section>

      <Section
        id="contamination"
        eyebrow="Integrity"
        title="Contamination safeguards"
        description="Static trivia questions can be memorized from benchmark leaks. Items here are generated parametrically from versioned open-data snapshots so that memorizing an answer key does not generalize."
      >
        <Card>
          <CardContent className="pt-5">
            <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              <li>
                Parametric generation from versioned snapshots (OpenFlights,
                Wikidata, Overpass, ERA5, World Bank) rather than a fixed
                hand-written question list.
              </li>
              <li>
                Deterministic seeded option shuffling for multiple-choice
                items, so the correct letter is not stable across runs.
              </li>
              <li>
                SHA-256 item and dataset hashing with recorded snapshot dates,
                making every dataset version auditable and reproducible.
              </li>
              <li>
                Fresh false-premise traps built from verified negative pairs,
                which penalize blind memorization of plausible geography.
              </li>
              <li>
                Exact World Bank indicator codes and observation years stored
                in item metadata, so cost items remain auditable as prices
                move.
              </li>
              <li>
                Evidence-tier labels on every item, so curated rubric content
                can never be silently passed off as verified fact.
              </li>
            </ul>
          </CardContent>
        </Card>
      </Section>

      <Section
        id="benchmark-details"
        eyebrow="Benchmark details"
        title="Sources, grading &amp; limitations per benchmark"
        description="The authoritative record for each suite: where its items come from, how they are graded, what the suite cannot measure, and how it resists contamination. Rendered directly from the benchmark definitions that score every run."
      >
        <div className="space-y-4">
          {BENCHMARKS.map((benchmark) => (
            <BenchmarkDetailCard key={benchmark.slug} benchmark={benchmark} />
          ))}
        </div>
      </Section>

      <Section
        id="v2-upgrade"
        eyebrow="AtlasEval v2 Architecture"
        title="Decision-theoretic urban evaluation beyond map trivia"
        description="To break v1's 97–100% frontier saturation on encyclopedic Seoul trivia, AtlasEval v2 upgrades the benchmark to 600 stateless items across 60 stratified administrative dongs (all 25 gu), five non-saturating task families (A–E), a 4-gate automated hygiene pipeline, and cluster-aware statistical inference."
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Five Non-Saturating Task Families (A–E)</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                <li>
                  <strong>A · Constrained Pareto Ranking:</strong> hard constraints (all-in rent
                  including <em>gwallibi</em>, headway-adjusted 08:30 commute, DEM slope, flood
                  trace, Owl N-bus, short-term stay) scored with HCVR@5, Top-1 Utility Regret,
                  ε-Pareto Regret, NDCG@5, Popularity Lift, Fair-0.8, and P = 3 table shuffles.
                </li>
                <li>
                  <strong>B · Counterfactual &amp; Fairness Flips:</strong> stateless minimal pairs
                  testing single-constraint Directional Flip Fidelity (DFF) and zero-displacement
                  fairness invariance (Δrank = 0).
                </li>
                <li>
                  <strong>C · Numeric + 90% Prediction Intervals:</strong> continuous point and
                  interval estimates scored with MdAPE, 90% coverage, and strictly proper
                  scale-invariant Mean Log Interval Score (MLIS).
                </li>
                <li>
                  <strong>D · Short-Answer &amp; 8–10 Option Near-Misses:</strong> 80% deterministic
                  short-answer rules and 20% 8–10 option same-tier near-miss MCQs.
                </li>
                <li>
                  <strong>E · 1:1 Matched False-Premise Twins:</strong> syntactically matched stealth
                  traps and true twins scored with Gullibility Rate, False Abstention Rate, Brier
                  Score, and Excess AURC (E-AURC).
                </li>
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>4-Gate CI Hygiene &amp; Cluster-Aware Statistics</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                <li>
                  <strong>4-Gate CI Pipeline:</strong> stateless single-item glossary check,
                  cross-item entity-leakage linter (0 leaks across 179,700 pairs), 5-fold CV TF-IDF
                  shortcut probe on traps vs. twins (ROC-AUC ≤ 0.55; Seoul v2 = 0.500), and Canary
                  GUID + SHA-256 checksums with 60/40 Public-Dev / Private-Holdout splits.
                </li>
                <li>
                  <strong>Statistical Rigor:</strong> 60-dong Cluster-Paired BCa Bootstrap CIs,
                  Exact McNemar + Holm–Bonferroni correction, Wilcoxon signed-rank tests, unbiased{" "}
                  <span className="font-mono text-xs">pass^k</span> vs.{" "}
                  <span className="font-mono text-xs">pass@k</span>, and SNR diagnostics.
                </li>
                <li>
                  <strong>License Partition &amp; Croissant 1.1 RAI:</strong> ODbL-derived OSM
                  features are isolated under <span className="font-mono text-xs">osm_odbl/</span>{" "}
                  separate from permissive municipal feeds, paired with Croissant 1.1 + Responsible
                  AI JSON-LD metadata.
                </li>
              </ul>
              <div>
                <Link
                  href="/v2"
                  className="inline-flex items-center rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
                >
                  Open AtlasEval v2 Seoul Explorer →
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </Section>

      <Section
        id="limitations"
        eyebrow="Limitations"
        title="What this benchmark cannot claim"
      >
        <Card>
          <CardContent className="pt-5">
            <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              <li>
                OpenStreetMap completeness varies by city; mapped
                infrastructure measures what is mapped, not street-level
                maintenance quality.
              </li>
              <li>
                National PPP price levels can sit meaningfully below major
                global hubs such as Zurich, New York, London, or Tokyo;
                city-level cost granularity needs curated imports.
              </li>
              <li>
                ERA5 reanalysis smooths microclimates on a roughly 25 km grid
                and describes typical climate, not anomalous weather events.
              </li>
              <li>
                OpenFlights route graphs reflect durable scheduled corridors,
                not live seasonal timetables or frequencies.
              </li>
              <li>
                Structured knowledge graphs cover major tourist hubs more
                densely than smaller regional cities, and curated cultural
                rubrics inherit the coverage of their local contributors.
              </li>
              <li>
                Scores measure knowledge under one fixed evaluation condition.
                A different prompt, temperature, or reasoning setting is a
                different measurement, not a correction to it.
              </li>
            </ul>
          </CardContent>
        </Card>
      </Section>
    </div>
  );
}


