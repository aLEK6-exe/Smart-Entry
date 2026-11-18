import { describe, expect, it } from "vitest";

import {
  HOLD_MINUTES_DEFAULT,
  HOLD_MINUTES_MAX,
  MAX_ENTRIES_DEFAULT,
  MAX_ENTRIES_MAX,
  canChangeEventSettings,
  cleanBoolean,
  cleanEventSettingsForm,
  cleanRecipientNames,
  cleanWholeNumber,
  defaultEventSettings,
  eventSettingsErrorField,
  eventSettingsFromRow,
  mapEventSettingsError,
  sameEventSettings,
  toUpdateEventSettingsArgs,
  type EventSettingsFormInput,
} from "./event-settings";

// A form with every value valid (what the page sends for a new event).
const valid: EventSettingsFormInput = {
  holdMinutes: "1440",
  proofRequired: true,
  maxEntriesPerOrder: "10",
  allowSeparate: true,
  allowGroup: true,
  recipientNames: "optional",
  bankDetailsOverride: { bank: "", holder: "", account: "", notes: "" },
};

function cleaned(override: EventSettingsFormInput = {}) {
  const result = cleanEventSettingsForm({ ...valid, ...override });
  if (!result.ok) throw new Error(`expected a clean form, got ${result.error}`);
  return result.settings;
}

function errorOf(override: EventSettingsFormInput) {
  const result = cleanEventSettingsForm({ ...valid, ...override });
  return result.ok ? null : result.error;
}

describe("limits and defaults", () => {
  it("defaults are the table's defaults", () => {
    const d = defaultEventSettings();
    expect(d.holdMinutes).toBe(1440);
    expect(HOLD_MINUTES_DEFAULT).toBe(1440);
    expect(d.proofRequired).toBe(true);
    expect(d.maxEntriesPerOrder).toBe(10);
    expect(MAX_ENTRIES_DEFAULT).toBe(10);
    expect(d.allowSeparate && d.allowGroup).toBe(true);
    expect(d.recipientNames).toBe("optional");
    expect(d.bankDetailsOverride).toEqual({ bank: "", holder: "", account: "", notes: "" });
  });

  it("gives a fresh object every time", () => {
    const a = defaultEventSettings();
    a.bankDetailsOverride.bank = "changed";
    expect(defaultEventSettings().bankDetailsOverride.bank).toBe("");
  });

  it("only draft, published and sales_closed can be changed", () => {
    for (const status of ["draft", "published", "sales_closed"]) expect(canChangeEventSettings(status)).toBe(true);
    for (const status of ["ended", "cancelled", "archived", "", null, undefined, 5]) {
      expect(canChangeEventSettings(status)).toBe(false);
    }
  });
});

describe("cleanWholeNumber", () => {
  it("accepts whole numbers in range, as text or as numbers", () => {
    expect(cleanWholeNumber("1440", 1, 10080)).toBe(1440);
    expect(cleanWholeNumber("  45  ", 1, 10080)).toBe(45);
    expect(cleanWholeNumber("0007", 1, 10080)).toBe(7);
    expect(cleanWholeNumber(30, 1, 10080)).toBe(30);
  });

  it("the edges are inclusive", () => {
    expect(cleanWholeNumber("1", 1, 10080)).toBe(1);
    expect(cleanWholeNumber("10080", 1, 10080)).toBe(10080);
    expect(cleanWholeNumber("0", 1, 10080)).toBeNull();
    expect(cleanWholeNumber("10081", 1, 10080)).toBeNull();
  });

  it("refuses everything that is not plainly a whole number, and never rounds", () => {
    for (const raw of ["", "  ", "12.5", "1e3", "-5", "+5", "0x10", "1,440", "12 5", "abc", "99999999999"]) {
      expect(cleanWholeNumber(raw, 1, 10080)).toBeNull();
    }
    for (const raw of [12.5, -1, NaN, Infinity, 2 ** 53, null, undefined, true, {}, [], ["5"]]) {
      expect(cleanWholeNumber(raw, 1, 10080)).toBeNull();
    }
  });
});

describe("cleanBoolean and cleanRecipientNames", () => {
  it("reads booleans and the words true/on/false/off, and guesses nothing else", () => {
    expect(cleanBoolean(true)).toBe(true);
    expect(cleanBoolean(false)).toBe(false);
    expect(cleanBoolean("on")).toBe(true);
    expect(cleanBoolean(" TRUE ")).toBe(true);
    expect(cleanBoolean("off")).toBe(false);
    expect(cleanBoolean("False")).toBe(false);
    for (const raw of ["", "yes", "no", "1", "0", null, undefined, 1, 0, {}]) expect(cleanBoolean(raw)).toBeNull();
  });

  it("recipient names must be exactly off, optional or required", () => {
    expect(cleanRecipientNames("off")).toBe("off");
    expect(cleanRecipientNames(" required ")).toBe("required");
    expect(cleanRecipientNames("optional")).toBe("optional");
    for (const raw of ["", "Optional", "always", null, undefined, 1]) expect(cleanRecipientNames(raw)).toBeNull();
  });
});

describe("cleanEventSettingsForm", () => {
  it("cleans a valid form", () => {
    const s = cleaned();
    expect(s).toEqual(defaultEventSettings());
  });

  it("takes text from the form and keeps the cleaned values", () => {
    const s = cleaned({
      holdMinutes: " 90 ",
      proofRequired: "off",
      maxEntriesPerOrder: "4",
      allowSeparate: "false",
      allowGroup: "on",
      recipientNames: "required",
    });
    expect(s.holdMinutes).toBe(90);
    expect(s.proofRequired).toBe(false);
    expect(s.maxEntriesPerOrder).toBe(4);
    expect(s.allowSeparate).toBe(false);
    expect(s.allowGroup).toBe(true);
    expect(s.recipientNames).toBe("required");
  });

  it("accepts the limits and refuses one past them", () => {
    expect(cleaned({ holdMinutes: String(HOLD_MINUTES_MAX) }).holdMinutes).toBe(10080);
    expect(errorOf({ holdMinutes: String(HOLD_MINUTES_MAX + 1) })).toBe("hold_minutes_invalid");
    expect(errorOf({ holdMinutes: "0" })).toBe("hold_minutes_invalid");
    expect(cleaned({ maxEntriesPerOrder: String(MAX_ENTRIES_MAX) }).maxEntriesPerOrder).toBe(100);
    expect(errorOf({ maxEntriesPerOrder: String(MAX_ENTRIES_MAX + 1) })).toBe("max_entries_invalid");
    expect(errorOf({ maxEntriesPerOrder: "0" })).toBe("max_entries_invalid");
    expect(errorOf({ maxEntriesPerOrder: "2.5" })).toBe("max_entries_invalid");
  });

  it("a field the form forgot to send is refused, never guessed", () => {
    expect(errorOf({ holdMinutes: undefined })).toBe("hold_minutes_invalid");
    expect(errorOf({ proofRequired: undefined })).toBe("proof_required_invalid");
    expect(errorOf({ maxEntriesPerOrder: undefined })).toBe("max_entries_invalid");
    expect(errorOf({ allowSeparate: undefined })).toBe("entry_options_invalid");
    expect(errorOf({ allowGroup: undefined })).toBe("entry_options_invalid");
    expect(errorOf({ recipientNames: undefined })).toBe("recipient_names_invalid");
  });

  it("at least one entry option must stay on", () => {
    expect(errorOf({ allowSeparate: false, allowGroup: false })).toBe("entry_options_invalid");
    expect(cleaned({ allowSeparate: false, allowGroup: true }).allowSeparate).toBe(false);
    expect(cleaned({ allowSeparate: true, allowGroup: false }).allowGroup).toBe(false);
  });

  it("an override with all four fields empty (or blank) stays all-empty", () => {
    const s = cleaned({ bankDetailsOverride: { bank: "  ", holder: "\t", account: "", notes: "\n" } });
    expect(s.bankDetailsOverride).toEqual({ bank: "", holder: "", account: "", notes: "" });
  });

  it("an override is cleaned like the organization's bank details", () => {
    const s = cleaned({
      bankDetailsOverride: { bank: "  Banco   Itau ", holder: "Under  Access", account: "123", notes: "a\r\n\r\n\r\n\r\nb" },
    });
    expect(s.bankDetailsOverride).toEqual({ bank: "Banco Itau", holder: "Under Access", account: "123", notes: "a\n\nb" });
  });

  it("a bank field that is too long is refused with its own error, never cut short", () => {
    expect(errorOf({ bankDetailsOverride: { bank: "x".repeat(101) } })).toBe("bank_too_long");
    expect(errorOf({ bankDetailsOverride: { holder: "x".repeat(101) } })).toBe("holder_too_long");
    expect(errorOf({ bankDetailsOverride: { account: "x".repeat(101) } })).toBe("account_too_long");
    expect(errorOf({ bankDetailsOverride: { notes: "x".repeat(501) } })).toBe("notes_too_long");
    expect(cleaned({ bankDetailsOverride: { notes: "x".repeat(500) } }).bankDetailsOverride.notes).toHaveLength(500);
  });

  it("an emoji counts as one character, as Postgres counts it", () => {
    const ok = cleaned({ bankDetailsOverride: { bank: "😀".repeat(100) } });
    expect(Array.from(ok.bankDetailsOverride.bank)).toHaveLength(100);
    expect(errorOf({ bankDetailsOverride: { bank: "😀".repeat(101) } })).toBe("bank_too_long");
  });

  it("reports the first problem in the order the database checks", () => {
    const everythingWrong: EventSettingsFormInput = {
      holdMinutes: "0",
      proofRequired: "maybe",
      maxEntriesPerOrder: "0",
      allowSeparate: false,
      allowGroup: false,
      recipientNames: "sometimes",
      bankDetailsOverride: { bank: "x".repeat(101) },
    };
    expect(errorOf(everythingWrong)).toBe("hold_minutes_invalid");
    const withoutHold = { ...everythingWrong, holdMinutes: "60" };
    expect(errorOf(withoutHold)).toBe("proof_required_invalid");
    const withoutProof = { ...withoutHold, proofRequired: true };
    expect(errorOf(withoutProof)).toBe("max_entries_invalid");
    const withoutMax = { ...withoutProof, maxEntriesPerOrder: "5" };
    expect(errorOf(withoutMax)).toBe("entry_options_invalid");
    const withoutEntry = { ...withoutMax, allowSeparate: true };
    expect(errorOf(withoutEntry)).toBe("recipient_names_invalid");
    const withoutNames = { ...withoutEntry, recipientNames: "off" };
    expect(errorOf(withoutNames)).toBe("bank_too_long");
  });

  it("junk instead of an object is treated as an empty override, and extra keys are dropped", () => {
    expect(cleaned({ bankDetailsOverride: null }).bankDetailsOverride.bank).toBe("");
    expect(cleaned({ bankDetailsOverride: "Banco" }).bankDetailsOverride.bank).toBe("");
    const s = cleaned({ bankDetailsOverride: { bank: "B", pin: "1234" } });
    expect(Object.keys(s.bankDetailsOverride)).toEqual(["bank", "holder", "account", "notes"]);
  });
});

describe("toUpdateEventSettingsArgs", () => {
  it("sends all seven values, and null for an empty override", () => {
    const args = toUpdateEventSettingsArgs("evt-1", cleaned());
    expect(args).toEqual({
      p_event: "evt-1",
      p_hold_minutes: 1440,
      p_proof_required: true,
      p_max_entries_per_order: 10,
      p_allow_separate: true,
      p_allow_group: true,
      p_recipient_names: "optional",
      p_bank_details_override: null,
    });
  });

  it("stores only the filled-in bank fields", () => {
    const settings = cleaned({ bankDetailsOverride: { bank: "Itau", holder: "", account: "42", notes: "" } });
    expect(toUpdateEventSettingsArgs("evt-1", settings).p_bank_details_override).toEqual({ bank: "Itau", account: "42" });
  });

  it("one filled field is enough to make it an override", () => {
    const settings = cleaned({ bankDetailsOverride: { notes: "Pay at the door" } });
    expect(toUpdateEventSettingsArgs("evt-1", settings).p_bank_details_override).toEqual({ notes: "Pay at the door" });
  });
});

describe("eventSettingsFromRow", () => {
  it("reads a row for the form", () => {
    const s = eventSettingsFromRow({
      hold_minutes: 45,
      proof_required: false,
      max_entries_per_order: 6,
      allow_separate: false,
      allow_group: true,
      recipient_names: "required",
      bank_details_override: { bank: "Itau", account: "42" },
    });
    expect(s).toEqual({
      holdMinutes: 45,
      proofRequired: false,
      maxEntriesPerOrder: 6,
      allowSeparate: false,
      allowGroup: true,
      recipientNames: "required",
      bankDetailsOverride: { bank: "Itau", holder: "", account: "42", notes: "" },
    });
  });

  it("a null override is all-empty", () => {
    expect(eventSettingsFromRow({ bank_details_override: null }).bankDetailsOverride).toEqual({
      bank: "",
      holder: "",
      account: "",
      notes: "",
    });
  });

  it("odd or missing values fall back to the defaults instead of crashing", () => {
    expect(eventSettingsFromRow({})).toEqual(defaultEventSettings());
    const odd = eventSettingsFromRow({
      hold_minutes: "soon",
      proof_required: "yes",
      max_entries_per_order: -3,
      recipient_names: "always",
      bank_details_override: ["x"],
    });
    expect(odd).toEqual(defaultEventSettings());
  });

  it("never shows an impossible form: both entry options off becomes separate on", () => {
    const s = eventSettingsFromRow({ allow_separate: false, allow_group: false });
    expect(s.allowSeparate).toBe(true);
    expect(s.allowGroup).toBe(false);
  });

  it("a row read for the form and sent back is the same settings", () => {
    const s = eventSettingsFromRow({ hold_minutes: 45, bank_details_override: { holder: "Ana" } });
    const again = cleanEventSettingsForm({
      holdMinutes: String(s.holdMinutes),
      proofRequired: s.proofRequired,
      maxEntriesPerOrder: String(s.maxEntriesPerOrder),
      allowSeparate: s.allowSeparate,
      allowGroup: s.allowGroup,
      recipientNames: s.recipientNames,
      bankDetailsOverride: s.bankDetailsOverride,
    });
    expect(again.ok && sameEventSettings(again.settings, s)).toBe(true);
  });
});

describe("mapEventSettingsError", () => {
  it("maps each message the function raises", () => {
    const cases: Array<[string, string]> = [
      ["event_locked", "event_locked"],
      ["hold_minutes_invalid", "hold_minutes_invalid"],
      ["proof_required_invalid", "proof_required_invalid"],
      ["max_entries_invalid", "max_entries_invalid"],
      ["entry_options_invalid", "entry_options_invalid"],
      ["recipient_names_invalid", "recipient_names_invalid"],
      ["bank_details_invalid", "bank_details_invalid"],
      ["event_not_found", "not_found"],
      ["not allowed", "not_allowed"],
      ["not authenticated", "not_allowed"],
    ];
    for (const [message, expected] of cases) expect(mapEventSettingsError({ message })).toBe(expected);
  });

  it("maps by SQLSTATE when the message is missing", () => {
    expect(mapEventSettingsError({ code: "P0002" })).toBe("not_found");
    expect(mapEventSettingsError({ code: "42501" })).toBe("not_allowed");
    expect(mapEventSettingsError({ code: "28000" })).toBe("not_allowed");
    expect(mapEventSettingsError({ code: "XX000", message: "boom" })).toBe("generic");
    expect(mapEventSettingsError({})).toBe("generic");
  });

  it("maps the table's own checks, and does not take the dates check for the entry options", () => {
    expect(
      mapEventSettingsError({ message: 'new row for relation "events" violates check constraint "events_hold_minutes_check"' }),
    ).toBe("hold_minutes_invalid");
    expect(
      mapEventSettingsError({
        message: 'new row for relation "events" violates check constraint "events_max_entries_per_order_check"',
      }),
    ).toBe("max_entries_invalid");
    expect(mapEventSettingsError({ message: 'new row for relation "events" violates check constraint "events_check1"' })).toBe(
      "entry_options_invalid",
    );
    expect(mapEventSettingsError({ message: 'new row for relation "events" violates check constraint "events_check"' })).toBe(
      "generic",
    );
  });

  it("a locked event outranks everything else in the same message", () => {
    expect(mapEventSettingsError({ message: "event_locked hold_minutes_invalid" })).toBe("event_locked");
  });
});

describe("eventSettingsErrorField", () => {
  it("points each error at its field", () => {
    expect(eventSettingsErrorField("hold_minutes_invalid")).toBe("hold_minutes");
    expect(eventSettingsErrorField("proof_required_invalid")).toBe("proof_required");
    expect(eventSettingsErrorField("max_entries_invalid")).toBe("max_entries");
    expect(eventSettingsErrorField("entry_options_invalid")).toBe("entry_options");
    expect(eventSettingsErrorField("recipient_names_invalid")).toBe("recipient_names");
    expect(eventSettingsErrorField("bank_too_long")).toBe("bank");
    expect(eventSettingsErrorField("holder_too_long")).toBe("holder");
    expect(eventSettingsErrorField("account_too_long")).toBe("account");
    expect(eventSettingsErrorField("notes_too_long")).toBe("notes");
  });

  it("whole-form errors point at no field", () => {
    for (const error of ["bank_details_invalid", "event_locked", "not_allowed", "not_found", "generic"] as const) {
      expect(eventSettingsErrorField(error)).toBeNull();
    }
  });
});

describe("sameEventSettings", () => {
  it("is true for equal settings and false for any single difference", () => {
    const base = defaultEventSettings();
    expect(sameEventSettings(base, defaultEventSettings())).toBe(true);
    expect(sameEventSettings(base, { ...base, holdMinutes: 60 })).toBe(false);
    expect(sameEventSettings(base, { ...base, proofRequired: false })).toBe(false);
    expect(sameEventSettings(base, { ...base, maxEntriesPerOrder: 11 })).toBe(false);
    expect(sameEventSettings(base, { ...base, allowSeparate: false })).toBe(false);
    expect(sameEventSettings(base, { ...base, allowGroup: false })).toBe(false);
    expect(sameEventSettings(base, { ...base, recipientNames: "off" })).toBe(false);
    expect(
      sameEventSettings(base, { ...base, bankDetailsOverride: { ...base.bankDetailsOverride, notes: "x" } }),
    ).toBe(false);
  });

  it("compares as they are: a trailing space is an edit", () => {
    const a = { ...defaultEventSettings(), bankDetailsOverride: { bank: "Itau", holder: "", account: "", notes: "" } };
    const b = { ...a, bankDetailsOverride: { ...a.bankDetailsOverride, bank: "Itau " } };
    expect(sameEventSettings(a, b)).toBe(false);
  });
});
