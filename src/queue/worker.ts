import { createHmac } from "node:crypto";
import fs from "node:fs";

import { config } from "../config.js";
import { db } from "../db/index.js";
import { logger } from "../logger.js";
import {
  buildExtractionResponse,
  computeFileHash,
  persistFailedExtraction,
  runExtraction,
} from "../services/extractor.js";
import type { LLMProvider } from "../services/llm/types.js";
import type { AcceptedMimeType, ExtractionRow, JobRow } from "../types/index.js";

const isRetryableError = (errorCode: string | null): boolean =>
  errorCode === "LLM_TIMEOUT" || errorCode === "LLM_JSON_PARSE_FAIL";

const claimNextJob = (): JobRow | undefined =>
  db
    .prepare<[], JobRow>(
      `UPDATE jobs
       SET status = 'PROCESSING', started_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = (
         SELECT id FROM jobs WHERE status = 'QUEUED' ORDER BY queued_at ASC LIMIT 1
       )
       RETURNING *`,
    )
    .get();

const updateJobComplete = (jobId: string, extraction: ExtractionRow): void => {
  db.prepare<[string, string]>(
    `UPDATE jobs
     SET status = 'COMPLETE',
         extraction_id = ?,
         error_code = NULL,
         error_message = NULL,
         retryable = 0,
         file_path = NULL,
         file_data_base64 = NULL,
         completed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = ?`,
  ).run(extraction.id, jobId);
};

const updateJobFailed = (
  jobId: string,
  extractionId: string,
  errorCode: string,
  errorMessage: string,
  retryable: boolean,
): void => {
  db.prepare<[string, string, string, number, string]>(
    `UPDATE jobs
     SET status = 'FAILED',
         extraction_id = ?,
         error_code = ?,
         error_message = ?,
         retryable = ?,
         completed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = ?`,
  ).run(extractionId, errorCode, errorMessage, retryable ? 1 : 0, jobId);
};

const readJobBuffer = (job: JobRow): Buffer => {
  if (job.file_data_base64 !== null) {
    return Buffer.from(job.file_data_base64, "base64");
  }

  if (job.file_path !== null && fs.existsSync(job.file_path)) {
    return fs.readFileSync(job.file_path);
  }

  throw new Error("JOB_FILE_METADATA_MISSING");
};

const postCompletionWebhook = async (
  job: JobRow,
  extraction: ExtractionRow,
): Promise<void> => {
  if (job.webhook_url === null) {
    return;
  }

  if (config.webhookSecret.length === 0) {
    logger.warn(
      { jobId: job.id, sessionId: job.session_id, webhookUrl: job.webhook_url },
      "Skipping completion webhook because WEBHOOK_SECRET is not configured",
    );
    return;
  }

  const payload = JSON.stringify({
    jobId: job.id,
    sessionId: job.session_id,
    extractionId: extraction.id,
    status: "COMPLETE",
    result: buildExtractionResponse(extraction),
    completedAt: new Date().toISOString(),
  });
  const signature = createHmac("sha256", config.webhookSecret)
    .update(payload)
    .digest("hex");

  try {
    const response = await fetch(job.webhook_url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SMDE-Signature": `sha256=${signature}`,
      },
      body: payload,
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      logger.warn(
        {
          jobId: job.id,
          sessionId: job.session_id,
          webhookUrl: job.webhook_url,
          statusCode: response.status,
        },
        "Completion webhook returned a non-success status",
      );
    }
  } catch (error) {
    logger.warn(
      {
        err: error,
        jobId: job.id,
        sessionId: job.session_id,
        webhookUrl: job.webhook_url,
      },
      "Completion webhook delivery failed",
    );
  }
};

export const processNextJob = async (llm: LLMProvider): Promise<void> => {
  const job = claimNextJob();

  if (job === undefined) {
    return;
  }

  const startedAt = Date.now();
  let fileHash: string | null = null;

  logger.info(
    { jobId: job.id, sessionId: job.session_id, event: "job_started" },
    "Processing queued extraction job",
  );

  try {
    if (job.file_name === null || job.mime_type === null) {
      throw new Error("JOB_FILE_METADATA_MISSING");
    }

    const buffer = readJobBuffer(job);
    fileHash = computeFileHash(buffer);
    const extraction = await runExtraction({
      buffer,
      mimeType: job.mime_type as AcceptedMimeType,
      fileName: job.file_name,
      sessionId: job.session_id,
      fileHash,
      llm,
      timeoutMs: config.llmTimeoutMs,
      existingExtractionId: job.extraction_id ?? undefined,
    });

    if (extraction.status === "COMPLETE") {
      updateJobComplete(job.id, extraction);
      await postCompletionWebhook(job, extraction);
      logger.info(
        { jobId: job.id, status: "COMPLETE", durationMs: Date.now() - startedAt },
        "Completed extraction job",
      );
      return;
    }

    const errorCode = extraction.error_code ?? "INTERNAL_ERROR";
    const errorMessage =
      extraction.raw_llm_response ?? "Extraction failed without a raw response.";

    updateJobFailed(
      job.id,
      extraction.id,
      errorCode,
      errorMessage,
      isRetryableError(errorCode),
    );
    logger.info(
      { jobId: job.id, status: "FAILED", durationMs: Date.now() - startedAt },
      "Failed extraction job",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "INTERNAL_ERROR";
    const errorCode = message === "LLM_TIMEOUT" ? "LLM_TIMEOUT" : "INTERNAL_ERROR";
    const fallbackFileName = job.file_name ?? "unknown-document";
    const failureExtraction = persistFailedExtraction({
      sessionId: job.session_id,
      fileName: fallbackFileName,
      fileHash: fileHash ?? job.id,
      rawResponse: message,
      errorCode,
      processingTimeMs: Date.now() - startedAt,
      existingExtractionId: job.extraction_id ?? undefined,
    });

    updateJobFailed(
      job.id,
      failureExtraction.id,
      errorCode,
      message,
      isRetryableError(errorCode),
    );
    logger.error(
      { err: error, jobId: job.id, sessionId: job.session_id },
      "Unexpected worker failure",
    );
    logger.info(
      { jobId: job.id, status: "FAILED", durationMs: Date.now() - startedAt },
      "Failed extraction job",
    );
  } finally {
    if (job.file_path !== null && fs.existsSync(job.file_path)) {
      fs.unlinkSync(job.file_path);
    }
  }
};

export const startWorker = (
  llm: LLMProvider,
  pollIntervalMs: number,
): NodeJS.Timeout =>
  setInterval(() => {
    void processNextJob(llm);
  }, pollIntervalMs);

export const stopWorker = (timer: NodeJS.Timeout): void => {
  clearInterval(timer);
};
