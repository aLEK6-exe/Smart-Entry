import "server-only";

import { parsePublicKeyRing, parseSecretKey } from "./keys";
import type { TokenSigner } from "./ticket-token";

// The signing key of the TICKET QRs (spike A wrote the wire format and `npm run keys:gen`; 2.6
// issues the rows it will sign), read HERE and nowhere else: the same key pair and the same kid
// rotation as the order links (order-link-server.ts), the same SIGNING_PRIVATE_KEY, a different
// SIGN_CONTEXT — see ticket-token.ts's header. Everything in this file is server-only, so nothing
// a page can bundle reaches the private key.
//
// A missing or malformed key is NULL, never a thrown error — BUT unlike the order link, the ticket
// IS load-bearing: approve_order takes the kid and issues the rows the QRs will be minted from, so
// the approval action REFUSES when there is no signer rather than issuing unsigned-able tickets.
// The degrade is the organizer's "something went wrong, try again" and the server log is where the
// answer lives; 2.7's pages and 3.2's event pack mint tokens only when a signer exists. No error
// ever shows the key's value (the same rule secret.ts pins for SUPABASE_SECRET_KEY).

/** The signer for ticket tokens, or null when this server has no usable key. */
export function ticketSigner(): TokenSigner | null {
  const kidText = process.env.SIGNING_KID ?? "1";
  const secretText = process.env.SIGNING_PRIVATE_KEY;
  if (secretText === undefined || secretText === "") return null;
  const kid = Number(kidText);
  if (!Number.isInteger(kid) || kid < 1 || kid > 255) return null;
  try {
    return { kid, secretKey: parseSecretKey(secretText) };
  } catch {
    return null;
  }
}

/**
 * The public ring the TICKET page verifies tokens with: the same NEXT_PUBLIC_SIGNING_PUBLIC_KEYS the
 * scanner and the order page's ring share, parsed with the same helper (order-link-server.ts's
 * orderLinkKeys is its twin — one ring, two doors). Bad entries are skipped by the parser and never
 * match; the page gives ONE answer for every unverifiable token, so a malformed ring is
 * indistinguishable from a wrong token — degraded, not broken.
 */
export function ticketPublicKeys(): ReadonlyMap<number, Uint8Array> {
  return parsePublicKeyRing(process.env.NEXT_PUBLIC_SIGNING_PUBLIC_KEYS ?? "").keys;
}
