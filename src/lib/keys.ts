// Key parsing helpers. Pure functions, safe in the browser (scanner) and on the server.
//
// Secret key (server only): 32 bytes, base64url, env SIGNING_PRIVATE_KEY.
// Public key ring (scanner): "kid:base64url" entries separated by commas, spaces or
// new lines, e.g.  1:AbC...  or  1:AbC...,2:XyZ...

import { base64urlDecode } from "@/lib/encoding";

export const ED25519_KEY_LEN = 32;

export function parseSecretKey(text: string): Uint8Array {
  const bytes = base64urlDecode(text.trim());
  if (bytes === null || bytes.length !== ED25519_KEY_LEN) {
    throw new Error(
      `SIGNING_PRIVATE_KEY must be ${ED25519_KEY_LEN} bytes encoded as base64url`,
    );
  }
  return bytes;
}

export type KeyRing = {
  keys: Map<number, Uint8Array>;
  /** One human-readable message per bad entry. Good entries are still returned. */
  errors: string[];
};

export function parsePublicKeyRing(text: string): KeyRing {
  const keys = new Map<number, Uint8Array>();
  const errors: string[] = [];

  for (const entry of text.split(/[\s,;]+/)) {
    if (entry === "") {
      continue;
    }
    const match = /^(\d{1,3}):([A-Za-z0-9_-]+)$/.exec(entry);
    if (match === null) {
      errors.push(`"${entry.slice(0, 24)}": expected kid:key`);
      continue;
    }
    const kid = Number(match[1]);
    if (kid < 1 || kid > 255) {
      errors.push(`kid ${kid}: must be 1 to 255`);
      continue;
    }
    const bytes = base64urlDecode(match[2] ?? "");
    if (bytes === null || bytes.length !== ED25519_KEY_LEN) {
      errors.push(`kid ${kid}: key must be ${ED25519_KEY_LEN} bytes, base64url`);
      continue;
    }
    if (keys.has(kid)) {
      errors.push(`kid ${kid}: listed twice`);
      continue;
    }
    keys.set(kid, bytes);
  }

  return { keys, errors };
}
