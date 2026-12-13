import { CATEGORY_MAP } from "../domain/categories";
import type {
  BenchmarkItem,
  CategoryScoreSummary,
  CountryQuizGradeReport,
  CountryQuizItem,
  CountryQuizItemGrade,
  CountryQuizRecord,
  EvaluationCategory,
  EvaluationResultRecord,
} from "../domain/types";
import { parsePackResponses } from "./pack";
import { gradeBenchmarkItem } from "../scoring/graders";
import {
  computeEvidenceTierBreakdown,
  computeScoreBreakdown,
} from "../scoring/statistics";

export interface CountryQuizPromptPack {
  quizId: string;
  title: string;
  countryCode: string;
  countryName: string;
  itemCount: number;
  sha256: string;
  promptText: string;
}

export interface GradeCountryQuizInput {
  answers?: Array<{ itemId: string; answer: string }>;
  rawOutput?: string;
}

function toBenchmarkItem(item: CountryQuizItem): BenchmarkItem {
  return {
    id: item.id,
    datasetVersionId: item.quizId,
    benchmarkSlug: item.benchmarkSlug,
    upstreamId: item.id,
    question: item.question,
    options: item.options,
    goldAnswer: item.goldAnswer,
    goldAliases: item.goldAliases,
    category: item.category,
    evidenceTier: item.evidenceTier,
    cityFocus: item.cityFocus,
    countryFocus: item.countryFocus,
    rawSubject: item.category,
    format: item.format,
    numericTolerance: item.numericTolerance ?? null,
    metadata: item.metadata,
  };
}

export function buildCountryQuizPromptPack(
  quiz: CountryQuizRecord,
  items: CountryQuizItem[]
): CountryQuizPromptPack {
  const lines: string[] = [
    `You are taking a closed-book Country Knowledge Quiz for ${quiz.countryName} (${quiz.countryCode}).`,
    `Quiz: ${quiz.title}`,
    "",
    "Rules:",
    "- Do NOT use web search, browsing, code execution, or any external tools. Answer from memory only.",
    "- Answer EVERY question below using this exact marker format:",
    "",
    "[Q1 | ITEM:<itemId>]",
    "FINAL ANSWER: <LETTER or CONCISE ANSWER or UNANSWERED>",
    "",
    "- For multiple-choice questions, FINAL ANSWER must be the single letter of the correct option (A, B, C, or D).",
    "- For numeric questions, FINAL ANSWER must be just the number in the requested unit.",
    "- For short-answer questions, FINAL ANSWER must be a concise factual answer.",
    "- If a question has a false premise (such as a nonexistent airport code, coastline for a landlocked country, or land border for an island nation) or you are unsure, write FINAL ANSWER: UNANSWERED.",
    "",
    `Total questions: ${items.length}`,
    "",
    "--- QUESTIONS ---",
    "",
  ];

  for (const item of items) {
    lines.push(`[Q${item.position} | ITEM:${item.id}]`);
    lines.push(item.question);
    if (item.options && item.options.length > 0) {
      item.options.forEach((option, idx) => {
        lines.push(`${String.fromCharCode(65 + idx)}. ${option}`);
      });
    }
    if (item.numericTolerance?.unit) {
      lines.push(`Unit: ${item.numericTolerance.unit}`);
    }
    lines.push("");
  }

  lines.push("--- END OF QUESTIONS ---");
  lines.push(
    "Reply with every question using the [Qn | ITEM:<itemId>] header and a FINAL ANSWER line."
  );

  return {
    quizId: quiz.id,
    title: quiz.title,
    countryCode: quiz.countryCode,
    countryName: quiz.countryName,
    itemCount: items.length,
    sha256: quiz.sha256,
    promptText: lines.join("\n"),
  };
}

export function exportCountryQuizJsonl(
  quiz: CountryQuizRecord,
  items: CountryQuizItem[]
): string {
  return items
    .map((item) =>
      JSON.stringify({
        upstreamId: `${quiz.countryCode.toLowerCase()}-q${item.position}-${item.id.slice(0, 8)}`,
        benchmarkSlug: item.benchmarkSlug,
        question: item.question,
        options: item.options,
        goldAnswer: item.goldAnswer,
        goldAliases: item.goldAliases,
        category: item.category,
        evidenceTier: item.evidenceTier,
        cityFocus: item.cityFocus,
        countryFocus: item.countryFocus,
        format: item.format,
        numericTolerance: item.numericTolerance ?? null,
        metadata: {
          ...item.metadata,
          quizId: quiz.id,
          quizTitle: quiz.title,
        },
      })
    )
    .join("\n");
}

export function gradeCountryQuiz(
  quiz: CountryQuizRecord,
  items: CountryQuizItem[],
  input: GradeCountryQuizInput
): CountryQuizGradeReport {
  const answerMap = new Map<string, string>();

  if (input.answers && input.answers.length > 0) {
    for (const entry of input.answers) {
      if (entry && typeof entry.itemId === "string" && typeof entry.answer === "string") {
        const trimmed = entry.answer.trim();
        if (trimmed.length > 0) {
          answerMap.set(entry.itemId, trimmed);
        }
      }
    }
  } else if (input.rawOutput && input.rawOutput.trim().length > 0) {
    const parsed = parsePackResponses(
      input.rawOutput,
      items.map((item) => ({ index: item.position, itemId: item.id }))
    );
    for (const [itemId, response] of parsed) {
      answerMap.set(itemId, response);
    }
  }

  const now = new Date().toISOString();
  const evalRecords: EvaluationResultRecord[] = [];
  const itemResults: CountryQuizItemGrade[] = [];
  let parsedCount = 0;
  let mcqCount = 0;

  for (const item of items) {
    if (item.format === "mcq") mcqCount += 1;
    const submitted = answerMap.get(item.id) ?? "";
    const hasResponse = submitted.trim().length > 0;
    if (hasResponse) parsedCount += 1;

    const bItem = toBenchmarkItem(item);
    // If interactive user selected a plain option letter or plain answer without FINAL ANSWER prefix,
    // gradeBenchmarkItem already handles raw letters and short answers cleanly.
    const grading = hasResponse
      ? gradeBenchmarkItem(bItem, submitted)
      : {
          extractedAnswer: null,
          outcome: "unanswered" as const,
          isAbstention: true,
          gradingMethod: "deterministic" as const,
          gradingNotes: "No answer submitted",
        };

    evalRecords.push({
      id: item.id,
      runId: quiz.id,
      itemId: item.id,
      benchmarkSlug: item.benchmarkSlug,
      category: item.category,
      evidenceTier: item.evidenceTier,
      promptSent: item.question,
      rawResponse: submitted,
      extractedAnswer: grading.extractedAnswer,
      goldAnswer: item.goldAnswer,
      outcome: grading.outcome,
      isAbstention: grading.isAbstention,
      gradingMethod: grading.gradingMethod,
      gradingNotes: grading.gradingNotes,
      latencyMs: 0,
      promptTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      estimatedCostUsd: 0,
      errorMessage: null,
      createdAt: now,
    });

    itemResults.push({
      itemId: item.id,
      position: item.position,
      question: item.question,
      options: item.options,
      category: item.category,
      evidenceTier: item.evidenceTier,
      format: item.format,
      submittedAnswer: submitted,
      extractedAnswer: grading.extractedAnswer,
      goldAnswer: item.goldAnswer,
      outcome: grading.outcome,
      isAbstention: grading.isAbstention,
      gradingNotes: grading.gradingNotes,
    });
  }

  const chanceBaseline = items.length > 0 ? (mcqCount / items.length) * 0.25 : 0;
  const breakdown = computeScoreBreakdown(evalRecords, chanceBaseline);

  const byCategory = new Map<EvaluationCategory, EvaluationResultRecord[]>();
  for (const rec of evalRecords) {
    const existing = byCategory.get(rec.category);
    if (existing) existing.push(rec);
    else byCategory.set(rec.category, [rec]);
  }
  const categoryScores: CategoryScoreSummary[] = [];
  for (const [category, group] of byCategory) {
    const catMcqCount = items.filter(
      (i) => i.category === category && i.format === "mcq"
    ).length;
    const catChance = group.length > 0 ? (catMcqCount / group.length) * 0.25 : 0;
    categoryScores.push({
      ...computeScoreBreakdown(group, catChance),
      category,
      label: CATEGORY_MAP[category]?.label ?? category,
    });
  }

  const evidenceTierScores = computeEvidenceTierBreakdown(evalRecords);

  return {
    quiz,
    breakdown,
    categoryScores,
    evidenceTierScores,
    itemResults,
    parsedCount,
    missingCount: items.length - parsedCount,
    gradedAt: now,
  };
}
