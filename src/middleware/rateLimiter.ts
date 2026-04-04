import fs from "node:fs";

import type { Request, Response } from "express";
import rateLimit from "express-rate-limit";

import { config } from "../config.js";
import type { ApiError } from "../types/index.js";

type RequestWithRateLimit = Request & {
  rateLimit?: {
    resetTime?: Date;
  };
};

const buildRateLimitBody = (req: RequestWithRateLimit): ApiError => {
  const retryAfterMs = Math.max(
    0,
    req.rateLimit?.resetTime instanceof Date
      ? req.rateLimit.resetTime.getTime() - Date.now()
      : config.rateLimitWindowMs,
  );

  return {
    error: "RATE_LIMITED",
    message: "Too many extraction requests. Please retry after the rate-limit window resets.",
    retryAfterMs,
  };
};

export const extractRateLimiter = rateLimit({
  windowMs: config.rateLimitWindowMs,
  max: config.rateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req: Request, res: Response) => {
    if (req.file?.path !== undefined && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }

    const payload = buildRateLimitBody(req as RequestWithRateLimit);
    const retryAfterSeconds = Math.max(1, Math.ceil((payload.retryAfterMs ?? 0) / 1000));

    res.setHeader("Retry-After", retryAfterSeconds.toString());
    res.status(429).json(payload);
  },
});
