import type { ProviderId } from "../domain/types";
import {
  PROVIDER_CATALOG,
  type ModelCallRequest,
  type ModelCallResponse,
  type ModelProvider,
  type ProviderMetadata,
} from "./types";

export interface OpenAICompatibleOptions {
  apiKey?: string;
  baseUrl?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function getString(record: Record<string, unknown>, key: string): string {
  const v = record[key];
  return typeof v === "string" ? v : "";
}
function getNumber(record: Record<string, unknown>, key: string): number {
  const v = record[key];
  return typeof v === "number" ? v : 0;
}

const REASONING_MODEL_RE = /^(o1|o3|o4)(\b|-)/i;
export function isOpenAIReasoningModel(modelId: string): boolean {
  return REASONING_MODEL_RE.test(modelId.trim());
}

export class OpenAICompatibleProvider implements ModelProvider {
  readonly providerId: ProviderId;
  readonly metadata: ProviderMetadata;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(providerId: ProviderId, options: OpenAICompatibleOptions = {}) {
    this.providerId = providerId;
    this.metadata = PROVIDER_CATALOG[providerId];
    const envKey = this.metadata.envVar ? process.env[this.metadata.envVar] : undefined;
    this.apiKey = options.apiKey ?? envKey ?? "";
    this.baseUrl = (options.baseUrl ?? this.metadata.defaultBaseUrl ?? "").replace(/\/+$/, "");
  }

  isConfigured(): boolean {
    if (this.providerId === "custom") return this.baseUrl.length > 0;
    return this.apiKey.length > 0 && this.baseUrl.length > 0;
  }

  async callModel(request: ModelCallRequest): Promise<ModelCallResponse> {
    if (!this.baseUrl) {
      throw new Error(
        `No base URL configured for provider "${this.providerId}". Pass baseUrl to createProviderAdapter.`
      );
    }
    if (this.providerId !== "custom" && this.providerId !== "meta-llama" && !this.apiKey) {
      throw new Error(
        `Missing API key for provider "${this.providerId}". Set ${this.metadata.envVar} or pass apiKey.`
      );
    }

    const isReasoningModel =
      this.providerId === "openai" ? isOpenAIReasoningModel(request.modelId) : false;
    const useReasoningParams =
      isReasoningModel || (request.reasoningEnabled === true && this.metadata.supportsReasoning);

    const messages: Array<Record<string, string>> = [];
    if (request.systemPrompt) {
      messages.push({ role: "system", content: request.systemPrompt });
    }
    messages.push({ role: "user", content: request.userPrompt });

    const body: Record<string, unknown> = {
      model: request.modelId,
      messages,
    };
    if (useReasoningParams && isReasoningModel) {
      if (request.maxTokens != null) body["max_completion_tokens"] = request.maxTokens;
      body["reasoning_effort"] = request.reasoningEffort ?? "medium";
    } else {
      if (request.maxTokens != null) body["max_tokens"] = request.maxTokens;
      if (request.temperature != null) body["temperature"] = request.temperature;
      if (request.reasoningEnabled && this.metadata.supportsReasoning && this.providerId === "openai") {
        body["reasoning_effort"] = request.reasoningEffort ?? "medium";
      }
    }
    if (request.seed != null && !isReasoningModel) body["seed"] = request.seed;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) headers["Authorization"] = `Bearer ${this.apiKey}`;

    const started = Date.now();
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: request.signal,
    });
    const latencyMs = Date.now() - started;
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = isRecord(data) && isRecord(data["error"]) ? getString(data["error"], "message") : "";
      throw new Error(
        `Provider "${this.providerId}" request failed (HTTP ${res.status})${detail ? `: ${detail}` : ""}`
      );
    }
    if (!isRecord(data)) throw new Error(`Provider "${this.providerId}" returned a non-JSON response`);

    const choices = data["choices"];
    let text = "";
    if (Array.isArray(choices) && choices.length > 0 && isRecord(choices[0])) {
      const message = choices[0]["message"];
      if (isRecord(message)) {
        text = getString(message, "content");
        const reasoningContent = getString(message, "reasoning_content");
        if (!text && reasoningContent) text = reasoningContent;
      }
    }

    const usage = isRecord(data["usage"]) ? data["usage"] : {};
    const details = isRecord(usage["completion_tokens_details"])
      ? usage["completion_tokens_details"]
      : {};
    const reasoningTokens = getNumber(details, "reasoning_tokens");
    return {
      text,
      promptTokens: getNumber(usage, "prompt_tokens"),
      completionTokens: getNumber(usage, "completion_tokens"),
      reasoningTokens,
      latencyMs,
      modelId: getString(data, "model") || request.modelId,
      raw: data,
    };
  }
}
