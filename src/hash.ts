import { createHash, timingSafeEqual } from "node:crypto";

/** A parsed Paynow message: lowercase keys, URL-decoded values, original field order. */
export type PaynowFields = Record<string, string>;

/**
 * Paynow hash: SHA512 (uppercase hex) of every value joined in order (no keys,
 * no "hash" field) with the integration key appended. Values must be raw,
 * not URL-encoded.
 */
export function buildHash(values: readonly string[], integrationKey: string): string {
  return createHash("sha512")
    .update(values.join("") + integrationKey, "utf8")
    .digest("hex")
    .toUpperCase();
}

/**
 * Turns "a=1&b=2" into { a: "1", b: "2" } (lowercase keys, URL-decoded values).
 * Object key order is preserved, which matters for hash checking.
 */
export function parseMessage(text: string): PaynowFields {
  const fields: PaynowFields = {};
  for (const [key, value] of new URLSearchParams(text)) {
    fields[key.toLowerCase()] = value;
  }
  return fields;
}

/**
 * True only if the message's hash matches the one we compute ourselves.
 * Use this on EVERY message from Paynow (replies, webhooks, polls).
 */
export function verifyHash(fields: PaynowFields, integrationKey: string): boolean {
  if (!fields.hash) return false;
  const values = Object.entries(fields)
    .filter(([key]) => key !== "hash")
    .map(([, value]) => value);
  const expected = Buffer.from(buildHash(values, integrationKey));
  const received = Buffer.from(String(fields.hash).toUpperCase());
  // Constant-time comparison; lengths must match first or timingSafeEqual throws
  return expected.length === received.length && timingSafeEqual(expected, received);
}
