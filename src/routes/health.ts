import express from "express";

import { db } from "../db/index.js";
import type { LLMProvider } from "../services/llm/types.js";

type HealthRouterOptions = {
  isQueueHealthy?: () => boolean;
};

export const createHealthRouter = (
  llm: LLMProvider,
  options?: HealthRouterOptions,
): express.Router => {
  const router = express.Router();

  router.get("/", async (_req, res) => {
    const databaseStatus = (() => {
      try {
        db.prepare<[], { ok: number }>("SELECT 1 AS ok").get();
        return "OK";
      } catch {
        return "DEGRADED";
      }
    })();
    const llmStatus = (await llm.isHealthy()) ? "OK" : "DEGRADED";
    const queueStatus = options?.isQueueHealthy?.() ?? true ? "OK" : "DEGRADED";
    const status =
      databaseStatus === "OK" && llmStatus === "OK" && queueStatus === "OK"
        ? "OK"
        : "DEGRADED";

    res.status(200).json({
      status,
      version: "1.0.0",
      uptime: process.uptime(),
      dependencies: {
        database: databaseStatus,
        llmProvider: llmStatus,
        queue: queueStatus,
      },
      timestamp: new Date().toISOString(),
    });
  });

  return router;
};
