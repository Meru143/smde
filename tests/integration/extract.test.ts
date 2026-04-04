import fs from "node:fs";
import path from "node:path";

import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";

import { app, cleanupIntegration, mockLlm } from "./setup.js";

const testDocumentPath = path.resolve(process.cwd(), "tests/fixtures/test-document.jpg");
const tempFiles: string[] = [];
let ipCounter = 1;

const nextIp = (): string => `198.51.100.${ipCounter++}`;

const createTempFile = (name: string, content: Buffer | string): string => {
  const filePath = path.resolve(
    process.cwd(),
    `data/${name}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );

  fs.writeFileSync(filePath, content);
  tempFiles.push(filePath);
  return filePath;
};

const createVariantDocument = (suffix: string): string => {
  const original = fs.readFileSync(testDocumentPath);
  return createTempFile(`variant-${suffix}.jpg`, Buffer.concat([original, Buffer.from(suffix)]));
};

const uploadRequest = (
  ip: string,
  filePath: string,
  options?: {
    sessionId?: string;
    mode?: "sync" | "async";
    contentType?: string;
    filename?: string;
  },
) => {
  const req = request(app)
    .post(`/api/extract${options?.mode ? `?mode=${options.mode}` : ""}`)
    .set("X-Forwarded-For", ip);

  if (options?.sessionId !== undefined) {
    req.field("sessionId", options.sessionId);
  }

  return req.attach("document", filePath, {
    contentType: options?.contentType ?? "image/jpeg",
    filename: options?.filename ?? path.basename(filePath),
  });
};

const waitForJobCompletion = async (jobId: string): Promise<request.Response> => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const response = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set("X-Forwarded-For", nextIp());

    if (response.body.status === "COMPLETE" || response.body.status === "FAILED") {
      return response;
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  throw new Error(`Job ${jobId} did not complete in time`);
};

afterAll(() => {
  cleanupIntegration();

  for (const filePath of tempFiles.splice(0, tempFiles.length)) {
    fs.rmSync(filePath, { force: true });
  }
});

describe("integration API flows", () => {
  it("POST /api/extract?mode=sync returns a completed extraction", async () => {
    const response = await uploadRequest(nextIp(), testDocumentPath, { mode: "sync" });

    expect(response.status).toBe(200);
    expect(response.body.id).toBeDefined();
    expect(response.body.sessionId).toBeDefined();
    expect(response.body.documentType).toBe("PEME");
  });

  it("POST /api/extract with no file returns UNSUPPORTED_FORMAT", async () => {
    const response = await request(app)
      .post("/api/extract")
      .set("X-Forwarded-For", nextIp())
      .field("sessionId", "missing-file-session");

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("UNSUPPORTED_FORMAT");
  });

  it("POST /api/extract with unsupported MIME type returns UNSUPPORTED_FORMAT", async () => {
    const txtPath = createTempFile("unsupported.txt", "plain text");
    const response = await uploadRequest(nextIp(), txtPath, {
      contentType: "text/plain",
      filename: "unsupported.txt",
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("UNSUPPORTED_FORMAT");
  });

  it("POST /api/extract returns 422 when extraction JSON cannot be repaired", async () => {
    const originalExtractDocument = mockLlm.extractDocument.bind(mockLlm);
    let callCount = 0;

    mockLlm.extractDocument = async () => ({
      rawText: callCount++ === 0 ? "not json" : "still not json",
      parsedJson: null,
      durationMs: 50,
    });

    const response = await uploadRequest(nextIp(), createVariantDocument("parse-fail"), {
      mode: "sync",
      filename: "parse-fail.jpg",
    });

    mockLlm.extractDocument = originalExtractDocument;

    expect(response.status).toBe(422);
    expect(response.body.error).toBe("LLM_JSON_PARSE_FAIL");
    expect(response.body.extractionId).toBeDefined();
  });

  it("duplicate upload in the same session returns the deduplicated header", async () => {
    const sessionId = `session-dedupe-${Date.now()}`;
    const first = await uploadRequest(nextIp(), testDocumentPath, {
      mode: "sync",
      sessionId,
    });
    const second = await uploadRequest(nextIp(), testDocumentPath, {
      mode: "sync",
      sessionId,
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.headers["x-deduplicated"]).toBe("true");
  });

  it("POST /api/extract?mode=async returns a queued job", async () => {
    const response = await uploadRequest(nextIp(), createVariantDocument("async"), {
      mode: "async",
      filename: "async.jpg",
    });

    expect(response.status).toBe(202);
    expect(response.body.jobId).toBeDefined();
    expect(response.body.pollUrl).toContain("/api/jobs/");
  });

  it("GET /api/jobs/:jobId eventually reaches COMPLETE for an async extraction", async () => {
    const queued = await uploadRequest(nextIp(), createVariantDocument("async-complete"), {
      mode: "async",
      filename: "async-complete.jpg",
    });
    const completed = await waitForJobCompletion(queued.body.jobId);

    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe("COMPLETE");
    expect(completed.body.result.documentType).toBe("PEME");
  });

  it("GET /api/jobs/nonexistent-id returns JOB_NOT_FOUND", async () => {
    const response = await request(app)
      .get("/api/jobs/nonexistent-id")
      .set("X-Forwarded-For", nextIp());

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("JOB_NOT_FOUND");
  });

  it("GET /api/sessions/:sessionId returns a summary after one upload", async () => {
    const uploaded = await uploadRequest(nextIp(), createVariantDocument("session-summary"), {
      mode: "sync",
    });
    const response = await request(app)
      .get(`/api/sessions/${uploaded.body.sessionId}`)
      .set("X-Forwarded-For", nextIp());

    expect(response.status).toBe(200);
    expect(response.body.documentCount).toBe(1);
  });

  it("GET /api/sessions/nonexistent returns SESSION_NOT_FOUND", async () => {
    const response = await request(app)
      .get("/api/sessions/nonexistent")
      .set("X-Forwarded-For", nextIp());

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("SESSION_NOT_FOUND");
  });

  it("POST /api/sessions/:sessionId/validate with one doc returns INSUFFICIENT_DOCUMENTS", async () => {
    const uploaded = await uploadRequest(nextIp(), createVariantDocument("validate-one"), {
      mode: "sync",
    });
    const response = await request(app)
      .post(`/api/sessions/${uploaded.body.sessionId}/validate`)
      .set("X-Forwarded-For", nextIp());

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("INSUFFICIENT_DOCUMENTS");
  });

  it("POST /api/sessions/:sessionId/validate with two docs returns validation output", async () => {
    const sessionId = `session-validate-${Date.now()}`;
    await uploadRequest(nextIp(), createVariantDocument("validate-a"), {
      mode: "sync",
      sessionId,
    });
    await uploadRequest(nextIp(), createVariantDocument("validate-b"), {
      mode: "sync",
      sessionId,
    });
    const response = await request(app)
      .post(`/api/sessions/${sessionId}/validate`)
      .set("X-Forwarded-For", nextIp());

    expect(response.status).toBe(200);
    expect(response.body.overallStatus).toBeDefined();
  });

  it("GET /api/sessions/:sessionId/report returns a certificate matrix after validation", async () => {
    const sessionId = `session-report-${Date.now()}`;
    await uploadRequest(nextIp(), createVariantDocument("report-a"), {
      mode: "sync",
      sessionId,
    });
    await uploadRequest(nextIp(), createVariantDocument("report-b"), {
      mode: "sync",
      sessionId,
    });
    await request(app)
      .post(`/api/sessions/${sessionId}/validate`)
      .set("X-Forwarded-For", nextIp());

    const response = await request(app)
      .get(`/api/sessions/${sessionId}/report`)
      .set("X-Forwarded-For", nextIp());

    expect(response.status).toBe(200);
    expect(Array.isArray(response.body.certificateMatrix)).toBe(true);
  });

  it("GET /api/health reports all dependencies as OK", async () => {
    const response = await request(app)
      .get("/api/health")
      .set("X-Forwarded-For", nextIp());

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("OK");
    expect(response.body.dependencies).toMatchObject({
      database: "OK",
      llmProvider: "OK",
      queue: "OK",
    });
  });

  it("rate limits the 11th extract request within the window", async () => {
    const ip = "203.0.113.77";
    const requests = Array.from({ length: 11 }, (_, index) =>
      uploadRequest(ip, createVariantDocument(`rate-${index}`), {
        mode: "sync",
        filename: `rate-${index}.jpg`,
      }),
    );
    const responses = await Promise.all(requests);
    const limited = responses.filter((response) => response.status === 429);

    expect(limited).toHaveLength(1);
    expect(limited[0]?.headers["retry-after"]).toBeDefined();
    expect(limited[0]?.body.error).toBe("RATE_LIMITED");
  });
});
