import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { base64urlDecode, base64urlEncode } from "@/lib/encoding";
import {
  MAX_ENTRIES,
  signTicketToken,
  verifyTicketToken,
} from "@/lib/ticket-token";

const EVENT_A = "0b1f6d54-6c2e-4f4a-9d0e-5a3c1b7e8f01";
const EVENT_B = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const TICKET = "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e";

// Byte offsets inside the decoded token (see the format table in ticket-token.ts).
const OFFSET_EVENT = 3;
const OFFSET_TICKET = 19;
const OFFSET_ENTRIES = 35; // group passes only
const OFFSET_SIGNATURE_SINGLE = 35;
const OFFSET_SIGNATURE_GROUP = 37;

const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function makeKey(kid: number) {
  const { secretKey, publicKey } = ed25519.keygen();
  return { kid, secretKey, publicKey };
}

const key1 = makeKey(1);
const ring = new Map([[1, key1.publicKey]]);

const single = () =>
  signTicketToken({ eventId: EVENT_A, ticketId: TICKET, entries: 1 }, key1);
const group = (entries = 4) =>
  signTicketToken({ eventId: EVENT_A, ticketId: TICKET, entries }, key1);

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

function flipBit(raw: Uint8Array, index: number) {
  raw[index] = (raw[index] ?? 0) ^ 0x01;
}

describe("valid tokens", () => {
  it("verifies a single-entry ticket", () => {
    const result = verifyTicketToken(single(), { keys: ring, eventId: EVENT_A });
    expect(result).toEqual({
      ok: true,
      kid: 1,
      claims: { eventId: EVENT_A, ticketId: TICKET, entries: 1 },
    });
  });

  it("verifies a group pass and carries its allowance", () => {
    const result = verifyTicketToken(group(4), { keys: ring, eventId: EVENT_A });
    expect(result).toEqual({
      ok: true,
      kid: 1,
      claims: { eventId: EVENT_A, ticketId: TICKET, entries: 4 },
    });
  });

  it("accepts the maximum allowance", () => {
    const result = verifyTicketToken(group(MAX_ENTRIES), { keys: ring });
    expect(result.ok && result.claims.entries).toBe(MAX_ENTRIES);
  });

  it("works without an event filter, and with an upper-case event id", () => {
    expect(verifyTicketToken(single(), { keys: ring }).ok).toBe(true);
    expect(
      verifyTicketToken(single(), { keys: ring, eventId: EVENT_A.toUpperCase() }).ok,
    ).toBe(true);
  });

  it("keeps tokens short enough for a comfortable QR", () => {
    // 99 bytes -> 132 chars; 101 bytes -> 135 chars. Both fit QR version 8 at
    // error-correction level M. If this test changes, re-check QR density.
    expect(single()).toHaveLength(132);
    expect(group(4)).toHaveLength(135);
  });
});

describe("tampered tokens", () => {
  it.each([
    ["event id", OFFSET_EVENT],
    ["ticket id", OFFSET_TICKET],
    ["first signature byte", OFFSET_SIGNATURE_SINGLE],
    ["last signature byte", 98],
  ])("rejects a flipped bit in the %s", (_label, index) => {
    const token = mutate(single(), (raw) => flipBit(raw, index));
    expect(verifyTicketToken(token, { keys: ring })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
});

describe("edited entries (the allowance is signed)", () => {
  it("rejects a group pass whose entries were raised", () => {
    const token = mutate(group(4), (raw) => {
      raw[OFFSET_ENTRIES + 1] = 6;
    });
    expect(verifyTicketToken(token, { keys: ring })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a single ticket upgraded to a group pass", () => {
    const raw = decode(single());
    const upgraded = new Uint8Array(raw.length + 2);
    upgraded.set(raw.subarray(0, OFFSET_SIGNATURE_SINGLE), 0);
    upgraded[2] = 0b1; // "entries follow"
    upgraded[OFFSET_ENTRIES] = 0;
    upgraded[OFFSET_ENTRIES + 1] = 50;
    upgraded.set(raw.subarray(OFFSET_SIGNATURE_SINGLE), OFFSET_SIGNATURE_GROUP);

    expect(verifyTicketToken(base64urlEncode(upgraded), { keys: ring })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
});

describe("wrong event", () => {
  it("rejects a validly signed ticket from another event", () => {
    expect(verifyTicketToken(single(), { keys: ring, eventId: EVENT_B })).toEqual({
      ok: false,
      reason: "wrong_event",
    });
  });

  it("reports a forged token for another event as forged, not as wrong event", () => {
    const attacker = makeKey(1); // same kid, different private key
    const forged = signTicketToken(
      { eventId: EVENT_A, ticketId: TICKET, entries: 1 },
      attacker,
    );
    expect(verifyTicketToken(forged, { keys: ring, eventId: EVENT_B })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
});

describe("key ids and rotation", () => {
  it("rejects an unknown kid", () => {
    const key2 = makeKey(2);
    const token = signTicketToken(
      { eventId: EVENT_A, ticketId: TICKET, entries: 1 },
      key2,
    );
    expect(verifyTicketToken(token, { keys: ring })).toEqual({
      ok: false,
      reason: "unknown_kid",
    });
  });

  it("accepts old and new keys side by side during rotation", () => {
    const key2 = makeKey(2);
    const both = new Map([
      [1, key1.publicKey],
      [2, key2.publicKey],
    ]);
    const newToken = signTicketToken(
      { eventId: EVENT_A, ticketId: TICKET, entries: 1 },
      key2,
    );
    expect(verifyTicketToken(newToken, { keys: both })).toMatchObject({ ok: true, kid: 2 });
    expect(verifyTicketToken(single(), { keys: both })).toMatchObject({ ok: true, kid: 1 });
  });

  it("rejects a token claiming a kid whose public key is different", () => {
    const attacker = makeKey(1);
    const forged = signTicketToken(
      { eventId: EVENT_A, ticketId: TICKET, entries: 1 },
      attacker,
    );
    expect(verifyTicketToken(forged, { keys: ring })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
});

describe("malformed input", () => {
  const lastChar = (token: string) => token.charAt(token.length - 1);
  const flipLastCharLowBit = (token: string) =>
    token.slice(0, -1) +
    BASE64URL_ALPHABET.charAt(BASE64URL_ALPHABET.indexOf(lastChar(token)) ^ 1);

  const cases: [string, string][] = [
    ["empty string", ""],
    ["plain text", "hello world"],
    ["a URL", "https://example.com/ticket/123"],
    ["a few valid base64url chars", "AAAA"],
    ["whitespace inside", `${single().slice(0, 10)} ${single().slice(10)}`],
    ["trailing newline", `${single()}\n`],
    ["padding characters", `${single()}==`],
    ["truncated", single().slice(0, -4)],
    ["extended", `${single()}AAAA`],
    ["too long", "A".repeat(500)],
    ["non-canonical trailing bits", flipLastCharLowBit(group(4))],
    [
      "unsupported version",
      mutate(single(), (raw) => {
        raw[0] = 2;
      }),
    ],
    [
      "kid 0",
      mutate(single(), (raw) => {
        raw[1] = 0;
      }),
    ],
    [
      "reserved flag bit set",
      mutate(group(4), (raw) => {
        raw[2] = (raw[2] ?? 0) | 0b10;
      }),
    ],
    [
      "explicit entries = 1",
      mutate(group(4), (raw) => {
        raw[OFFSET_ENTRIES] = 0;
        raw[OFFSET_ENTRIES + 1] = 1;
      }),
    ],
    [
      "entries = 0",
      mutate(group(4), (raw) => {
        raw[OFFSET_ENTRIES] = 0;
        raw[OFFSET_ENTRIES + 1] = 0;
      }),
    ],
    [
      "entries above the maximum",
      mutate(group(4), (raw) => {
        raw[OFFSET_ENTRIES] = 0x27;
        raw[OFFSET_ENTRIES + 1] = 0x11; // 10001
      }),
    ],
  ];

  it.each(cases)("rejects %s", (_label, token) => {
    expect(verifyTicketToken(token, { keys: ring })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("rejects a non-string without throwing", () => {
    expect(
      verifyTicketToken(undefined as unknown as string, { keys: ring }),
    ).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("signing input validation", () => {
  const claims = { eventId: EVENT_A, ticketId: TICKET, entries: 1 };

  it.each([0, 1.5, -1, MAX_ENTRIES + 1, Number.NaN])("rejects entries = %s", (entries) => {
    expect(() => signTicketToken({ ...claims, entries }, key1)).toThrow(RangeError);
  });

  it.each([0, 256, 1.5])("rejects kid = %s", (kid) => {
    expect(() => signTicketToken(claims, { ...key1, kid })).toThrow(RangeError);
  });

  it("rejects ids that are not UUIDs", () => {
    expect(() => signTicketToken({ ...claims, eventId: "nope" }, key1)).toThrow(TypeError);
    expect(() => signTicketToken({ ...claims, ticketId: "nope" }, key1)).toThrow(TypeError);
  });
});
