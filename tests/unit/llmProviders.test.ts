import { beforeEach, describe, expect, it, vi } from "vitest";

const anthropicCreateMock = vi.fn();

process.env.PORT = "3000";
process.env.LLM_PROVIDER = "anthropic";
process.env.LLM_MODEL = "claude-haiku-4-5-20251001";
process.env.LLM_API_KEY = "test-key";
process.env.DATABASE_PATH = "./data/test.db";
process.env.MAX_FILE_SIZE_MB = "10";
process.env.WORKER_POLL_INTERVAL_MS = "2000";
process.env.LLM_TIMEOUT_MS = "30000";
process.env.RATE_LIMIT_MAX = "10";
process.env.RATE_LIMIT_WINDOW_MS = "60000";
process.env.LOG_LEVEL = "info";
process.env.NODE_ENV = "test";

vi.mock("@anthropic-ai/sdk", () => ({
  default: class Anthropic {
    public messages = {
      create: anthropicCreateMock,
    };

    public constructor(_config: { apiKey: string }) {}
  },
}));

describe("timeoutPromise", () => {
  it("rejects with LLM_TIMEOUT", async () => {
    const { timeoutPromise } = await import("../../src/services/llm/anthropic.js");

    await expect(timeoutPromise(5)).rejects.toThrow("LLM_TIMEOUT");
  });
});

describe("AnthropicProvider", () => {
  beforeEach(() => {
    anthropicCreateMock.mockReset();
  });

  it("extracts a document and parses JSON text output", async () => {
    const { AnthropicProvider } = await import("../../src/services/llm/anthropic.js");

    anthropicCreateMock.mockResolvedValue({
      content: [{ type: "text", text: '{"ok":true}' }],
    });

    const provider = new AnthropicProvider("secret", "claude-haiku-4-5-20251001");
    const result = await provider.extractDocument({
      base64Data: "dGVzdA==",
      mimeType: "image/png",
      prompt: "extract",
      timeoutMs: 1000,
    });

    expect(result.rawText).toBe('{"ok":true}');
    expect(result.parsedJson).toEqual({ ok: true });
    expect(anthropicCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 4096,
      }),
    );
  });

  it("validates text-only documents without an image block", async () => {
    const { AnthropicProvider } = await import("../../src/services/llm/anthropic.js");

    anthropicCreateMock.mockResolvedValue({
      content: [{ type: "text", text: '{"overallStatus":"APPROVED"}' }],
    });

    const provider = new AnthropicProvider("secret", "claude-haiku-4-5-20251001");
    const result = await provider.validateDocuments({
      extractionsSummary: "[]",
      prompt: "validate",
      timeoutMs: 1000,
    });

    expect(result.parsedJson).toEqual({ overallStatus: "APPROVED" });
    expect(anthropicCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: "validate" }],
          },
        ],
      }),
    );
  });
});

describe("GeminiProvider", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("extracts text from the first candidate response", async () => {
    const { GeminiProvider } = await import("../../src/services/llm/gemini.js");

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: '{"documentType":"PEME"}' }],
            },
          },
        ],
      }),
    }));

    vi.stubGlobal("fetch", fetchMock);

    const provider = new GeminiProvider("secret", "gemini-2.0-flash");
    const result = await provider.extractDocument({
      base64Data: "dGVzdA==",
      mimeType: "image/png",
      prompt: "extract",
      timeoutMs: 1000,
    });

    expect(result.rawText).toBe('{"documentType":"PEME"}');
    expect(result.parsedJson).toEqual({ documentType: "PEME" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=secret",
      expect.objectContaining({ method: "POST" }),
    );
  });
});

describe("createLLMProvider", () => {
  it("returns the correct provider implementation for each configured vendor", async () => {
    const { configSchema } = await import("../../src/config.js");
    const { AnthropicProvider } = await import("../../src/services/llm/anthropic.js");
    const { createLLMProvider } = await import("../../src/services/llm/factory.js");
    const { GeminiProvider } = await import("../../src/services/llm/gemini.js");
    const { GroqProvider } = await import("../../src/services/llm/groq.js");
    const { MistralProvider } = await import("../../src/services/llm/mistral.js");

    const baseEnv = {
      PORT: "3000",
      LLM_MODEL: "model",
      LLM_API_KEY: "secret",
      DATABASE_PATH: "./data/test.db",
      MAX_FILE_SIZE_MB: "10",
      WORKER_POLL_INTERVAL_MS: "2000",
      LLM_TIMEOUT_MS: "30000",
      RATE_LIMIT_MAX: "10",
      RATE_LIMIT_WINDOW_MS: "60000",
      LOG_LEVEL: "info",
      NODE_ENV: "test",
    };

    const anthropicConfig = configSchema.parse({
      ...baseEnv,
      LLM_PROVIDER: "anthropic",
    });
    const geminiConfig = configSchema.parse({
      ...baseEnv,
      LLM_PROVIDER: "gemini",
    });
    const groqConfig = configSchema.parse({
      ...baseEnv,
      LLM_PROVIDER: "groq",
    });
    const mistralConfig = configSchema.parse({
      ...baseEnv,
      LLM_PROVIDER: "mistral",
    });

    expect(createLLMProvider(anthropicConfig)).toBeInstanceOf(AnthropicProvider);
    expect(createLLMProvider(geminiConfig)).toBeInstanceOf(GeminiProvider);
    expect(createLLMProvider(groqConfig)).toBeInstanceOf(GroqProvider);
    expect(createLLMProvider(mistralConfig)).toBeInstanceOf(MistralProvider);
  });
});
