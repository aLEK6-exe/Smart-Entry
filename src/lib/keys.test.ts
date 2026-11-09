import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { base64urlEncode } from "@/lib/encoding";
import { parsePublicKeyRing, parseSecretKey } from "@/lib/keys";

const { secretKey, publicKey } = ed25519.keygen();
const publicText = base64urlEncode(publicKey);

describe("parseSecretKey", () => {
  it("accepts a 32-byte base64url key, with surrounding whitespace", () => {
    expect(parseSecretKey(` ${base64urlEncode(secretKey)}\n`)).toEqual(secretKey);
  });

  it("rejects wrong length and non-base64url text", () => {
    expect(() => parseSecretKey(base64urlEncode(new Uint8Array(31)))).toThrow();
    expect(() => parseSecretKey("not base64url!")).toThrow();
    expect(() => parseSecretKey("")).toThrow();
  });
});

describe("parsePublicKeyRing", () => {
  it("parses several entries separated by commas, spaces or new lines", () => {
    const other = base64urlEncode(ed25519.keygen().publicKey);
    const { keys, errors } = parsePublicKeyRing(`1:${publicText},\n2:${other} `);
    expect(errors).toEqual([]);
    expect([...keys.keys()]).toEqual([1, 2]);
    expect(keys.get(1)).toEqual(publicKey);
  });

  it("returns the good entries and one error per bad entry", () => {
    const { keys, errors } = parsePublicKeyRing(
      `1:${publicText} 0:${publicText} 256:${publicText} 3:short nope 1:${publicText}`,
    );
    expect([...keys.keys()]).toEqual([1]);
    expect(errors).toHaveLength(5);
  });

  it("returns an empty ring for empty input", () => {
    expect(parsePublicKeyRing("  \n ")).toEqual({ keys: new Map(), errors: [] });
  });
});
