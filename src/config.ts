import dotenv from "dotenv";
import { ZodError, z } from "zod";

import type { AppConfig as AppConfigContract } from "./types/index.js";

dotenv.config();

const toPositiveInteger = (valueName: string, fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) => Number(value))
    .pipe(
      z
        .number()
        .int()
        .positive({ message: `${valueName} must be a positive integer` }),
    );

export const configSchema = z
  .object({
    PORT: toPositiveInteger("PORT", "3000"),
    LLM_PROVIDER: z.enum(["anthropic", "gemini", "groq", "mistral"]),
    LLM_MODEL: z.string().min(1, "LLM_MODEL is required"),
    LLM_API_KEY: z.string().min(1, "LLM_API_KEY is required"),
    WEBHOOK_SECRET: z.string().default(""),
    DATABASE_PATH: z.string().default("./data/smde.db"),
    MAX_FILE_SIZE_MB: toPositiveInteger("MAX_FILE_SIZE_MB", "10"),
    WORKER_POLL_INTERVAL_MS: toPositiveInteger("WORKER_POLL_INTERVAL_MS", "2000"),
    LLM_TIMEOUT_MS: toPositiveInteger("LLM_TIMEOUT_MS", "30000"),
    RATE_LIMIT_MAX: toPositiveInteger("RATE_LIMIT_MAX", "10"),
    RATE_LIMIT_WINDOW_MS: toPositiveInteger("RATE_LIMIT_WINDOW_MS", "60000"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  })
  .transform((parsed) => ({
    port: parsed.PORT,
    llmProvider: parsed.LLM_PROVIDER,
    llmModel: parsed.LLM_MODEL,
    llmApiKey: parsed.LLM_API_KEY,
    webhookSecret: parsed.WEBHOOK_SECRET,
    databasePath: parsed.DATABASE_PATH,
    maxFileSizeMb: parsed.MAX_FILE_SIZE_MB,
    workerPollIntervalMs: parsed.WORKER_POLL_INTERVAL_MS,
    llmTimeoutMs: parsed.LLM_TIMEOUT_MS,
    rateLimitMax: parsed.RATE_LIMIT_MAX,
    rateLimitWindowMs: parsed.RATE_LIMIT_WINDOW_MS,
    logLevel: parsed.LOG_LEVEL,
    nodeEnv: parsed.NODE_ENV,
  }));

export type AppConfig = z.infer<typeof configSchema>;

const loadConfig = (): AppConfig => {
  try {
    return configSchema.parse(process.env);
  } catch (error) {
    if (error instanceof ZodError) {
      console.error("Invalid environment configuration:");

      for (const issue of error.issues) {
        const field = issue.path.join(".") || "config";
        console.error(`- ${field}: ${issue.message}`);
      }

      process.exit(1);
    }

    throw error;
  }
};

export const config: AppConfigContract = loadConfig();
