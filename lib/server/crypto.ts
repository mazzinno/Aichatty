// Encryption for secrets stored in MongoDB (provider API keys).
// AES-256-GCM with a key derived from the ENCRYPTION_KEY env var. Without
// that key a database dump doesn't reveal the API keys.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export class EncryptionNotConfigured extends Error {}

export function encryptionReady(): boolean {
  return (process.env.ENCRYPTION_KEY?.length ?? 0) >= 16;
}

function key(): Buffer {
  if (!encryptionReady()) {
    throw new EncryptionNotConfigured("Set ENCRYPTION_KEY (at least 16 characters) in the environment to store API keys.");
  }
  return createHash("sha256").update(process.env.ENCRYPTION_KEY!).digest();
}

export function encrypt(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

/** Throws if the payload was encrypted with a different ENCRYPTION_KEY. */
export function decrypt(payload: string): string {
  const [version, iv, tag, data] = payload.split(":");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Unknown encrypted format");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

/**
 * "gsk_abcdef…wxyz" → "gsk_••••wxyz", safe to show in the UI. Short keys get
 * no hint at all, since prefix + last 4 characters would reveal most of them.
 */
export function keyHint(secret: string): string {
  if (secret.length < 16) return "••••";
  const prefix = /^[a-z]{2,4}[-_]/i.exec(secret)?.[0] ?? "";
  return `${prefix}••••${secret.slice(-4)}`;
}
