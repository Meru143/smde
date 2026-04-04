import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pino from "pino";

import { config } from "../config.js";
import { db } from "./index.js";

const logger = pino({ level: config.logLevel });

const ensureColumn = (tableName: string, columnName: string, definition: string): void => {
  const columns = db
    .prepare<[], { name: string }>(`PRAGMA table_info(${tableName})`)
    .all()
    .map((row) => row.name);

  if (!columns.includes(columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${definition}`);
  }
};

export const runMigrations = (): void => {
  const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
  const schemaPathCandidates = [
    path.resolve(currentDirectory, "./schema.sql"),
    path.resolve(currentDirectory, "../../src/db/schema.sql"),
  ];
  const schemaPath = schemaPathCandidates.find((candidate) => fs.existsSync(candidate));

  if (schemaPath === undefined) {
    throw new Error("Schema SQL file could not be found for migrations.");
  }

  const schemaSql = fs.readFileSync(schemaPath, "utf8");

  db.exec(schemaSql);
  ensureColumn("jobs", "file_path", "file_path TEXT");
  ensureColumn("jobs", "file_name", "file_name TEXT");
  ensureColumn("jobs", "mime_type", "mime_type TEXT");
  ensureColumn("jobs", "webhook_url", "webhook_url TEXT");
  ensureColumn("jobs", "file_data_base64", "file_data_base64 TEXT");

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
