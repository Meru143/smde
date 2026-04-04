import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";

import { config } from "../config.js";

const databaseDirectory = path.dirname(path.resolve(config.databasePath));
fs.mkdirSync(databaseDirectory, { recursive: true });

export const db: Database.Database = new Database(config.databasePath);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
