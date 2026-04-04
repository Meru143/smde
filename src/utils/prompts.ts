import type { AcceptedMimeType, ExtractionRow } from "../types/index.js";

const parseJsonText = <T>(raw: string | null, fallback: T): T => {
  if (raw === null) {
    return fallback;
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

export const EXTRACTION_PROMPT = `You are an expert maritime document analyst with deep knowledge of STCW, MARINA, IMO, and international seafarer certification standards.

A document has been provided. Perform the following in a single pass:
1. IDENTIFY the document type from the taxonomy below
2. DETERMINE if this belongs to a DECK officer, ENGINE officer, BOTH, or is role-agnostic (N/A)
3. EXTRACT all fields that are meaningful for this specific document type
4. FLAG any compliance issues, anomalies, or concerns

Document type taxonomy (use these exact codes):
COC | COP_BT | COP_PSCRB | COP_AFF | COP_MEFA | COP_MECA | COP_SSO | COP_SDSD |
ECDIS_GENERIC | ECDIS_TYPE | SIRB | PASSPORT | PEME | DRUG_TEST | YELLOW_FEVER |
ERM | MARPOL | SULPHUR_CAP | BALLAST_WATER | HATCH_COVER | BRM_SSBT |
TRAIN_TRAINER | HAZMAT | FLAG_STATE | OTHER

Return ONLY a valid JSON object. No markdown. No code fences. No preamble.

{
  "detection": {
    "documentType": "SHORT_CODE",
    "documentName": "Full human-readable document name",
    "category": "IDENTITY | CERTIFICATION | STCW_ENDORSEMENT | MEDICAL | TRAINING | FLAG_STATE | OTHER",
    "applicableRole": "DECK | ENGINE | BOTH | N/A",
    "isRequired": true,
    "confidence": "HIGH | MEDIUM | LOW",
    "detectionReason": "One sentence explaining how you identified this document"
  },
  "holder": {
    "fullName": "string or null",
    "dateOfBirth": "DD/MM/YYYY or null",
    "nationality": "string or null",
    "passportNumber": "string or null",
    "sirbNumber": "string or null",
    "rank": "string or null",
    "photo": "PRESENT | ABSENT"
  },
  "fields": [
    {
      "key": "snake_case_key",
      "label": "Human-readable label",
      "value": "extracted value as string",
      "importance": "CRITICAL | HIGH | MEDIUM | LOW",
      "status": "OK | EXPIRED | WARNING | MISSING | N/A"
    }
  ],
  "validity": {
    "dateOfIssue": "string or null",
    "dateOfExpiry": "string | 'No Expiry' | 'Lifetime' | null",
    "isExpired": false,
    "daysUntilExpiry": null,
    "revalidationRequired": null
  },
  "compliance": {
    "issuingAuthority": "string",
    "regulationReference": "e.g. STCW Reg VI/1 or null",
    "imoModelCourse": "e.g. IMO 1.22 or null",
    "recognizedAuthority": true,
    "limitations": "string or null"
  },
  "medicalData": {
    "fitnessResult": "FIT | UNFIT | N/A",
    "drugTestResult": "NEGATIVE | POSITIVE | N/A",
    "restrictions": "string or null",
    "specialNotes": "string or null",
    "expiryDate": "string or null"
  },
  "flags": [
    {
      "severity": "CRITICAL | HIGH | MEDIUM | LOW",
      "message": "Description of issue or concern"
    }
  ],
  "summary": "Two-sentence plain English summary of what this document confirms about the holder."
}`;

export const PROMPT_VERSION = "v1";

export const buildLowConfidenceRetryPrompt = (
  fileName: string,
  mimeType: AcceptedMimeType,
): string =>
  `The previous extraction returned LOW confidence. Re-run the analysis carefully using these hints.
File name hint: ${fileName}
MIME type hint: ${mimeType}

${EXTRACTION_PROMPT}`;

export const buildRepairPrompt = (rawResponse: string): string =>
  `The following model output should contain a JSON object but may include markdown fences, preamble text, or malformed wrapping.
Extract and return only the cleaned JSON object.
Return ONLY a valid JSON object. No markdown. No code fences. No preamble.

Raw response:
${rawResponse}`;

export const buildValidationPrompt = (extractions: ExtractionRow[]): string => {
  const today = new Date().toISOString().slice(0, 10);

  const summary = extractions.map((extraction) => ({
    documentType: extraction.document_type,
    documentName: extraction.document_name,
    applicableRole: extraction.applicable_role,
    holderName: extraction.holder_name,
    dateOfBirth: extraction.date_of_birth,
    sirbNumber: extraction.sirb_number,
    passportNumber: extraction.passport_number,
    confidence: extraction.confidence,
    isExpired: extraction.is_expired === 1,
    daysUntilExpiry: extraction.days_until_expiry,
    flags: parseJsonText<unknown[]>(extraction.flags_json, []),
    validity: parseJsonText<Record<string, unknown> | null>(extraction.validity_json, null),
    medicalData: parseJsonText<Record<string, unknown> | null>(
      extraction.medical_data_json,
      null,
    ),
  }));

  return `You are a maritime compliance officer reviewing a seafarer's complete certification dossier for a Manning Agency.

Today's date: ${today}

Use the structured document summary below as the source of truth:
{
  "documents": ${JSON.stringify(summary, null, 2)}
}

Perform these checks in order:
1. Holder identity consistency: are fullName, dateOfBirth, sirbNumber, passportNumber consistent across all documents? List any discrepancies.
2. Role determination: based on document types and applicableRole fields, is this a DECK or ENGINE officer?
3. Required documents present: for the detected role (DECK or ENGINE), list expected STCW core certificates and flag any that are missing from the dossier.
4. Expiry analysis: list all documents expiring within 90 days; list all already expired; compute overall expiry risk.
5. Medical fitness: check PEME and DRUG_TEST results; flag UNFIT or POSITIVE findings as CRITICAL.
6. Cross-document flag review: aggregate all flags from individual extractions; escalate patterns.
7. Overall compliance scoring: assign 0–100 based on expired docs = -20 each, missing required = -15 each, CRITICAL flags = -10 each, LOW confidence docs = -5 each; cap at 0 minimum.
8. Overall status: APPROVED (score >= 80, no CRITICAL flags), CONDITIONAL (50–79 or non-critical flags), REJECTED (score < 50 or any CRITICAL medical/identity flag).

Return ONLY a valid JSON object. No markdown. No code fences. No preamble.

{
  "holderProfile": {
    "fullName": "string or null",
    "dateOfBirth": "string or null",
    "sirbNumber": "string or null",
    "passportNumber": "string or null",
    "detectedRole": "DECK | ENGINE | BOTH | N/A | UNKNOWN",
    "nationality": "string or null"
  },
  "consistencyChecks": [
    {
      "field": "string",
      "status": "CONSISTENT | INCONSISTENT | MISSING",
      "message": "string"
    }
  ],
  "missingDocuments": ["string"],
  "expiringDocuments": [
    {
      "documentType": "string",
      "documentName": "string or null",
      "dateOfExpiry": "string or null",
      "daysUntilExpiry": 0,
      "severity": "CRITICAL | HIGH | MEDIUM | LOW"
    }
  ],
  "medicalFlags": [
    {
      "severity": "CRITICAL | HIGH | MEDIUM | LOW",
      "message": "string",
      "sourceDocument": "string or null"
    }
  ],
  "overallStatus": "APPROVED | CONDITIONAL | REJECTED",
  "overallScore": 0,
  "summary": "string",
  "recommendations": ["string"]
}`;
};
