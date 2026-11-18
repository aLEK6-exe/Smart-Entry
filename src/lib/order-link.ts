// Signed magic link for a buyer's order (step 2.4, ORD-05, AUTH-05): the buyer has no account
// (D7), so the order-status page hangs off a URL that carries its own proof of validity — a token
// that names the order and nothing else, signed with the same Ed25519 key pair as the ticket QRs
// (spike A), the same kid and rotation, but under a DIFFERENT SIGN_CONTEXT, so a signature made for
// one purpose can never be replayed as the other — the exact future ticket-token.ts's header wrote
// down. Pure functions: no I/O, no Node APIs, testable without a server.
//
// Wire format v1 (binary, then base64url without padding), mirroring the ticket token's shape so
// the two formats read the same way:
//
//   offset  size  field
//   0       1     version = 1
//   1       1     kid (1..255)
//   2      1     reserved = 0 (must be 0; a later version can give it meaning)
//   3       16    order_id (UUID bytes)
//   ...     64    Ed25519 signature over SIGN_CONTEXT || every byte before the signature
//
// 83 bytes = 111 chars. No personal data is encoded: the order id alone, which reads only what
// the status page shows — never the buyer's name, e-mail or reference.
//
// THE TOKEN NEVER EXPIRES, on purpose: it is not a secret that opens anything, it is a link to a
// page that says where an order stands, and a buyer who saved it must find it working the day of
// the event. A later step may add an age check at read time (the format has room: the reserved
// byte, a version 2) when the e-mail flow of 2.7 can hand out fresh links. Until then there is
// nothing to re-send, and an expiring link with no way to replace it is the buyer locked out of
// their own order.

import { ed25519 } from "@noble/curves/ed25519.js";
import { base64urlDecode, base64urlEncode, isUuid, uuidToBytes, bytesToUuid } from "@/lib/encoding";

export const ORDER_TOKEN_VERSION = 1;

// Domain separation: signed but never transmitted. A ticket QR and an order link share the key
// pair but can never stand in for each other (see the header).
const SIGN_CONTEXT = new TextEncoder().encode("smartentry/order-link/v1");

const RESERVED = 0;
const HEADER_LEN = 3;
const UUID_LEN = 16;
const PAYLOAD_LEN = HEADER_LEN + UUID_LEN; // 19
const SIGNATURE_LEN = 64;
const MAX_TOKEN_CHARS = 200;

/** Same shape as the ticket signer: the kid the public ring will know, and the secret key. */
export type OrderLinkSigner = {
  kid: number;
  secretKey: Uint8Array;
};

/** The public keys by kid, the same ring the scanner holds. */
export type OrderLinkVerifyOptions = {
  keys: ReadonlyMap<number, Uint8Array>;
};

/**
 * malformed     -> not a token this format knows, or a tampered length
 * unknown_kid    -> the kid is not in the ring (a key that was rotated away, or a forger)
 * bad_signature  -> signed by nobody this ring knows
 */
export type OrderTokenFailure = "malformed" | "unknown_kid" | "bad_signature";

export type OrderTokenResult =
  | { ok: true; kid: number; orderId: string }
  | { ok: false; reason: OrderTokenFailure };

function signedMessage(payload: Uint8Array): Uint8Array {
  const message = new Uint8Array(SIGN_CONTEXT.length + payload.length);
  message.set(SIGN_CONTEXT, 0);
  message.set(payload, SIGN_CONTEXT.length);
  return message;
}

function fail(reason: OrderTokenFailure): OrderTokenResult {
  return { ok: false, reason };
}

/** Signs one order into a link token. Throws, like the ticket signer, on a caller's own mistake. */
export function signOrderToken(orderId: string, signer: OrderLinkSigner): string {
  if (!Number.isInteger(signer.kid) || signer.kid < 1 || signer.kid > 255) {
    throw new RangeError("kid must be an integer from 1 to 255");
  }
  if (!isUuid(orderId)) {
    throw new TypeError("orderId must be a UUID");
  }

  const payload = new Uint8Array(PAYLOAD_LEN);
  payload[0] = ORDER_TOKEN_VERSION;
  payload[1] = signer.kid;
  payload[2] = RESERVED;
  payload.set(uuidToBytes(orderId), HEADER_LEN);

  const signature = ed25519.sign(signedMessage(payload), signer.secretKey);
  const token = new Uint8Array(PAYLOAD_LEN + SIGNATURE_LEN);
  token.set(payload, 0);
  token.set(signature, PAYLOAD_LEN);
  return base64urlEncode(token);
}

/**
 * Reads a link token back. Structure first, then crypto — and the one answer the page gives for
 * every failure is the same 404, so no guesser learns WHY a guess failed.
 */
export function verifyOrderToken(token: string, options: OrderLinkVerifyOptions): OrderTokenResult {
  // Structure. Everything here is checked before any crypto.
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_CHARS) {
    return fail("malformed");
  }
  const raw = base64urlDecode(token);
  // One canonical text form per token: re-encoding must give the same string.
  if (raw === null || base64urlEncode(raw) !== token) {
    return fail("malformed");
  }
  if (raw.length !== PAYLOAD_LEN + SIGNATURE_LEN) {
    return fail("malformed");
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const version = view.getUint8(0);
  const kid = view.getUint8(1);
  const reserved = view.getUint8(2);
  if (version !== ORDER_TOKEN_VERSION || kid === 0 || reserved !== 0) {
    return fail("malformed");
  }

  // Crypto: the kid must be one the ring knows, then the signature must be the key's own.
  const publicKey = options.keys.get(kid);
  if (publicKey === undefined) {
    return fail("unknown_kid");
  }
  const signature = raw.subarray(PAYLOAD_LEN);
  const payload = raw.subarray(0, PAYLOAD_LEN);
  if (!ed25519.verify(signature, signedMessage(payload), publicKey)) {
    return fail("bad_signature");
  }

  return { ok: true, kid, orderId: bytesToUuid(payload.subarray(HEADER_LEN)) };
}

/** `/order/{token}`: the Spanish path; `pageUrl` prefixes it with the locale it is told to. */
export function orderLinkPath(token: string): string {
  return `/order/${token}`;
}
