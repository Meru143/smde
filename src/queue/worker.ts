import fs from "node:fs";

import { config } from "../config.js";
import { db } from "../db/index.js";
import { logger } from "../logger.js";
import type { LLMProvider } from "../services/llm/types.js";
import {
  computeFileHash,
  persistFailedExtraction,
  runExtraction,
} from "../services/extractor.js";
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
         completed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = ?`,
  ).run(extraction.id, jobId);
};

const updateJobFailed = (
  jobId: string,
  errorCode: string,
  errorMessage: string,
  retryable: boolean,
): void => {
  db.prepare<[string, string, number, string]>(
    `UPDATE jobs
     SET status = 'FAILED',
         error_code = ?,
         error_message = ?,
         retryable = ?,
         completed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = ?`,
  ).run(errorCode, errorMessage, retryable ? 1 : 0, jobId);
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
    if (
      job.file_path === null ||
      job.file_name === null ||
      job.mime_type === null
    ) {
      throw new Error("JOB_FILE_METADATA_MISSING");
    }

    const buffer = fs.readFileSync(job.file_path);
    fileHash = computeFileHash(buffer);
    const extraction = await runExtraction({
      buffer,
      mimeType: job.mime_type as AcceptedMimeType,
      fileName: job.file_name,
      sessionId: job.session_id,
      fileHash,
      llm,
      timeoutMs: config.llmTimeoutMs,
    });

    if (extraction.status === "COMPLETE") {
      updateJobComplete(job.id, extraction);
      logger.info(
        { jobId: job.id, status: "COMPLETE", durationMs: Date.now() - startedAt },
        "Completed extraction job",
      );
      return;
    }

    const errorCode = extraction.error_code ?? "INTERNAL_ERROR";
    const errorMessage =
      extraction.raw_llm_response ?? "Extraction failed without a raw response.";

    updateJobFailed(job.id, errorCode, errorMessage, isRetryableError(errorCode));
    logger.info(
      { jobId: job.id, status: "FAILED", durationMs: Date.now() - startedAt },
      "Failed extraction job",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "INTERNAL_ERROR";
    const errorCode = message === "LLM_TIMEOUT" ? "LLM_TIMEOUT" : "INTERNAL_ERROR";
    const fallbackFileName = job.file_name ?? "unknown-document";

    persistFailedExtraction({
      sessionId: job.session_id,
      fileName: fallbackFileName,
      fileHash: fileHash ?? job.id,
      rawResponse: message,
      errorCode,
      processingTimeMs: Date.now() - startedAt,
    });

    updateJobFailed(job.id, errorCode, message, isRetryableError(errorCode));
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
