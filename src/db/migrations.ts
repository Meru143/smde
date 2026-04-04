import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pino from "pino";

import { config } from "../config.js";
import { db } from "./index.js";

const logger = pino({ level: config.logLevel });

export const runMigrations = (): void => {
  const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
  const schemaPath = path.resolve(currentDirectory, "./schema.sql");
  const schemaSql = fs.readFileSync(schemaPath, "utf8");

  db.exec(schemaSql);

  const resetResult = db
    .prepare(
      "UPDATE jobs SET status = 'QUEUED', started_at = NULL WHERE status = 'PROCESSING'",
    )
    .run();

  logger.info(
    { resetJobs: resetResult.changes },
    "Recovered processing jobs during startup migration",
  );
};
