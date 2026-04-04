import { v4 as uuidv4 } from "uuid";

import { db } from "../db/index.js";
import type { LLMProvider } from "../services/llm/types.js";
import type {
  ApiErrorCode,
  DetectedRole,
  DocumentFlag,
  ExtractionRow,
  JsonObject,
  ValidationResult,
} from "../types/index.js";
import { extractJson, repairWithLLM } from "../utils/jsonRepair.js";
import { buildValidationPrompt } from "../utils/prompts.js";

type ValidationSummaryItem = {
  documentType: string | null;
  documentName: string | null;
  applicableRole: string | null;
  holderName: string | null;
  dateOfBirth: string | null;
  sirbNumber: string | null;
  passportNumber: string | null;
  confidence: string | null;
  isExpired: boolean;
  daysUntilExpiry: number | null;
  flags: DocumentFlag[];
  validity: JsonObject | null;
  medicalData: JsonObject | null;
};

class ValidationDomainError extends Error {
  public readonly code: ApiErrorCode;

  public constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.name = "ValidationDomainError";
    this.code = code;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJsonText = <T>(raw: string | null, fallback: T): T => {
  if (raw === null) {
    return fallback;
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const parseStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

const summarizeExtractions = (
  extractions: ExtractionRow[],
): ValidationSummaryItem[] =>
  extractions.map((extraction) => ({
    documentType: extraction.document_type,
    documentName: extraction.document_name,
    applicableRole: extraction.applicable_role,
    holderName: extraction.holder_name,
    dateOfBirth: extraction.date_of_birth,
    sirbNumber: extraction.sirb_number,
    passportNumber: extraction.passport_number,
    confidence: extraction.confidence,
    isExpired: extraction.is_expired === 1,
    daysUntilExpiry: extraction.days_until_expiry,
    flags: parseJsonText<DocumentFlag[]>(extraction.flags_json, []),
    validity: parseJsonText<JsonObject | null>(extraction.validity_json, null),
    medicalData: parseJsonText<JsonObject | null>(extraction.medical_data_json, null),
  }));

const toValidationResult = (parsed: unknown, validatedAt: string): ValidationResult => {
  if (!isRecord(parsed)) {
    throw new ValidationDomainError(
      "LLM_JSON_PARSE_FAIL",
      "Validation response was not a JSON object.",
    );
  }

  const holderProfile = isRecord(parsed.holderProfile)
    ? parsed.holderProfile
    : {
        fullName: null,
        dateOfBirth: null,
        sirbNumber: null,
        passportNumber: null,
        detectedRole: "UNKNOWN",
        nationality: null,
      };

  const overallStatus =
    parsed.overallStatus === "APPROVED" ||
    parsed.overallStatus === "CONDITIONAL" ||
    parsed.overallStatus === "REJECTED"
      ? parsed.overallStatus
      : "CONDITIONAL";

  const overallScore =
    typeof parsed.overallScore === "number" ? parsed.overallScore : 0;
  const summary = typeof parsed.summary === "string" ? parsed.summary : "";

  return {
    holderProfile: {
      fullName:
        typeof holderProfile.fullName === "string" ? holderProfile.fullName : null,
      dateOfBirth:
        typeof holderProfile.dateOfBirth === "string" ? holderProfile.dateOfBirth : null,
      sirbNumber:
        typeof holderProfile.sirbNumber === "string" ? holderProfile.sirbNumber : null,
      passportNumber:
        typeof holderProfile.passportNumber === "string"
          ? holderProfile.passportNumber
          : null,
      detectedRole:
        holderProfile.detectedRole === "DECK" ||
        holderProfile.detectedRole === "ENGINE" ||
        holderProfile.detectedRole === "BOTH" ||
        holderProfile.detectedRole === "N/A"
          ? holderProfile.detectedRole
          : ("UNKNOWN" as DetectedRole),
      nationality:
        typeof holderProfile.nationality === "string" ? holderProfile.nationality : null,
    },
    consistencyChecks: Array.isArray(parsed.consistencyChecks)
      ? (parsed.consistencyChecks as ValidationResult["consistencyChecks"])
      : [],
    missingDocuments: parseStringArray(parsed.missingDocuments),
    expiringDocuments: Array.isArray(parsed.expiringDocuments)
      ? (parsed.expiringDocuments as ValidationResult["expiringDocuments"])
      : [],
    medicalFlags: Array.isArray(parsed.medicalFlags)
      ? (parsed.medicalFlags as ValidationResult["medicalFlags"])
      : [],
    overallStatus,
    overallScore,
    summary,
    recommendations: parseStringArray(parsed.recommendations),
    validatedAt,
  };
};

export const getSessionExtractions = (sessionId: string): ExtractionRow[] =>
  db
    .prepare<[string], ExtractionRow>(
      "SELECT * FROM extractions WHERE session_id = ? ORDER BY created_at ASC",
    )
    .all(sessionId);

export const runValidation = async (
  sessionId: string,
  llm: LLMProvider,
  timeoutMs: number,
): Promise<ValidationResult> => {
  const extractions = getSessionExtractions(sessionId);

  if (extractions.length < 2) {
    throw new ValidationDomainError(
      "INSUFFICIENT_DOCUMENTS",
      "At least two documents are required for cross-document validation.",
    );
  }

  const summary = summarizeExtractions(extractions);
  const prompt = buildValidationPrompt(extractions);
  const llmResponse = await llm.validateDocuments({
    extractionsSummary: JSON.stringify(summary),
    prompt,
    timeoutMs,
  });

  let jsonText = extractJson(llmResponse.rawText);

  if (jsonText === null) {
    jsonText = await repairWithLLM(llmResponse.rawText, llm, timeoutMs);
  }

  if (jsonText === null) {
    throw new ValidationDomainError(
      "LLM_JSON_PARSE_FAIL",
      "Document validation failed after retry.",
    );
  }

  const validatedAt = new Date().toISOString();
  const result = toValidationResult(JSON.parse(jsonText) as unknown, validatedAt);

  db.prepare<[string, string, string]>(
    "INSERT INTO validations (id, session_id, result_json) VALUES (?, ?, ?)",
  ).run(uuidv4(), sessionId, JSON.stringify(result));

  return result;
};

export { ValidationDomainError };
