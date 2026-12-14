import "dotenv/config";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// AES-256-GCM for stored account passwords. The key is
// CREDENTIALS_KEY in .env (64 hex characters). Values are stored as
// "iv:tag:ciphertext" in base64.

function key(): Buffer {
  const hex = process.env.CREDENTIALS_KEY ?? "";

  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    throw new Error("CREDENTIALS_KEY in .env must be 64 hex characters");
  }

  return Buffer.from(hex, "hex");
}

export function encrypt(text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);

  return [iv, cipher.getAuthTag(), data].map(b => b.toString("base64")).join(":");
}

export function decrypt(stored: string): string {
  const [iv, tag, data] = stored.split(":").map(part => Buffer.from(part, "base64"));

  if (!iv || !tag || !data) throw new Error("Malformed encrypted value");

  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);

  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

// Meets common password rules: upper, lower, digit and symbol
export function generatePassword(): string {
  const base = randomBytes(12).toString("base64url").replace(/[-_]/g, "x");
  return `${base}Aa1!`;
}
