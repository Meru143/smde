import Anthropic from "@anthropic-ai/sdk";
import type {
  ContentBlockParam,
  Message,
} from "@anthropic-ai/sdk/resources/messages/messages";

import type {
  ExtractParams,
  LLMProvider,
  LLMResponse,
  ValidateParams,
} from "./types.js";

const parseRawText = (rawText: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const extractTextBlock = (
  content: Array<{ type: string; text?: string }>,
): string => {
  const firstTextBlock = content.find((item) => item.type === "text");
  return firstTextBlock?.text ?? "";
};

const buildDocumentContent = (params: ExtractParams) => {
  const content: ContentBlockParam[] = [];

  if (params.base64Data.length > 0) {
    if (params.mimeType === "application/pdf") {
      content.push({
        type: "document",
        title: params.fileNameHint ?? null,
        source: {
          type: "base64",
          media_type: "application/pdf",
          data: params.base64Data,
        },
      });
    } else {
      content.push({
        type: "image",
        source: {
          type: "base64",
          media_type: params.mimeType,
          data: params.base64Data,
        },
      });
    }
  }

  content.push({ type: "text", text: params.prompt });

  return content;
};

export const timeoutPromise = (ms: number): Promise<never> =>
  new Promise((_, reject) => {
    setTimeout(() => reject(new Error("LLM_TIMEOUT")), ms);
  });

export class AnthropicProvider implements LLMProvider {
  private readonly client: Anthropic;

  public constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {
    this.client = new Anthropic({ apiKey });
  }

  public async extractDocument(params: ExtractParams): Promise<LLMResponse> {
    const start = Date.now();
    const response = (await Promise.race([
      this.client.messages.create({
        model: this.model,
        max_tokens: 4096,
        stream: false,
        messages: [
          {
            role: "user",
            content: buildDocumentContent(params),
          },
        ],
      }),
      timeoutPromise(params.timeoutMs),
    ])) as Message;

    const rawText = extractTextBlock(
      response.content as Array<{ type: string; text?: string }>,
    );

    return {
      rawText,
      parsedJson: parseRawText(rawText),
      durationMs: Date.now() - start,
    };
  }

  public async validateDocuments(params: ValidateParams): Promise<LLMResponse> {
    const start = Date.now();
    const response = (await Promise.race([
      this.client.messages.create({
        model: this.model,
        max_tokens: 4096,
        stream: false,
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: params.prompt }],
          },
        ],
      }),
      timeoutPromise(params.timeoutMs),
    ])) as Message;

    const rawText = extractTextBlock(
      response.content as Array<{ type: string; text?: string }>,
    );

    return {
      rawText,
      parsedJson: parseRawText(rawText),
      durationMs: Date.now() - start,
    };
  }

  public async isHealthy(): Promise<boolean> {
    try {
      await this.client.messages.create({
        model: this.model,
        max_tokens: 1,
        stream: false,
        messages: [{ role: "user", content: [{ type: "text", text: "ping" }] }],
      });

      return true;
    } catch {
      return false;
    }
  }
}
