import fs from "node:fs";
import path from "node:path";

import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

const baseEnv = {
  PORT: "3000",
  LLM_PROVIDER: "anthropic",
  LLM_MODEL: "claude-haiku-4-5-20251001",
  LLM_API_KEY: "test-key",
  WORKER_POLL_INTERVAL_MS: "2000",
  LLM_TIMEOUT_MS: "30000",
  LOG_LEVEL: "silent",
  NODE_ENV: "test",
} as const;

const tempFiles: string[] = [];

const setTestEnv = (overrides?: Partial<Record<string, string>>): void => {
  process.env.PORT = baseEnv.PORT;
  process.env.LLM_PROVIDER = baseEnv.LLM_PROVIDER;
  process.env.LLM_MODEL = baseEnv.LLM_MODEL;
  process.env.LLM_API_KEY = baseEnv.LLM_API_KEY;
  process.env.DATABASE_PATH = path.resolve(process.cwd(), "data/middleware-test.db");
  process.env.MAX_FILE_SIZE_MB = overrides?.MAX_FILE_SIZE_MB ?? "1";
  process.env.WORKER_POLL_INTERVAL_MS = baseEnv.WORKER_POLL_INTERVAL_MS;
  process.env.LLM_TIMEOUT_MS = baseEnv.LLM_TIMEOUT_MS;
  process.env.RATE_LIMIT_MAX = overrides?.RATE_LIMIT_MAX ?? "2";
  process.env.RATE_LIMIT_WINDOW_MS = overrides?.RATE_LIMIT_WINDOW_MS ?? "60000";
  process.env.LOG_LEVEL = baseEnv.LOG_LEVEL;
  process.env.NODE_ENV = baseEnv.NODE_ENV;
};

const createTempFile = (name: string, contents: Buffer | string): string => {
  const filePath = path.resolve(
    process.cwd(),
    `data/${name}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );

  fs.writeFileSync(filePath, contents);
  tempFiles.push(filePath);
  return filePath;
};

const loadMiddlewareContext = async (overrides?: Partial<Record<string, string>>) => {
  vi.resetModules();
  setTestEnv(overrides);
  fs.mkdirSync(path.resolve(process.cwd(), "uploads"), { recursive: true });

  const { uploadMiddleware } = await import("../../src/middleware/upload.js");
  const { extractRateLimiter } = await import("../../src/middleware/rateLimiter.js");
  const { errorHandler } = await import("../../src/middleware/errorHandler.js");

  return { uploadMiddleware, extractRateLimiter, errorHandler };
};

afterEach(() => {
  vi.resetModules();

  for (const filePath of tempFiles.splice(0, tempFiles.length)) {
    fs.rmSync(filePath, { force: true });
  }
});

describe("middleware", () => {
  it("maps unsupported upload formats to the canonical API error", async () => {
    const { uploadMiddleware, errorHandler } = await loadMiddlewareContext();
    const app = express();
    const txtPath = createTempFile("unsupported.txt", "plain text");

    app.post("/upload", uploadMiddleware, (_req, res) => {
      res.status(200).json({ ok: true });
    });
    app.use(errorHandler);

    const response = await request(app)
      .post("/upload")
      .field("sessionId", "session-1")
      .attach("document", txtPath, {
        contentType: "text/plain",
        filename: "unsupported.txt",
      });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      error: "UNSUPPORTED_FORMAT",
    });
  });

  it("maps multer size errors to FILE_TOO_LARGE", async () => {
    const { uploadMiddleware, errorHandler } = await loadMiddlewareContext({
      MAX_FILE_SIZE_MB: "1",
    });
    const app = express();
    const largeFile = createTempFile("large.pdf", Buffer.alloc(1_048_577, 0));

    app.post("/upload", uploadMiddleware, (_req, res) => {
      res.status(200).json({ ok: true });
    });
    app.use(errorHandler);

    const response = await request(app)
      .post("/upload")
      .attach("document", largeFile, {
        contentType: "application/pdf",
        filename: "large.pdf",
      });

    expect(response.status).toBe(413);
    expect(response.body).toMatchObject({
      error: "FILE_TOO_LARGE",
    });
  });

  it("returns the custom RATE_LIMITED body from the extract rate limiter", async () => {
    const { extractRateLimiter, errorHandler } = await loadMiddlewareContext({
      RATE_LIMIT_MAX: "2",
      RATE_LIMIT_WINDOW_MS: "60000",
    });
    const app = express();

    app.post("/limited", extractRateLimiter, (_req, res) => {
      res.status(200).json({ ok: true });
    });
    app.use(errorHandler);

    await request(app).post("/limited").send({});
    await request(app).post("/limited").send({});
    const response = await request(app).post("/limited").send({});

    expect(response.status).toBe(429);
    expect(response.headers["retry-after"]).toBeDefined();
    expect(response.body).toMatchObject({
      error: "RATE_LIMITED",
    });
  });
});
