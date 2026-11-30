import { randomInt } from "crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const CODE_LENGTH = 7; // 62^7 ≈ 3.5 trillion combinations

// Paths a custom alias must never take over.
const RESERVED = new Set(["links", "api", "admin", "login", "dashboard", "health", "favicon.ico"]);

export function generateCode(length = CODE_LENGTH): string {
  let code = "";
  for (let i = 0; i < length; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export function isValidAlias(alias: string): boolean {
  return /^[A-Za-z0-9_-]{3,32}$/.test(alias) && !RESERVED.has(alias.toLowerCase());
}

export function normalizeUrl(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 2048) return null;
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}
