// Pure helpers for the organization settings page (step 1.7): the name, the default currency and
// the bank details that buyers see at checkout (EVT-06). No database or framework imports, so
// they are easy to unit test. The database function update_organization (Part B) stays the real
// authority: everything here only cleans what the form sends, tells the person which field to
// fix, and makes database errors read friendly. If a rule here and the database ever disagree,
// the database wins and the person sees a friendly error instead of a broken save.
//
// The rules:
//   * Name: 2 to 100 characters after cleaning (same as the organizations.name check).
//   * Default currency: three letters, kept as capitals ("pyg" becomes "PYG").
//   * Bank details: four text fields, bank, holder, account (number or alias) and notes. They are
//     trimmed, and each has a length limit. Bank details are shown to buyers by design (EVT-06),
//     so nothing in them is a secret.
//   * All four fields empty means "not set yet". It is stored as {} (the column default), and
//     only the filled-in fields are written, so an empty field never reads back as "".
//   * Event settings (step 1.10) reuse the bank details helpers: same fields, and an empty
//     override means "use the organization's".
//
// Lengths are counted the way Postgres counts them (characters, not UTF-16 units), so one emoji
// is 1 and never trips a check that the database would have accepted, or the other way round.
//
// What Part B writes update_organization to raise (SQLSTATE in brackets):
//   not authenticated [28000] · not allowed [42501] · organization_not_found [P0002]
//   name_invalid, currency_invalid, bank_details_invalid [22023]
//
// What the database must check for itself, because it cannot trust this file:
//   * the currency against ^[A-Z]{3}$ (the column is char(3), which PADS short values, so "US"
//     becomes "US " and still passes the existing upper-case check);
//   * bank_details is an object with only the keys in BANK_DETAIL_FIELDS, every value a
//     non-empty string no longer than BANK_DETAIL_MAX says.

// ---------------------------------------------------------------------------
// Text cleaning
// ---------------------------------------------------------------------------

/** Characters in the way Postgres length() counts them: code points, not UTF-16 units. (Also used by events.ts.) */
export function charLength(value: string): number {
  return Array.from(value).length;
}

// Control characters (NUL, tab, newline, DEL, the C1 range) become a space. A loop instead of a
// regex range, so there is no raw control character in a pattern (same approach as safeNextPath).
function blankControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    const isControl = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    out += isControl ? " " : value.charAt(i);
  }
  return out;
}

/** One line of text: anything that is not a plain character becomes a single space; then trimmed. (Also used by events.ts.) */
export function cleanOneLine(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return blankControlChars(raw).replace(/\s+/g, " ").trim();
}

/** Several lines (the notes; the review's rejection reason, 2.5): each line cleaned like one line, at most one blank line in a row. */
export function cleanMultiLine(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .split(/\r\n|\r|\n/)
    .map(cleanOneLine)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Name and default currency
// ---------------------------------------------------------------------------

export const ORG_NAME_MIN = 2;
export const ORG_NAME_MAX = 100;

/** The cleaned organization name, or null when it is too short or too long once cleaned. */
export function cleanOrgName(raw: unknown): string | null {
  const name = cleanOneLine(raw);
  const length = charLength(name);
  return length >= ORG_NAME_MIN && length <= ORG_NAME_MAX ? name : null;
}

/**
 * The currency as three capital letters ("pyg" -> "PYG"), or null. The shape is checked BEFORE
 * the upper-casing on purpose: toUpperCase() can turn one letter into two ("ß" -> "SS", "ſ" -> "S"),
 * which would let "ßa" slip through as "SSA". Only plain A to Z is accepted.
 */
export function cleanCurrency(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return /^[A-Za-z]{3}$/.test(value) ? value.toUpperCase() : null;
}

// ---------------------------------------------------------------------------
// Bank details
// ---------------------------------------------------------------------------

/** In the order the form shows them. These are also the keys inside the stored jsonb. */
export const BANK_DETAIL_FIELDS = ["bank", "holder", "account", "notes"] as const;
export type BankDetailField = (typeof BANK_DETAIL_FIELDS)[number];

/** Longest value per field, in characters. Part B's shape check in the database uses the same numbers. */
export const BANK_DETAIL_MAX: Readonly<Record<BankDetailField, number>> = {
  bank: 100,
  holder: 100,
  account: 100, // an account number, or an alias (which can look like an email address)
  notes: 500, // the only field that may have line breaks
};

/** The four fields as the form handles them: every field is a string, "" when empty. */
export type BankDetails = Record<BankDetailField, string>;

/** The jsonb as stored: only the filled-in fields. {} means "not set yet". */
export type StoredBankDetails = Partial<Record<BankDetailField, string>>;

/** A fresh object every time, so nobody can change a shared one by accident. */
export function emptyBankDetails(): BankDetails {
  return { bank: "", holder: "", account: "", notes: "" };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Which field is too long. Shown next to that field. */
export type BankFieldError = `${BankDetailField}_too_long`;

export type CleanBankDetailsResult =
  | { ok: true; details: BankDetails }
  | { ok: false; error: BankFieldError };

/**
 * Cleans the four form values. Missing and non-string values (a File, null) count as empty, and
 * unknown keys are dropped. A value that is too long is REFUSED, never cut short, so nobody
 * saves a half bank account number without noticing. The first field that is too long, in form
 * order, is the one reported.
 */
export function cleanBankDetails(raw: unknown): CleanBankDetailsResult {
  const input = isPlainObject(raw) ? raw : {};
  const details = emptyBankDetails();
  for (const field of BANK_DETAIL_FIELDS) {
    const value = field === "notes" ? cleanMultiLine(input[field]) : cleanOneLine(input[field]);
    if (charLength(value) > BANK_DETAIL_MAX[field]) {
      return { ok: false, error: `${field}_too_long` };
    }
    details[field] = value;
  }
  return { ok: true, details };
}

/** Is at least one field filled in? All empty means "not set yet" (blank-only values count as empty). */
export function isBankDetailsSet(details: BankDetails): boolean {
  return BANK_DETAIL_FIELDS.some((field) => details[field].trim() !== "");
}

/**
 * What goes into the jsonb column: only the filled-in fields, so "not set yet" is {} and no
 * empty strings are stored. Expects details that already went through cleanBankDetails.
 */
export function toStoredBankDetails(details: BankDetails): StoredBankDetails {
  const stored: StoredBankDetails = {};
  for (const field of BANK_DETAIL_FIELDS) {
    if (details[field].trim() !== "") stored[field] = details[field];
  }
  return stored;
}

/**
 * Reads the jsonb back for the form (and, from step 2.2, for checkout). Forgiving on purpose:
 * anything that is not an object gives all-empty, and unknown keys and non-string values are
 * ignored, so an odd row can never crash the page.
 */
export function readBankDetails(stored: unknown): BankDetails {
  const details = emptyBankDetails();
  if (!isPlainObject(stored)) return details;
  for (const field of BANK_DETAIL_FIELDS) {
    const value = stored[field];
    if (typeof value === "string") details[field] = value;
  }
  return details;
}

// ---------------------------------------------------------------------------
// The settings form
// ---------------------------------------------------------------------------

/** What the form can get wrong, before anything is sent to the database. */
export type OrgSettingsFormError = "name_invalid" | "currency_invalid" | BankFieldError;

export type OrgSettingsFormInput = {
  name?: unknown;
  defaultCurrency?: unknown;
  bankDetails?: unknown;
};

/** The cleaned form: ready for update_organization (use toStoredBankDetails for the jsonb). */
export type OrgSettings = {
  name: string;
  defaultCurrency: string;
  bankDetails: BankDetails;
};

/** Cleans the whole form. The first problem found is reported: name, currency, then the bank fields in form order. */
export function cleanOrgSettingsForm(
  raw: OrgSettingsFormInput,
): { ok: true; settings: OrgSettings } | { ok: false; error: OrgSettingsFormError } {
  const name = cleanOrgName(raw.name);
  if (name === null) return { ok: false, error: "name_invalid" };

  const defaultCurrency = cleanCurrency(raw.defaultCurrency);
  if (defaultCurrency === null) return { ok: false, error: "currency_invalid" };

  const bank = cleanBankDetails(raw.bankDetails);
  if (!bank.ok) return { ok: false, error: bank.error };

  return { ok: true, settings: { name, defaultCurrency, bankDetails: bank.details } };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Everything the settings page may have to say about a failed save (form problems and database ones). */
export type OrgSettingsError =
  | OrgSettingsFormError
  | "bank_details_invalid" // the database refused the shape; should not happen after cleaning
  | "not_allowed"
  | "not_found"
  | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what update_organization raises (see the header) to a friendly key.
 *
 * Extra cases are mapped because they can still happen without the function's own checks: the
 * check constraints from schema v0 (organizations_name_check, organizations_default_currency_check)
 * and a currency longer than char(3) ("value too long for type character(3)").
 *
 * An expired session reaches the database as "anon" and fails with 42501, so it reads as
 * not_allowed here, the same way the member and invitation actions treat it.
 */
export function mapOrgSettingsError(error: DbError): OrgSettingsError {
  const message = error.message ?? "";
  if (message.includes("name_invalid") || message.includes("organizations_name_check")) return "name_invalid";
  if (
    message.includes("currency_invalid") ||
    message.includes("organizations_default_currency_check") ||
    message.includes("value too long for type character(3)")
  ) {
    return "currency_invalid";
  }
  if (message.includes("bank_details_invalid")) return "bank_details_invalid";
  if (message.includes("organization_not_found") || error.code === "P0002") return "not_found";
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
// Showing the result on the settings form (step 1.7 Part C)
// ---------------------------------------------------------------------------

/** The part of the form a failed save is about. */
export type OrgSettingsErrorField = "name" | "currency" | BankDetailField;

/**
 * Which field an error belongs to, so its message can sit right under that field. null means the
 * message is about the whole form (not allowed, not found, bank details refused, generic).
 */
export function orgSettingsErrorField(error: OrgSettingsError): OrgSettingsErrorField | null {
  switch (error) {
    case "name_invalid":
      return "name";
    case "currency_invalid":
      return "currency";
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
 * what is on screen is still what was saved: the moment someone edits a field, the notice goes.
 * Compared as they are (no cleaning), so a trailing space counts as an edit.
 */
export function sameOrgSettings(a: OrgSettings, b: OrgSettings): boolean {
  return (
    a.name === b.name &&
    a.defaultCurrency === b.defaultCurrency &&
    BANK_DETAIL_FIELDS.every((field) => a.bankDetails[field] === b.bankDetails[field])
  );
}
