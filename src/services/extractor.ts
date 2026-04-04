import pino from "pino";
import { v4 as uuidv4 } from "uuid";

import { config } from "../config.js";
import { db } from "../db/index.js";
import type { LLMProvider } from "../services/llm/types.js";
import type {
  AcceptedMimeType,
  DocumentFlag,
  ExtractionResult,
  ExtractionRow,
  JsonObject,
} from "../types/index.js";
import { sha256 } from "../utils/hash.js";
import { extractJson, repairWithLLM } from "../utils/jsonRepair.js";
import {
  buildLowConfidenceRetryPrompt,
  EXTRACTION_PROMPT,
  PROMPT_VERSION,
} from "../utils/prompts.js";

const logger = pino({ level: config.logLevel });

type ExtractionPayload = {
  detection?: Record<string, unknown>;
  holder?: Record<string, unknown>;
  fields?: unknown[];
  validity?: Record<string, unknown>;
  compliance?: Record<string, unknown>;
  medicalData?: Record<string, unknown>;
  flags?: unknown[];
  summary?: string | null;
};

type RunExtractionParams = {
  buffer: Buffer;
  mimeType: AcceptedMimeType;
  fileName: string;
  sessionId: string;
  fileHash: string;
  llm: LLMProvider;
  timeoutMs: number;
};

type FailedExtractionParams = {
  sessionId: string;
  fileName: string;
  fileHash: string;
  rawResponse: string;
  errorCode: string;
  processingTimeMs: number;
};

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

const parseExtractionPayload = (jsonText: string): ExtractionPayload => {
  const parsed = JSON.parse(jsonText) as unknown;

  if (!isRecord(parsed)) {
    return {};
  }

  return {
    detection: isRecord(parsed.detection) ? parsed.detection : {},
    holder: isRecord(parsed.holder) ? parsed.holder : {},
    fields: Array.isArray(parsed.fields) ? parsed.fields : [],
    validity: isRecord(parsed.validity) ? parsed.validity : {},
    compliance: isRecord(parsed.compliance) ? parsed.compliance : {},
    medicalData: isRecord(parsed.medicalData) ? parsed.medicalData : {},
    flags: Array.isArray(parsed.flags) ? parsed.flags : [],
    summary: typeof parsed.summary === "string" ? parsed.summary : null,
  };
};

const readString = (
  record: Record<string, unknown> | undefined,
  key: string,
): string | null => {
  const value = record?.[key];
  return typeof value === "string" ? value : null;
};

const readBoolean = (
  record: Record<string, unknown> | undefined,
  key: string,
): boolean | null => {
  const value = record?.[key];
  return typeof value === "boolean" ? value : null;
};

const confidenceScore = (confidence: string | null): number => {
  switch (confidence) {
    case "HIGH":
      return 3;
    case "MEDIUM":
      return 2;
    case "LOW":
      return 1;
    default:
      return 0;
  }
};

const parseDateOfExpiry = (dateOfExpiry: string | null): number | null => {
  if (
    dateOfExpiry === null ||
    dateOfExpiry === "No Expiry" ||
    dateOfExpiry === "Lifetime"
  ) {
    return null;
  }

  const [day, month, year] = dateOfExpiry.split("/");

  if (day === undefined || month === undefined || year === undefined) {
    return null;
  }

  const expiryTime = Date.UTC(Number(year), Number(month) - 1, Number(day));

  if (Number.isNaN(expiryTime)) {
    return null;
  }

  const now = new Date();
  const todayTime = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );

  return Math.floor((expiryTime - todayTime) / 86_400_000);
};

const logRawResponse = (rawText: string): void => {
  logger.debug(
    {
      rawTextLength: rawText.length,
      rawTextPreview: rawText.slice(0, 200),
    },
    "Received raw LLM extraction response",
  );
};

const parseResponseWithRepair = async (
  rawText: string,
  llm: LLMProvider,
  timeoutMs: number,
): Promise<string | null> => {
  logRawResponse(rawText);

  const extracted = extractJson(rawText);
  if (extracted !== null) {
    return extracted;
  }

  return repairWithLLM(rawText, llm, timeoutMs);
};

const fetchExtractionById = (id: string): ExtractionRow => {
  const row = db
    .prepare<[string], ExtractionRow>("SELECT * FROM extractions WHERE id = ?")
    .get(id);

  if (row === undefined) {
    throw new Error(`Extraction not found after insert: ${id}`);
  }

  return row;
};

export const computeFileHash = (buffer: Buffer): string => sha256(buffer);

export const checkDuplicate = (
  sessionId: string,
  fileHash: string,
): ExtractionRow | null =>
  db
    .prepare<[string, string], ExtractionRow>(
      "SELECT * FROM extractions WHERE session_id = ? AND file_hash = ?",
    )
    .get(sessionId, fileHash) ?? null;

export const ensureSession = (sessionId?: string): string => {
  if (sessionId !== undefined) {
    const existing = db
      .prepare<[string], { id: string }>("SELECT id FROM sessions WHERE id = ?")
      .get(sessionId);

    if (existing === undefined) {
      db.prepare<[string]>("INSERT INTO sessions (id) VALUES (?)").run(sessionId);
    }

    return sessionId;
  }

  const generatedSessionId = uuidv4();
  db.prepare<[string]>("INSERT INTO sessions (id) VALUES (?)").run(generatedSessionId);
  return generatedSessionId;
};

export const persistFailedExtraction = ({
  sessionId,
  fileName,
  fileHash,
  rawResponse,
  errorCode,
  processingTimeMs,
}: FailedExtractionParams): ExtractionRow => {
  const extractionId = uuidv4();

  db.prepare(
    `INSERT INTO extractions (
      id, session_id, file_name, file_hash, document_type, document_name,
      applicable_role, category, confidence, holder_name, date_of_birth,
      sirb_number, passport_number, fields_json, validity_json, compliance_json,
      medical_data_json, flags_json, detection_reason, summary, raw_llm_response,
      processing_time_ms, status, error_code, is_expired, days_until_expiry,
      prompt_version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    extractionId,
    sessionId,
    fileName,
    fileHash,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    rawResponse,
    processingTimeMs,
    "FAILED",
    errorCode,
    0,
    null,
    PROMPT_VERSION,
  );

  return fetchExtractionById(extractionId);
};

export const runExtraction = async ({
  buffer,
  mimeType,
  fileName,
  sessionId,
  fileHash,
  llm,
  timeoutMs,
}: RunExtractionParams): Promise<ExtractionRow> => {
  const base64Data = buffer.toString("base64");
  const start = Date.now();

  try {
    const initialResponse = await llm.extractDocument({
      base64Data,
      mimeType,
      prompt: EXTRACTION_PROMPT,
      timeoutMs,
      fileNameHint: fileName,
    });

    let chosenRawText = initialResponse.rawText;
    let extractedJson = await parseResponseWithRepair(initialResponse.rawText, llm, timeoutMs);

    if (extractedJson === null) {
      return persistFailedExtraction({
        sessionId,
        fileName,
        fileHash,
        rawResponse: initialResponse.rawText,
        errorCode: "LLM_JSON_PARSE_FAIL",
        processingTimeMs: Date.now() - start,
      });
    }

    let parsedPayload = parseExtractionPayload(extractedJson);
    let chosenConfidence = readString(parsedPayload.detection, "confidence");

    if (chosenConfidence === "LOW") {
      const retryResponse = await llm.extractDocument({
        base64Data,
        mimeType,
        prompt: buildLowConfidenceRetryPrompt(fileName, mimeType),
        timeoutMs,
        fileNameHint: fileName,
      });

      const retryJson = await parseResponseWithRepair(retryResponse.rawText, llm, timeoutMs);

      if (retryJson !== null) {
        const retryPayload = parseExtractionPayload(retryJson);
        const retryConfidence = readString(retryPayload.detection, "confidence");

        if (confidenceScore(retryConfidence) >= confidenceScore(chosenConfidence)) {
          chosenRawText = retryResponse.rawText;
          parsedPayload = retryPayload;
          chosenConfidence = retryConfidence;
        }
      }
    }

    const dateOfExpiry = readString(parsedPayload.validity, "dateOfExpiry");
    const daysUntilExpiry = parseDateOfExpiry(dateOfExpiry);
    const isExpired = daysUntilExpiry !== null && daysUntilExpiry < 0;
    const extractionId = uuidv4();

    db.prepare(
      `INSERT INTO extractions (
        id, session_id, file_name, file_hash, document_type, document_name,
        applicable_role, category, confidence, holder_name, date_of_birth,
        sirb_number, passport_number, fields_json, validity_json, compliance_json,
        medical_data_json, flags_json, detection_reason, summary, raw_llm_response,
        processing_time_ms, status, error_code, is_expired, days_until_expiry,
        prompt_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      extractionId,
      sessionId,
      fileName,
      fileHash,
      readString(parsedPayload.detection, "documentType"),
      readString(parsedPayload.detection, "documentName"),
      readString(parsedPayload.detection, "applicableRole"),
      readString(parsedPayload.detection, "category"),
      chosenConfidence,
      readString(parsedPayload.holder, "fullName"),
      readString(parsedPayload.holder, "dateOfBirth"),
      readString(parsedPayload.holder, "sirbNumber"),
      readString(parsedPayload.holder, "passportNumber"),
      JSON.stringify(parsedPayload.fields ?? []),
      JSON.stringify({
        ...(parsedPayload.validity ?? {}),
        isExpired,
        daysUntilExpiry,
      }),
      JSON.stringify(parsedPayload.compliance ?? {}),
      JSON.stringify(parsedPayload.medicalData ?? {}),
      JSON.stringify(parsedPayload.flags ?? []),
      readString(parsedPayload.detection, "detectionReason"),
      parsedPayload.summary ?? null,
      chosenRawText,
      Date.now() - start,
      "COMPLETE",
      null,
      isExpired ? 1 : 0,
      daysUntilExpiry,
      PROMPT_VERSION,
    );

    return fetchExtractionById(extractionId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "INTERNAL_ERROR";

    return persistFailedExtraction({
      sessionId,
      fileName,
      fileHash,
      rawResponse: message,
      errorCode: message === "LLM_TIMEOUT" ? "LLM_TIMEOUT" : "INTERNAL_ERROR",
      processingTimeMs: Date.now() - start,
    });
  }
};

export const buildExtractionResponse = (
  row: ExtractionRow,
): Record<string, unknown> => {
  const fields = parseJsonText<JsonObject[]>(row.fields_json, []);
  const validity = parseJsonText<Record<string, unknown>>(row.validity_json, {});
  const compliance = parseJsonText<Record<string, unknown>>(row.compliance_json, {});
  const medicalData = parseJsonText<Record<string, unknown>>(row.medical_data_json, {});
  const flags = parseJsonText<DocumentFlag[]>(row.flags_json, []);

  const response = {
    id: row.id,
    sessionId: row.session_id,
    fileName: row.file_name,
    documentType: row.document_type,
    documentName: row.document_name,
    applicableRole: row.applicable_role,
    category: row.category,
    confidence: row.confidence,
    holderName: row.holder_name,
    dateOfBirth: row.date_of_birth,
    sirbNumber: row.sirb_number,
    passportNumber: row.passport_number,
    fields: Array.isArray(fields) ? fields : null,
    validity: {
      ...validity,
      isExpired: row.is_expired === 1,
      daysUntilExpiry: row.days_until_expiry,
    },
    compliance,
    medicalData,
    flags: Array.isArray(flags) ? flags : null,
    detectionReason: row.detection_reason,
    summary: row.summary,
    processingTimeMs: row.processing_time_ms,
    createdAt: row.created_at,
    status: row.status,
    errorCode: row.error_code,
    isExpired: row.is_expired === 1,
    daysUntilExpiry: row.days_until_expiry,
    promptVersion: row.prompt_version,
  } satisfies ExtractionResult;

  return response;
};
