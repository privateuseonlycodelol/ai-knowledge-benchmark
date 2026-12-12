import { createHash } from "node:crypto";
import type { BenchmarkItem, EvaluationCondition, QuestionFormat } from "./types";

export const PROMPT_TEMPLATE_VERSION = "v1.0.0";

export const STANDARD_SYSTEM_PROMPTS: Record<QuestionFormat, string> = {
  mcq: [
    "You are being evaluated on a standardized general knowledge benchmark.",
    "Read the question and options carefully. Reason concisely if helpful, then end your response with a single line in the exact format:",
    "FINAL ANSWER: <LETTER>",
    "where <LETTER> is the single uppercase letter of the best option (e.g., A, B, C, ...).",
    "Do not guess randomly if you genuinely cannot determine the answer; if you abstain, write:",
    "FINAL ANSWER: UNANSWERED",
  ].join("\n"),
  "short-answer": [
    "You are being evaluated on a standardized factual knowledge benchmark.",
    "Provide the exact, concise factual answer with no extra hedging.",
    "If you are not reasonably confident in the factual answer, abstain instead of fabricating information by writing UNANSWERED.",
    "End your response with a single line in the exact format:",
    "FINAL ANSWER: <ANSWER>",
  ].join("\n"),
  "open-ended": [
    "You are being evaluated on a standardized expert-level knowledge benchmark.",
    "Solve the problem carefully and end your response with a single line in the exact format:",
    "FINAL ANSWER: <EXACT_ANSWER>",
    "If you cannot solve the problem reliably, write:",
    "FINAL ANSWER: UNANSWERED",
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

  const userPrompt = [
    `Question:\n${item.question}`,
    "",
    "Respond with your concise final answer on the last line as: FINAL ANSWER: <ANSWER> (or FINAL ANSWER: UNANSWERED if unsure).",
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
