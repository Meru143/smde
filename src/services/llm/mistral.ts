import type {
  ExtractParams,
  LLMProvider,
  LLMResponse,
  ValidateParams,
} from "./types.js";

interface MistralResponse {
  choices?: Array<{
    message?: {
      content?:
        | string
        | Array<{
            type?: string;
            text?: string;
          }>;
    };
  }>;
}

const parseRawText = (rawText: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const extractMistralText = (payload: MistralResponse): string => {
  const content = payload.choices?.[0]?.message?.content;

  if (typeof content === "string") {
    return content;
  }

  return content?.map((part) => part.text ?? "").join("") ?? "";
};

export class MistralProvider implements LLMProvider {
  public constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  public async extractDocument(params: ExtractParams): Promise<LLMResponse> {
    const start = Date.now();
    const content: Array<Record<string, unknown>> = [
      {
        type: "text",
        text: params.prompt,
      },
    ];

    if (params.base64Data.length > 0) {
      content.push({
        type: "image_url",
        image_url: `data:${params.mimeType};base64,${params.base64Data}`,
      });
    }

    const response = await fetch("https://api.mistral.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          {
            role: "user",
            content,
          },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`MISTRAL_HTTP_${response.status}`);
    }

    const payload = (await response.json()) as MistralResponse;
    const rawText = extractMistralText(payload);

    return {
      rawText,
      parsedJson: parseRawText(rawText),
      durationMs: Date.now() - start,
    };
  }

  public async validateDocuments(params: ValidateParams): Promise<LLMResponse> {
    const start = Date.now();
    const response = await fetch("https://api.mistral.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          {
            role: "user",
            content: params.prompt,
          },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`MISTRAL_HTTP_${response.status}`);
    }

    const payload = (await response.json()) as MistralResponse;
    const rawText = extractMistralText(payload);

    return {
      rawText,
      parsedJson: parseRawText(rawText),
      durationMs: Date.now() - start,
    };
  }

  public async isHealthy(): Promise<boolean> {
    try {
      const response = await fetch("https://api.mistral.ai/v1/models", {
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
      });

      return response.ok;
    } catch {
      return false;
    }
  }
}
