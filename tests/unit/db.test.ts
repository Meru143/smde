import fs from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const cleanupTargets: string[] = [];
const openDbs: Array<{ close: () => void }> = [];

const setEnv = (databasePath: string): void => {
  process.env.PORT = "3000";
  process.env.LLM_PROVIDER = "anthropic";
  process.env.LLM_MODEL = "claude-haiku-4-5-20251001";
  process.env.LLM_API_KEY = "test-key";
  process.env.DATABASE_PATH = databasePath;
  process.env.MAX_FILE_SIZE_MB = "10";
  process.env.WORKER_POLL_INTERVAL_MS = "2000";
  process.env.LLM_TIMEOUT_MS = "30000";
  process.env.RATE_LIMIT_MAX = "10";
  process.env.RATE_LIMIT_WINDOW_MS = "60000";
  process.env.LOG_LEVEL = "silent";
  process.env.NODE_ENV = "test";
};

afterEach(() => {
  vi.resetModules();

  for (const db of openDbs.splice(0, openDbs.length)) {
    db.close();
  }

  for (const target of cleanupTargets.splice(0, cleanupTargets.length)) {
    fs.rmSync(target, { recursive: true, force: true });
  }
});

describe("database bootstrap", () => {
  it("creates the parent directory for the configured SQLite path", async () => {
    const directory = path.resolve(
      process.cwd(),
      `data/db-bootstrap-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    const databasePath = path.join(directory, "nested", "smde.db");

    cleanupTargets.push(directory);
    setEnv(databasePath);
    vi.resetModules();

    const { db } = await import("../../src/db/index.js");
    openDbs.push(db);

    expect(fs.existsSync(path.dirname(databasePath))).toBe(true);
    expect(fs.existsSync(databasePath)).toBe(true);
  });
});
