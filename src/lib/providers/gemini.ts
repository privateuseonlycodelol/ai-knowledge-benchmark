import {
  PROVIDER_CATALOG,
  type ModelCallRequest,
  type ModelCallResponse,
  type ModelProvider,
  type ProviderMetadata,
} from "./types";

export interface GeminiOptions {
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

export class GeminiProvider implements ModelProvider {
  readonly providerId = "gemini" as const;
  readonly metadata: ProviderMetadata = PROVIDER_CATALOG.gemini;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options: GeminiOptions = {}) {
    this.apiKey =
      options.apiKey ?? process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? "";
    this.baseUrl = (options.baseUrl ?? PROVIDER_CATALOG.gemini.defaultBaseUrl).replace(/\/+$/, "");
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async callModel(request: ModelCallRequest): Promise<ModelCallResponse> {
    if (!this.apiKey) {
      throw new Error("Missing API key for provider \"gemini\". Set GEMINI_API_KEY or pass apiKey.");
    }
    const generationConfig: Record<string, unknown> = {};
    if (request.temperature != null) generationConfig["temperature"] = request.temperature;
    if (request.maxTokens != null) generationConfig["maxOutputTokens"] = request.maxTokens;
    if (request.seed != null) generationConfig["seed"] = request.seed;
    if (request.reasoningEnabled && this.metadata.supportsReasoning) {
      const budget =
        request.reasoningEffort === "low" ? 1024 : request.reasoningEffort === "high" ? 8192 : 4096;
      generationConfig["thinkingConfig"] = { thinkingBudget: budget };
    }

    const body: Record<string, unknown> = {
      contents: [{ role: "user", parts: [{ text: request.userPrompt }] }],
    };
    if (request.systemPrompt) {
      body["systemInstruction"] = { parts: [{ text: request.systemPrompt }] };
    }
    if (Object.keys(generationConfig).length > 0) body["generationConfig"] = generationConfig;

    const started = Date.now();
    const res = await fetch(`${this.baseUrl}/models/${request.modelId}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey,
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
        `Provider "gemini" request failed (HTTP ${res.status})${detail ? `: ${detail}` : ""}`
      );
    }
    if (!isRecord(data)) throw new Error('Provider "gemini" returned a non-JSON response');

    let text = "";
    const candidates = data["candidates"];
    if (Array.isArray(candidates) && candidates.length > 0 && isRecord(candidates[0])) {
      const content = candidates[0]["content"];
      if (isRecord(content) && Array.isArray(content["parts"])) {
        for (const part of content["parts"]) {
          if (isRecord(part)) text += getString(part, "text");
        }
      }
    }
    const usage = isRecord(data["usageMetadata"]) ? data["usageMetadata"] : {};
    return {
      text,
      promptTokens: getNumber(usage, "promptTokenCount"),
      completionTokens: getNumber(usage, "candidatesTokenCount"),
      reasoningTokens: getNumber(usage, "thoughtsTokenCount"),
      latencyMs,
      modelId: getString(data, "modelVersion") || request.modelId,
      raw: data,
    };
  }
}
