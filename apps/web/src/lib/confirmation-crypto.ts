import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

function getEncryptionKey(): Buffer {
  const secret = process.env.CONFIRMATION_ENCRYPTION_KEY;
  if (!secret || secret.trim().length < 16) {
    throw new Error(
      "CONFIRMATION_ENCRYPTION_KEY is not configured (minimum 16 characters required)."
    );
  }
  return createHash("sha256").update(secret.trim()).digest();
}

/**
 * Encrypts a raw checkout confirmation ID with AES-256-GCM, bound to the
 * originating conversation via Additional Authenticated Data (AAD).
 * Output format: `<ivHex>:<authTagHex>:<ciphertextHex>`.
 */
export function encryptConfirmationId(confirmationId: string, aad: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));

  const encrypted = Buffer.concat([cipher.update(confirmationId, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts a confirmation ID encrypted with `encryptConfirmationId`.
 * Fails closed (throws) on tampering, wrong AAD, malformed format, or missing key.
 */
export function decryptConfirmationId(payload: string, aad: string): string {
  const parts = payload.split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted confirmation payload.");
  }
  const [ivHex, authTagHex, ciphertextHex] = parts;
  if (!ivHex || !authTagHex || !ciphertextHex) {
    throw new Error("Malformed encrypted confirmation payload.");
  }

  const key = getEncryptionKey();
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const ciphertext = Buffer.from(ciphertextHex, "hex");

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}
