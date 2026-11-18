import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BANK_DETAIL_FIELDS,
  BANK_DETAIL_MAX,
  cleanBankDetails,
  cleanCurrency,
  cleanOrgName,
  cleanOrgSettingsForm,
  emptyBankDetails,
  isBankDetailsSet,
  mapOrgSettingsError,
  ORG_NAME_MAX,
  ORG_NAME_MIN,
  orgSettingsErrorField,
  readBankDetails,
  sameOrgSettings,
  toStoredBankDetails,
  type BankDetailField,
  type BankDetails,
  type OrgSettings,
  type OrgSettingsError,
} from "./org-settings";

const filled = (): BankDetails => ({
  bank: "Banco Itaú",
  holder: "Fiestas Ñandú S.A.",
  account: "1234567",
  notes: "Incluí la referencia en la transferencia",
});

describe("name limits", () => {
  it("match the check on organizations.name in schema v0", () => {
    const sql = readFileSync(
      fileURLToPath(new URL("../../supabase/migrations/20261110120000_schema_v0.sql", import.meta.url)),
      "utf8",
    );
    expect(sql).toContain(`length(name) between ${ORG_NAME_MIN} and ${ORG_NAME_MAX}`);
  });
});

describe("cleanOrgName", () => {
  it("keeps a normal name exactly as typed, accents and case included", () => {
    expect(cleanOrgName("Fiestas Ñandú & Cía.")).toBe("Fiestas Ñandú & Cía.");
  });

  it("trims and collapses runs of spaces", () => {
    expect(cleanOrgName("  Under    Access  ")).toBe("Under Access");
  });

  it("turns tabs, line breaks and control characters into a single space", () => {
    expect(cleanOrgName("Under\tAccess")).toBe("Under Access");
    expect(cleanOrgName("Under\r\n\nAccess")).toBe("Under Access");
    expect(cleanOrgName("Under\u0000Access")).toBe("Under Access");
    expect(cleanOrgName("Under\u00a0Access")).toBe("Under Access");
  });

  it("accepts exactly the minimum and the maximum, and refuses one outside", () => {
    expect(cleanOrgName("ab")).toBe("ab");
    expect(cleanOrgName("a")).toBeNull();
    expect(cleanOrgName("a".repeat(ORG_NAME_MAX))).toBe("a".repeat(ORG_NAME_MAX));
    expect(cleanOrgName("a".repeat(ORG_NAME_MAX + 1))).toBeNull();
  });

  it("measures the length AFTER cleaning", () => {
    expect(cleanOrgName("   a   ")).toBeNull();
    expect(cleanOrgName("   ")).toBeNull();
    expect(cleanOrgName("")).toBeNull();
    expect(cleanOrgName("a b")).toBe("a b");
  });

  it("counts characters the way Postgres does, not UTF-16 units", () => {
    // One emoji is 2 UTF-16 units in JavaScript but 1 character in Postgres: too short.
    expect(cleanOrgName("👍")).toBeNull();
    expect(cleanOrgName("👍👍")).toBe("👍👍");
    // 100 emoji are 200 UTF-16 units, but exactly the 100 characters the database allows.
    expect(cleanOrgName("👍".repeat(ORG_NAME_MAX))).toBe("👍".repeat(ORG_NAME_MAX));
    expect(cleanOrgName("👍".repeat(ORG_NAME_MAX + 1))).toBeNull();
  });

  it("refuses anything that is not text", () => {
    for (const value of [undefined, null, 42, {}, [], new Blob(["ab"])]) {
      expect(cleanOrgName(value), String(value)).toBeNull();
    }
  });
});

describe("cleanCurrency", () => {
  it("accepts three capital letters", () => {
    expect(cleanCurrency("PYG")).toBe("PYG");
    expect(cleanCurrency("USD")).toBe("USD");
  });

  it("upper-cases and trims what was typed", () => {
    expect(cleanCurrency("pyg")).toBe("PYG");
    expect(cleanCurrency("  Usd ")).toBe("USD");
  });

  it.each(["", "  ", "PY", "PYGG", "P1G", "P Y G", "PY-", "123", "ÑÑÑ", "€€€"])("refuses %j", (value) => {
    expect(cleanCurrency(value)).toBeNull();
  });

  it("refuses letters whose upper-case form is not one plain A to Z letter", () => {
    expect(cleanCurrency("ßa")).toBeNull(); // would become "SSA"
    expect(cleanCurrency("ſſſ")).toBeNull(); // long s: would become "SSS"
    expect(cleanCurrency("ﬁa")).toBeNull(); // ligature: would become "FIA"
  });

  it("refuses anything that is not text", () => {
    for (const value of [undefined, null, 123, ["PYG"], {}]) {
      expect(cleanCurrency(value), String(value)).toBeNull();
    }
  });
});

describe("emptyBankDetails", () => {
  it("has the four fields, all empty", () => {
    expect(emptyBankDetails()).toEqual({ bank: "", holder: "", account: "", notes: "" });
    expect(Object.keys(emptyBankDetails())).toEqual([...BANK_DETAIL_FIELDS]);
  });

  it("gives a fresh object every time", () => {
    const first = emptyBankDetails();
    first.bank = "changed";
    expect(emptyBankDetails().bank).toBe("");
  });
});

describe("cleanBankDetails", () => {
  it("keeps clean values as they are", () => {
    expect(cleanBankDetails(filled())).toEqual({ ok: true, details: filled() });
  });

  it("trims every field and collapses runs of spaces inside the one-line ones", () => {
    const result = cleanBankDetails({
      bank: "  Banco   Itaú ",
      holder: "\tFiestas   Ñandú ",
      account: " 1234   5678 ",
      notes: "  Hola  ",
    });
    expect(result).toEqual({
      ok: true,
      details: { bank: "Banco Itaú", holder: "Fiestas Ñandú", account: "1234 5678", notes: "Hola" },
    });
  });

  it("treats missing, empty and non-text values as empty", () => {
    const empty = { ok: true, details: emptyBankDetails() };
    expect(cleanBankDetails({})).toEqual(empty);
    expect(cleanBankDetails({ bank: "", holder: "   ", account: null, notes: undefined })).toEqual(empty);
    expect(cleanBankDetails({ bank: 42, holder: {}, account: ["x"], notes: new Blob(["x"]) })).toEqual(empty);
  });

  it("treats input that is not an object as all empty", () => {
    for (const value of [undefined, null, "text", 42, ["bank"]]) {
      expect(cleanBankDetails(value), String(value)).toEqual({ ok: true, details: emptyBankDetails() });
    }
  });

  it("drops keys it does not know", () => {
    const result = cleanBankDetails({ ...filled(), iban: "PY00", admin: true });
    expect(result).toEqual({ ok: true, details: filled() });
  });

  it("turns line breaks into spaces in the one-line fields", () => {
    const result = cleanBankDetails({ bank: "Banco\nItaú", holder: "A\r\nB", account: "12\r34" });
    expect(result.ok && result.details).toMatchObject({ bank: "Banco Itaú", holder: "A B", account: "12 34" });
  });

  it("keeps line breaks in the notes, tidied up", () => {
    const result = cleanBankDetails({ notes: "  Linea 1  \r\nLinea 2\r\n\r\n\r\n\r\nLinea 3\rLinea 4\n\n" });
    expect(result.ok && result.details.notes).toBe("Linea 1\nLinea 2\n\nLinea 3\nLinea 4");
  });

  it("removes control characters from the notes but keeps the text around them", () => {
    const result = cleanBankDetails({ notes: "a\u0000b\u0007c\td" });
    expect(result.ok && result.details.notes).toBe("a b c d");
  });

  it.each(BANK_DETAIL_FIELDS)("accepts exactly the limit for %s and refuses one more", (field: BankDetailField) => {
    const max = BANK_DETAIL_MAX[field];
    const atLimit = cleanBankDetails({ [field]: "x".repeat(max) });
    expect(atLimit.ok && atLimit.details[field]).toBe("x".repeat(max));
    expect(cleanBankDetails({ [field]: "x".repeat(max + 1) })).toEqual({ ok: false, error: `${field}_too_long` });
  });

  it("measures the limit AFTER cleaning, so padding does not count", () => {
    const padded = `   ${"x".repeat(BANK_DETAIL_MAX.bank)}   `;
    expect(cleanBankDetails({ bank: padded }).ok).toBe(true);
  });

  it("counts characters the way Postgres does", () => {
    const emoji = "👍".repeat(BANK_DETAIL_MAX.holder);
    expect(cleanBankDetails({ holder: emoji }).ok).toBe(true);
    expect(cleanBankDetails({ holder: `${emoji}👍` })).toEqual({ ok: false, error: "holder_too_long" });
  });

  it("refuses a too-long value instead of cutting it short", () => {
    const result = cleanBankDetails({ account: "9".repeat(BANK_DETAIL_MAX.account + 20) });
    expect(result).toEqual({ ok: false, error: "account_too_long" });
  });

  it("reports the first too-long field in form order", () => {
    const result = cleanBankDetails({
      notes: "n".repeat(BANK_DETAIL_MAX.notes + 1),
      account: "a".repeat(BANK_DETAIL_MAX.account + 1),
      holder: "h".repeat(BANK_DETAIL_MAX.holder + 1),
    });
    expect(result).toEqual({ ok: false, error: "holder_too_long" });
  });
});

describe("isBankDetailsSet", () => {
  it("is false when every field is empty", () => {
    expect(isBankDetailsSet(emptyBankDetails())).toBe(false);
  });

  it("is true as soon as one field is filled in, whichever it is", () => {
    for (const field of BANK_DETAIL_FIELDS) {
      expect(isBankDetailsSet({ ...emptyBankDetails(), [field]: "x" }), field).toBe(true);
    }
  });

  it("does not count blank-only values as filled in", () => {
    expect(isBankDetailsSet({ bank: " ", holder: "\t", account: "\n", notes: "  " })).toBe(false);
  });
});

describe("toStoredBankDetails", () => {
  it("stores nothing but {} when nothing is set", () => {
    expect(toStoredBankDetails(emptyBankDetails())).toEqual({});
  });

  it("leaves out the empty fields, so no empty string is ever stored", () => {
    expect(toStoredBankDetails({ ...emptyBankDetails(), bank: "Itaú", account: "123" })).toEqual({
      bank: "Itaú",
      account: "123",
    });
  });

  it("keeps all four when all are set", () => {
    expect(toStoredBankDetails(filled())).toEqual(filled());
  });

  it("gives back what cleanBankDetails returned once read again", () => {
    const cleaned = cleanBankDetails({ bank: " Itaú ", notes: "Hola\n\n\nChau" });
    expect(cleaned.ok).toBe(true);
    if (!cleaned.ok) return;
    const stored = toStoredBankDetails(cleaned.details);
    expect(stored).toEqual({ bank: "Itaú", notes: "Hola\n\nChau" });
    expect(readBankDetails(stored)).toEqual(cleaned.details);
  });
});

describe("readBankDetails", () => {
  it("reads the column default {} as not set yet", () => {
    expect(readBankDetails({})).toEqual(emptyBankDetails());
    expect(isBankDetailsSet(readBankDetails({}))).toBe(false);
  });

  it("fills in what is there and leaves the rest empty", () => {
    expect(readBankDetails({ bank: "Itaú", account: "123" })).toEqual({
      bank: "Itaú",
      holder: "",
      account: "123",
      notes: "",
    });
  });

  it("reads a full object back unchanged", () => {
    expect(readBankDetails(filled())).toEqual(filled());
  });

  it("never throws on odd data: anything that is not an object gives all empty", () => {
    for (const value of [null, undefined, "text", 42, true, ["bank"]]) {
      expect(readBankDetails(value), String(value)).toEqual(emptyBankDetails());
    }
  });

  it("ignores unknown keys and values that are not text", () => {
    expect(readBankDetails({ bank: 1, holder: null, account: ["x"], notes: { a: 1 }, iban: "PY00" })).toEqual(
      emptyBankDetails(),
    );
  });

  it("gives a fresh object every time", () => {
    const first = readBankDetails({});
    first.bank = "changed";
    expect(readBankDetails({}).bank).toBe("");
  });
});

describe("cleanOrgSettingsForm", () => {
  it("cleans a good form", () => {
    const result = cleanOrgSettingsForm({
      name: "  Fiestas   Ñandú ",
      defaultCurrency: "pyg",
      bankDetails: { ...filled(), bank: "  Banco Itaú " },
    });
    expect(result).toEqual({
      ok: true,
      settings: { name: "Fiestas Ñandú", defaultCurrency: "PYG", bankDetails: filled() },
    });
  });

  it("accepts bank details that are not set yet", () => {
    for (const bankDetails of [undefined, null, {}, emptyBankDetails()]) {
      const result = cleanOrgSettingsForm({ name: "Under Access", defaultCurrency: "PYG", bankDetails });
      expect(result.ok, String(bankDetails)).toBe(true);
      if (result.ok) expect(isBankDetailsSet(result.settings.bankDetails)).toBe(false);
    }
  });

  it("refuses a bad name", () => {
    expect(cleanOrgSettingsForm({ name: "a", defaultCurrency: "PYG" })).toEqual({ ok: false, error: "name_invalid" });
    expect(cleanOrgSettingsForm({ defaultCurrency: "PYG" })).toEqual({ ok: false, error: "name_invalid" });
  });

  it("refuses a bad currency", () => {
    expect(cleanOrgSettingsForm({ name: "Under Access", defaultCurrency: "PY" })).toEqual({
      ok: false,
      error: "currency_invalid",
    });
    expect(cleanOrgSettingsForm({ name: "Under Access" })).toEqual({ ok: false, error: "currency_invalid" });
  });

  it("names the bank field that is too long", () => {
    const result = cleanOrgSettingsForm({
      name: "Under Access",
      defaultCurrency: "PYG",
      bankDetails: { notes: "n".repeat(BANK_DETAIL_MAX.notes + 1) },
    });
    expect(result).toEqual({ ok: false, error: "notes_too_long" });
  });

  it("reports the name first, then the currency, then the bank fields", () => {
    const tooLong = { bank: "b".repeat(BANK_DETAIL_MAX.bank + 1) };
    expect(cleanOrgSettingsForm({ name: "", defaultCurrency: "x", bankDetails: tooLong })).toEqual({
      ok: false,
      error: "name_invalid",
    });
    expect(cleanOrgSettingsForm({ name: "Under Access", defaultCurrency: "x", bankDetails: tooLong })).toEqual({
      ok: false,
      error: "currency_invalid",
    });
    expect(cleanOrgSettingsForm({ name: "Under Access", defaultCurrency: "PYG", bankDetails: tooLong })).toEqual({
      ok: false,
      error: "bank_too_long",
    });
  });
});

describe("mapOrgSettingsError", () => {
  it("maps what update_organization raises", () => {
    expect(mapOrgSettingsError({ message: "name_invalid", code: "22023" })).toBe("name_invalid");
    expect(mapOrgSettingsError({ message: "currency_invalid", code: "22023" })).toBe("currency_invalid");
    expect(mapOrgSettingsError({ message: "bank_details_invalid", code: "22023" })).toBe("bank_details_invalid");
    expect(mapOrgSettingsError({ message: "organization_not_found", code: "P0002" })).toBe("not_found");
    expect(mapOrgSettingsError({ message: "not allowed", code: "42501" })).toBe("not_allowed");
  });

  it("maps the check constraints from schema v0 in case the function lets them through", () => {
    expect(
      mapOrgSettingsError({
        message: 'new row for relation "organizations" violates check constraint "organizations_name_check"',
        code: "23514",
      }),
    ).toBe("name_invalid");
    expect(
      mapOrgSettingsError({
        message: 'new row for relation "organizations" violates check constraint "organizations_default_currency_check"',
        code: "23514",
      }),
    ).toBe("currency_invalid");
    expect(mapOrgSettingsError({ message: "value too long for type character(3)", code: "22001" })).toBe(
      "currency_invalid",
    );
  });

  it("reads a missing or expired session as not allowed", () => {
    expect(mapOrgSettingsError({ message: "not authenticated", code: "28000" })).toBe("not_allowed");
    expect(mapOrgSettingsError({ message: "permission denied for function update_organization", code: "42501" })).toBe(
      "not_allowed",
    );
  });

  it("reads a missing organization by its code as well", () => {
    expect(mapOrgSettingsError({ code: "P0002" })).toBe("not_found");
  });

  it("falls back to generic for anything else", () => {
    expect(mapOrgSettingsError({})).toBe("generic");
    expect(mapOrgSettingsError({ message: null, code: null })).toBe("generic");
    expect(mapOrgSettingsError({ message: "connection refused", code: "08006" })).toBe("generic");
    // 23505 (unique violation) is a slug problem; this form never changes the slug.
    expect(mapOrgSettingsError({ message: "duplicate key value", code: "23505" })).toBe("generic");
  });
});

describe("orgSettingsErrorField", () => {
  it("puts name and currency problems under their own field", () => {
    expect(orgSettingsErrorField("name_invalid")).toBe("name");
    expect(orgSettingsErrorField("currency_invalid")).toBe("currency");
  });

  it("puts each too-long bank field under that field", () => {
    for (const field of BANK_DETAIL_FIELDS) {
      expect(orgSettingsErrorField(`${field}_too_long`)).toBe(field);
    }
  });

  it("leaves everything that is about the whole form without a field", () => {
    const wholeForm: OrgSettingsError[] = ["bank_details_invalid", "not_allowed", "not_found", "generic"];
    for (const error of wholeForm) {
      expect(orgSettingsErrorField(error)).toBeNull();
    }
  });
});

describe("sameOrgSettings", () => {
  const base = (): OrgSettings => ({ name: "Fiestas Ñandú", defaultCurrency: "PYG", bankDetails: filled() });

  it("is true for equal values, whatever the object identity", () => {
    expect(sameOrgSettings(base(), base())).toBe(true);
  });

  it("notices a change in the name or the currency", () => {
    expect(sameOrgSettings(base(), { ...base(), name: "Fiestas Ñandú 2" })).toBe(false);
    expect(sameOrgSettings(base(), { ...base(), defaultCurrency: "USD" })).toBe(false);
  });

  it("notices a change in any one bank field", () => {
    for (const field of BANK_DETAIL_FIELDS) {
      const other = base();
      other.bankDetails[field] = `${other.bankDetails[field]}x`;
      expect(sameOrgSettings(base(), other)).toBe(false);
    }
  });

  it("counts a trailing space as a change: nothing is cleaned before comparing", () => {
    expect(sameOrgSettings(base(), { ...base(), name: "Fiestas Ñandú " })).toBe(false);
  });

  it("is true for two empty bank details and false when one side has a value", () => {
    const empty: OrgSettings = { name: "Ab", defaultCurrency: "PYG", bankDetails: emptyBankDetails() };
    expect(sameOrgSettings(empty, { ...empty, bankDetails: emptyBankDetails() })).toBe(true);
    expect(sameOrgSettings(empty, { ...empty, bankDetails: filled() })).toBe(false);
  });
});
