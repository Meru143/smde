import express from "express";

import { config } from "../config.js";
import { db } from "../db/index.js";
import { buildExtractionResponse } from "../services/extractor.js";
import type { ExtractionRow, JobRow } from "../types/index.js";
import { buildApiError } from "./helpers.js";

const getJob = (jobId: string): JobRow | undefined =>
  db.prepare<[string], JobRow>("SELECT * FROM jobs WHERE id = ?").get(jobId);

export const createJobsRouter = (): express.Router => {
  const router = express.Router();

  router.get("/:jobId", (req, res) => {
    const job = getJob(req.params.jobId);

    if (job === undefined) {
      res.status(404).json(
        buildApiError("JOB_NOT_FOUND", `Job ${req.params.jobId} was not found.`),
      );
      return;
    }

    if (job.status === "QUEUED") {
      const queuedBefore = db
        .prepare<[string], { queued_count: number }>(
          "SELECT COUNT(*) AS queued_count FROM jobs WHERE status = 'QUEUED' AND queued_at < ?",
        )
        .get(job.queued_at)?.queued_count ?? 0;

      res.status(200).json({
        jobId: job.id,
        status: job.status,
        queuePosition: queuedBefore,
        estimatedCompleteMs: config.workerPollIntervalMs * (queuedBefore + 1),
      });
      return;
    }

    if (job.status === "PROCESSING") {
      res.status(200).json({
        jobId: job.id,
        status: job.status,
        startedAt: job.started_at,
        estimatedCompleteMs: 5000,
      });
      return;
    }

    if (job.status === "COMPLETE") {
      const extraction = job.extraction_id
        ? db
            .prepare<[string], ExtractionRow>(
              "SELECT * FROM extractions WHERE id = ?",
            )
            .get(job.extraction_id)
        : undefined;

      res.status(200).json({
        jobId: job.id,
        status: job.status,
        extractionId: job.extraction_id,
        result: extraction ? buildExtractionResponse(extraction) : null,
        completedAt: job.completed_at,
      });
      return;
    }

    res.status(200).json({
      jobId: job.id,
      status: job.status,
      error: job.error_code,
      message: job.error_message,
      failedAt: job.completed_at,
      retryable: job.retryable === 1,
    });
  });

  router.post("/:jobId/retry", (req, res) => {
    const job = getJob(req.params.jobId);

    if (job === undefined) {
      res.status(404).json(
        buildApiError("JOB_NOT_FOUND", `Job ${req.params.jobId} was not found.`),
      );
      return;
    }

    if (job.status !== "FAILED") {
      res.status(400).json(
        buildApiError(
          "INTERNAL_ERROR",
          `Job is not in FAILED state; current status: ${job.status}`,
        ),
      );
      return;
    }

    if (job.retryable === 0) {
      res.status(400).json(
        buildApiError("INTERNAL_ERROR", "This job is not retryable"),
      );
      return;
    }

    if (job.file_data_base64 === null && job.file_path === null) {
      res.status(400).json(
        buildApiError(
          "INTERNAL_ERROR",
          "Original job payload is no longer available for retry.",
        ),
      );
      return;
    }

    db.prepare<[string]>(
      `UPDATE jobs
       SET status = 'QUEUED',
           started_at = NULL,
           completed_at = NULL,
           error_code = NULL,
           error_message = NULL,
           retryable = 0,
           queued_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?`,
    ).run(job.id);

    res.status(200).json({
      jobId: job.id,
      status: "QUEUED",
      pollUrl: `/api/jobs/${job.id}`,
    });
  });

  return router;
};
