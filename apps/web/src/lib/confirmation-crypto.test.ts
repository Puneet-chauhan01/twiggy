import { afterEach, describe, expect, it } from "vitest";
import { decryptConfirmationId, encryptConfirmationId } from "./confirmation-crypto";

describe("confirmation-crypto (AES-256-GCM)", () => {
  const originalKey = process.env.CONFIRMATION_ENCRYPTION_KEY;

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.CONFIRMATION_ENCRYPTION_KEY;
    } else {
      process.env.CONFIRMATION_ENCRYPTION_KEY = originalKey;
    }
  });

  it("encrypts and decrypts a confirmation ID bound to conversation AAD", () => {
    process.env.CONFIRMATION_ENCRYPTION_KEY = "test-secret-key-for-unit-tests-only";
    const raw = "cfm_abc123def456";
    const encrypted = encryptConfirmationId(raw, "conv-1");

    expect(encrypted).not.toContain(raw);
    expect(encrypted.split(":")).toHaveLength(3);
    expect(decryptConfirmationId(encrypted, "conv-1")).toBe(raw);
  });

  it("fails closed when decrypted with a different conversation AAD", () => {
    process.env.CONFIRMATION_ENCRYPTION_KEY = "test-secret-key-for-unit-tests-only";
    const encrypted = encryptConfirmationId("cfm_secret", "conv-1");
    expect(() => decryptConfirmationId(encrypted, "conv-2")).toThrow();
  });

  it("fails closed when ciphertext is tampered", () => {
    process.env.CONFIRMATION_ENCRYPTION_KEY = "test-secret-key-for-unit-tests-only";
    const encrypted = encryptConfirmationId("cfm_secret", "conv-1");
    const [iv, tag, ct] = encrypted.split(":");
    const tampered = `${iv}:${tag}:ff${ct!.slice(2)}`;
    expect(() => decryptConfirmationId(tampered, "conv-1")).toThrow();
  });

  it("fails closed when CONFIRMATION_ENCRYPTION_KEY is missing", () => {
    delete process.env.CONFIRMATION_ENCRYPTION_KEY;
    expect(() => encryptConfirmationId("cfm_secret", "conv-1")).toThrow(
      /CONFIRMATION_ENCRYPTION_KEY/
    );
  });
});
