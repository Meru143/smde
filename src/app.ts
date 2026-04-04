import express from "express";
import { pinoHttp } from "pino-http";

import { logger } from "./logger.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { isQueueHealthy } from "./queue/state.js";
import { createExtractRouter } from "./routes/extract.js";
import { createHealthRouter } from "./routes/health.js";
import { createJobsRouter } from "./routes/jobs.js";
import { createSessionsRouter } from "./routes/sessions.js";
import type { LLMProvider } from "./services/llm/types.js";

export const createApp = (llm: LLMProvider): express.Application => {
  const app = express();

  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(pinoHttp({ logger }));
  app.use("/api/health", createHealthRouter(llm, { isQueueHealthy }));
  app.use("/api/extract", createExtractRouter(llm));
  app.use("/api/jobs", createJobsRouter());
  app.use("/api/sessions", createSessionsRouter(llm));
  app.use(errorHandler);

  return app;
};
