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
    `data/validator-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`,
  );

  dbPaths.push(databasePath);
  return databasePath;
};

const loadValidatorContext = async () => {
  vi.resetModules();

  const databasePath = createDatabasePath();
  setTestEnv(databasePath);

  const { runMigrations } = await import("../../src/db/migrations.js");
  const { db } = await import("../../src/db/index.js");
  openDbs.push(db);
  const validator = await import("../../src/services/validator.js");

  runMigrations();

  return { ...validator, db, databasePath };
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
    validityJson: string;
    medicalDataJson: string;
    flagsJson: string;
  }>,
): void => {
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
    "document.pdf",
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
    overrides?.validityJson ??
      '{"dateOfIssue":"06/01/2025","dateOfExpiry":"06/01/2027","isExpired":false,"daysUntilExpiry":660,"revalidationRequired":false}',
    '{"issuingAuthority":"Clinic"}',
    overrides?.medicalDataJson ??
      '{"fitnessResult":"FIT","drugTestResult":"NEGATIVE","restrictions":null,"specialNotes":null,"expiryDate":"06/01/2027"}',
    overrides?.flagsJson ?? "[]",
    "Matched title.",
    "Summary text.",
    "{}",
    100,
    "COMPLETE",
    null,
    0,
    660,
    "v1",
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

describe("validator service", () => {
  it("throws a domain error when a session has fewer than two documents", async () => {
    const { db, runValidation } = await loadValidatorContext();
    insertSession(db, "session-1");
    insertExtraction(db);

    const llm = {
      extractDocument: vi.fn(),
      validateDocuments: vi.fn(),
      isHealthy: vi.fn(),
    };

    await expect(runValidation("session-1", llm, 30000)).rejects.toMatchObject({
      code: "INSUFFICIENT_DOCUMENTS",
    });
    expect(llm.validateDocuments).not.toHaveBeenCalled();
    db.close();
  });

  it("persists and returns a parsed validation result", async () => {
    const { db, runValidation } = await loadValidatorContext();
    insertSession(db, "session-1");
    insertExtraction(db, { id: "ext-1", documentType: "PEME", documentName: "PEME" });
    insertExtraction(db, {
      id: "ext-2",
      documentType: "DRUG_TEST",
      documentName: "Drug Test",
      medicalDataJson:
        '{"fitnessResult":"N/A","drugTestResult":"NEGATIVE","restrictions":null,"specialNotes":null,"expiryDate":"06/01/2027"}',
    });

    const llm = {
      extractDocument: vi.fn(),
      validateDocuments: vi.fn(async () => ({
        rawText: JSON.stringify({
          holderProfile: {
            fullName: "Samuel P. Samoya",
            dateOfBirth: "12/03/1988",
            sirbNumber: "C0869326",
            passportNumber: "P12345",
            detectedRole: "ENGINE",
            nationality: "Filipino",
          },
          consistencyChecks: [
            {
              field: "fullName",
              status: "CONSISTENT",
              message: "Name is consistent across documents.",
            },
          ],
          missingDocuments: [],
          expiringDocuments: [],
          medicalFlags: [],
          overallStatus: "APPROVED",
          overallScore: 92,
          summary: "The dossier is complete and medically fit.",
          recommendations: ["Proceed with hire."],
        }),
        parsedJson: null,
        durationMs: 15,
      })),
      isHealthy: vi.fn(),
    };

    const result = await runValidation("session-1", llm, 30000);
    const saved = db
      .prepare("SELECT session_id, result_json FROM validations WHERE session_id = ?")
      .get("session-1") as { session_id: string; result_json: string } | undefined;

    expect(llm.validateDocuments).toHaveBeenCalledTimes(1);
    expect(result.overallStatus).toBe("APPROVED");
    expect(result.validatedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    expect(saved?.session_id).toBe("session-1");
    expect(saved?.result_json).toContain('"overallStatus":"APPROVED"');
    db.close();
  });
});
