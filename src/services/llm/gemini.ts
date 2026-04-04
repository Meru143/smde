import type {
  ExtractParams,
  LLMProvider,
  LLMResponse,
  ValidateParams,
} from "./types.js";

interface GeminiPart {
  text?: string;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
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

const extractGeminiText = (payload: GeminiResponse): string =>
  payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("") ?? "";

const toGeminiParts = (params: ExtractParams): Array<Record<string, unknown>> => {
  const parts: Array<Record<string, unknown>> = [];

  if (params.base64Data.length > 0) {
    parts.push({
      inline_data: {
        mime_type: params.mimeType,
        data: params.base64Data,
      },
    });
  }

  parts.push({ text: params.prompt });
  return parts;
};

export class GeminiProvider implements LLMProvider {
  public constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  public async extractDocument(params: ExtractParams): Promise<LLMResponse> {
    const start = Date.now();
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: toGeminiParts(params),
            },
          ],
        }),
      },
    );

    if (!response.ok) {
      throw new Error(`GEMINI_HTTP_${response.status}`);
    }

    const payload = (await response.json()) as GeminiResponse;
    const rawText = extractGeminiText(payload);

    return {
      rawText,
      parsedJson: parseRawText(rawText),
      durationMs: Date.now() - start,
    };
  }

  public async validateDocuments(params: ValidateParams): Promise<LLMResponse> {
    const start = Date.now();
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: params.prompt }],
            },
          ],
        }),
      },
    );

    if (!response.ok) {
      throw new Error(`GEMINI_HTTP_${response.status}`);
    }

    const payload = (await response.json()) as GeminiResponse;
    const rawText = extractGeminiText(payload);

    return {
      rawText,
      parsedJson: parseRawText(rawText),
      durationMs: Date.now() - start,
    };
  }

  public async isHealthy(): Promise<boolean> {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${this.apiKey}`,
      );

      return response.ok;
    } catch {
      return false;
    }
  }
}
