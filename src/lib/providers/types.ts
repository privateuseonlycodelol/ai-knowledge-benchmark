import type { ProviderId } from "../domain/types";

export interface ModelPricing {
  /** USD per 1M prompt tokens. Null when model-specific pricing is unknown. */
  promptPer1M: number | null;
  /** USD per 1M completion tokens (includes reasoning tokens where billed). */
  completionPer1M: number | null;
}

export interface ProviderMetadata {
  id: ProviderId;
  displayName: string;
  /** Environment variable that holds the API key (empty for custom endpoints). */
  envVar: string;
  defaultBaseUrl: string;
  sampleModels: string[];
  supportsReasoning: boolean;
  pricing: ModelPricing;
  notes: string;
}

export interface ModelCallRequest {
  modelId: string;
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  reasoningEnabled?: boolean;
  reasoningEffort?: "low" | "medium" | "high";
  seed?: number;
  signal?: AbortSignal;
}

export interface ModelCallResponse {
  text: string;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  latencyMs: number;
  modelId: string;
  raw?: unknown;
}

export interface ModelProvider {
  readonly providerId: ProviderId;
  readonly metadata: ProviderMetadata;
  callModel(request: ModelCallRequest): Promise<ModelCallResponse>;
  isConfigured(): boolean;
}

export const PROVIDER_CATALOG: Record<ProviderId, ProviderMetadata> = {
  openai: {
    id: "openai",
    displayName: "OpenAI",
    envVar: "OPENAI_API_KEY",
    defaultBaseUrl: "https://api.openai.com/v1",
    sampleModels: ["gpt-4o-mini", "gpt-4o", "o4-mini", "o3-mini"],
    supportsReasoning: true,
    pricing: { promptPer1M: 0.15, completionPer1M: 0.6 },
    notes: "Chat Completions API. Reasoning models (o-series) use max_completion_tokens and reasoning_effort.",
  },
  anthropic: {
    id: "anthropic",
    displayName: "Anthropic",
    envVar: "ANTHROPIC_API_KEY",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    sampleModels: ["claude-sonnet-4-5", "claude-3-7-sonnet-latest"],
    supportsReasoning: true,
    pricing: { promptPer1M: 3.0, completionPer1M: 15.0 },
    notes: "Messages API. Optional extended thinking via thinking config (billed as output tokens).",
  },
  gemini: {
    id: "gemini",
    displayName: "Google Gemini",
    envVar: "GEMINI_API_KEY",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    sampleModels: ["gemini-2.5-flash", "gemini-2.5-pro"],
    supportsReasoning: true,
    pricing: { promptPer1M: 0.3, completionPer1M: 2.5 },
    notes: "generateContent API. Optional thinkingConfig for supported models.",
  },
  xai: {
    id: "xai",
    displayName: "xAI",
    envVar: "XAI_API_KEY",
    defaultBaseUrl: "https://api.x.ai/v1",
    sampleModels: ["grok-4", "grok-3-mini"],
    supportsReasoning: true,
    pricing: { promptPer1M: 3.0, completionPer1M: 15.0 },
    notes: "OpenAI-compatible Chat Completions API.",
  },
  deepseek: {
    id: "deepseek",
    displayName: "DeepSeek",
    envVar: "DEEPSEEK_API_KEY",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    sampleModels: ["deepseek-chat", "deepseek-reasoner"],
    supportsReasoning: true,
    pricing: { promptPer1M: 0.27, completionPer1M: 1.1 },
    notes: "OpenAI-compatible Chat Completions API; deepseek-reasoner returns reasoning_content.",
  },
  "meta-llama": {
    id: "meta-llama",
    displayName: "Meta Llama",
    envVar: "META_LLAMA_API_KEY",
    defaultBaseUrl: "https://api.llama.com/v1",
    sampleModels: ["Llama-4-Maverick-17B-128E-Instruct-FP8", "Llama-3.3-70B-Instruct"],
    supportsReasoning: false,
    pricing: { promptPer1M: 0.2, completionPer1M: 0.2 },
    notes: "OpenAI-compatible chat completions endpoint.",
  },
  mistral: {
    id: "mistral",
    displayName: "Mistral AI",
    envVar: "MISTRAL_API_KEY",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    sampleModels: ["mistral-large-latest", "mistral-small-latest"],
    supportsReasoning: false,
    pricing: { promptPer1M: 2.0, completionPer1M: 6.0 },
    notes: "OpenAI-compatible Chat Completions API.",
  },
  custom: {
    id: "custom",
    displayName: "Custom (OpenAI-compatible)",
    envVar: "",
    defaultBaseUrl: "",
    sampleModels: [],
    supportsReasoning: false,
    pricing: { promptPer1M: null, completionPer1M: null },
    notes: "Any OpenAI-compatible endpoint supplied by the user (local servers, gateways).",
  },
};

export const PROVIDER_IDS: ProviderId[] = [
  "openai",
  "anthropic",
  "gemini",
  "xai",
  "deepseek",
  "meta-llama",
  "mistral",
  "custom",
];

/** Per-model pricing overrides (USD per 1M tokens) for cost estimation. */
export const MODEL_PRICING_OVERRIDES: Record<string, ModelPricing> = {
  "gpt-4o": { promptPer1M: 2.5, completionPer1M: 10.0 },
  "gpt-4o-mini": { promptPer1M: 0.15, completionPer1M: 0.6 },
  "o4-mini": { promptPer1M: 1.1, completionPer1M: 4.4 },
  "o3-mini": { promptPer1M: 1.1, completionPer1M: 4.4 },
  "claude-sonnet-4-5": { promptPer1M: 3.0, completionPer1M: 15.0 },
  "claude-3-7-sonnet-latest": { promptPer1M: 3.0, completionPer1M: 15.0 },
  "gemini-2.5-flash": { promptPer1M: 0.3, completionPer1M: 2.5 },
  "gemini-2.5-pro": { promptPer1M: 1.25, completionPer1M: 10.0 },
  "grok-4": { promptPer1M: 3.0, completionPer1M: 15.0 },
  "deepseek-chat": { promptPer1M: 0.27, completionPer1M: 1.1 },
  "deepseek-reasoner": { promptPer1M: 0.55, completionPer1M: 2.19 },
};
