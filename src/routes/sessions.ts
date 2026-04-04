import express from "express";

import { db } from "../db/index.js";
import { generateReport } from "../services/report.js";
import { ValidationDomainError, runValidation } from "../services/validator.js";
import type { DocumentFlag, ExtractionRow, JobRow, SessionRow } from "../types/index.js";
import {
  buildApiError,
  deriveDetectedRole,
  deriveOverallHealth,
  parseJsonText,
} from "./helpers.js";
import type { LLMProvider } from "../services/llm/types.js";

const getSession = (sessionId: string): SessionRow | undefined =>
  db.prepare<[string], SessionRow>("SELECT * FROM sessions WHERE id = ?").get(sessionId);

export const createSessionsRouter = (llm: LLMProvider): express.Router => {
  const router = express.Router();

  router.get("/:sessionId", (req, res) => {
    const session = getSession(req.params.sessionId);

    if (session === undefined) {
      res.status(404).json(
        buildApiError(
          "SESSION_NOT_FOUND",
          `Session ${req.params.sessionId} was not found.`,
        ),
      );
      return;
    }

    const documents = db
      .prepare<[string], ExtractionRow>(
        "SELECT * FROM extractions WHERE session_id = ? ORDER BY created_at ASC",
      )
      .all(req.params.sessionId);
    const pendingJobs = db
      .prepare<[string], JobRow>(
        "SELECT * FROM jobs WHERE session_id = ? AND status IN ('QUEUED', 'PROCESSING') ORDER BY queued_at ASC",
      )
      .all(req.params.sessionId);

    res.status(200).json({
      sessionId: session.id,
      documentCount: documents.length,
      detectedRole: deriveDetectedRole(documents),
      overallHealth: deriveOverallHealth(documents),
      documents: documents.map((document) => {
        const flags = parseJsonText<DocumentFlag[]>(document.flags_json, []);
        const criticalFlagCount = flags.filter(
          (flag) => flag.severity === "CRITICAL",
        ).length;

        return {
          id: document.id,
          fileName: document.file_name,
          documentType: document.document_type,
          applicableRole: document.applicable_role,
          holderName: document.holder_name,
          confidence: document.confidence,
          isExpired: document.is_expired === 1,
          flagCount: flags.length,
          criticalFlagCount,
          createdAt: document.created_at,
        };
      }),
      pendingJobs: pendingJobs.map((job) => ({
        id: job.id,
        status: job.status,
        queuedAt: job.queued_at,
      })),
    });
  });

  router.post("/:sessionId/validate", async (req, res) => {
    const session = getSession(req.params.sessionId);

    if (session === undefined) {
      res.status(404).json(
        buildApiError(
          "SESSION_NOT_FOUND",
          `Session ${req.params.sessionId} was not found.`,
        ),
      );
      return;
    }

    try {
      const result = await runValidation(req.params.sessionId, llm, 30_000);
      res.status(200).json({
        sessionId: req.params.sessionId,
        ...result,
      });
    } catch (error) {
      if (error instanceof ValidationDomainError) {
        if (error.code === "INSUFFICIENT_DOCUMENTS") {
          res.status(400).json(buildApiError(error.code, error.message));
          return;
        }

        if (error.code === "LLM_JSON_PARSE_FAIL") {
          res.status(422).json(buildApiError(error.code, error.message));
          return;
        }
      }

      throw error;
    }
  });

  router.get("/:sessionId/report", (req, res) => {
    const session = getSession(req.params.sessionId);

    if (session === undefined) {
      res.status(404).json(
        buildApiError(
          "SESSION_NOT_FOUND",
          `Session ${req.params.sessionId} was not found.`,
        ),
      );
      return;
    }

    const report = generateReport(req.params.sessionId);

    if (report === null) {
      res.status(404).json(
        buildApiError(
          "SESSION_NOT_FOUND",
          `Session ${req.params.sessionId} has no extracted documents.`,
        ),
      );
      return;
    }

    res.status(200).json(report);
  });

  return router;
};
