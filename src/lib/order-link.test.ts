import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { base64urlDecode, base64urlEncode } from "@/lib/encoding";
import { signTicketToken, verifyTicketToken } from "@/lib/ticket-token";
import { orderLinkPath, signOrderToken, verifyOrderToken } from "@/lib/order-link";

const ORDER = "123e4567-e89b-42d3-a456-426614174000";
const OTHER = "0f8fad5b-d9cb-469f-a165-70867728950e";
const EVENT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const TICKET = "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e";

// Byte offsets inside the decoded token (see the format table in order-link.ts).
const OFFSET_VERSION = 0;
const OFFSET_KID = 1;
const OFFSET_RESERVED = 2;
const OFFSET_ORDER = 3;
const OFFSET_SIGNATURE = 19;
const TOKEN_BYTES = 83;

function makeKey(kid: number) {
  const { secretKey, publicKey } = ed25519.keygen();
  return { kid, secretKey, publicKey };
}

const key1 = makeKey(1);
const key2 = makeKey(2);
const ring = new Map([
  [1, key1.publicKey],
  [2, key2.publicKey],
]);

const link = () => signOrderToken(ORDER, key1);

function decode(token: string): Uint8Array {
  const raw = base64urlDecode(token);
  if (raw === null) {
    throw new Error("test token is not base64url");
  }
  return raw;
}

/** Decode, mutate a copy, re-encode. The signature is NOT recomputed. */
function mutate(token: string, change: (raw: Uint8Array) => void): string {
  const raw = decode(token).slice();
  change(raw);
  return base64urlEncode(raw);
}

describe("a valid link token", () => {
  it("verifies and names the order", () => {
    expect(verifyOrderToken(link(), { keys: ring })).toEqual({
      ok: true,
      kid: 1,
      orderId: ORDER,
    });
  });

  it("accepts an upper-case order id and answers lower-case", () => {
    expect(verifyOrderToken(signOrderToken(ORDER.toUpperCase(), key1), { keys: ring })).toEqual({
      ok: true,
      kid: 1,
      orderId: ORDER,
    });
  });

  it("verifies under a rotated key: a new kid in the same ring", () => {
    expect(verifyOrderToken(signOrderToken(ORDER, key2), { keys: ring })).toEqual({
      ok: true,
      kid: 2,
      orderId: ORDER,
    });
  });

  it("is deterministic: the same order, key and format give the same token", () => {
    expect(link()).toBe(link());
  });

  it("is 83 bytes and 111 base64url characters, with no padding", () => {
    const token = link();
    expect(decode(token).length).toBe(TOKEN_BYTES);
    expect(token.length).toBe(111);
    expect(token).not.toMatch(/[=+/]/);
  });

  it("encodes the order id and nothing else: no reference, no personal data", () => {
    const raw = decode(link());
    const hex = ORDER.replaceAll("-", "");
    const expected = Array.from(hex.match(/../g) ?? []).map((byte) => parseInt(byte, 16));
    expect(Array.from(raw.subarray(OFFSET_ORDER, OFFSET_SIGNATURE))).toEqual(expected);
    expect(new TextDecoder().decode(raw)).not.toContain(ORDER);
  });

  it("builds /order/{token}", () => {
    expect(orderLinkPath("abc123")).toBe("/order/abc123");
  });
});

describe("structure is checked before any crypto", () => {
  it("refuses an empty, a too long and a non-string token", () => {
    expect(verifyOrderToken("", { keys: ring })).toEqual({ ok: false, reason: "malformed" });
    expect(verifyOrderToken("a".repeat(201), { keys: ring })).toEqual({ ok: false, reason: "malformed" });
    // @ts-expect-error -- a query param can arrive as anything at all
    expect(verifyOrderToken(null, { keys: ring })).toEqual({ ok: false, reason: "malformed" });
  });

  it("refuses a token that is not canonical base64url", () => {
    const token = link();
    expect(verifyOrderToken(` ${token}`, { keys: ring })).toEqual({ ok: false, reason: "malformed" });
    expect(verifyOrderToken(token.replace(/^./, "-"), { keys: ring })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("refuses a wrong length", () => {
    expect(verifyOrderToken(base64urlEncode(decode(link()).subarray(0, 82)), { keys: ring })).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(
      verifyOrderToken(base64urlEncode(new Uint8Array([...decode(link()), 0])), { keys: ring }),
    ).toEqual({ ok: false, reason: "malformed" });
  });

  it("refuses an unknown version and a set reserved byte", () => {
    expect(verifyOrderToken(mutate(link(), (raw) => (raw[OFFSET_VERSION] = 2)), { keys: ring })).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(
      verifyOrderToken(mutate(link(), (raw) => (raw[OFFSET_RESERVED] = 1)), { keys: ring }),
    ).toEqual({ ok: false, reason: "malformed" });
  });

  it("refuses kid 0", () => {
    expect(verifyOrderToken(mutate(link(), (raw) => (raw[OFFSET_KID] = 0)), { keys: ring })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});

describe("crypto", () => {
  it("refuses a kid the ring does not know", () => {
    expect(verifyOrderToken(link(), { keys: new Map([[2, key2.publicKey]]) })).toEqual({
      ok: false,
      reason: "unknown_kid",
    });
  });

  it("refuses a tampered signature", () => {
    const broken = mutate(link(), (raw) => {
      raw[OFFSET_SIGNATURE] = (raw[OFFSET_SIGNATURE] ?? 0) ^ 0x01;
    });
    expect(verifyOrderToken(broken, { keys: ring })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("refuses a tampered order id: the signature covers it", () => {
    const other = mutate(link(), (raw) => {
      raw.set(base64urlDecode(OTHER.replaceAll("-", "")) ?? [], OFFSET_ORDER);
    });
    expect(verifyOrderToken(other, { keys: ring })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("refuses a token signed by a key that is not in the ring, whatever the kid says", () => {
    const stranger = makeKey(1);
    expect(verifyOrderToken(signOrderToken(ORDER, stranger), { keys: ring })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
});

describe("domain separation: a link token is not a ticket token", () => {
  const ticket = () => signTicketToken({ eventId: EVENT, ticketId: TICKET, entries: 1 }, key1);

  it("does not verify a ticket token as an order link", () => {
    expect(verifyOrderToken(ticket(), { keys: ring })).toEqual({ ok: false, reason: "malformed" });
  });

  it("does not verify a link token as a ticket token", () => {
    const result = verifyTicketToken(link(), { keys: ring, eventId: EVENT });
    expect(result.ok).toBe(false);
  });
});

describe("the signer's own mistakes throw", () => {
  it("refuses a kid outside 1..255", () => {
    expect(() => signOrderToken(ORDER, { kid: 0, secretKey: key1.secretKey })).toThrow(RangeError);
    expect(() => signOrderToken(ORDER, { kid: 256, secretKey: key1.secretKey })).toThrow(RangeError);
    expect(() => signOrderToken(ORDER, { kid: 1.5, secretKey: key1.secretKey })).toThrow(RangeError);
  });

  it("refuses an id that is not a UUID", () => {
    expect(() => signOrderToken("not-a-uuid", key1)).toThrow(TypeError);
    expect(() => signOrderToken("", key1)).toThrow(TypeError);
  });
});
