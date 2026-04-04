import { db } from "../db/index.js";
import type {
  ComplianceIssue,
  ComplianceReport,
  DetectedRole,
  DocumentFlag,
  DocumentHealth,
  ExtractionRow,
  JsonObject,
  ValidationResult,
  ValidationRow,
} from "../types/index.js";

const severityRank: Record<DocumentFlag["severity"], number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

const confidenceRank: Record<string, number> = {
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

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

const getConfidenceScore = (confidence: string | null): number =>
  confidence === null ? 0 : (confidenceRank[confidence] ?? 0);

const pickPreferredValue = (
  extractions: ExtractionRow[],
  selector: (extraction: ExtractionRow) => string | null,
): string | null => {
  const candidates = extractions
    .map((extraction) => ({
      value: selector(extraction),
      confidence: getConfidenceScore(extraction.confidence),
    }))
    .filter((candidate): candidate is { value: string; confidence: number } => candidate.value !== null);

  if (candidates.length === 0) {
    return null;
  }

  const counts = new Map<string, number>();

  for (const candidate of candidates) {
    counts.set(candidate.value, (counts.get(candidate.value) ?? 0) + 1);
  }

  const maxCount = Math.max(...counts.values());
  const topValues = [...counts.entries()]
    .filter(([, count]) => count === maxCount)
    .map(([value]) => value);

  if (topValues.length === 1) {
    return topValues[0] ?? null;
  }

  return (
    candidates
      .filter((candidate) => topValues.includes(candidate.value))
      .sort((left, right) => right.confidence - left.confidence)[0]?.value ?? null
  );
};

const deriveDetectedRole = (extractions: ExtractionRow[]): DetectedRole => {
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
    const highestConfidenceRole = extractions
      .filter(
        (extraction) =>
          extraction.applicable_role === "DECK" || extraction.applicable_role === "ENGINE",
      )
      .sort((left, right) => getConfidenceScore(right.confidence) - getConfidenceScore(left.confidence))[0]
      ?.applicable_role;

    return highestConfidenceRole === "DECK" || highestConfidenceRole === "ENGINE"
      ? highestConfidenceRole
      : "UNKNOWN";
  }

  return deckCount > engineCount ? "DECK" : "ENGINE";
};

const parseFlags = (extraction: ExtractionRow): DocumentFlag[] =>
  parseJsonText<DocumentFlag[]>(extraction.flags_json, []);

const parseValidity = (extraction: ExtractionRow): JsonObject | null =>
  parseJsonText<JsonObject | null>(extraction.validity_json, null);

const deriveOverallHealth = (extractions: ExtractionRow[]): DocumentHealth => {
  const hasCriticalFlag = extractions.some((extraction) =>
    parseFlags(extraction).some((flag) => flag.severity === "CRITICAL"),
  );

  if (hasCriticalFlag || extractions.some((extraction) => extraction.is_expired === 1)) {
    return "CRITICAL";
  }

  const hasWarnFlag = extractions.some((extraction) =>
    parseFlags(extraction).some(
      (flag) => flag.severity === "HIGH" || flag.severity === "MEDIUM",
    ),
  );

  if (
    hasWarnFlag ||
    extractions.some(
      (extraction) =>
        extraction.days_until_expiry !== null && extraction.days_until_expiry < 90,
    )
  ) {
    return "WARN";
  }

  return "OK";
};

const toComplianceIssues = (extractions: ExtractionRow[]): ComplianceIssue[] =>
  extractions
    .flatMap((extraction) =>
      parseFlags(extraction).map((flag) => ({
        severity: flag.severity,
        documentType: extraction.document_type ?? "UNKNOWN",
        message: flag.message,
      })),
    )
    .sort((left, right) => severityRank[right.severity] - severityRank[left.severity]);

const parseValidationResult = (row: ValidationRow | undefined): ValidationResult | null => {
  if (row === undefined) {
    return null;
  }

  return parseJsonText<ValidationResult | null>(row.result_json, null);
};

export const generateReport = (sessionId: string): ComplianceReport | null => {
  const extractions = db
    .prepare<[string], ExtractionRow>("SELECT * FROM extractions WHERE session_id = ?")
    .all(sessionId);
  const validationRow = db
    .prepare<[string], ValidationRow>(
      "SELECT * FROM validations WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    )
    .get(sessionId);

  if (extractions.length === 0) {
    return null;
  }

  const completeExtractions = extractions.filter(
    (extraction) => extraction.status === "COMPLETE",
  );
  const validation = parseValidationResult(validationRow);
  const overallHealth = deriveOverallHealth(completeExtractions);
  const criticalFlagCount = completeExtractions.reduce(
    (count, extraction) =>
      count +
      parseFlags(extraction).filter((flag) => flag.severity === "CRITICAL").length,
    0,
  );
  const expiredDocumentCount = completeExtractions.filter(
    (extraction) => extraction.is_expired === 1,
  ).length;

  return {
    sessionId,
    generatedAt: new Date().toISOString(),
    holder: {
      fullName: pickPreferredValue(completeExtractions, (extraction) => extraction.holder_name),
      dateOfBirth: pickPreferredValue(completeExtractions, (extraction) => extraction.date_of_birth),
      nationality:
        validation?.holderProfile.nationality && typeof validation.holderProfile.nationality === "string"
          ? validation.holderProfile.nationality
          : null,
      sirbNumber: pickPreferredValue(completeExtractions, (extraction) => extraction.sirb_number),
      passportNumber: pickPreferredValue(
        completeExtractions,
        (extraction) => extraction.passport_number,
      ),
      detectedRole: deriveDetectedRole(completeExtractions),
    },
    summary: {
      documentCount: extractions.length,
      overallStatus: validation?.overallStatus ?? "PENDING_VALIDATION",
      overallScore: validation?.overallScore ?? null,
      overallHealth,
      criticalFlagCount,
      expiredDocumentCount,
      missingRequiredCount: validation?.missingDocuments.length ?? 0,
    },
    certificateMatrix: completeExtractions.map((extraction) => {
      const flags = parseFlags(extraction);
      const validity = parseValidity(extraction);
      const dateOfExpiry =
        validity !== null && typeof validity.dateOfExpiry === "string"
          ? validity.dateOfExpiry
          : null;

      return {
        documentType: extraction.document_type ?? "UNKNOWN",
        documentName: extraction.document_name ?? extraction.file_name,
        fileName: extraction.file_name,
        isExpired: extraction.is_expired === 1,
        dateOfExpiry,
        daysUntilExpiry: extraction.days_until_expiry,
        confidence: extraction.confidence,
        flagCount: flags.length,
        criticalFlags: flags
          .filter((flag) => flag.severity === "CRITICAL")
          .map((flag) => flag.message),
      };
    }),
    complianceIssues: toComplianceIssues(completeExtractions),
    missingDocuments: validation?.missingDocuments ?? [],
    recommendations: validation?.recommendations ?? [],
    validationSummary: validation?.summary ?? null,
  };
};
