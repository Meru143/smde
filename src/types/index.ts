export type AcceptedMimeType = "image/jpeg" | "image/png" | "application/pdf";

export type LLMProviderName = "anthropic" | "gemini" | "groq" | "mistral";

export type NodeEnvironment = "development" | "test" | "production";

export type DetectedRole = "DECK" | "ENGINE" | "BOTH" | "N/A" | "UNKNOWN";

export type ConfidenceLevel = "HIGH" | "MEDIUM" | "LOW";

export type FlagSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

export type DocumentHealth = "OK" | "WARN" | "CRITICAL";

export type DocumentStatus =
  | "APPROVED"
  | "CONDITIONAL"
  | "REJECTED"
  | "PENDING_VALIDATION";

export type JobState = "QUEUED" | "PROCESSING" | "COMPLETE" | "FAILED";

export type ExtractionState = "COMPLETE" | "FAILED";

export type BooleanInteger = 0 | 1;

export type ApiErrorCode =
  | "UNSUPPORTED_FORMAT"
  | "INSUFFICIENT_DOCUMENTS"
  | "FILE_TOO_LARGE"
  | "SESSION_NOT_FOUND"
  | "JOB_NOT_FOUND"
  | "LLM_JSON_PARSE_FAIL"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "LLM_TIMEOUT";

export type JsonObject = Record<string, unknown>;

export interface AppConfig {
  port: number;
  llmProvider: LLMProviderName;
  llmModel: string;
  llmApiKey: string;
  webhookSecret: string;
  databasePath: string;
  maxFileSizeMb: number;
  workerPollIntervalMs: number;
  llmTimeoutMs: number;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  logLevel: string;
  nodeEnv: NodeEnvironment;
}

export interface LLMProvider {
  extractDocument(params: ExtractParams): Promise<LLMResponse>;
  validateDocuments(params: ValidateParams): Promise<LLMResponse>;
  isHealthy(): Promise<boolean>;
}

export interface ExtractParams {
  base64Data: string;
  mimeType: AcceptedMimeType;
  prompt: string;
  timeoutMs: number;
  fileNameHint?: string;
}

export interface ValidateParams {
  extractionsSummary: string;
  prompt: string;
  timeoutMs: number;
}

export interface LLMResponse {
  rawText: string;
  parsedJson: JsonObject | null;
  durationMs: number;
}

export interface SessionRow {
  id: string;
  created_at: string;
}

export interface ExtractionRow {
  id: string;
  session_id: string;
  file_name: string;
  file_hash: string;
  document_type: string | null;
  document_name: string | null;
  applicable_role: string | null;
  category: string | null;
  confidence: ConfidenceLevel | null;
  holder_name: string | null;
  date_of_birth: string | null;
  sirb_number: string | null;
  passport_number: string | null;
  fields_json: string | null;
  validity_json: string | null;
  compliance_json: string | null;
  medical_data_json: string | null;
  flags_json: string | null;
  detection_reason: string | null;
  summary: string | null;
  raw_llm_response: string | null;
  processing_time_ms: number | null;
  status: ExtractionState;
  error_code: ApiErrorCode | string | null;
  is_expired: BooleanInteger;
  days_until_expiry: number | null;
  prompt_version: string;
  created_at: string;
}

export interface JobRow {
  id: string;
  session_id: string;
  extraction_id: string | null;
  status: JobState;
  error_code: ApiErrorCode | string | null;
  error_message: string | null;
  retryable: BooleanInteger;
  queued_at: string;
  started_at: string | null;
  completed_at: string | null;
  file_path: string | null;
  file_name: string | null;
  mime_type: AcceptedMimeType | null;
  webhook_url: string | null;
  file_data_base64: string | null;
}

export interface ValidationRow {
  id: string;
  session_id: string;
  result_json: string;
  created_at: string;
}

export interface ApiError {
  error: ApiErrorCode | string;
  message: string;
  extractionId?: string;
  retryAfterMs?: number | null;
}

export interface JobStatus {
  jobId: string;
  status: JobState;
  queuePosition?: number;
  startedAt?: string;
  estimatedCompleteMs?: number;
  extractionId?: string;
  result?: ExtractionResult;
  completedAt?: string;
  error?: string;
  message?: string;
  failedAt?: string;
  retryable?: boolean;
}

export interface DocumentFlag {
  severity: FlagSeverity;
  message: string;
  code?: string;
  field?: string;
  [key: string]: unknown;
}

export interface ExtractionResult {
  id: string;
  sessionId: string;
  fileName: string;
  documentType: string | null;
  documentName: string | null;
  applicableRole: string | null;
  category: string | null;
  confidence: ConfidenceLevel | null;
  holderName: string | null;
  dateOfBirth: string | null;
  sirbNumber: string | null;
  passportNumber: string | null;
  fields: JsonObject[] | null;
  validity: JsonObject | null;
  compliance: JsonObject | null;
  medicalData: JsonObject | null;
  flags: DocumentFlag[] | null;
  detectionReason: string | null;
  summary: string | null;
  processingTimeMs: number | null;
  createdAt: string;
  status: ExtractionState;
  errorCode: ApiErrorCode | string | null;
  isExpired: boolean;
  daysUntilExpiry: number | null;
  promptVersion: string;
}

export interface SessionDocumentSummary {
  id: string;
  fileName: string;
  documentType: string | null;
  applicableRole: string | null;
  holderName: string | null;
  confidence: ConfidenceLevel | null;
  isExpired: boolean;
  flagCount: number;
  criticalFlagCount: number;
}

export interface PendingJobSummary {
  id: string;
  status: Extract<JobState, "QUEUED" | "PROCESSING">;
  queuedAt: string;
}

export interface SessionSummary {
  sessionId: string;
  documentCount: number;
  detectedRole: DetectedRole;
  overallHealth: DocumentHealth;
  documents: SessionDocumentSummary[];
  pendingJobs: PendingJobSummary[];
}

export interface ValidationHolderProfile {
  fullName: string | null;
  dateOfBirth: string | null;
  sirbNumber: string | null;
  passportNumber: string | null;
  detectedRole: DetectedRole;
  nationality?: string | null;
  [key: string]: unknown;
}

export interface ValidationConsistencyCheck {
  field: string;
  status: string;
  message: string;
  [key: string]: unknown;
}

export interface ValidationExpiringDocument {
  documentType: string;
  documentName?: string | null;
  dateOfExpiry: string | null;
  daysUntilExpiry: number | null;
  severity?: FlagSeverity;
  [key: string]: unknown;
}

export interface ValidationMedicalFlag {
  severity: FlagSeverity;
  message: string;
  sourceDocument?: string | null;
  [key: string]: unknown;
}

export interface ValidationResult {
  holderProfile: ValidationHolderProfile;
  consistencyChecks: ValidationConsistencyCheck[];
  missingDocuments: string[];
  expiringDocuments: ValidationExpiringDocument[];
  medicalFlags: ValidationMedicalFlag[];
  overallStatus: Exclude<DocumentStatus, "PENDING_VALIDATION">;
  overallScore: number;
  summary: string;
  recommendations: string[];
  validatedAt?: string;
}

export interface ComplianceReportCertificate {
  documentType: string;
  documentName: string;
  fileName: string;
  isExpired: boolean;
  dateOfExpiry: string | null;
  daysUntilExpiry: number | null;
  confidence: ConfidenceLevel | null;
  flagCount: number;
  criticalFlags: string[];
}

export interface ComplianceIssue {
  severity: FlagSeverity;
  documentType: string;
  message: string;
}

export interface ComplianceReport {
  sessionId: string;
  generatedAt: string;
  holder: {
    fullName: string | null;
    dateOfBirth: string | null;
    nationality: string | null;
    sirbNumber: string | null;
    passportNumber: string | null;
    detectedRole: DetectedRole;
  };
  summary: {
    documentCount: number;
    overallStatus: DocumentStatus;
    overallScore: number | null;
    overallHealth: DocumentHealth;
    criticalFlagCount: number;
    expiredDocumentCount: number;
    missingRequiredCount: number;
  };
  certificateMatrix: ComplianceReportCertificate[];
  complianceIssues: ComplianceIssue[];
  missingDocuments: string[];
  recommendations: string[];
  validationSummary: string | null;
}
