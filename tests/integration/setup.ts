import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const testDbPath = path.join(os.tmpdir(), `smde-test-${Date.now()}.db`);

process.env.PORT = "3001";
process.env.LLM_PROVIDER = "anthropic";
process.env.LLM_MODEL = "claude-haiku-4-5-20251001";
process.env.LLM_API_KEY = "test-key";
process.env.DATABASE_PATH = testDbPath;
process.env.MAX_FILE_SIZE_MB = "10";
process.env.WORKER_POLL_INTERVAL_MS = "25";
process.env.LLM_TIMEOUT_MS = "30000";
process.env.RATE_LIMIT_MAX = "10";
process.env.RATE_LIMIT_WINDOW_MS = "60000";
process.env.LOG_LEVEL = "silent";
process.env.NODE_ENV = "test";
process.env.WEBHOOK_SECRET = "test-webhook-secret";

const pemeFixture = fs.readFileSync(
  path.resolve(process.cwd(), "tests/fixtures/llm-responses/peme-response.json"),
  "utf8",
);
const validationFixture = fs.readFileSync(
  path.resolve(process.cwd(), "tests/fixtures/llm-responses/validation-response.json"),
  "utf8",
);

const { createMockLLM } = await import("../mocks/mockLLMProvider.js");
const { createApp } = await import("../../src/app.js");
const { db: testDb } = await import("../../src/db/index.js");
const { runMigrations } = await import("../../src/db/migrations.js");
const { setQueueHealthy } = await import("../../src/queue/state.js");
const { startWorker, stopWorker } = await import("../../src/queue/worker.js");

runMigrations();

export const mockLlm = createMockLLM(pemeFixture);
mockLlm.validateDocuments = async () => ({
  rawText: validationFixture,
  parsedJson: JSON.parse(validationFixture) as Record<string, unknown>,
  durationMs: 50,
});

setQueueHealthy(true);
const workerTimer = startWorker(mockLlm, 25);

export const app = createApp(mockLlm);
export const testDbPathForSuite = testDbPath;
export { testDb };

export const cleanupIntegration = (): void => {
  stopWorker(workerTimer);
  setQueueHealthy(false);
  testDb.close();
  fs.rmSync(testDbPath, { force: true });
  fs.rmSync(`${testDbPath}-wal`, { force: true });
  fs.rmSync(`${testDbPath}-shm`, { force: true });
};
