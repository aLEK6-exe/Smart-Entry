// Signed QR token (FRD-01, FRD-02, §6.1) and the first three steps of the
// offline scan decision (§6.3 steps 1-3). Pure functions: no I/O, no Node APIs.
//
// Wire format v1 (binary, then base64url without padding):
//
//   offset  size  field
//   0       1     version = 1
//   1       1     kid (1..255)
//   2       1     flags: bit 0 = "entries" field follows; other bits must be 0
//   3       16    event_id  (UUID bytes)
//   19      16    ticket_id (UUID bytes)
//   35      2     entries (uint16, big-endian), present only when entries > 1
//   ...     64    Ed25519 signature
//
// The signature covers SIGN_CONTEXT || every byte before the signature.
// Single-entry tickets: 99 bytes = 132 chars. Group passes: 101 bytes = 135 chars.
// No personal data is encoded (FRD-02).

import { ed25519 } from "@noble/curves/ed25519.js";
import {
  base64urlDecode,
  base64urlEncode,
  bytesToUuid,
  isUuid,
  uuidToBytes,
} from "@/lib/encoding";

export const TOKEN_VERSION = 1;
/** NFR-03: events up to 10,000 entries. A single pass can never exceed that. */
export const MAX_ENTRIES = 10_000;

// Domain separation: signed but never transmitted. Event packs (SCN-16) will use
// a different context, so a signature made for one purpose cannot be replayed
// for the other.
const SIGN_CONTEXT = new TextEncoder().encode("smartentry/ticket/v1");

const FLAG_HAS_ENTRIES = 0b0000_0001;
const HEADER_LEN = 3;
const UUID_LEN = 16;
const BASE_PAYLOAD_LEN = HEADER_LEN + UUID_LEN * 2; // 35
const ENTRIES_LEN = 2;
const SIGNATURE_LEN = 64;
const MAX_TOKEN_CHARS = 200;

export type TicketClaims = {
  eventId: string;
  ticketId: string;
  /** The ticket's entry allowance (D11). 1 for a normal ticket. */
  entries: number;
};

export type TokenSigner = {
  kid: number;
  secretKey: Uint8Array;
};

export type VerifyOptions = {
  /** Public keys by kid. This is all a scanner ever holds. */
  keys: ReadonlyMap<number, Uint8Array>;
  /** The event selected on the scanner. When given, other events are rejected. */
  eventId?: string;
};

/**
 * malformed      -> §6.3 step 1 (red: invalid)
 * unknown_kid    -> §6.3 step 2 (red: forged)
 * bad_signature  -> §6.3 step 2 (red: forged)
 * wrong_event    -> §6.3 step 3 (red: wrong event); validly signed, other event
 */
export type TokenFailure =
  | "malformed"
  | "unknown_kid"
  | "bad_signature"
  | "wrong_event";

export type VerifyResult =
  | { ok: true; kid: number; claims: TicketClaims }
  | { ok: false; reason: TokenFailure };

function signedMessage(payload: Uint8Array): Uint8Array {
  const message = new Uint8Array(SIGN_CONTEXT.length + payload.length);
  message.set(SIGN_CONTEXT, 0);
  message.set(payload, SIGN_CONTEXT.length);
  return message;
}

function fail(reason: TokenFailure): VerifyResult {
  return { ok: false, reason };
}

export function signTicketToken(claims: TicketClaims, signer: TokenSigner): string {
  if (!Number.isInteger(signer.kid) || signer.kid < 1 || signer.kid > 255) {
    throw new RangeError("kid must be an integer from 1 to 255");
  }
  if (!isUuid(claims.eventId) || !isUuid(claims.ticketId)) {
    throw new TypeError("eventId and ticketId must be UUIDs");
  }
  if (
    !Number.isInteger(claims.entries) ||
    claims.entries < 1 ||
    claims.entries > MAX_ENTRIES
  ) {
    throw new RangeError(`entries must be an integer from 1 to ${MAX_ENTRIES}`);
  }

  const hasEntries = claims.entries > 1;
  const payload = new Uint8Array(BASE_PAYLOAD_LEN + (hasEntries ? ENTRIES_LEN : 0));
  payload[0] = TOKEN_VERSION;
  payload[1] = signer.kid;
  payload[2] = hasEntries ? FLAG_HAS_ENTRIES : 0;
  payload.set(uuidToBytes(claims.eventId), HEADER_LEN);
  payload.set(uuidToBytes(claims.ticketId), HEADER_LEN + UUID_LEN);
  if (hasEntries) {
    payload[BASE_PAYLOAD_LEN] = claims.entries >> 8;
    payload[BASE_PAYLOAD_LEN + 1] = claims.entries & 0xff;
  }

  const signature = ed25519.sign(signedMessage(payload), signer.secretKey);
  const token = new Uint8Array(payload.length + SIGNATURE_LEN);
  token.set(payload, 0);
  token.set(signature, payload.length);
  return base64urlEncode(token);
}

export function verifyTicketToken(token: string, options: VerifyOptions): VerifyResult {
  // Step 1: structure. Everything here is checked before any crypto.
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_CHARS) {
    return fail("malformed");
  }
  const raw = base64urlDecode(token);
  // One canonical text form per token: re-encoding must give the same string.
  if (raw === null || base64urlEncode(raw) !== token) {
    return fail("malformed");
  }
  if (raw.length < BASE_PAYLOAD_LEN + SIGNATURE_LEN) {
    return fail("malformed");
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const version = view.getUint8(0);
  const kid = view.getUint8(1);
  const flags = view.getUint8(2);
  if (version !== TOKEN_VERSION || kid === 0 || (flags & ~FLAG_HAS_ENTRIES) !== 0) {
    return fail("malformed");
  }

  const hasEntries = (flags & FLAG_HAS_ENTRIES) !== 0;
  const payloadLen = BASE_PAYLOAD_LEN + (hasEntries ? ENTRIES_LEN : 0);
  if (raw.length !== payloadLen + SIGNATURE_LEN) {
    return fail("malformed");
  }

  let entries = 1;
  if (hasEntries) {
    entries = view.getUint16(BASE_PAYLOAD_LEN, false);
    // "entries" is omitted for 1, so an explicit 1 is not canonical.
    if (entries < 2 || entries > MAX_ENTRIES) {
      return fail("malformed");
    }
  }

  // Step 2: key and signature.
  const publicKey = options.keys.get(kid);
  if (publicKey === undefined) {
    return fail("unknown_kid");
  }
  const payload = raw.subarray(0, payloadLen);
  const signature = raw.subarray(payloadLen);
  let valid = false;
  try {
    valid = ed25519.verify(signature, signedMessage(payload), publicKey);
  } catch {
    valid = false;
  }
  if (!valid) {
    return fail("bad_signature");
  }

  const claims: TicketClaims = {
    eventId: bytesToUuid(raw.subarray(HEADER_LEN, HEADER_LEN + UUID_LEN)),
    ticketId: bytesToUuid(
      raw.subarray(HEADER_LEN + UUID_LEN, HEADER_LEN + UUID_LEN * 2),
    ),
    entries,
  };

  // Step 3: event match. After the signature, so a forged token for another
  // event is reported as forged, not as "wrong event".
  if (
    options.eventId !== undefined &&
    claims.eventId !== options.eventId.toLowerCase()
  ) {
    return fail("wrong_event");
  }

  return { ok: true, kid, claims };
}
