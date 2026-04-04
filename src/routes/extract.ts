import fs from "node:fs";

import express from "express";
import { v4 as uuidv4 } from "uuid";
import { z } from "zod";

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

const extractRequestSchema = z.object({
  sessionId: z.string().trim().min(1).optional(),
  webhookUrl: z.string().trim().url().optional(),
});

const deleteTempFile = (filePath: string | undefined): void => {
  if (filePath !== undefined && fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
};

const normalizeBodyField = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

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

      try {
        const parsedBody = extractRequestSchema.safeParse({
          sessionId: normalizeBodyField(req.body.sessionId),
          webhookUrl: normalizeBodyField(req.body.webhookUrl),
        });

        if (!parsedBody.success) {
          res.status(400).json(
            buildApiError(
              "INTERNAL_ERROR",
              "Invalid multipart body. sessionId must be a string and webhookUrl must be a valid URL.",
            ),
          );
          return;
        }

        const mode = req.query.mode === "async" ? "async" : "sync";
        const sessionId = parsedBody.data.sessionId
          ? ensureSession(parsedBody.data.sessionId)
          : ensureSession();
        const buffer = fs.readFileSync(uploadedFile.path);
        const fileHash = computeFileHash(buffer);
        const duplicate = checkDuplicate(sessionId, fileHash);

        if (duplicate !== null) {
          res.setHeader("X-Deduplicated", "true");
          res.status(200).json(buildExtractionResponse(duplicate));
          return;
        }

        if (mode === "async") {
          const jobId = uuidv4();

          db.prepare<[string, string, string, string, string | null, string]>(
            `INSERT INTO jobs (
              id, session_id, status, file_path, file_name, mime_type, webhook_url, file_data_base64
            ) VALUES (?, ?, 'QUEUED', NULL, ?, ?, ?, ?)`,
          ).run(
            jobId,
            sessionId,
            uploadedFile.originalname,
            uploadedFile.mimetype,
            parsedBody.data.webhookUrl ?? null,
            buffer.toString("base64"),
          );

          res.status(202).json({
            jobId,
            sessionId,
            status: "QUEUED",
            pollUrl: `/api/jobs/${jobId}`,
            estimatedWaitMs: config.workerPollIntervalMs * 3,
          });
          return;
        }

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
        deleteTempFile(uploadedFile.path);
      }
    },
  );

  return router;
};
