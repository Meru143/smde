import { describe, expect, it } from "vitest";

import {
  buildLowConfidenceRetryPrompt,
  buildRepairPrompt,
  buildValidationPrompt,
  EXTRACTION_PROMPT,
  PROMPT_VERSION,
} from "../../src/utils/prompts.js";
import type { ExtractionRow } from "../../src/types/index.js";

const sampleExtraction = (): ExtractionRow => ({
  id: "ext-1",
  session_id: "session-1",
  file_name: "COC_Salonoy.jpg",
  file_hash: "abc123",
  document_type: "COC",
  document_name: "Certificate of Competency",
  applicable_role: "DECK",
  category: "CERTIFICATION",
  confidence: "HIGH",
  holder_name: "Francisco J. Salonoy",
  date_of_birth: "12/03/1988",
  sirb_number: "C0869326",
  passport_number: "P12345",
  fields_json: '[{"key":"license_number","value":"123"}]',
  validity_json:
    '{"dateOfIssue":"01/01/2024","dateOfExpiry":"01/01/2029","isExpired":false,"daysUntilExpiry":1000}',
  compliance_json:
    '{"issuingAuthority":"MARINA","regulationReference":"STCW II/1","imoModelCourse":null,"recognizedAuthority":true,"limitations":null}',
  medical_data_json:
    '{"fitnessResult":"N/A","drugTestResult":"N/A","restrictions":null,"specialNotes":null,"expiryDate":null}',
  flags_json: '[{"severity":"LOW","message":"No issues"}]',
  detection_reason: "Matched COC header and authority markings.",
  summary: "Confirms competency.",
  raw_llm_response: "{}",
  processing_time_ms: 100,
  status: "COMPLETE",
  error_code: null,
  is_expired: 0,
  days_until_expiry: 1000,
  prompt_version: "v1",
  created_at: "2026-03-17T08:40:00Z",
});

describe("prompt constants", () => {
  it("exports the canonical extraction prompt and version", () => {
    expect(PROMPT_VERSION).toBe("v1");
    expect(EXTRACTION_PROMPT).toContain(
      "You are an expert maritime document analyst with deep knowledge of STCW, MARINA, IMO, and international seafarer certification standards.",
    );
    expect(EXTRACTION_PROMPT).toContain(
      "COC | COP_BT | COP_PSCRB | COP_AFF | COP_MEFA | COP_MECA | COP_SSO | COP_SDSD |",
    );
  });

  it("builds a low-confidence retry prompt with filename and MIME type context", () => {
    const prompt = buildLowConfidenceRetryPrompt("PEME_Samoya.pdf", "application/pdf");

    expect(prompt).toContain("File name hint: PEME_Samoya.pdf");
    expect(prompt).toContain("MIME type hint: application/pdf");
    expect(prompt).toContain(EXTRACTION_PROMPT);
  });

  it("builds a repair prompt that requests JSON only", () => {
    const prompt = buildRepairPrompt("broken ```json");

    expect(prompt).toContain("Return ONLY a valid JSON object.");
    expect(prompt).toContain("No markdown");
    expect(prompt).toContain("broken ```json");
  });
});

describe("buildValidationPrompt", () => {
  it("includes the session document summary and ordered compliance checks", () => {
    const prompt = buildValidationPrompt([sampleExtraction()]);

    expect(prompt).toContain(
      "You are a maritime compliance officer reviewing a seafarer's complete certification dossier for a Manning Agency.",
    );
    expect(prompt).toContain('"documentType": "COC"');
    expect(prompt).toContain('"holderName": "Francisco J. Salonoy"');
    expect(prompt).toContain("1. Holder identity consistency");
    expect(prompt).toContain("8. Overall status");
    expect(prompt).toContain("Return ONLY a valid JSON object. No markdown. No code fences. No preamble.");
  });
});
