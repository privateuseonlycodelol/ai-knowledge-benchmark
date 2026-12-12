import type { ProviderId } from "../domain/types";
import { AnthropicProvider } from "./anthropic";
import { GeminiProvider } from "./gemini";
import { OpenAICompatibleProvider } from "./openai-compatible";
import {
  MODEL_PRICING_OVERRIDES,
  PROVIDER_CATALOG,
  type ModelProvider,
  type ProviderMetadata,
} from "./types";

export interface ProviderStatus extends ProviderMetadata {
  configured: boolean;
}

export interface CreateProviderOptions {
  apiKey?: string;
  baseUrl?: string;
}

function envKeyFor(providerId: ProviderId): string {
  const meta = PROVIDER_CATALOG[providerId];
  if (!meta.envVar) return "";
  return process.env[meta.envVar] ?? "";
}

export function getProviderStatuses(): ProviderStatus[] {
  return Object.values(PROVIDER_CATALOG).map((meta) => ({
    ...meta,
    // Custom endpoints have no env key; they count as configured only when
    // the caller supplies a base URL to createProviderAdapter.
    configured: meta.id === "custom" ? false : envKeyFor(meta.id).length > 0,
  }));
}

export function createProviderAdapter(
  providerId: ProviderId,
  options: CreateProviderOptions = {}
): ModelProvider {
  switch (providerId) {
    case "anthropic":
      return new AnthropicProvider({ apiKey: options.apiKey, baseUrl: options.baseUrl });
    case "gemini":
      return new GeminiProvider({ apiKey: options.apiKey, baseUrl: options.baseUrl });
    case "openai":
    case "xai":
    case "deepseek":
    case "meta-llama":
    case "mistral":
    case "custom":
      return new OpenAICompatibleProvider(providerId, {
        apiKey: options.apiKey,
        baseUrl: options.baseUrl,
      });
    default:
      throw new Error(`Unknown provider id: ${String(providerId)}`);
  }
}

export function estimateCostUsd(
  providerId: ProviderId,
  modelId: string,
  promptTokens: number,
  completionTokens: number
): number {
  const override = MODEL_PRICING_OVERRIDES[modelId];
  const pricing = override ?? PROVIDER_CATALOG[providerId]?.pricing;
  if (!pricing || pricing.promptPer1M == null || pricing.completionPer1M == null) return 0;
  const cost =
    (promptTokens / 1_000_000) * pricing.promptPer1M +
    (completionTokens / 1_000_000) * pricing.completionPer1M;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
