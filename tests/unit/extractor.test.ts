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
    `data/extractor-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`,
  );

  dbPaths.push(databasePath);
  return databasePath;
};

const loadExtractorContext = async () => {
  vi.resetModules();

  const databasePath = createDatabasePath();
  setTestEnv(databasePath);

  const { runMigrations } = await import("../../src/db/migrations.js");
  const { db } = await import("../../src/db/index.js");
  openDbs.push(db);
  const extractor = await import("../../src/services/extractor.js");

  runMigrations();

  return { ...extractor, db, databasePath };
};

const buildExtractionPayload = (overrides?: Partial<Record<string, unknown>>): string =>
  JSON.stringify({
    detection: {
      documentType: "PEME",
      documentName: "Pre-Employment Medical Examination",
      category: "MEDICAL",
      applicableRole: "ENGINE",
      isRequired: true,
      confidence: "HIGH",
      detectionReason: "Matched medical certificate title.",
      ...overrides?.detection,
    },
    holder: {
      fullName: "Samuel P. Samoya",
      dateOfBirth: "12/03/1988",
      nationality: "Filipino",
      passportNumber: null,
      sirbNumber: "C0869326",
      rank: "Oiler",
      photo: "PRESENT",
      ...overrides?.holder,
    },
    fields: [{ key: "fitness", label: "Fitness", value: "FIT", importance: "HIGH", status: "OK" }],
    validity: {
      dateOfIssue: "06/01/2025",
      dateOfExpiry: "06/01/2027",
      isExpired: false,
      daysUntilExpiry: null,
      revalidationRequired: false,
      ...overrides?.validity,
    },
    compliance: {
      issuingAuthority: "Clinic",
      regulationReference: null,
      imoModelCourse: null,
      recognizedAuthority: true,
      limitations: null,
      ...overrides?.compliance,
    },
    medicalData: {
      fitnessResult: "FIT",
      drugTestResult: "NEGATIVE",
      restrictions: null,
      specialNotes: null,
      expiryDate: "06/01/2027",
      ...overrides?.medicalData,
    },
    flags: [],
    summary: "Medical document confirms the holder is fit for duty.",
    ...overrides,
  });

afterEach(async () => {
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

describe("extractor service", () => {
  it("creates a session when ensureSession receives a new explicit id", async () => {
    const { db, ensureSession } = await loadExtractorContext();

    const sessionId = ensureSession("session-explicit");
    const row = db
      .prepare("SELECT id FROM sessions WHERE id = ?")
      .get(sessionId) as { id: string } | undefined;

    expect(sessionId).toBe("session-explicit");
    expect(row?.id).toBe("session-explicit");
    db.close();
  });

  it("persists a successful extraction row", async () => {
    const { db, ensureSession, runExtraction } = await loadExtractorContext();
    const sessionId = ensureSession();

    const llm = {
      extractDocument: vi.fn(async () => ({
        rawText: buildExtractionPayload(),
        parsedJson: null,
        durationMs: 10,
      })),
      validateDocuments: vi.fn(),
      isHealthy: vi.fn(),
    };

    const row = await runExtraction({
      buffer: Buffer.from("document"),
      mimeType: "application/pdf",
      fileName: "PEME_Samoya.pdf",
      sessionId,
      fileHash: "hash-1",
      llm,
      timeoutMs: 30000,
    });

    expect(row.status).toBe("COMPLETE");
    expect(row.document_type).toBe("PEME");
    expect(row.holder_name).toBe("Samuel P. Samoya");
    expect(row.file_hash).toBe("hash-1");
    db.close();
  });

  it("persists a failed extraction when JSON cannot be repaired", async () => {
    const { db, ensureSession, runExtraction } = await loadExtractorContext();
    const sessionId = ensureSession();

    const llm = {
      extractDocument: vi
        .fn()
        .mockResolvedValueOnce({
          rawText: "not json",
          parsedJson: null,
          durationMs: 10,
        })
        .mockResolvedValueOnce({
          rawText: "still not json",
          parsedJson: null,
          durationMs: 10,
        }),
      validateDocuments: vi.fn(),
      isHealthy: vi.fn(),
    };

    const row = await runExtraction({
      buffer: Buffer.from("document"),
      mimeType: "image/png",
      fileName: "broken.png",
      sessionId,
      fileHash: "hash-2",
      llm,
      timeoutMs: 30000,
    });

    expect(row.status).toBe("FAILED");
    expect(row.error_code).toBe("LLM_JSON_PARSE_FAIL");
    expect(llm.extractDocument).toHaveBeenCalledTimes(2);
    db.close();
  });

  it("builds the API extraction response from a stored row", async () => {
    const { buildExtractionResponse } = await loadExtractorContext();

    const response = buildExtractionResponse({
      id: "ext-1",
      session_id: "session-1",
      file_name: "PEME_Samoya.pdf",
      file_hash: "hash-1",
      document_type: "PEME",
      document_name: "Pre-Employment Medical Examination",
      applicable_role: "ENGINE",
      category: "MEDICAL",
      confidence: "HIGH",
      holder_name: "Samuel P. Samoya",
      date_of_birth: "12/03/1988",
      sirb_number: "C0869326",
      passport_number: null,
      fields_json: '[{"key":"fitness","value":"FIT"}]',
      validity_json:
        '{"dateOfIssue":"06/01/2025","dateOfExpiry":"06/01/2027","isExpired":false,"daysUntilExpiry":660,"revalidationRequired":false}',
      compliance_json: '{"issuingAuthority":"Clinic"}',
      medical_data_json: '{"fitnessResult":"FIT","drugTestResult":"NEGATIVE"}',
      flags_json: '[{"severity":"LOW","message":"No issues"}]',
      detection_reason: "Matched certificate title.",
      summary: "Document confirms medical fitness.",
      raw_llm_response: "{}",
      processing_time_ms: 4230,
      status: "COMPLETE",
      error_code: null,
      is_expired: 0,
      days_until_expiry: 660,
      prompt_version: "v1",
      created_at: "2026-03-17T08:42:11Z",
    });

    expect(response).toMatchObject({
      id: "ext-1",
      sessionId: "session-1",
      fileName: "PEME_Samoya.pdf",
      promptVersion: "v1",
      processingTimeMs: 4230,
    });
    expect(response.validity).toEqual({
      dateOfIssue: "06/01/2025",
      dateOfExpiry: "06/01/2027",
      isExpired: false,
      daysUntilExpiry: 660,
      revalidationRequired: false,
    });
  });

  it("parses DD/MM/YYYY and ISO expiry dates while rejecting invalid calendar rollovers", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
      const { parseDateOfExpiry } = await loadExtractorContext();

      expect(parseDateOfExpiry("20/06/2026")).toBe(5);
      expect(parseDateOfExpiry("20-06-2026")).toBe(5);
      expect(parseDateOfExpiry("2026-06-20")).toBe(5);
      expect(parseDateOfExpiry("2026/06/20")).toBe(5);
      expect(parseDateOfExpiry("2026-06-10")).toBe(-5);
      expect(parseDateOfExpiry("No Expiry")).toBeNull();
      expect(parseDateOfExpiry("lifetime")).toBeNull();
      expect(parseDateOfExpiry(null)).toBeNull();
      expect(parseDateOfExpiry("31/02/2026")).toBeNull();
      expect(parseDateOfExpiry("32/13/2026")).toBeNull();
      expect(parseDateOfExpiry("//")).toBeNull();
      expect(parseDateOfExpiry("06/01/27")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
