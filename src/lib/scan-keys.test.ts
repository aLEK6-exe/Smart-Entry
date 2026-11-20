import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { base64urlEncode } from "@/lib/encoding";
import { packVerifyKeys } from "@/lib/scan-keys";
import type { EventPack, EventPackKey } from "@/lib/event-pack";

const ACTIVE = ed25519.keygen().publicKey;
const RETIRED = ed25519.keygen().publicKey;
const REVOKED = ed25519.keygen().publicKey;

function key(kid: number, publicKey: Uint8Array, status: EventPackKey["status"]): EventPackKey {
  return { kid, publicKey: base64urlEncode(publicKey), status };
}

function packOf(keys: EventPackKey[]): EventPack {
  return {
    version: 1,
    createdAt: "2026-11-20T12:00:00Z",
    event: { id: "11111111-1111-4111-8111-111111111111", org: "22222222-2222-4222-8222-222222222222", orgName: "Org", title: "T", startsAt: "2026-12-31T21:00:00Z", endsAt: "2027-01-01T05:00:00Z", timezone: "America/Asuncion" },
    keys,
    types: [],
    tickets: [],
    scans: [],
  };
}

describe("packVerifyKeys", () => {
  it("keeps active and retired keys — retiring rotates forward, it does not un-sign history", () => {
    const ring = packVerifyKeys(packOf([key(1, ACTIVE, "active"), key(2, RETIRED, "retired")]));
    expect(ring.size).toBe(2);
    expect(ring.get(1)).toEqual(ACTIVE);
    expect(ring.get(2)).toEqual(RETIRED);
  });

  it("drops a revoked key — its tokens must answer unknown_kid, red: forged", () => {
    const ring = packVerifyKeys(packOf([key(1, ACTIVE, "active"), key(3, REVOKED, "revoked")]));
    expect(ring.size).toBe(1);
    expect(ring.has(3)).toBe(false);
  });

  it("skips a key row that will not decode, without breaking the rows that do", () => {
    const bad = { kid: 2, publicKey: "not!!base64url@", status: "active" as const };
    const ring = packVerifyKeys(packOf([key(1, ACTIVE, "active"), bad]));
    expect(ring.size).toBe(1);
    expect(ring.has(1)).toBe(true);
  });

  it("skips a key of the wrong length", () => {
    const short = new Uint8Array(31);
    const ring = packVerifyKeys(packOf([key(1, ACTIVE, "active"), key(2, short, "active")]));
    expect(ring.size).toBe(1);
  });

  it("keeps the first row of a duplicated kid", () => {
    const other = ed25519.keygen().publicKey;
    const ring = packVerifyKeys(packOf([key(1, ACTIVE, "active"), key(1, other, "retired")]));
    expect(ring.size).toBe(1);
    expect(ring.get(1)).toEqual(ACTIVE);
  });
});
