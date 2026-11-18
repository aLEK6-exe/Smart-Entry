// Pure helpers for the event settings (step 1.10, Part 1.1): cleaning what the settings form sends,
// reading the seven columns back for the form, building the arguments of the database function
// update_event_settings, and making its errors read friendly. No database or framework imports, so
// they are easy to unit test. update_event_settings stays the real authority: everything here only
// cleans the values, tells the person which field to fix, and makes database errors friendly. If a
// rule here and the database ever disagree, the database wins and the person sees a friendly error
// instead of a broken save. Builds on org-settings.ts (the bank details, character counting) and
// event-edit.ts (which statuses can be changed); nothing is copied from them and neither is changed.
//
// The seven settings (EVT-05, EVT-06, EVT-10), as columns of `events`:
//   hold_minutes, proof_required, max_entries_per_order, allow_separate, allow_group,
//   recipient_names, bank_details_override
//
// The rules:
//   * Hold time: how long a buyer's tickets are kept while they pay and send the proof. A whole
//     number of MINUTES, 1 to 10080 (7 days), default 1440 (24 h). The unit shown in the form is
//     minutes: it is exactly what is stored, so any stored value shows as it is and nothing is rounded
//     (a form in hours could not show 45). The upper limit is a decision made here, not the table's
//     (the column only says > 0); the database function enforces the same limit.
//   * Proof required: on or off, default on.
//   * Max entries per order: a whole number, 1 to 100, default 10. It counts PEOPLE, not QR codes
//     (ORD-21): a group pass of 8 counts as 8. The limit of 100 is decided here, like the hold limit.
//   * Entry options: allow_separate (one ticket and one QR per person) and allow_group (one QR for
//     the whole group). At least one must stay on, as the table's own check says (entry_options_invalid).
//     recipient_names: off, optional or required (whether each person's name is asked for), default
//     optional.
//   * Bank details override: the same four fields and limits as the organization's (1.7, reused from
//     org-settings.ts: bank, holder, account 100 characters, notes 500). ALL FOUR EMPTY MEANS NULL,
//     which means "use the organization's bank details"; a filled-in override replaces the
//     organization's as a whole (fields are not mixed). A value that is too long is REFUSED with its
//     own error and is NEVER cut short, as in 1.7.
//   * Whole numbers come from a form, so they arrive as text: "1440", with spaces around it or leading
//     zeros, is fine; "", "12.5", "1e3", "-5", "+5", "0x10" and "1,440" are not (hold_minutes_invalid /
//     max_entries_invalid, the same error as out of range: the person fixes the same field either
//     way). A real number is accepted when it is a whole number in range. Nothing is rounded.
//   * Booleans: a real boolean, or the text "true"/"on" and "false"/"off". Anything else, a missing
//     value included, is refused instead of guessed, so a form that forgot to send a field never turns
//     the proof requirement off by accident. (Part 1.2 sends explicit true/false from controlled inputs.)
//   * Statuses: draft, published and sales_closed can be changed, exactly isEventEditable from
//     event-edit.ts. ended, cancelled and any status this file does not know are locked
//     (event_locked): it fails closed. Orders only arrive in Phase 2, so what a later change of the
//     hold time or of the entry options means for orders already made is decided there.
//
// What Part 1.1 writes update_event_settings to raise (SQLSTATE in brackets), in this order, the first
// problem being the one reported:
//   not authenticated [28000] · not allowed [42501] · event_locked [55000]
//   hold_minutes_invalid, proof_required_invalid, max_entries_invalid, entry_options_invalid,
//   recipient_names_invalid, bank_details_invalid [22023]
//   event_not_found [P0002]
// not allowed also answers an unknown event, so nobody can probe which event ids exist;
// event_not_found is only left for the event disappearing between the first check and the lock.
// event_locked is checked right after authority (an event that cannot be changed at all outranks
// bad values) and again after the locks are taken, because a status may change while a call waits.
//
// What the database must check for itself, because it cannot trust this file:
//   * authority: owner or manager of the EVENT'S organization, before anything else, and again after
//     the organization lock and then the event lock (a removal or a suspension may commit meanwhile);
//   * the status: only draft, published and sales_closed (anything else is event_locked);
//   * hold_minutes: not null, 1 to 10080 (hold_minutes_invalid);
//   * proof_required, allow_separate, allow_group: not null (proof_required_invalid for the first;
//     entry_options_invalid for the other two), and allow_separate or allow_group true;
//   * max_entries_per_order: not null, 1 to 100 (max_entries_invalid);
//   * recipient_names: text that is exactly off, optional or required (recipient_names_invalid; the
//     parameter is text, not the enum, so a wrong word is this message and not a cast error);
//   * the override: SQL null, JSON null and {} all mean "not set" and are stored as null; anything
//     else must pass private.bank_details_shape_ok from 1.7 (bank_details_invalid);
//   * what changed: compared value by value, and nothing is written (no audit entry either) when
//     nothing differs. The audit entry (event.settings_updated) holds field NAMES only, never values:
//     which of the seven changed, and which bank keys differ when the override changed.
//
// Errors the table raises on its own (events_hold_minutes_check, events_max_entries_per_order_check and
// the second unnamed table check, events_check1, which is allow_separate or allow_group) are mapped too,
// in case the function is ever bypassed.

import { isEventEditable } from "./event-edit";
import {
  BANK_DETAIL_FIELDS,
  cleanBankDetails,
  isBankDetailsSet,
  readBankDetails,
  toStoredBankDetails,
  emptyBankDetails,
  type BankDetailField,
  type BankDetails,
  type BankFieldError,
  type StoredBankDetails,
} from "./org-settings";

// ---------------------------------------------------------------------------
// Limits and defaults
// ---------------------------------------------------------------------------

/** Hold time in minutes. The database function uses the same numbers. */
export const HOLD_MINUTES_MIN = 1;
export const HOLD_MINUTES_MAX = 10080; // 7 days
export const HOLD_MINUTES_DEFAULT = 1440; // 24 h

/** People per order (not QR codes). The database function uses the same numbers. */
export const MAX_ENTRIES_MIN = 1;
export const MAX_ENTRIES_MAX = 100;
export const MAX_ENTRIES_DEFAULT = 10;

/** In the order the form shows them. Same words as the database enum recipient_names_mode. */
export const RECIPIENT_NAMES_MODES = ["off", "optional", "required"] as const;
export type RecipientNamesMode = (typeof RECIPIENT_NAMES_MODES)[number];
export const RECIPIENT_NAMES_DEFAULT: RecipientNamesMode = "optional";

/** Can the settings of an event in this status be changed? Fails closed: an unknown or missing status is no. */
export function canChangeEventSettings(status: unknown): boolean {
  return isEventEditable(status);
}

// ---------------------------------------------------------------------------
// The settings
// ---------------------------------------------------------------------------

/**
 * The seven settings as the form handles them. The override has the four fields as strings, "" when
 * empty, like the organization's form; all four empty means "use the organization's".
 */
export type EventSettings = {
  holdMinutes: number;
  proofRequired: boolean;
  maxEntriesPerOrder: number;
  allowSeparate: boolean;
  allowGroup: boolean;
  recipientNames: RecipientNamesMode;
  bankDetailsOverride: BankDetails;
};

/** What a new event has (the table's defaults). A fresh object every time. */
export function defaultEventSettings(): EventSettings {
  return {
    holdMinutes: HOLD_MINUTES_DEFAULT,
    proofRequired: true,
    maxEntriesPerOrder: MAX_ENTRIES_DEFAULT,
    allowSeparate: true,
    allowGroup: true,
    recipientNames: RECIPIENT_NAMES_DEFAULT,
    bankDetailsOverride: emptyBankDetails(),
  };
}

/** The columns the edit page selects and gives to the settings section. */
export type EventSettingsSource = {
  hold_minutes?: unknown;
  proof_required?: unknown;
  max_entries_per_order?: unknown;
  allow_separate?: unknown;
  allow_group?: unknown;
  recipient_names?: unknown;
  bank_details_override?: unknown;
};

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

/**
 * Reads an event row for the form. Forgiving on purpose, like readBankDetails: a value that is
 * missing or odd falls back to the default, so an odd row can never crash the page. (The table's
 * checks make odd values impossible in practice, but the page must not depend on that.)
 */
export function eventSettingsFromRow(row: EventSettingsSource): EventSettings {
  const defaults = defaultEventSettings();
  let allowSeparate = typeof row.allow_separate === "boolean" ? row.allow_separate : defaults.allowSeparate;
  const allowGroup = typeof row.allow_group === "boolean" ? row.allow_group : defaults.allowGroup;
  if (!allowSeparate && !allowGroup) allowSeparate = true; // the table forbids this; never show an impossible form
  return {
    holdMinutes: inRange(row.hold_minutes, 1, Number.MAX_SAFE_INTEGER) ? row.hold_minutes : defaults.holdMinutes,
    proofRequired: typeof row.proof_required === "boolean" ? row.proof_required : defaults.proofRequired,
    maxEntriesPerOrder: inRange(row.max_entries_per_order, 1, Number.MAX_SAFE_INTEGER)
      ? row.max_entries_per_order
      : defaults.maxEntriesPerOrder,
    allowSeparate,
    allowGroup,
    recipientNames: (RECIPIENT_NAMES_MODES as readonly unknown[]).includes(row.recipient_names)
      ? (row.recipient_names as RecipientNamesMode)
      : defaults.recipientNames,
    bankDetailsOverride: readBankDetails(row.bank_details_override),
  };
}

// ---------------------------------------------------------------------------
// Cleaning single values
// ---------------------------------------------------------------------------

/**
 * A whole number from a form field or a real number, within min..max; null otherwise. Text is trimmed
 * and must be only digits (leading zeros are fine). Nothing is rounded or cut.
 */
export function cleanWholeNumber(raw: unknown, min: number, max: number): number | null {
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string") {
    const text = raw.trim();
    if (!/^[0-9]{1,9}$/.test(text)) return null;
    value = Number(text);
  } else {
    return null;
  }
  return inRange(value, min, max) ? value : null;
}

/** A boolean from a real boolean or the text true/on/false/off; null for anything else (never guessed). */
export function cleanBoolean(raw: unknown): boolean | null {
  if (typeof raw === "boolean") return raw;
  if (typeof raw !== "string") return null;
  const text = raw.trim().toLowerCase();
  if (text === "true" || text === "on") return true;
  if (text === "false" || text === "off") return false;
  return null;
}

/** off, optional or required (exactly, after trimming); null otherwise. */
export function cleanRecipientNames(raw: unknown): RecipientNamesMode | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  return (RECIPIENT_NAMES_MODES as readonly string[]).includes(text) ? (text as RecipientNamesMode) : null;
}

// ---------------------------------------------------------------------------
// The settings form
// ---------------------------------------------------------------------------

/** What the form can get wrong, before anything is sent to the database. */
export type EventSettingsFormError =
  | "hold_minutes_invalid"
  | "proof_required_invalid"
  | "max_entries_invalid"
  | "entry_options_invalid"
  | "recipient_names_invalid"
  | BankFieldError;

export type EventSettingsFormInput = {
  holdMinutes?: unknown;
  proofRequired?: unknown;
  maxEntriesPerOrder?: unknown;
  allowSeparate?: unknown;
  allowGroup?: unknown;
  recipientNames?: unknown;
  bankDetailsOverride?: unknown;
};

export type CleanEventSettingsResult =
  | { ok: true; settings: EventSettings }
  | { ok: false; error: EventSettingsFormError };

/**
 * Cleans the whole form. The first problem found is reported, in the order the database function
 * checks: hold time, proof, max entries, entry options (a value that is not on/off, then neither
 * turned on), recipient names, then the bank fields in form order.
 */
export function cleanEventSettingsForm(raw: EventSettingsFormInput): CleanEventSettingsResult {
  const holdMinutes = cleanWholeNumber(raw.holdMinutes, HOLD_MINUTES_MIN, HOLD_MINUTES_MAX);
  if (holdMinutes === null) return { ok: false, error: "hold_minutes_invalid" };

  const proofRequired = cleanBoolean(raw.proofRequired);
  if (proofRequired === null) return { ok: false, error: "proof_required_invalid" };

  const maxEntriesPerOrder = cleanWholeNumber(raw.maxEntriesPerOrder, MAX_ENTRIES_MIN, MAX_ENTRIES_MAX);
  if (maxEntriesPerOrder === null) return { ok: false, error: "max_entries_invalid" };

  const allowSeparate = cleanBoolean(raw.allowSeparate);
  const allowGroup = cleanBoolean(raw.allowGroup);
  if (allowSeparate === null || allowGroup === null || (!allowSeparate && !allowGroup)) {
    return { ok: false, error: "entry_options_invalid" };
  }

  const recipientNames = cleanRecipientNames(raw.recipientNames);
  if (recipientNames === null) return { ok: false, error: "recipient_names_invalid" };

  const bank = cleanBankDetails(raw.bankDetailsOverride);
  if (!bank.ok) return { ok: false, error: bank.error };

  return {
    ok: true,
    settings: {
      holdMinutes,
      proofRequired,
      maxEntriesPerOrder,
      allowSeparate,
      allowGroup,
      recipientNames,
      bankDetailsOverride: bank.details,
    },
  };
}

// ---------------------------------------------------------------------------
// The database call
// ---------------------------------------------------------------------------

/** The named arguments of update_event_settings, exactly as supabase.rpc wants them. */
export type UpdateEventSettingsArgs = {
  p_event: string;
  p_hold_minutes: number;
  p_proof_required: boolean;
  p_max_entries_per_order: number;
  p_allow_separate: boolean;
  p_allow_group: boolean;
  p_recipient_names: RecipientNamesMode;
  p_bank_details_override: StoredBankDetails | null;
};

/**
 * Turns cleaned settings into the arguments of update_event_settings. All seven are always sent.
 * The override is null when all four fields are empty ("use the organization's"), otherwise only the
 * filled-in fields (toStoredBankDetails), so no empty strings are stored.
 */
export function toUpdateEventSettingsArgs(eventId: string, settings: EventSettings): UpdateEventSettingsArgs {
  return {
    p_event: eventId,
    p_hold_minutes: settings.holdMinutes,
    p_proof_required: settings.proofRequired,
    p_max_entries_per_order: settings.maxEntriesPerOrder,
    p_allow_separate: settings.allowSeparate,
    p_allow_group: settings.allowGroup,
    p_recipient_names: settings.recipientNames,
    p_bank_details_override: isBankDetailsSet(settings.bankDetailsOverride)
      ? toStoredBankDetails(settings.bankDetailsOverride)
      : null,
  };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Everything the settings section may have to say about a failed save (form problems and database ones). */
export type EventSettingsError =
  | EventSettingsFormError
  | "bank_details_invalid" // the database refused the shape; should not happen after cleaning
  | "event_locked"
  | "not_allowed"
  | "not_found"
  | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what update_event_settings raises (see the header) to a friendly key.
 *
 * Extra cases are mapped because they can still happen without the function's own checks: the
 * table's checks (events_hold_minutes_check, events_max_entries_per_order_check, and events_check1,
 * the second unnamed table check, matched WITH its quotes so events_check, the dates check, is not
 * taken for it). An expired session reaches the database as "anon" and fails with 42501, so it
 * reads as not_allowed, the same way the other actions treat it. A missing column grant ("permission
 * denied") is 42501 too.
 */
export function mapEventSettingsError(error: DbError): EventSettingsError {
  const message = error.message ?? "";
  if (message.includes("event_locked")) return "event_locked";
  if (message.includes("hold_minutes_invalid") || message.includes("events_hold_minutes_check")) {
    return "hold_minutes_invalid";
  }
  if (message.includes("proof_required_invalid")) return "proof_required_invalid";
  if (message.includes("max_entries_invalid") || message.includes("events_max_entries_per_order_check")) {
    return "max_entries_invalid";
  }
  if (message.includes("entry_options_invalid") || message.includes('"events_check1"')) {
    return "entry_options_invalid";
  }
  if (message.includes("recipient_names_invalid")) return "recipient_names_invalid";
  if (message.includes("bank_details_invalid")) return "bank_details_invalid";
  if (message.includes("event_not_found") || error.code === "P0002") return "not_found";
  if (
    error.code === "42501" ||
    error.code === "28000" ||
    message.includes("not allowed") ||
    message.includes("not authenticated")
  ) {
    return "not_allowed";
  }
  return "generic";
}

// ---------------------------------------------------------------------------
// Showing the result on the settings form (step 1.10 Part 1.2 uses these)
// ---------------------------------------------------------------------------

/** The part of the form a failed save is about. The two entry checkboxes share one field. */
export type EventSettingsErrorField =
  | "hold_minutes"
  | "proof_required"
  | "max_entries"
  | "entry_options"
  | "recipient_names"
  | BankDetailField;

/**
 * Which field an error belongs to, so its message can sit right under that field. null means the
 * message is about the whole form (locked, not allowed, not found, bank details refused, generic).
 */
export function eventSettingsErrorField(error: EventSettingsError): EventSettingsErrorField | null {
  switch (error) {
    case "hold_minutes_invalid":
      return "hold_minutes";
    case "proof_required_invalid":
      return "proof_required";
    case "max_entries_invalid":
      return "max_entries";
    case "entry_options_invalid":
      return "entry_options";
    case "recipient_names_invalid":
      return "recipient_names";
    case "bank_too_long":
      return "bank";
    case "holder_too_long":
      return "holder";
    case "account_too_long":
      return "account";
    case "notes_too_long":
      return "notes";
    default:
      return null;
  }
}

/**
 * Do these two settings hold exactly the same values? The form uses it to show "Saved" only while
 * what is on screen is still what was saved. Compared as they are (no cleaning), so a trailing space
 * in a bank field counts as an edit.
 */
export function sameEventSettings(a: EventSettings, b: EventSettings): boolean {
  return (
    a.holdMinutes === b.holdMinutes &&
    a.proofRequired === b.proofRequired &&
    a.maxEntriesPerOrder === b.maxEntriesPerOrder &&
    a.allowSeparate === b.allowSeparate &&
    a.allowGroup === b.allowGroup &&
    a.recipientNames === b.recipientNames &&
    BANK_DETAIL_FIELDS.every((field) => a.bankDetailsOverride[field] === b.bankDetailsOverride[field])
  );
}
