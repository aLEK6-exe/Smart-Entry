import { cleanCurrency } from "@/lib/org-settings";
import { currencyExponent } from "@/lib/ticket-types";

const FIXED_MINOR_MAX = 1_000_000_000_000;
const PERCENTAGE_BASIS_POINTS_MAX = 10_000;

export type CommissionRule =
  | { kind: "fixed"; value: number; currency: string }
  | { kind: "percentage"; value: number };

export type CommissionRuleFormError =
  | "kind_invalid"
  | "amount_invalid"
  | "currency_invalid"
  | "percentage_invalid";

export function readCommissionRule(raw: unknown): CommissionRule | null {
  if (raw === null || typeof raw !== "object") return null;
  const { kind, currency, value } = raw as Record<string, unknown>;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;

  if (kind === "percentage" && !("currency" in raw) && value <= PERCENTAGE_BASIS_POINTS_MAX) {
    return { kind, value };
  }
  if (kind === "fixed" && typeof currency === "string" && /^[A-Z]{3}$/.test(currency) && value <= FIXED_MINOR_MAX) {
    return { kind, value, currency };
  }
  return null;
}

function decimalUnits(raw: FormDataEntryValue | null, exponent: number): number | null {
  if (typeof raw !== "string") return null;
  const match = /^([0-9]+)(?:[.,]([0-9]+))?$/.exec(raw.trim());
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > exponent) return null;
  // Assemble the digits before converting to a number to preserve exact minor units.
  const value = Number(`${match[1]}${fraction.padEnd(exponent, "0")}`);
  return Number.isSafeInteger(value) ? value : null;
}

export function parseCommissionRuleForm(fields: FormData):
  | { ok: true; rule: CommissionRule | null }
  | { ok: false; error: CommissionRuleFormError } {
  const kind = fields.get("kind");
  const amount = fields.get("amount");
  if (kind === "none") return { ok: true, rule: null };

  if (kind === "percentage") {
    const value = decimalUnits(amount, 2);
    return value !== null && value <= PERCENTAGE_BASIS_POINTS_MAX
      ? { ok: true, rule: { kind, value } }
      : { ok: false, error: "percentage_invalid" };
  }

  if (kind === "fixed") {
    const currency = cleanCurrency(fields.get("currency"));
    const exponent = currencyExponent(currency);
    if (currency === null || exponent === null) return { ok: false, error: "currency_invalid" };
    const value = decimalUnits(amount, exponent);
    return value !== null && value <= FIXED_MINOR_MAX
      ? { ok: true, rule: { kind, value, currency } }
      : { ok: false, error: "amount_invalid" };
  }

  return { ok: false, error: "kind_invalid" };
}
