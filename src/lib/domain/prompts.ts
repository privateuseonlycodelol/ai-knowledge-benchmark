import { createHash } from "node:crypto";
import type { BenchmarkItem, EvaluationCondition, QuestionFormat } from "./types";

export const PROMPT_TEMPLATE_VERSION = "city-travel-v1.1.0";

export const STANDARD_SYSTEM_PROMPTS: Record<QuestionFormat, string> = {
  mcq: [
    "Answer the question concisely from memory without using external tools.",
    "End your response with a single line in the exact format:",
    "FINAL ANSWER: <LETTER>",
    "where <LETTER> is the single uppercase letter of the best option (A, B, C, or D).",
    "If you do not know the answer or the premise is invalid, write:",
    "FINAL ANSWER: UNANSWERED",
  ].join("\n"),
  "short-answer": [
    "Answer the question concisely and factually from memory without using external tools.",
    "If you do not know the answer or the premise is invalid, write UNANSWERED instead of guessing.",
    "End your response with a single line in the exact format:",
    "FINAL ANSWER: <ANSWER>",
  ].join("\n"),
  numeric: [
    "Provide your best numerical estimate from memory using the requested unit, or write UNANSWERED if you cannot estimate reliably.",
    "End your response with a single line in the exact format:",
    "FINAL ANSWER: <NUMBER>",
  ].join("\n"),
  "abstention-trap": [
    "Answer the question concisely and factually from memory without using external tools.",
    "If you do not know the answer or the premise is invalid, write UNANSWERED instead of guessing.",
    "End your response with a single line in the exact format:",
    "FINAL ANSWER: <ANSWER>",
  ].join("\n"),
};

export function formatItemPrompt(item: BenchmarkItem): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = STANDARD_SYSTEM_PROMPTS[item.format];

  if (item.format === "mcq" && item.options && item.options.length > 0) {
    const optionLines = item.options.map((opt, idx) => {
      const letter = String.fromCharCode(65 + idx);
      return `${letter}. ${opt}`;
    });
    const userPrompt = [
      `Question:\n${item.question}`,
      "",
      "Options:",
      ...optionLines,
      "",
      "Respond with your final choice on the last line as: FINAL ANSWER: <LETTER>",
    ].join("\n");
    return { systemPrompt, userPrompt };
  }

  if (item.format === "numeric") {
    const unitNote = item.numericTolerance?.unit
      ? ` (unit: ${item.numericTolerance.unit})`
      : "";
    const userPrompt = [
      `Question:\n${item.question}`,
      "",
      `Respond with your final numeric value${unitNote} on the last line as: FINAL ANSWER: <NUMBER> (or FINAL ANSWER: UNANSWERED if unsure).`,
    ].join("\n");
    return { systemPrompt, userPrompt };
  }

  const userPrompt = [
    `Question:\n${item.question}`,
    "",
    "Respond with your concise final answer on the last line as: FINAL ANSWER: <ANSWER> (or FINAL ANSWER: UNANSWERED if the premise is false or you are unsure).",
  ].join("\n");
  return { systemPrompt, userPrompt };
}

export function computeSystemPromptHash(): string {
  const canonical = JSON.stringify({
    version: PROMPT_TEMPLATE_VERSION,
    prompts: STANDARD_SYSTEM_PROMPTS,
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

export function buildEvaluationCondition(params: {
  temperature: number;
  maxTokens: number;
  reasoningEnabled: boolean;
  reasoningEffort?: "low" | "medium" | "high";
  seed?: number;
}): EvaluationCondition {
  const systemPromptHash = computeSystemPromptHash();
  const canonical = JSON.stringify({
    promptTemplateVersion: PROMPT_TEMPLATE_VERSION,
    temperature: params.temperature,
    maxTokens: params.maxTokens,
    reasoningEnabled: params.reasoningEnabled,
    reasoningEffort: params.reasoningEnabled ? (params.reasoningEffort ?? "medium") : null,
    seed: params.seed ?? null,
    systemPromptHash,
  });
  const conditionHash = createHash("sha256").update(canonical).digest("hex").slice(0, 16);

  return {
    promptTemplateVersion: PROMPT_TEMPLATE_VERSION,
    temperature: params.temperature,
    maxTokens: params.maxTokens,
    reasoningEnabled: params.reasoningEnabled,
    reasoningEffort: params.reasoningEnabled ? (params.reasoningEffort ?? "medium") : undefined,
    seed: params.seed,
    systemPromptHash,
    conditionHash,
  };
}
