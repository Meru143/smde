import fs from "node:fs";

import express from "express";
import { v4 as uuidv4 } from "uuid";

import { config } from "../config.js";
import { db } from "../db/index.js";
import { logger } from "../logger.js";
import { extractRateLimiter } from "../middleware/rateLimiter.js";
import { uploadMiddleware } from "../middleware/upload.js";
import {
  buildExtractionResponse,
  checkDuplicate,
  computeFileHash,
  ensureSession,
  runExtraction,
} from "../services/extractor.js";
import type { LLMProvider } from "../services/llm/types.js";
import type { AcceptedMimeType } from "../types/index.js";
import { buildApiError } from "./helpers.js";

const deleteTempFile = (filePath: string | undefined): void => {
  if (filePath !== undefined && fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
};

const isString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export const createExtractRouter = (llm: LLMProvider): express.Router => {
  const router = express.Router();

  router.post(
    "/",
    uploadMiddleware,
    extractRateLimiter,
    async (req, res) => {
      const uploadedFile = req.file;

      if (uploadedFile === undefined) {
        res.status(400).json(
          buildApiError("UNSUPPORTED_FORMAT", "A document upload is required."),
        );
        return;
      }

      const mode = req.query.mode === "async" ? "async" : "sync";
      let keepTempFile = mode === "async";

      try {
        const sessionId = isString(req.body.sessionId)
          ? ensureSession(req.body.sessionId)
          : ensureSession();
        const buffer = fs.readFileSync(uploadedFile.path);
        const fileHash = computeFileHash(buffer);
        const duplicate = checkDuplicate(sessionId, fileHash);

        if (duplicate !== null) {
          keepTempFile = false;
          res.setHeader("X-Deduplicated", "true");
          res.status(200).json(buildExtractionResponse(duplicate));
          return;
        }

        if (mode === "async") {
          const jobId = uuidv4();

          db.prepare<[string, string, string, string, string]>(
            `INSERT INTO jobs (
              id, session_id, status, file_path, file_name, mime_type
            ) VALUES (?, ?, 'QUEUED', ?, ?, ?)`,
          ).run(jobId, sessionId, uploadedFile.path, uploadedFile.originalname, uploadedFile.mimetype);

          res.status(202).json({
            jobId,
            sessionId,
            status: "QUEUED",
            pollUrl: `/api/jobs/${jobId}`,
            estimatedWaitMs: config.workerPollIntervalMs * 3,
          });
          return;
        }

        keepTempFile = false;
        const extraction = await runExtraction({
          buffer,
          mimeType: uploadedFile.mimetype as AcceptedMimeType,
          fileName: uploadedFile.originalname,
          sessionId,
          fileHash,
          llm,
          timeoutMs: config.llmTimeoutMs,
        });

        if (extraction.status === "FAILED") {
          const statusCode =
            extraction.error_code === "LLM_JSON_PARSE_FAIL" ? 422 : 500;

          res.status(statusCode).json(
            buildApiError(
              extraction.error_code ?? "INTERNAL_ERROR",
              extraction.raw_llm_response ??
                "Document extraction failed unexpectedly.",
              { extractionId: extraction.id },
            ),
          );
          return;
        }

        res.status(200).json(buildExtractionResponse(extraction));
      } catch (error) {
        logger.error({ err: error }, "Failed to handle sync extraction request");
        res.status(500).json(
          buildApiError("INTERNAL_ERROR", "An unexpected server error occurred."),
        );
      } finally {
        if (!keepTempFile) {
          deleteTempFile(uploadedFile.path);
        }
      }
    },
  );

  return router;
};
