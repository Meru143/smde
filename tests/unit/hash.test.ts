import { describe, expect, it } from "vitest";

import { sha256 } from "../../src/utils/hash.js";

describe("sha256", () => {
  it("returns the expected digest for hello", () => {
    expect(sha256(Buffer.from("hello"))).toBe(
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    );
  });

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
});
