import {
  PROVIDER_CATALOG,
  type ModelCallRequest,
  type ModelCallResponse,
  type ModelProvider,
  type ProviderMetadata,
} from "./types";

export interface AnthropicOptions {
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

const ANTHROPIC_VERSION = "2023-06-01";

export class AnthropicProvider implements ModelProvider {
  readonly providerId = "anthropic" as const;
  readonly metadata: ProviderMetadata = PROVIDER_CATALOG.anthropic;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options: AnthropicOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY ?? "";
    this.baseUrl = (options.baseUrl ?? PROVIDER_CATALOG.anthropic.defaultBaseUrl).replace(/\/+$/, "");
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async callModel(request: ModelCallRequest): Promise<ModelCallResponse> {
    if (!this.apiKey) {
      throw new Error("Missing API key for provider \"anthropic\". Set ANTHROPIC_API_KEY or pass apiKey.");
    }
    const maxTokens = request.maxTokens ?? 1024;
    const body: Record<string, unknown> = {
      model: request.modelId,
      max_tokens: maxTokens,
      messages: [{ role: "user", content: request.userPrompt }],
    };
    if (request.systemPrompt) body["system"] = request.systemPrompt;
    if (request.temperature != null && !request.reasoningEnabled) {
      body["temperature"] = request.temperature;
    }
    let thinkingBudget = 0;
    if (request.reasoningEnabled && this.metadata.supportsReasoning) {
      const effortBudget =
        request.reasoningEffort === "low" ? 2048 : request.reasoningEffort === "high" ? 8192 : 4096;
      thinkingBudget = Math.max(1024, Math.min(effortBudget, Math.max(1024, maxTokens - 1024)));
      body["thinking"] = { type: "enabled", budget_tokens: thinkingBudget };
    }

    const started = Date.now();
    const res = await fetch(`${this.baseUrl}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    const latencyMs = Date.now() - started;
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const detail =
        isRecord(data) && isRecord(data["error"]) ? getString(data["error"], "message") : "";
      throw new Error(
        `Provider "anthropic" request failed (HTTP ${res.status})${detail ? `: ${detail}` : ""}`
      );
    }
    if (!isRecord(data)) throw new Error('Provider "anthropic" returned a non-JSON response');

    let text = "";
    let thinkingChars = 0;
    const content = data["content"];
    if (Array.isArray(content)) {
      for (const block of content) {
        if (!isRecord(block)) continue;
        if (block["type"] === "text") text += getString(block, "text");
        if (block["type"] === "thinking") thinkingChars += getString(block, "thinking").length;
      }
    }
    const usage = isRecord(data["usage"]) ? data["usage"] : {};
    return {
      text,
      promptTokens: getNumber(usage, "input_tokens"),
      completionTokens: getNumber(usage, "output_tokens"),
      reasoningTokens: thinkingChars > 0 ? Math.round(thinkingChars / 4) : 0,
      latencyMs,
      modelId: getString(data, "model") || request.modelId,
      raw: data,
    };
  }
}
