import fs from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const baseEnv = {
  PORT: "3000",
  LLM_PROVIDER: "anthropic",
  LLM_MODEL: "claude-haiku-4-5-20251001",
  LLM_API_KEY: "test-key",
  MAX_FILE_SIZE_MB: "10",
  WORKER_POLL_INTERVAL_MS: "2000",
  LLM_TIMEOUT_MS: "30000",
  RATE_LIMIT_MAX: "10",
  RATE_LIMIT_WINDOW_MS: "60000",
  LOG_LEVEL: "silent",
  NODE_ENV: "test",
} as const;

const dbPaths: string[] = [];
const openDbs: Array<{ close: () => void }> = [];

const setTestEnv = (databasePath: string): void => {
  process.env.PORT = baseEnv.PORT;
  process.env.LLM_PROVIDER = baseEnv.LLM_PROVIDER;
  process.env.LLM_MODEL = baseEnv.LLM_MODEL;
  process.env.LLM_API_KEY = baseEnv.LLM_API_KEY;
  process.env.DATABASE_PATH = databasePath;
  process.env.MAX_FILE_SIZE_MB = baseEnv.MAX_FILE_SIZE_MB;
  process.env.WORKER_POLL_INTERVAL_MS = baseEnv.WORKER_POLL_INTERVAL_MS;
  process.env.LLM_TIMEOUT_MS = baseEnv.LLM_TIMEOUT_MS;
  process.env.RATE_LIMIT_MAX = baseEnv.RATE_LIMIT_MAX;
  process.env.RATE_LIMIT_WINDOW_MS = baseEnv.RATE_LIMIT_WINDOW_MS;
  process.env.LOG_LEVEL = baseEnv.LOG_LEVEL;
  process.env.NODE_ENV = baseEnv.NODE_ENV;
};

const createDatabasePath = (): string => {
  const databasePath = path.resolve(
    process.cwd(),
    `data/report-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`,
  );

  dbPaths.push(databasePath);
  return databasePath;
};

const loadReportContext = async () => {
  vi.resetModules();

  const databasePath = createDatabasePath();
  setTestEnv(databasePath);

  const { runMigrations } = await import("../../src/db/migrations.js");
  const { db } = await import("../../src/db/index.js");
  openDbs.push(db);
  const report = await import("../../src/services/report.js");

  runMigrations();

  return { ...report, db };
};

const insertSession = (db: { prepare: (sql: string) => { run: (...params: unknown[]) => void } }, sessionId: string): void => {
  db.prepare("INSERT INTO sessions (id) VALUES (?)").run(sessionId);
};

const insertExtraction = (
  db: { prepare: (sql: string) => { run: (...params: unknown[]) => void } },
  overrides?: Partial<{
    id: string;
    sessionId: string;
    documentType: string;
    documentName: string;
    applicableRole: string;
    confidence: string;
    holderName: string;
    dateOfBirth: string;
    sirbNumber: string;
    passportNumber: string;
    flagsJson: string;
    daysUntilExpiry: number;
    isExpired: number;
  }>,
): void => {
  const daysUntilExpiry = overrides?.daysUntilExpiry ?? 660;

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
    overrides?.id ?? "ext-default",
    overrides?.sessionId ?? "session-1",
    `${overrides?.documentType ?? "PEME"}.pdf`,
    `hash-${overrides?.id ?? "ext-default"}`,
    overrides?.documentType ?? "PEME",
    overrides?.documentName ?? "Pre-Employment Medical Examination",
    overrides?.applicableRole ?? "ENGINE",
    "MEDICAL",
    overrides?.confidence ?? "HIGH",
    overrides?.holderName ?? "Samuel P. Samoya",
    overrides?.dateOfBirth ?? "12/03/1988",
    overrides?.sirbNumber ?? "C0869326",
    overrides?.passportNumber ?? "P12345",
    "[]",
    JSON.stringify({
      dateOfIssue: "06/01/2025",
      dateOfExpiry: "06/01/2027",
      isExpired: (overrides?.isExpired ?? 0) === 1,
      daysUntilExpiry,
      revalidationRequired: false,
    }),
    '{"issuingAuthority":"Clinic"}',
    '{"fitnessResult":"FIT","drugTestResult":"NEGATIVE"}',
    overrides?.flagsJson ?? "[]",
    "Matched title.",
    "Summary text.",
    "{}",
    100,
    "COMPLETE",
    null,
    overrides?.isExpired ?? 0,
    daysUntilExpiry,
    "v1",
  );
};

const insertValidation = (
  db: { prepare: (sql: string) => { run: (...params: unknown[]) => void } },
  sessionId: string,
  result: Record<string, unknown>,
  id = "val-1",
): void => {
  db.prepare("INSERT INTO validations (id, session_id, result_json) VALUES (?, ?, ?)").run(
    id,
    sessionId,
    JSON.stringify(result),
  );
};

afterEach(() => {
  vi.resetModules();

  for (const db of openDbs.splice(0, openDbs.length)) {
    db.close();
  }

  for (const databasePath of dbPaths.splice(0, dbPaths.length)) {
    fs.rmSync(databasePath, { force: true });
    fs.rmSync(`${databasePath}-wal`, { force: true });
    fs.rmSync(`${databasePath}-shm`, { force: true });
  }
});

describe("report service", () => {
  it("returns null when the session has no extractions", async () => {
    const { db, generateReport } = await loadReportContext();
    insertSession(db, "session-empty");

    expect(generateReport("session-empty")).toBe(null);
    db.close();
  });

  it("derives pending validation status and warning health from extraction rows", async () => {
    const { db, generateReport } = await loadReportContext();
    insertSession(db, "session-1");
    insertExtraction(db, {
      id: "ext-1",
      sessionId: "session-1",
      documentType: "PEME",
      applicableRole: "ENGINE",
      holderName: "Samuel P. Samoya",
      flagsJson: '[{"severity":"HIGH","message":"Medical review soon"}]',
      daysUntilExpiry: 45,
    });
    insertExtraction(db, {
      id: "ext-2",
      sessionId: "session-1",
      documentType: "DRUG_TEST",
      documentName: "Drug Test",
      applicableRole: "ENGINE",
      holderName: "Samuel P. Samoya",
    });

    const report = generateReport("session-1");

    expect(report?.holder.fullName).toBe("Samuel P. Samoya");
    expect(report?.holder.detectedRole).toBe("ENGINE");
    expect(report?.summary.overallStatus).toBe("PENDING_VALIDATION");
    expect(report?.summary.overallHealth).toBe("WARN");
    expect(report?.certificateMatrix).toHaveLength(2);
    expect(report?.complianceIssues[0]).toMatchObject({
      severity: "HIGH",
      documentType: "PEME",
    });
    db.close();
  });

  it("uses the latest validation and highest-confidence extraction to break holder ties", async () => {
    const { db, generateReport } = await loadReportContext();
    insertSession(db, "session-2");
    insertExtraction(db, {
      id: "ext-3",
      sessionId: "session-2",
      documentType: "COC",
      documentName: "Certificate of Competency",
      applicableRole: "DECK",
      holderName: "Correct Name",
      confidence: "HIGH",
    });
    insertExtraction(db, {
      id: "ext-4",
      sessionId: "session-2",
      documentType: "PASSPORT",
      documentName: "Passport",
      applicableRole: "N/A",
      holderName: "Different Name",
      confidence: "MEDIUM",
      flagsJson: '[{"severity":"CRITICAL","message":"Identity mismatch"}]',
      isExpired: 1,
      daysUntilExpiry: -2,
    });
    insertValidation(
      db,
      "session-2",
      {
        holderProfile: {
          fullName: "Correct Name",
          dateOfBirth: "12/03/1988",
          sirbNumber: "C0869326",
          passportNumber: "P12345",
          detectedRole: "DECK",
          nationality: "Filipino",
        },
        consistencyChecks: [],
        missingDocuments: ["SIRB"],
        expiringDocuments: [],
        medicalFlags: [],
        overallStatus: "CONDITIONAL",
        overallScore: 74,
        summary: "Minor issues remain before approval.",
        recommendations: ["Upload SIRB."],
      },
      "val-older",
    );
    insertValidation(
      db,
      "session-2",
      {
        holderProfile: {
          fullName: "Correct Name",
          dateOfBirth: "12/03/1988",
          sirbNumber: "C0869326",
          passportNumber: "P12345",
          detectedRole: "DECK",
          nationality: "Filipino",
        },
        consistencyChecks: [],
        missingDocuments: ["SIRB", "PEME"],
        expiringDocuments: [],
        medicalFlags: [],
        overallStatus: "REJECTED",
        overallScore: 40,
        summary: "Critical issues remain.",
        recommendations: ["Resolve the identity mismatch."],
      },
      "val-latest",
    );

    const report = generateReport("session-2");

    expect(report?.holder.fullName).toBe("Correct Name");
    expect(report?.summary.overallStatus).toBe("REJECTED");
    expect(report?.summary.overallScore).toBe(40);
    expect(report?.summary.missingRequiredCount).toBe(2);
    expect(report?.summary.overallHealth).toBe("CRITICAL");
    expect(report?.recommendations).toEqual(["Resolve the identity mismatch."]);
    expect(report?.validationSummary).toBe("Critical issues remain.");
    db.close();
  });
});
