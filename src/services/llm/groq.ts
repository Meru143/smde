import type {
  ExtractParams,
  LLMProvider,
  LLMResponse,
  ValidateParams,
} from "./types.js";

interface GroqResponse {
  output_text?: string;
}

const parseRawText = (rawText: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return null;
  }
};

export class GroqProvider implements LLMProvider {
  public constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  public async extractDocument(params: ExtractParams): Promise<LLMResponse> {
    const start = Date.now();
    const content: Array<Record<string, unknown>> = [
      {
        type: "input_text",
        text: params.prompt,
      },
    ];

    if (params.base64Data.length > 0) {
      content.push({
        type: "input_image",
        detail: "auto",
        image_url: `data:${params.mimeType};base64,${params.base64Data}`,
      });
    }

    const response = await fetch("https://api.groq.com/openai/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.model,
        input: [
          {
            role: "user",
            content,
          },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`GROQ_HTTP_${response.status}`);
    }

    const payload = (await response.json()) as GroqResponse;
    const rawText = payload.output_text ?? "";

    return {
      rawText,
      parsedJson: parseRawText(rawText),
      durationMs: Date.now() - start,
    };
  }

  public async validateDocuments(params: ValidateParams): Promise<LLMResponse> {
    const start = Date.now();
    const response = await fetch("https://api.groq.com/openai/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.model,
        input: params.prompt,
      }),
    });

    if (!response.ok) {
      throw new Error(`GROQ_HTTP_${response.status}`);
    }

    const payload = (await response.json()) as GroqResponse;
    const rawText = payload.output_text ?? "";

    return {
      rawText,
      parsedJson: parseRawText(rawText),
      durationMs: Date.now() - start,
    };
  }

  public async isHealthy(): Promise<boolean> {
    try {
      const response = await fetch("https://api.groq.com/openai/v1/models", {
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
