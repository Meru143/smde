import type { AppConfig, LLMProvider } from "../../types/index.js";

import { AnthropicProvider } from "./anthropic.js";
import { GeminiProvider } from "./gemini.js";
import { GroqProvider } from "./groq.js";
import { MistralProvider } from "./mistral.js";

export const createLLMProvider = (config: AppConfig): LLMProvider => {
  switch (config.llmProvider) {
    case "anthropic":
      return new AnthropicProvider(config.llmApiKey, config.llmModel);
    case "gemini":
      return new GeminiProvider(config.llmApiKey, config.llmModel);
    case "groq":
      return new GroqProvider(config.llmApiKey, config.llmModel);
    case "mistral":
      return new MistralProvider(config.llmApiKey, config.llmModel);
    default:
      throw new Error(`Unknown LLM provider: ${config.llmProvider}`);
  }
};
