import { describe, expect, it } from "vitest";
import {
  extractBearerToken,
  generateApiToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "./crypto.js";

describe("crypto utilities", () => {
  it("hashes and verifies passwords with scrypt", () => {
    const hash = hashPassword("super-secret-password");
    expect(hash).toContain(":");
    expect(verifyPassword("super-secret-password", hash)).toBe(true);
    expect(verifyPassword("wrong-password", hash)).toBe(false);
    expect(verifyPassword("super-secret-password", "malformed")).toBe(false);
  });

  it("generates unique opaque tokens and deterministic SHA-256 hashes", () => {
    const a = generateApiToken();
    const b = generateApiToken();
    expect(a.token.startsWith("twg_")).toBe(true);
    expect(a.token).not.toBe(b.token);
    expect(hashToken(a.token)).toBe(a.tokenHash);
    expect(a.tokenHash).not.toBe(a.token);
  });

  it("extracts bearer tokens cleanly", () => {
    expect(extractBearerToken("Bearer twg_abc123")).toBe("twg_abc123");
    expect(extractBearerToken("bearer twg_abc123")).toBe("twg_abc123");
    expect(extractBearerToken("Basic abc")).toBeNull();
    expect(extractBearerToken("Bearer")).toBeNull();
    expect(extractBearerToken(undefined)).toBeNull();
  });
});
