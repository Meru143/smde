PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS extractions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  document_type TEXT,
  document_name TEXT,
  applicable_role TEXT,
  category TEXT,
  confidence TEXT,
  holder_name TEXT,
  date_of_birth TEXT,
  sirb_number TEXT,
  passport_number TEXT,
  fields_json TEXT,
  validity_json TEXT,
  compliance_json TEXT,
  medical_data_json TEXT,
  flags_json TEXT,
  detection_reason TEXT,
  summary TEXT,
  raw_llm_response TEXT,
  processing_time_ms INTEGER,
  status TEXT NOT NULL DEFAULT 'COMPLETE',
  error_code TEXT,
  is_expired INTEGER NOT NULL DEFAULT 0,
  days_until_expiry INTEGER,
  prompt_version TEXT NOT NULL DEFAULT 'v1',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_extractions_session_id ON extractions(session_id);
CREATE INDEX IF NOT EXISTS idx_extractions_file_hash ON extractions(file_hash);
CREATE UNIQUE INDEX IF NOT EXISTS idx_extractions_session_hash ON extractions(session_id, file_hash);
CREATE INDEX IF NOT EXISTS idx_extractions_document_type ON extractions(document_type);
CREATE INDEX IF NOT EXISTS idx_extractions_days_until_expiry ON extractions(session_id, days_until_expiry);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES sessions(id),
  extraction_id TEXT REFERENCES extractions(id),
  status TEXT NOT NULL DEFAULT 'QUEUED',
  error_code TEXT,
  error_message TEXT,
  retryable INTEGER NOT NULL DEFAULT 0,
  queued_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  started_at TEXT,
  completed_at TEXT,
  file_path TEXT,
  file_name TEXT,
  mime_type TEXT,
  webhook_url TEXT,
  file_data_base64 TEXT
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_session_id ON jobs(session_id);
CREATE INDEX IF NOT EXISTS idx_jobs_queued_at ON jobs(queued_at) WHERE status = 'QUEUED';

CREATE TABLE IF NOT EXISTS validations (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_validations_session_id ON validations(session_id);
