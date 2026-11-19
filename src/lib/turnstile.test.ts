import { describe, expect, it } from "vitest";
import { readTurnstileKey, siteverifySuccess, turnstileEnforced } from "./turnstile";

// Turnstile's pure half (2.9 Part 5, ORD-13): the switch decision and the siteverify answer
// reading. The fetch itself is in turnstile-server.ts (server-only, the action's import), so
// nothing here touches the network — these tests pin the RULES: the env is the switch, and
// every unreadable answer fails closed.

describe("readTurnstileKey", () => {
  it("trims a real key, and answers null for absent, empty or blank values", () => {
    expect(readTurnstileKey(" 0x4AAAAAAAexample  ")).toBe("0x4AAAAAAAexample");
    expect(readTurnstileKey("0x4AAAAAAAexample")).toBe("0x4AAAAAAAexample");
    expect(readTurnstileKey("")).toBeNull();
    expect(readTurnstileKey("   ")).toBeNull();
    expect(readTurnstileKey(undefined)).toBeNull();
    expect(readTurnstileKey(null)).toBeNull();
  });
});

describe("turnstileEnforced", () => {
  it("is on only with a secret key: every other value is the demo path (no verification)", () => {
    expect(turnstileEnforced("0x4AAAAAAAexample_secret")).toBe(true);
    expect(turnstileEnforced(" secret ")).toBe(true); // trimmed, not blank
    expect(turnstileEnforced("")).toBe(false);
    expect(turnstileEnforced("   ")).toBe(false);
    expect(turnstileEnforced(undefined)).toBe(false);
    expect(turnstileEnforced(null)).toBe(false);
  });
});

describe("siteverifySuccess", () => {
  it("passes only an answer that plainly says success", () => {
    expect(siteverifySuccess({ success: true })).toBe(true);
    expect(siteverifySuccess({ success: true, "challenge-ts": "2026-11-19T00:00:00Z" })).toBe(true);
  });

  it("fails closed on a refusal, an unreadable shape, and no answer at all", () => {
    // A refusal with its error codes is still just a refusal.
    expect(siteverifySuccess({ success: false, "error-codes": ["invalid-input-response"] })).toBe(false);
    // Shapes nobody promised: never a pass.
    expect(siteverifySuccess({})).toBe(false);
    expect(siteverifySuccess({ success: "true" })).toBe(false);
    expect(siteverifySuccess({ success: 1 })).toBe(false);
    expect(siteverifySuccess("ok")).toBe(false);
    expect(siteverifySuccess(null)).toBe(false);
  });
});
