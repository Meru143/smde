import { describe, expect, it } from "vitest";

import { sha256 } from "../../src/utils/hash.js";

describe("sha256", () => {
  it("returns a consistent hash for the same buffer", () => {
    const buffer = Buffer.from("seafarer-document");

    expect(sha256(buffer)).toBe(sha256(buffer));
  });

  it("returns different hashes for different buffers", () => {
    const first = Buffer.from("passport");
    const second = Buffer.from("sirb");

    expect(sha256(first)).not.toBe(sha256(second));
  });

  it("returns a consistent hash for an empty buffer", () => {
    const empty = Buffer.alloc(0);

    expect(sha256(empty)).toBe(sha256(empty));
  });

  it("returns a 64-character hexadecimal digest", () => {
    const hash = sha256(Buffer.from("certificate"));

    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });
});
