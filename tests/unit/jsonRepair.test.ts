import fs from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { extractJson, repairWithLLM } from "../../src/utils/jsonRepair.js";
import type { LLMProvider } from "../../src/types/index.js";

const fixturePath = (fileName: string): string =>
  path.resolve(process.cwd(), "tests/fixtures/llm-responses", fileName);

const readFixture = (fileName: string): string =>
  fs.readFileSync(fixturePath(fileName), "utf8").replace(/\r\n/g, "\n");

const pemeResponse = readFixture("peme-response.json");
const withMarkdownFence = readFixture("with-markdown-fence.txt");
const withPreamble = readFixture("with-preamble.txt");
const unparseable = readFixture("unparseable.txt");

describe("extractJson", () => {
  it("returns clean JSON objects unchanged", () => {
    expect(extractJson(pemeResponse)).toBe(pemeResponse.trim());
  });

  it("extracts JSON wrapped in markdown fences", () => {
    expect(extractJson(withMarkdownFence)).toBe(
      '{\n  "result": "ok",\n  "nested": {\n    "value": 1\n  }\n}',
    );
  });

  it("extracts JSON preceded by explanatory text", () => {
    expect(extractJson(withPreamble)).toBe(
      '{\n  "result": "ok",\n  "nested": {\n    "value": 2\n  }\n}',
    );
  });

  it("extracts JSON when both a preamble and markdown fences are present", () => {
    const raw = `The structured result is below:\n${withMarkdownFence}`;

    expect(extractJson(raw)).toBe(
      '{\n  "result": "ok",\n  "nested": {\n    "value": 1\n  }\n}',
    );
  });

  it("finds the outermost braces for deeply nested JSON", () => {
    const raw =
      'prefix {"documentType":"COC","detection":{"confidence":"HIGH","holder":{"name":"Jane Doe"}}} suffix';

    expect(extractJson(raw)).toBe(
      '{"documentType":"COC","detection":{"confidence":"HIGH","holder":{"name":"Jane Doe"}}}',
    );
  });

  it("returns null for an empty string", () => {
    expect(extractJson("")).toBe(null);
  });

  it("returns null when no braces exist", () => {
    expect(extractJson("not json at all")).toBe(null);
  });

  it("returns null when multiple top-level JSON objects are present", () => {
    const raw = '{"first":true}\n{"second":false}';

    expect(extractJson(raw)).toBe(null);
  });

  it("returns null when the extracted brace range is not valid JSON", () => {
    expect(extractJson(`prefix { invalid json } suffix ${unparseable}`)).toBe(null);
  });
});

describe("repairWithLLM", () => {
  it("returns repaired JSON extracted from the LLM response", async () => {
    const extractDocument = vi.fn(async () => ({
      rawText: 'Here is the cleaned payload: {"fixed":true}',
      parsedJson: null,
      durationMs: 12,
    }));

    const llm: LLMProvider = {
      extractDocument,
      validateDocuments: vi.fn(),
      isHealthy: vi.fn(),
    };

    const result = await repairWithLLM("broken response", llm, 30000);

    expect(result).toBe('{"fixed":true}');
    expect(extractDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        base64Data: "",
        mimeType: "image/png",
        timeoutMs: 30000,
      }),
    );
  });

  it("returns null when the repair response still has no valid JSON", async () => {
    const llm: LLMProvider = {
      extractDocument: vi.fn(async () => ({
        rawText: "still broken",
        parsedJson: null,
        durationMs: 8,
      })),
      validateDocuments: vi.fn(),
      isHealthy: vi.fn(),
    };

    await expect(repairWithLLM("broken response", llm, 30000)).resolves.toBe(null);
  });
});
