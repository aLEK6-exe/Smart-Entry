import { describe, expect, it } from "vitest";
import {
  base64urlDecode,
  base64urlEncode,
  bytesToUuid,
  isUuid,
  uuidToBytes,
} from "@/lib/encoding";

describe("base64url", () => {
  it("round-trips every length and every byte value", () => {
    for (let length = 0; length <= 40; length++) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) % 256);
      const text = base64urlEncode(bytes);
      expect(text).not.toMatch(/[+/=]/);
      expect(base64urlDecode(text)).toEqual(bytes);
    }
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(base64urlDecode(base64urlEncode(all))).toEqual(all);
  });

  it.each(["ab=", "a+b/", "ab cd", "a", "abcde", "ñ", "ab\n"])(
    "rejects %j (not unpadded base64url)",
    (text) => {
      expect(base64urlDecode(text)).toBeNull();
    },
  );
});

describe("uuid helpers", () => {
  const uuid = "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e";

  it("round-trips and normalizes to lowercase", () => {
    const bytes = uuidToBytes(uuid.toUpperCase());
    expect(bytes).toHaveLength(16);
    expect(bytesToUuid(bytes)).toBe(uuid);
  });

  it.each(["", "not-a-uuid", "3f2b8c1d9a4e4b7f8c3d2e1a0b9c8d7e", `${uuid}0`])(
    "rejects %j",
    (value) => {
      expect(isUuid(value)).toBe(false);
      expect(() => uuidToBytes(value)).toThrow(TypeError);
    },
  );
});
