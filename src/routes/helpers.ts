import type { ApiError, DetectedRole, DocumentFlag, DocumentHealth, ExtractionRow } from "../types/index.js";

export const buildApiError = (
  error: string,
  message: string,
  extras?: Partial<ApiError>,
): ApiError => {
  const payload: ApiError = {
    error,
    message,
    retryAfterMs: extras?.retryAfterMs ?? null,
  };

  if (extras?.extractionId !== undefined) {
    payload.extractionId = extras.extractionId;
  }

  return payload;
};

export const parseJsonText = <T>(raw: string | null, fallback: T): T => {
  if (raw === null) {
    return fallback;
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

export const deriveDetectedRole = (extractions: ExtractionRow[]): DetectedRole => {
  let deckCount = 0;
  let engineCount = 0;

  for (const extraction of extractions) {
    if (extraction.applicable_role === "DECK") {
      deckCount += 1;
    } else if (extraction.applicable_role === "ENGINE") {
      engineCount += 1;
    }
  }

  if (deckCount === 0 && engineCount === 0) {
    return "UNKNOWN";
  }

  if (deckCount === engineCount) {
    return "BOTH";
  }

  return deckCount > engineCount ? "DECK" : "ENGINE";
};

export const deriveOverallHealth = (extractions: ExtractionRow[]): DocumentHealth => {
  const flags = extractions.flatMap((extraction) =>
    parseJsonText<DocumentFlag[]>(extraction.flags_json, []),
  );

  if (
    extractions.some((extraction) => extraction.is_expired === 1) ||
    flags.some((flag) => flag.severity === "CRITICAL")
  ) {
    return "CRITICAL";
  }

  if (
    flags.some((flag) => flag.severity === "HIGH" || flag.severity === "MEDIUM") ||
    extractions.some(
      (extraction) =>
        extraction.days_until_expiry !== null && extraction.days_until_expiry <= 90,
    )
  ) {
    return "WARN";
  }

  return "OK";
};
