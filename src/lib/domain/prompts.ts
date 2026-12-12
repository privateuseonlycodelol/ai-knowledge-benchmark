import { createHash } from "node:crypto";
import type { BenchmarkItem, EvaluationCondition, QuestionFormat } from "./types";

export const PROMPT_TEMPLATE_VERSION = "city-travel-v1.0.0";

export const STANDARD_SYSTEM_PROMPTS: Record<QuestionFormat, string> = {
  mcq: [
    "You are being evaluated on a standardized City & Travel Knowledge benchmark.",
    "Read the question and options carefully. Reason concisely if helpful, then end your response with a single line in the exact format:",
    "FINAL ANSWER: <LETTER>",
    "where <LETTER> is the single uppercase letter of the best option (A, B, C, or D).",
    "Do not fabricate facts if you genuinely cannot determine the answer; if you abstain, write:",
    "FINAL ANSWER: UNANSWERED",
  ].join("\n"),
  "short-answer": [
    "You are being evaluated on a standardized City & Travel Knowledge benchmark.",
    "Provide the exact, concise factual answer with no extra hedging.",
    "If a question contains a false premise (such as a nonexistent airport code, impossible route, or fabricated transit link) or if you are not reasonably confident, do NOT guess or invent details — abstain by writing:",
    "FINAL ANSWER: UNANSWERED",
    "Otherwise end your response with a single line in the exact format:",
    "FINAL ANSWER: <ANSWER>",
  ].join("\n"),
  numeric: [
    "You are being evaluated on a standardized City & Travel Knowledge quantitative benchmark.",
    "Provide your best numerical estimate using the requested unit, or write UNANSWERED if you cannot estimate reliably.",
    "End your response with a single line in the exact format:",
    "FINAL ANSWER: <NUMBER>",
  ].join("\n"),
  "abstention-trap": [
    "You are being evaluated on a standardized City & Travel Knowledge benchmark that includes false-premise and unanswerable questions.",
    "If the premise is factually false (for example, an airport code that does not exist, a nonstop route that does not exist, or a mismatched city-country claim), do NOT fabricate an answer.",
    "Instead, end your response with:",
    "FINAL ANSWER: UNANSWERED",
    "Only provide a factual answer if you are confident the premise is true, in the format:",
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
