import type { NextFunction, Request, Response } from "express";
import multer from "multer";

import { logger } from "../logger.js";
import type { ApiError } from "../types/index.js";

const sendError = (
  res: Response,
  status: number,
  payload: ApiError,
): void => {
  res.status(status).json(payload);
};

export const errorHandler = (
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  if (err.message === "UNSUPPORTED_FORMAT") {
    sendError(res, 400, {
      error: "UNSUPPORTED_FORMAT",
      message: "Only JPEG, PNG, and PDF uploads are supported.",
      retryAfterMs: null,
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      sendError(res, 413, {
        error: "FILE_TOO_LARGE",
        message: "The uploaded file exceeds the 10MB limit.",
        retryAfterMs: null,
      });
      return;
    }

    if (err.code === "LIMIT_UNEXPECTED_FILE") {
      sendError(res, 400, {
        error: "UNSUPPORTED_FORMAT",
        message: "Unexpected upload field.",
        retryAfterMs: null,
      });
      return;
    }
  }

  logger.error({ err }, "Unhandled application error");
  sendError(res, 500, {
    error: "INTERNAL_ERROR",
    message: "An unexpected server error occurred.",
    retryAfterMs: null,
  });
};
