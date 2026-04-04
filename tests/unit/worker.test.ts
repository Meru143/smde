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
const tempFiles: string[] = [];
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
    `data/worker-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`,
  );

  dbPaths.push(databasePath);
  return databasePath;
};

const createTempDocument = (name: string, contents: string): string => {
  const filePath = path.resolve(
    process.cwd(),
    `data/${name}-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`,
  );

  fs.writeFileSync(filePath, contents);
  tempFiles.push(filePath);
  return filePath;
};

const loadWorkerContext = async () => {
  vi.resetModules();

  const databasePath = createDatabasePath();
  setTestEnv(databasePath);

  const { runMigrations } = await import("../../src/db/migrations.js");
  const { db } = await import("../../src/db/index.js");
  openDbs.push(db);
  const worker = await import("../../src/queue/worker.js");

  runMigrations();

  return { ...worker, db };
};

const insertSession = (db: { prepare: (sql: string) => { run: (...params: unknown[]) => void } }, sessionId: string): void => {
  db.prepare("INSERT INTO sessions (id) VALUES (?)").run(sessionId);
};

const insertJob = (
  db: { prepare: (sql: string) => { run: (...params: unknown[]) => void } },
  overrides: {
    id: string;
    sessionId: string;
    filePath: string;
    fileName: string;
    mimeType: string;
  },
): void => {
  db.prepare(
    `INSERT INTO jobs (
      id, session_id, extraction_id, status, error_code, error_message, retryable,
      queued_at, started_at, completed_at, file_path, file_name, mime_type
    ) VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), ?, ?, ?, ?, ?)`,
  ).run(
    overrides.id,
    overrides.sessionId,
    null,
    "QUEUED",
    null,
    null,
    0,
    null,
    null,
    overrides.filePath,
    overrides.fileName,
    overrides.mimeType,
  );
};

const buildExtractionPayload = (): string =>
  JSON.stringify({
    detection: {
      documentType: "PEME",
      documentName: "Pre-Employment Medical Examination",
      category: "MEDICAL",
      applicableRole: "ENGINE",
      isRequired: true,
      confidence: "HIGH",
      detectionReason: "Matched medical certificate title.",
    },
    holder: {
      fullName: "Samuel P. Samoya",
      dateOfBirth: "12/03/1988",
      nationality: "Filipino",
      passportNumber: "P12345",
      sirbNumber: "C0869326",
      rank: "Oiler",
      photo: "PRESENT",
    },
    fields: [],
    validity: {
      dateOfIssue: "06/01/2025",
      dateOfExpiry: "06/01/2027",
      isExpired: false,
      daysUntilExpiry: null,
      revalidationRequired: false,
    },
    compliance: {
      issuingAuthority: "Clinic",
      regulationReference: null,
      imoModelCourse: null,
      recognizedAuthority: true,
      limitations: null,
    },
    medicalData: {
      fitnessResult: "FIT",
      drugTestResult: "NEGATIVE",
      restrictions: null,
      specialNotes: null,
      expiryDate: "06/01/2027",
    },
    flags: [],
    summary: "Medical document confirms the holder is fit for duty.",
  });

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

  for (const filePath of tempFiles.splice(0, tempFiles.length)) {
    fs.rmSync(filePath, { force: true });
  }
});

describe("queue worker", () => {
  it("marks a queued job complete and deletes the temp file", async () => {
    const { db, processNextJob } = await loadWorkerContext();
    insertSession(db, "session-1");
    const filePath = createTempDocument("worker-success", "document");
    insertJob(db, {
      id: "job-1",
      sessionId: "session-1",
      filePath,
      fileName: "PEME_Samoya.pdf",
      mimeType: "application/pdf",
    });

    const llm = {
      extractDocument: vi.fn(async () => ({
        rawText: buildExtractionPayload(),
        parsedJson: null,
        durationMs: 10,
      })),
      validateDocuments: vi.fn(),
      isHealthy: vi.fn(),
    };

    await processNextJob(llm);

    const job = db
      .prepare("SELECT status, extraction_id, completed_at FROM jobs WHERE id = ?")
      .get("job-1") as
      | { status: string; extraction_id: string | null; completed_at: string | null }
      | undefined;

    expect(job?.status).toBe("COMPLETE");
    expect(job?.extraction_id).not.toBeNull();
    expect(job?.completed_at).not.toBeNull();
    expect(fs.existsSync(filePath)).toBe(false);
    db.close();
  });

  it("marks a job failed and retryable when extraction parsing fails", async () => {
    const { db, processNextJob } = await loadWorkerContext();
    insertSession(db, "session-2");
    const filePath = createTempDocument("worker-failure", "document");
    insertJob(db, {
      id: "job-2",
      sessionId: "session-2",
      filePath,
      fileName: "broken.png",
      mimeType: "image/png",
    });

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

    await processNextJob(llm);

    const job = db
      .prepare(
        "SELECT status, error_code, retryable, completed_at FROM jobs WHERE id = ?",
      )
      .get("job-2") as
      | {
          status: string;
          error_code: string | null;
          retryable: number;
          completed_at: string | null;
        }
      | undefined;

    expect(job?.status).toBe("FAILED");
    expect(job?.error_code).toBe("LLM_JSON_PARSE_FAIL");
    expect(job?.retryable).toBe(1);
    expect(job?.completed_at).not.toBeNull();
    expect(fs.existsSync(filePath)).toBe(false);
    db.close();
  });
});
