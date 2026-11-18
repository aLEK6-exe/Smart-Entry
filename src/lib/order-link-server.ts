import "server-only";

import { parsePublicKeyRing, parseSecretKey } from "./keys";
import { signOrderToken, type OrderLinkSigner } from "./order-link";

// The signing key of the order link (step 2.4), read HERE and nowhere else: the same key pair as
// the ticket QRs (spike A, `npm run keys:gen`), the same kid rotation, a different SIGN_CONTEXT —
// see order-link.ts's header. Everything in this file is server-only, so nothing a page can
// bundle reaches the private key; the spike pages are the only other reader of SIGNING_PRIVATE_KEY
// and they are dev-only behind SPIKE_PAGES.
//
// A missing or malformed key is NULL, never a thrown error: a build without keys loses the
// confirmation's link block and 404s the status page's tokens, but the buyer's order, the payment
// and the proof upload all stand — the link is an extra door, not a load-bearing one. parseSecretKey
// throws on garbage, so its error is caught here and reads as "no key", the same honest degrade.
// No error ever shows the key's value (the same rule secret.ts pins for SUPABASE_SECRET_KEY).

/** The signer for order links, or null when this server has no usable key. */
export function orderLinkSigner(): OrderLinkSigner | null {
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
 * The public ring the order page verifies tokens with: the same NEXT_PUBLIC_SIGNING_PUBLIC_KEYS the
 * scanner holds, parsed with the same helper. Bad entries are skipped by the parser and simply
 * never match; the page treats every unverifiable token the same way (one 404), so a malformed
 * ring is indistinguishable from a wrong token — degraded, not broken.
 */
export function orderLinkKeys(): ReadonlyMap<number, Uint8Array> {
  return parsePublicKeyRing(process.env.NEXT_PUBLIC_SIGNING_PUBLIC_KEYS ?? "").keys;
}

/** The signed token for one order, or null when this server cannot sign (see orderLinkSigner). */
export function orderLinkToken(orderId: string): string | null {
  const signer = orderLinkSigner();
  if (signer === null) return null;
  try {
    return signOrderToken(orderId, signer);
  } catch {
    // A non-UUID cannot happen from the action (readOrderResult checked the shape), but the
    // degrade is the same either way: no link, no failure of the order.
    return null;
  }
}
