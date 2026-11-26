import { describe, expect, it } from "vitest";
import { readRrppCode, withRrppCode } from "./rrpp";

describe("RRPP referral links", () => {
  it("normalizes a single code and carries it across public event and checkout paths", () => {
    const code = readRrppCode(" sales1234 ");
    expect(code).toBe("SALES1234");
    expect(withRrppCode("/e/test-event", code)).toBe("/e/test-event?r=SALES1234");
    expect(withRrppCode("/e/test-event/checkout?t=abc", code)).toBe("/e/test-event/checkout?t=abc&r=SALES1234");
  });

  it.each([undefined, ["PROMO123", "OTHER123"], "", "123", "PROMO&123", "12345678901234567"])(
    "drops an invalid or ambiguous referral %j",
    (raw) => expect(withRrppCode("/e/test-event", readRrppCode(raw))).toBe("/e/test-event"),
  );
});
