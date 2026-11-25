import { describe, expect, it } from "vitest";
import { parseCommissionRuleForm, readCommissionRule } from "./commission-rule";

function parse(kind: string, amount?: string, currency?: string) {
  const fields = new FormData();
  fields.set("kind", kind);
  if (amount !== undefined) fields.set("amount", amount);
  if (currency !== undefined) fields.set("currency", currency);
  return parseCommissionRuleForm(fields);
}

describe("commission rule form", () => {
  it.each([
    ["0", 0],
    ["0.29", 29],
    ["18,07", 1807],
    ["100.00", 10000],
  ])("converts %s percent to exact basis points", (input, value) => {
    expect(parse("percentage", input, "USD")).toEqual({
      ok: true,
      rule: { kind: "percentage", value },
    });
  });

  it.each(["", "100,01", "0.001", "-1", "1e1"])("rejects invalid percentage %j", (input) => {
    expect(parse("percentage", input)).toEqual({ ok: false, error: "percentage_invalid" });
  });

  it.each([
    ["12,34", " usd ", "USD", 1234],
    ["45.112", "KWD", "KWD", 45112],
    ["1000000000000", "PYG", "PYG", 1000000000000],
  ])("converts %s %s to exact minor units", (input, currency, code, value) => {
    expect(parse("fixed", input, currency)).toEqual({
      ok: true,
      rule: { kind: "fixed", value, currency: code },
    });
  });

  it.each([
    ["1.2", "PYG"],
    ["1.234", "USD"],
    ["1000000000001", "PYG"],
  ])("rejects %s %s outside the precision or value range", (input, currency) => {
    expect(parse("fixed", input, currency)).toEqual({ ok: false, error: "amount_invalid" });
  });

  it("requires a currency for a fixed rule", () => {
    expect(parse("fixed", "10", "US")).toEqual({ ok: false, error: "currency_invalid" });
  });

  it("clears a rule only when the none option is submitted", () => {
    expect(parse("none", "10", "USD")).toEqual({ ok: true, rule: null });
    expect(parse("unknown")).toEqual({ ok: false, error: "kind_invalid" });
    expect(parseCommissionRuleForm(new FormData())).toEqual({ ok: false, error: "kind_invalid" });
  });
});

describe("stored commission rules", () => {
  it("reads current rules with zero or maximum values", () => {
    const fixed = { kind: "fixed", value: 1000000000000, currency: "USD" };
    const percentage = { kind: "percentage", value: 0 };
    expect(readCommissionRule(fixed)).toEqual(fixed);
    expect(readCommissionRule(percentage)).toEqual(percentage);
  });

  it.each([
    null,
    { type: "fixed", amount: 100 },
    { kind: "fixed", value: 100 },
    { kind: "fixed", value: 100, currency: "usd" },
    { kind: "fixed", value: 1000000000001, currency: "USD" },
    { kind: "percentage", value: 10001 },
    { kind: "percentage", value: 3.5 },
    { kind: "percentage", value: "350" },
    { kind: "percentage", value: 350, currency: null },
    { kind: "percentage", value: 350, currency: "USD" },
  ])("treats %j as unset", (raw) => {
    expect(readCommissionRule(raw)).toBeNull();
  });
});
