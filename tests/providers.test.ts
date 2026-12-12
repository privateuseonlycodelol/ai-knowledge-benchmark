import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatibleProvider } from "../src/lib/providers/openai-compatible";
import {
  createProviderAdapter,
  estimateCostUsd,
  getProviderStatuses,
} from "../src/lib/providers/registry";

const ENV_KEYS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "XAI_API_KEY",
  "DEEPSEEK_API_KEY",
  "META_LLAMA_API_KEY",
  "MISTRAL_API_KEY",
] as const;

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
  vi.unstubAllGlobals();
});

interface CapturedCall {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetchMock(
  handler: (call: CapturedCall) => Response
): CapturedCall[] {
  const calls: CapturedCall[] = [];
  const impl = async (
    input: unknown,
    init?: RequestInit
  ): Promise<Response> => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const rawBody = typeof init?.body === "string" ? init.body : "";
    const body = rawBody
      ? (JSON.parse(rawBody) as Record<string, unknown>)
      : {};
    const call: CapturedCall = { url: String(input), headers, body };
    calls.push(call);
    return handler(call);
  };
  vi.stubGlobal("fetch", impl);
  return calls;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

describe("OpenAI provider", () => {
  it("calls chat completions with standard max_tokens and parses usage", async () => {
    const calls = installFetchMock(() =>
      jsonResponse({
        model: "gpt-4o-mini",
        choices: [{ message: { content: "FINAL ANSWER: A" } }],
        usage: { prompt_tokens: 11, completion_tokens: 7 },
      })
    );
    const provider = createProviderAdapter("openai", { apiKey: "sk-openai-test" });
    const response = await provider.callModel({
      modelId: "gpt-4o-mini",
      systemPrompt: "sys",
      userPrompt: "user question",
      temperature: 0.2,
      maxTokens: 512,
    });
    expect(response.text).toBe("FINAL ANSWER: A");
    expect(response.promptTokens).toBe(11);
    expect(response.completionTokens).toBe(7);
    expect(response.modelId).toBe("gpt-4o-mini");
    expect(calls).toHaveLength(1);
    const call = calls[0] as CapturedCall;
    expect(call.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(call.headers["Authorization"]).toBe("Bearer sk-openai-test");
    expect(call.body["model"]).toBe("gpt-4o-mini");
    expect(call.body["max_tokens"]).toBe(512);
    expect(call.body["max_completion_tokens"]).toBeUndefined();
    expect(call.body["temperature"]).toBe(0.2);
    const messages = call.body["messages"] as Array<Record<string, string>>;
    expect(messages[0]).toEqual({ role: "system", content: "sys" });
    expect(messages[1]).toEqual({ role: "user", content: "user question" });
  });

  it("uses max_completion_tokens and reasoning_effort for reasoning models", async () => {
    const calls = installFetchMock(() =>
      jsonResponse({
        model: "o4-mini",
        choices: [{ message: { content: "FINAL ANSWER: C" } }],
        usage: {
          prompt_tokens: 20,
          completion_tokens: 100,
          completion_tokens_details: { reasoning_tokens: 80 },
        },
      })
    );
    const provider = createProviderAdapter("openai", { apiKey: "sk-openai-test" });
    const response = await provider.callModel({
      modelId: "o4-mini",
      userPrompt: "hard question",
      temperature: 0,
      maxTokens: 2048,
      reasoningEnabled: true,
      reasoningEffort: "high",
      seed: 42,
    });
    expect(response.reasoningTokens).toBe(80);
    expect(response.completionTokens).toBe(100);
    const call = calls[0] as CapturedCall;
    expect(call.body["max_completion_tokens"]).toBe(2048);
    expect(call.body["reasoning_effort"]).toBe("high");
    expect(call.body["max_tokens"]).toBeUndefined();
    expect(call.body["temperature"]).toBeUndefined();
    expect(call.body["seed"]).toBeUndefined();
  });

  it("passes reasoning_effort for standard models when reasoning is enabled", async () => {
    const calls = installFetchMock(() =>
      jsonResponse({
        model: "gpt-4o",
        choices: [{ message: { content: "FINAL ANSWER: B" } }],
        usage: { prompt_tokens: 5, completion_tokens: 5 },
      })
    );
    const provider = createProviderAdapter("openai", { apiKey: "sk-openai-test" });
    await provider.callModel({
      modelId: "gpt-4o",
      userPrompt: "q",
      maxTokens: 256,
      reasoningEnabled: true,
      reasoningEffort: "low",
    });
    const call = calls[0] as CapturedCall;
    expect(call.body["max_tokens"]).toBe(256);
    expect(call.body["reasoning_effort"]).toBe("low");
  });

  it("reads the API key from the environment when none is passed", async () => {
    process.env.OPENAI_API_KEY = "sk-from-env";
    const calls = installFetchMock(() =>
      jsonResponse({
        model: "gpt-4o-mini",
        choices: [{ message: { content: "ok" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      })
    );
    const provider = createProviderAdapter("openai");
    expect(provider.isConfigured()).toBe(true);
    await provider.callModel({ modelId: "gpt-4o-mini", userPrompt: "q" });
    expect((calls[0] as CapturedCall).headers["Authorization"]).toBe(
      "Bearer sk-from-env"
    );
  });

  it("rejects when the API key is missing", async () => {
    installFetchMock(() => jsonResponse({}));
    const provider = createProviderAdapter("openai");
    expect(provider.isConfigured()).toBe(false);
    await expect(
      provider.callModel({ modelId: "gpt-4o-mini", userPrompt: "q" })
    ).rejects.toThrow(/Missing API key/);
  });
});

describe("Anthropic provider", () => {
  it("calls the messages API and concatenates text blocks", async () => {
    const calls = installFetchMock(() =>
      jsonResponse({
        model: "claude-sonnet-4-5",
        content: [
          { type: "text", text: "FINAL " },
          { type: "text", text: "ANSWER: B" },
        ],
        usage: { input_tokens: 13, output_tokens: 9 },
      })
    );
    const provider = createProviderAdapter("anthropic", {
      apiKey: "sk-ant-test",
    });
    const response = await provider.callModel({
      modelId: "claude-sonnet-4-5",
      systemPrompt: "be precise",
      userPrompt: "question",
    });
    expect(response.text).toBe("FINAL ANSWER: B");
    expect(response.promptTokens).toBe(13);
    expect(response.completionTokens).toBe(9);
    const call = calls[0] as CapturedCall;
    expect(call.url).toBe("https://api.anthropic.com/v1/messages");
    expect(call.headers["x-api-key"]).toBe("sk-ant-test");
    expect(call.headers["anthropic-version"]).toBe("2023-06-01");
    expect(call.body["model"]).toBe("claude-sonnet-4-5");
    expect(call.body["max_tokens"]).toBe(1024);
    expect(call.body["system"]).toBe("be precise");
    const messages = call.body["messages"] as Array<Record<string, unknown>>;
    expect(messages[0]).toEqual({ role: "user", content: "question" });
  });

  it("enables extended thinking and drops temperature when reasoning is on", async () => {
    const calls = installFetchMock(() =>
      jsonResponse({
        model: "claude-sonnet-4-5",
        content: [{ type: "text", text: "done" }],
        usage: { input_tokens: 3, output_tokens: 4 },
      })
    );
    const provider = createProviderAdapter("anthropic", {
      apiKey: "sk-ant-test",
    });
    await provider.callModel({
      modelId: "claude-sonnet-4-5",
      userPrompt: "q",
      temperature: 0.5,
      maxTokens: 4096,
      reasoningEnabled: true,
      reasoningEffort: "high",
    });
    const call = calls[0] as CapturedCall;
    expect(asRecord(call.body["thinking"])).toEqual({
      type: "enabled",
      budget_tokens: 3072,
    });
    expect(call.body["temperature"]).toBeUndefined();
    expect(call.body["max_tokens"]).toBe(4096);
  });

  it("surfaces HTTP errors with the provider status", async () => {
    installFetchMock(() =>
      jsonResponse({ error: { message: "bad key" } }, 401)
    );
    const provider = createProviderAdapter("anthropic", {
      apiKey: "sk-ant-test",
    });
    await expect(
      provider.callModel({ modelId: "claude-sonnet-4-5", userPrompt: "q" })
    ).rejects.toThrow(/HTTP 401/);
  });
});

describe("Gemini provider", () => {
  it("calls generateContent and maps usage metadata", async () => {
    const calls = installFetchMock(() =>
      jsonResponse({
        modelVersion: "gemini-2.5-flash",
        candidates: [
          { content: { parts: [{ text: "FINAL " }, { text: "ANSWER: D" }] } },
        ],
        usageMetadata: {
          promptTokenCount: 17,
          candidatesTokenCount: 6,
          thoughtsTokenCount: 0,
        },
      })
    );
    const provider = createProviderAdapter("gemini", { apiKey: "gemini-key" });
    const response = await provider.callModel({
      modelId: "gemini-2.5-flash",
      systemPrompt: "sys",
      userPrompt: "question?",
      temperature: 0.1,
      maxTokens: 300,
      seed: 7,
    });
    expect(response.text).toBe("FINAL ANSWER: D");
    expect(response.promptTokens).toBe(17);
    expect(response.completionTokens).toBe(6);
    expect(response.reasoningTokens).toBe(0);
    const call = calls[0] as CapturedCall;
    expect(call.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    expect(call.headers["x-goog-api-key"]).toBe("gemini-key");
    expect(asRecord(call.body["systemInstruction"])).toEqual({
      parts: [{ text: "sys" }],
    });
    expect(asRecord(call.body["generationConfig"])).toEqual({
      temperature: 0.1,
      maxOutputTokens: 300,
      seed: 7,
    });
  });

  it("adds thinkingConfig when reasoning is enabled", async () => {
    const calls = installFetchMock(() =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: "ok" }] } }],
        usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3 },
      })
    );
    const provider = createProviderAdapter("gemini", { apiKey: "gemini-key" });
    await provider.callModel({
      modelId: "gemini-2.5-pro",
      userPrompt: "q",
      reasoningEnabled: true,
      reasoningEffort: "low",
    });
    const generationConfig = asRecord(
      (calls[0] as CapturedCall).body["generationConfig"]
    );
    expect(generationConfig["thinkingConfig"]).toEqual({ thinkingBudget: 1024 });
  });
});

describe("custom OpenAI-compatible endpoint", () => {
  it("posts to the supplied base URL with an optional bearer key", async () => {
    const calls = installFetchMock(() =>
      jsonResponse({
        model: "local-model",
        choices: [{ message: { content: "FINAL ANSWER: A" } }],
        usage: { prompt_tokens: 4, completion_tokens: 2 },
      })
    );
    const provider = createProviderAdapter("custom", {
      baseUrl: "http://localhost:11434/v1/",
      apiKey: "local-key",
    });
    expect(provider.isConfigured()).toBe(true);
    await provider.callModel({ modelId: "local-model", userPrompt: "q" });
    const call = calls[0] as CapturedCall;
    expect(call.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(call.headers["Authorization"]).toBe("Bearer local-key");
  });

  it("is unconfigured without a base URL and rejects calls", async () => {
    installFetchMock(() => jsonResponse({}));
    const provider = new OpenAICompatibleProvider("custom");
    expect(provider.isConfigured()).toBe(false);
    await expect(
      provider.callModel({ modelId: "anything", userPrompt: "q" })
    ).rejects.toThrow(/No base URL/);
  });
});

describe("estimateCostUsd", () => {
  it("prices known models per million tokens", () => {
    expect(estimateCostUsd("openai", "gpt-4o-mini", 1_000_000, 1_000_000)).toBe(0.75);
    expect(estimateCostUsd("openai", "gpt-4o", 1_000_000, 0)).toBe(2.5);
    expect(
      estimateCostUsd("anthropic", "claude-sonnet-4-5", 1000, 1000)
    ).toBe(0.018);
    expect(estimateCostUsd("gemini", "gemini-2.5-pro", 1_000_000, 0)).toBe(1.25);
  });

  it("returns zero for unpriced custom models", () => {
    expect(estimateCostUsd("custom", "local-model", 1000, 1000)).toBe(0);
  });
});

describe("getProviderStatuses", () => {
  it("never exposes API keys even when env vars are set", () => {
    const secrets: Record<string, string> = {
      OPENAI_API_KEY: "sk-openai-VERYSECRET",
      ANTHROPIC_API_KEY: "sk-ant-VERYSECRET",
      GEMINI_API_KEY: "gemini-VERYSECRET",
      XAI_API_KEY: "xai-VERYSECRET",
      DEEPSEEK_API_KEY: "deepseek-VERYSECRET",
      META_LLAMA_API_KEY: "llama-VERYSECRET",
      MISTRAL_API_KEY: "mistral-VERYSECRET",
    };
    for (const [key, value] of Object.entries(secrets)) {
      process.env[key] = value;
    }
    const statuses = getProviderStatuses();
    const serialized = JSON.stringify(statuses);
    for (const secret of Object.values(secrets)) {
      expect(serialized).not.toContain(secret);
    }
    for (const status of statuses) {
      expect(Object.keys(status)).not.toContain("apiKey");
      expect(Object.keys(status)).not.toContain("api_key");
      expect(Object.keys(status)).not.toContain("key");
    }
    expect(statuses.find((s) => s.id === "openai")?.configured).toBe(true);
    expect(statuses.find((s) => s.id === "anthropic")?.configured).toBe(true);
    expect(statuses.find((s) => s.id === "custom")?.configured).toBe(false);
    expect(statuses).toHaveLength(8);
  });
});
