import type { LLMProvider } from "../types/index.js";

import { buildRepairPrompt } from "./prompts.js";

export const extractJson = (raw: string): string | null => {
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");

  if (firstBrace === -1 || lastBrace === -1) {
    return null;
  }

  const candidate = raw.slice(firstBrace, lastBrace + 1);

  try {
    JSON.parse(candidate);
    return candidate;
  } catch {
    return null;
  }
};

export const repairWithLLM = async (
  rawResponse: string,
  llm: LLMProvider,
  timeoutMs: number,
): Promise<string | null> => {
  const repairPrompt = buildRepairPrompt(rawResponse);
  const repairResponse = await llm.extractDocument({
    base64Data: "",
    mimeType: "image/png",
    prompt: repairPrompt,
    timeoutMs,
  });

  return extractJson(repairResponse.rawText);
};
