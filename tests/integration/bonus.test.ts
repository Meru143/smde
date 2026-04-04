import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { v4 as uuidv4 } from "uuid";

import { app, cleanupIntegration, mockLlm, testDb } from "./setup.js";

const testDocumentPath = path.resolve(process.cwd(), "tests/fixtures/test-document.jpg");
const tempFiles: string[] = [];
const originalFetch = globalThis.fetch;
const defaultExtractDocument = mockLlm.extractDocument.bind(mockLlm);
let ipCounter = 100;

const nextIp = (): string => `198.51.101.${ipCounter++}`;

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
  return createTempFile(`bonus-${suffix}.jpg`, Buffer.concat([original, Buffer.from(suffix)]));
};

const uploadAsyncRequest = (
  filePath: string,
  options?: {
    sessionId?: string;
    webhookUrl?: string;
    filename?: string;
  },
) => {
  const req = request(app)
    .post("/api/extract?mode=async")
    .set("X-Forwarded-For", nextIp());

  if (options?.sessionId !== undefined) {
    req.field("sessionId", options.sessionId);
  }

  if (options?.webhookUrl !== undefined) {
    req.field("webhookUrl", options.webhookUrl);
  }

  return req.attach("document", filePath, {
    contentType: "image/jpeg",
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

const insertExtraction = (params: {
  sessionId: string;
  fileName: string;
  documentType: string;
  daysUntilExpiry: number;
  dateOfExpiry: string;
  holderName: string;
}): void => {
  testDb
    .prepare(
      `INSERT INTO extractions (
        id, session_id, file_name, file_hash, document_type, document_name,
        applicable_role, category, confidence, holder_name, date_of_birth,
        sirb_number, passport_number, fields_json, validity_json, compliance_json,
        medical_data_json, flags_json, detection_reason, summary, raw_llm_response,
        processing_time_ms, status, error_code, is_expired, days_until_expiry,
        prompt_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      uuidv4(),
      params.sessionId,
      params.fileName,
      `${params.sessionId}-${params.fileName}`,
      params.documentType,
      `${params.documentType} Document`,
      "ENGINE",
      "CERTIFICATION",
      "HIGH",
      params.holderName,
      null,
      null,
      null,
      "[]",
      JSON.stringify({
        dateOfExpiry: params.dateOfExpiry,
        daysUntilExpiry: params.daysUntilExpiry,
        isExpired: false,
      }),
      "{}",
      "{}",
      "[]",
      "Fixture row",
      "Fixture summary",
      "{}",
      25,
      "COMPLETE",
      null,
      0,
      params.daysUntilExpiry,
      "v1",
    );
};

afterEach(() => {
  mockLlm.extractDocument = defaultExtractDocument;
  globalThis.fetch = originalFetch;
});

afterAll(() => {
  cleanupIntegration();

  for (const filePath of tempFiles.splice(0, tempFiles.length)) {
    fs.rmSync(filePath, { force: true });
  }
});

describe("bonus API flows", () => {
  it("GET /api/sessions/:sessionId/expiring returns documents within the requested window", async () => {
    const sessionId = `session-expiring-${Date.now()}`;
    testDb.prepare("INSERT INTO sessions (id) VALUES (?)").run(sessionId);

    insertExtraction({
      sessionId,
      fileName: "coc.jpg",
      documentType: "COC",
      daysUntilExpiry: 12,
      dateOfExpiry: "17/04/2026",
      holderName: "Samuel P. Samoya",
    });
    insertExtraction({
      sessionId,
      fileName: "peme.jpg",
      documentType: "PEME",
      daysUntilExpiry: 4,
      dateOfExpiry: "09/04/2026",
      holderName: "Samuel P. Samoya",
    });
    insertExtraction({
      sessionId,
      fileName: "sirb.jpg",
      documentType: "SIRB",
      daysUntilExpiry: 180,
      dateOfExpiry: "02/10/2026",
      holderName: "Samuel P. Samoya",
    });

    const response = await request(app)
      .get(`/api/sessions/${sessionId}/expiring?withinDays=30`)
      .set("X-Forwarded-For", nextIp());

    expect(response.status).toBe(200);
    expect(response.body.count).toBe(2);
    expect(response.body.documents.map((document: { documentType: string }) => document.documentType)).toEqual([
      "PEME",
      "COC",
    ]);
  });

  it("POST /api/jobs/:jobId/retry re-queues a failed job and lets it complete on the next attempt", async () => {
    let callCount = 0;
    mockLlm.extractDocument = async () => ({
      rawText: callCount++ === 0 ? "not json" : "still not json",
      parsedJson: null,
      durationMs: 50,
    });

    const queued = await uploadAsyncRequest(createVariantDocument("retry"), {
      filename: "retry.jpg",
    });

    const failed = await waitForJobCompletion(queued.body.jobId);

    expect(failed.body.status).toBe("FAILED");
    expect(failed.body.retryable).toBe(true);

    mockLlm.extractDocument = defaultExtractDocument;

    const retried = await request(app)
      .post(`/api/jobs/${queued.body.jobId}/retry`)
      .set("X-Forwarded-For", nextIp());

    expect(retried.status).toBe(200);
    expect(retried.body.status).toBe("QUEUED");

    const completed = await waitForJobCompletion(queued.body.jobId);

    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe("COMPLETE");
    expect(completed.body.result.documentType).toBe("PEME");
  });

  it("POST /api/jobs/:jobId/retry rejects jobs that are not in FAILED state", async () => {
    const queued = await uploadAsyncRequest(createVariantDocument("retry-complete"), {
      filename: "retry-complete.jpg",
    });
    const completed = await waitForJobCompletion(queued.body.jobId);

    expect(completed.body.status).toBe("COMPLETE");

    const response = await request(app)
      .post(`/api/jobs/${queued.body.jobId}/retry`)
      .set("X-Forwarded-For", nextIp());

    expect(response.status).toBe(400);
    expect(response.body.message).toContain("Job is not in FAILED state");
  });

  it("POST /api/extract?mode=async sends a signed completion webhook when webhookUrl is supplied", async () => {
    const webhookCalls: Array<{ url: string; body: string; signature: string | null }> = [];

    globalThis.fetch = async (input, init) => {
      webhookCalls.push({
        url: typeof input === "string" ? input : input.toString(),
        body: typeof init?.body === "string" ? init.body : "",
        signature:
          init?.headers instanceof Headers
            ? init.headers.get("X-SMDE-Signature")
            : new Headers(init?.headers).get("X-SMDE-Signature"),
      });

      return new Response(null, { status: 204 });
    };

    const webhookUrl = "https://example.com/smde-webhook";
    const queued = await uploadAsyncRequest(createVariantDocument("webhook"), {
      webhookUrl,
      filename: "webhook.jpg",
    });

    const completed = await waitForJobCompletion(queued.body.jobId);

    expect(completed.body.status).toBe("COMPLETE");
    expect(webhookCalls).toHaveLength(1);
    expect(webhookCalls[0]?.url).toBe(webhookUrl);

    const payload = webhookCalls[0]?.body ?? "";
    const expectedSignature = `sha256=${createHmac("sha256", "test-webhook-secret")
      .update(payload)
      .digest("hex")}`;

    expect(webhookCalls[0]?.signature).toBe(expectedSignature);
    expect(JSON.parse(payload).jobId).toBe(queued.body.jobId);
  });
});
