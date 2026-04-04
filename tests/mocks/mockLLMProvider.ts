import type {
  ExtractParams,
  LLMProvider,
  LLMResponse,
  ValidateParams,
} from "../../src/services/llm/types.js";

export class MockLLMProvider implements LLMProvider {
  public constructor(private readonly responseJson: string) {}

  public async extractDocument(_params: ExtractParams): Promise<LLMResponse> {
    return {
      rawText: this.responseJson,
      parsedJson: JSON.parse(this.responseJson) as Record<string, unknown>,
      durationMs: 50,
    };
  }

  public async validateDocuments(_params: ValidateParams): Promise<LLMResponse> {
    return {
      rawText: this.responseJson,
      parsedJson: JSON.parse(this.responseJson) as Record<string, unknown>,
      durationMs: 50,
    };
  }

  public async isHealthy(): Promise<boolean> {
    return true;
  }
}

export const createMockLLM = (responseJson: string): MockLLMProvider =>
  new MockLLMProvider(responseJson);

export const createFailingLLM = (errorMessage: string): LLMProvider => ({
  async extractDocument(): Promise<LLMResponse> {
    throw new Error(errorMessage);
  },
  async validateDocuments(): Promise<LLMResponse> {
    throw new Error(errorMessage);
  },
  async isHealthy(): Promise<boolean> {
    return true;
  },
});

export const createTimeoutLLM = (): LLMProvider => ({
  async extractDocument(): Promise<LLMResponse> {
    return new Promise(() => {});
  },
  async validateDocuments(): Promise<LLMResponse> {
    return new Promise(() => {});
  },
  async isHealthy(): Promise<boolean> {
    return true;
  },
});
