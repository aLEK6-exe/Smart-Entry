// Pure helpers for ticket types (step 1.11, Part 1): cleaning what the add/edit form sends, turning a
// typed price into minor units and back, reading a ticket_types row for the form, building the
// arguments of the three database functions Part 2 will write, and making their errors read friendly.
// No database or framework imports, so they are easy to unit test. The database functions stay the
// real authority: everything here only cleans the values, tells the person which field to fix, and
// makes database errors friendly. If a rule here and the database ever disagree, the database wins and
// the person sees a friendly error instead of a broken save. Builds on org-settings.ts (character
// counting, one-line cleaning), event-edit.ts (which statuses can be changed, optional one-line
// text) and event-settings.ts (whole numbers); nothing is copied from them and none is changed.
//
// The four fields of this step (TKT-01), as columns of `ticket_types`:
//   name, description, price_minor, quantity
// The other columns (sale window, min/max per order, visibility, perk label: step 1.12; sort_order,
// is_active) are NOT touched here. A new ticket type gets the table's defaults for them (public,
// minimum 1 per order, no maximum, no window, no label, active).
//
// The rules:
//   * Name: one line, 1 to 80 characters (the table's own check), counted the way Postgres counts
//     them. Too long is refused and never cut short. Two ticket types of one event may not have the
//     same name, ignoring capital letters (name_taken): buyers would see two identical buttons.
//   * Description: optional, one line, at most 300 characters (a decision made here; the column has
//     no limit). Empty means null (not set).
//   * Price: PER ENTRY, in the EVENT'S currency (the table has no currency column of its own; the
//     event's currency is locked since step 1.10 Part 2.1, so a price can never change currency under
//     its orders). Stored as an integer of minor units (D6): price_minor = 50000 is 50,000 PYG
//     (exponent 0) and 2550 is 25.50 USD (exponent 2). 0 is allowed (free, TKT-01). A group pass of
//     N entries costs N x price and uses N units of stock (lineTotalMinor). The upper limit,
//     PRICE_MINOR_MAX = 10,000,000,000 minor units, is a decision made here (the column only says
//     >= 0); it is chosen so that PRICE_MINOR_MAX x QUANTITY_MAX still fits in a safe JavaScript
//     integer (1e15 < 9.007e15), so no total in the app can silently lose digits.
//   * Quantity: PER ENTRY (a person, not a QR code, D11), a whole number, 0 to 100,000 (the table says
//     >= 0; the upper limit is a decision made here). 0 is allowed: a type that is not on sale yet or
//     is paused. Whole numbers only: "1.000" or "1,5" is refused, never read as 1000 or 15.
//   * The exponent of the currency (how many digits come after the decimal point) comes from Intl,
//     the same source for the form, the list and, later, the order totals: PYG 0, USD 2, KWD 3. This
//     file is the ONE place that knows it. The database never sees it: it stores whole minor units.
//   * Typing a price. The text is trimmed. For a currency with exponent 0 (PYG, the default) it is
//     digits only, or digits grouped by thousands with one kind of separator ("50.000", "50,000"):
//     there are no decimals in such a currency, so a group of exactly three digits is unambiguous.
//     For a currency with decimals it is digits, then optionally "." or "," and at most `exponent`
//     digits ("25", "25.5", "25,50"); thousands separators are NOT accepted there, because "1.500"
//     could mean 1.50 or 1500 and a price is never guessed. Nothing else is accepted: an empty text
//     (a form that forgot to send the field never makes a ticket free by accident), "-5", "+5", ".5",
//     "5.", "1e3", "0x10", "12 000", "NaN". Nothing is rounded: too many decimals is refused.
//     A real number is accepted only when its text is one of those forms.
//   * Statuses: draft, published and sales_closed can be changed, exactly isEventEditable from
//     event-edit.ts. ended, cancelled and any status this file does not know are locked
//     (event_locked): it fails closed.
//   * At most 30 ticket types per event (TICKET_TYPES_MAX_PER_EVENT, a decision made here): the public
//     page and the order form must stay readable. Counted under the event lock, create only.
//   * TKT-04, price: a price change never alters an existing order, because order_items.unit_price_minor
//     is copied when the order is made. Nothing to do here or in Part 2; Phase 2 must keep copying it.
//   * TKT-04, quantity: the quantity may never drop below the entries SOLD + RESERVED ("committed").
//     Committed = the sum of order_items.quantity of the type, over orders in pending_payment,
//     proof_submitted, approved or rejected (a rejected order can still be paid again until its hold
//     elapses, so it still holds its stock); expired and voided orders release theirs. This is
//     proposed here and written once, as the SQL function private.ticket_type_committed(uuid), which
//     step 2.1 (stock reservation) reuses and may refine. There are no orders before Phase 2, so until
//     then committed is 0 and the rule cannot fire. quantityCoversCommitted is the same rule for the
//     page. Lowering the quantity to exactly the committed number is allowed: that is how an organizer
//     stops selling a type that already has orders.
//   * Deleting: only a type with no order lines and no tickets (ticket_type_in_use otherwise; the
//     foreign keys of order_items and tickets are ON DELETE RESTRICT and say the same). A type that
//     has orders is stopped by lowering its quantity to the committed number, or, from step 1.12, by
//     hiding it.
//
// What Part 2 writes the three database functions to raise (SQLSTATE in brackets), in this order, the
// first problem being the one reported:
//
//   create_ticket_type(p_event, p_name, p_description, p_price_minor, p_quantity)  returns the new id
//     not authenticated [28000] · not allowed [42501] (also answers an unknown event) ·
//     event_locked [55000] ·
//     name_invalid, description_invalid, price_invalid, quantity_invalid [22023] ·
//     too_many_ticket_types [54000] · name_taken [23505] · event_not_found [P0002]
//   update_ticket_type(p_ticket_type, p_name, p_description, p_price_minor, p_quantity)
//     not authenticated [28000] · not allowed [42501] (also answers an unknown ticket type) ·
//     event_locked [55000] ·
//     name_invalid, description_invalid, price_invalid, quantity_invalid [22023] ·
//     quantity_below_sold [55000] (only when the quantity changes) · name_taken [23505] ·
//     ticket_type_not_found [P0002]
//   delete_ticket_type(p_ticket_type)
//     not authenticated [28000] · not allowed [42501] (also answers an unknown ticket type) ·
//     event_locked [55000] · ticket_type_in_use [23503] · ticket_type_not_found [P0002]
//
// not allowed also answers an unknown event or ticket type, so nobody can probe which ids exist; the
// two not_found messages are only left for the row disappearing between the first check and the lock.
// event_locked is checked right after authority (an event that cannot be changed at all outranks bad
// values) and again after the locks are taken, because a status may change while a call waits.
// Saving a ticket type with exactly the values it already has is NOT an error: nothing is written and
// there is no audit entry. Deleting one that is already gone is not_found, not a success: unlike the
// event moves there is nothing to repeat.
//
// What the database must check for itself, because it cannot trust this file:
//   * authority: owner or manager of the EVENT'S organization (the permission is manage_events),
//     before anything else, and again after the organization lock, then the event lock, then (update
//     and delete) the ticket type's own row lock, in that order, because a removal or a suspension may
//     commit meanwhile. Platform admins keep going through the server, as in 1.7 to 1.10;
//   * the status: only draft, published and sales_closed (anything else is event_locked);
//   * name: stored trimmed with inner whitespace collapsed (as cleanOneLine does), 1 to 80 characters
//     (name_invalid); unique per event ignoring capital letters, by a NEW unique index on
//     (event_id, lower(name)) whose violation becomes name_taken;
//   * description: null, or 1 to 300 characters once trimmed; blank means null (description_invalid);
//   * price_minor: not null, 0 to 10,000,000,000 (price_invalid);
//   * quantity: not null, 0 to 100,000 (quantity_invalid), and not below committed (quantity_below_sold)
//     with committed counted AFTER taking the ticket type's row lock, which is also the lock step 2.1
//     must take while it reserves stock, so a quantity is never lowered while an order is being placed;
//   * the count: at most 30 types in the event, counted under the event lock (too_many_ticket_types);
//   * deleting: no order_items and no tickets point at the type (ticket_type_in_use);
//   * what changed: compared value by value, and nothing is written (no audit entry either) when
//     nothing differs. The audit entries hold ids and field NAMES only, never values: ticket_type.created
//     (event id and ticket type id), ticket_type.updated (which of name, description, price_minor,
//     quantity changed) and ticket_type.deleted (event id and ticket type id; the row is gone, so the id
//     is all that is left to find it by).
//
// Errors the table raises on its own (ticket_types_name_check, ticket_types_price_minor_check,
// ticket_types_quantity_check, the unique index ticket_types_event_name_key, and the foreign keys
// order_items_ticket_type_id_event_id_fkey and tickets_ticket_type_id_event_id_fkey) are mapped too,
// in case a function is ever bypassed.

import { isEventEditable, cleanOptionalLine, type OptionalTextResult } from "./event-edit";
import { cleanWholeNumber } from "./event-settings";
import { charLength, cleanOneLine } from "./org-settings";
import { DEFAULT_FORMAT_LOCALE } from "./constants";

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/** The table's own check: length(name) between 1 and 80. */
export const TICKET_NAME_MIN = 1;
export const TICKET_NAME_MAX = 80;
/** A decision made here; the column has no limit. The database function uses the same number. */
export const TICKET_DESCRIPTION_MAX = 300;
/** Entries (people), per ticket type. The database function uses the same numbers. */
export const TICKET_QUANTITY_MIN = 0;
export const TICKET_QUANTITY_MAX = 100_000;
/** Minor units, per entry. PRICE_MINOR_MAX x TICKET_QUANTITY_MAX = 1e15, which is a safe integer. */
export const PRICE_MINOR_MAX = 10_000_000_000;
/** Ticket types in one event. Create only; the database function uses the same number. */
export const TICKET_TYPES_MAX_PER_EVENT = 30;

/** Can the ticket types of an event in this status be changed? Fails closed: an unknown or missing status is no. */
export function canChangeTicketTypes(status: unknown): boolean {
  return isEventEditable(status);
}

/** Is there room for one more ticket type? Fails closed: a count that is not a whole number >= 0 is no. */
export function canAddTicketType(currentCount: unknown): boolean {
  return (
    typeof currentCount === "number" &&
    Number.isSafeInteger(currentCount) &&
    currentCount >= 0 &&
    currentCount < TICKET_TYPES_MAX_PER_EVENT
  );
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

const exponentCache = new Map<string, number | null>();

/**
 * How many digits a currency has after the decimal point (its minor-unit exponent): PYG 0, JPY 0,
 * USD 2, KWD 3. Taken from Intl, so the form, the list and the order totals can never disagree.
 * null unless the code is exactly three capital letters (what the events table stores) and Intl
 * answers with a whole number from 0 to 4.
 */
export function currencyExponent(currency: unknown): number | null {
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  const known = exponentCache.get(currency);
  if (known !== undefined) return known;
  let exponent: number | null = null;
  try {
    const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits;
    exponent = typeof digits === "number" && Number.isInteger(digits) && digits >= 0 && digits <= 4 ? digits : null;
  } catch {
    exponent = null;
  }
  exponentCache.set(currency, exponent);
  return exponent;
}

/**
 * A price as typed (text, or a real number) in minor units, for the event's currency; null when it is
 * not one of the accepted forms (see the header) or above PRICE_MINOR_MAX. Never guesses, never rounds.
 */
export function parsePriceMinor(raw: unknown, currency: unknown): number | null {
  const exponent = currencyExponent(currency);
  if (exponent === null) return null;
  let text: string;
  if (typeof raw === "number") text = String(raw);
  else if (typeof raw === "string") text = raw.trim();
  else return null;

  let digits: string;
  if (exponent === 0) {
    if (/^[0-9]+$/.test(text)) {
      digits = text;
    } else if (/^[0-9]{1,3}(?:\.[0-9]{3})+$/.test(text) || /^[0-9]{1,3}(?:,[0-9]{3})+$/.test(text)) {
      digits = text.replace(/[.,]/g, "");
    } else {
      return null;
    }
  } else {
    const match = /^([0-9]+)(?:[.,]([0-9]+))?$/.exec(text);
    if (!match) return null;
    const fraction = match[2] ?? "";
    if (fraction.length > exponent) return null;
    digits = (match[1] ?? "") + fraction.padEnd(exponent, "0");
  }
  digits = digits.replace(/^0+(?=[0-9])/, "");
  if (digits.length > 15) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value <= PRICE_MINOR_MAX ? value : null;
}

/**
 * A stored price as the form shows it: plain digits, a "." and the decimals only when the amount is
 * not whole ("50000", "25", "25.50"), so parsePriceMinor reads it back to exactly the same number.
 * "" when the price or the currency is not readable.
 */
export function priceInputText(priceMinor: unknown, currency: unknown): string {
  const exponent = currencyExponent(currency);
  if (
    exponent === null ||
    typeof priceMinor !== "number" ||
    !Number.isSafeInteger(priceMinor) ||
    priceMinor < 0
  ) {
    return "";
  }
  const digits = String(priceMinor);
  if (exponent === 0) return digits;
  const padded = digits.padStart(exponent + 1, "0");
  const whole = padded.slice(0, padded.length - exponent);
  const fraction = padded.slice(padded.length - exponent);
  return /^0+$/.test(fraction) ? whole : `${whole}.${fraction}`;
}

/**
 * A stored price for showing in a list, in the page's language ("₲ 50.000", "US$ 25,50"), always with
 * the currency's own number of decimals. null when the price or the currency is not readable. A free
 * ticket (0) is formatted like any other amount: the page decides to say "Free" instead (isFreePrice).
 */
export function formatPriceMinor(priceMinor: unknown, currency: unknown, locale: string = DEFAULT_FORMAT_LOCALE): string | null {
  const exponent = currencyExponent(currency);
  if (
    exponent === null ||
    typeof currency !== "string" ||
    typeof priceMinor !== "number" ||
    !Number.isSafeInteger(priceMinor) ||
    priceMinor < 0
  ) {
    return null;
  }
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: exponent,
      maximumFractionDigits: exponent,
    }).format(priceMinor / 10 ** exponent);
  } catch {
    return null;
  }
}

/** Is this a free ticket? Only a real 0 counts; anything unreadable is not free. */
export function isFreePrice(priceMinor: unknown): boolean {
  return priceMinor === 0;
}

/**
 * What an order line costs: price x entries (TKT-01: a group pass of N costs N x price). null unless
 * the price is a whole number 0 to PRICE_MINOR_MAX, the entries a whole number 1 to TICKET_QUANTITY_MAX,
 * and the product a safe integer (which the two limits guarantee). Phase 2 reuses it for the totals.
 */
export function lineTotalMinor(priceMinor: unknown, entries: unknown): number | null {
  if (
    typeof priceMinor !== "number" ||
    !Number.isSafeInteger(priceMinor) ||
    priceMinor < 0 ||
    priceMinor > PRICE_MINOR_MAX ||
    typeof entries !== "number" ||
    !Number.isSafeInteger(entries) ||
    entries < 1 ||
    entries > TICKET_QUANTITY_MAX
  ) {
    return null;
  }
  const total = priceMinor * entries;
  return Number.isSafeInteger(total) ? total : null;
}

/**
 * TKT-04 for the page: may the quantity be set to `quantity` when `committed` entries are sold or
 * reserved? Equal is fine. Fails closed: anything that is not a whole number >= 0 is no.
 */
export function quantityCoversCommitted(quantity: unknown, committed: unknown): boolean {
  return (
    typeof quantity === "number" &&
    Number.isSafeInteger(quantity) &&
    quantity >= 0 &&
    typeof committed === "number" &&
    Number.isSafeInteger(committed) &&
    committed >= 0 &&
    quantity >= committed
  );
}

// ---------------------------------------------------------------------------
// Cleaning single values
// ---------------------------------------------------------------------------

/** The name: one line, 1 to 80 characters; null otherwise. Too long is refused, never cut short. */
export function cleanTicketTypeName(raw: unknown): string | null {
  const name = cleanOneLine(raw);
  const length = charLength(name);
  return length >= TICKET_NAME_MIN && length <= TICKET_NAME_MAX ? name : null;
}

/** The description: one line, at most 300 characters. Empty means null; too long is refused. */
export function cleanTicketTypeDescription(raw: unknown): OptionalTextResult {
  return cleanOptionalLine(raw, TICKET_DESCRIPTION_MAX);
}

/** The quantity: a whole number 0 to 100,000, from text or a real number; null otherwise. */
export function cleanTicketQuantity(raw: unknown): number | null {
  return cleanWholeNumber(raw, TICKET_QUANTITY_MIN, TICKET_QUANTITY_MAX);
}

// ---------------------------------------------------------------------------
// The add/edit form
// ---------------------------------------------------------------------------

/** What the form sends. Everything arrives as text (or is missing); nothing is trusted. */
export type TicketTypeFormInput = {
  name?: unknown;
  description?: unknown;
  price?: unknown;
  quantity?: unknown;
};

/** The four values once cleaned: what the database functions get. */
export type TicketTypeValues = {
  name: string;
  description: string | null;
  priceMinor: number;
  quantity: number;
};

/** What the form can get wrong, before anything is sent to the database. */
export type TicketTypeFormError =
  | "name_invalid"
  | "description_invalid"
  | "price_invalid"
  | "quantity_invalid"
  | "currency_invalid"; // the event's currency is not readable: not something the person can fix in the form

export type CleanTicketTypeResult =
  | { ok: true; ticketType: TicketTypeValues }
  | { ok: false; error: TicketTypeFormError };

/**
 * Cleans the add/edit form. `currency` is the EVENT'S currency (three capital letters), read by the
 * page from the event, never typed. Reports the first problem in form order: name, description, price
 * (the currency is needed here, so a currency it cannot read is reported at this point), quantity.
 */
export function cleanTicketTypeForm(
  input: TicketTypeFormInput,
  options: { currency: string },
): CleanTicketTypeResult {
  const name = cleanTicketTypeName(input.name);
  if (name === null) return { ok: false, error: "name_invalid" };

  const description = cleanTicketTypeDescription(input.description);
  if (!description.ok) return { ok: false, error: "description_invalid" };

  if (currencyExponent(options.currency) === null) return { ok: false, error: "currency_invalid" };
  const priceMinor = parsePriceMinor(input.price, options.currency);
  if (priceMinor === null) return { ok: false, error: "price_invalid" };

  const quantity = cleanTicketQuantity(input.quantity);
  if (quantity === null) return { ok: false, error: "quantity_invalid" };

  return { ok: true, ticketType: { name, description: description.value, priceMinor, quantity } };
}

/** Which input a form error belongs under; null when it belongs to no input. */
export type TicketTypeField = "name" | "description" | "price" | "quantity";

// ---------------------------------------------------------------------------
// Reading a row, filling the form
// ---------------------------------------------------------------------------

/** The columns the ticket types page selects for this step. */
export type TicketTypeRow = {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  price_minor?: unknown;
  quantity?: unknown;
};

/** A ticket type as the page handles it. */
export type TicketTypeView = {
  id: string;
  name: string;
  description: string | null;
  priceMinor: number;
  quantity: number;
};

// PostgREST sends a bigint as a JSON number; a client may hand it over as text. Both are fine.
function readWholeNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === "string" && /^[0-9]{1,15}$/.test(value)) return Number(value);
  return null;
}

/**
 * Reads a row for the page. null when the row cannot be read (no id, no name, or a price or quantity
 * that is not a whole number >= 0): the table's checks make that impossible in practice, but the page
 * must not show a wrong price or crash on it, so Part 3 shows a notice for a null instead of dropping
 * the type without a word.
 */
export function ticketTypeFromRow(row: TicketTypeRow): TicketTypeView | null {
  const priceMinor = readWholeNumber(row.price_minor);
  const quantity = readWholeNumber(row.quantity);
  if (
    typeof row.id !== "string" ||
    row.id === "" ||
    typeof row.name !== "string" ||
    row.name === "" ||
    priceMinor === null ||
    quantity === null
  ) {
    return null;
  }
  return {
    id: row.id,
    name: row.name,
    description: typeof row.description === "string" && row.description !== "" ? row.description : null,
    priceMinor,
    quantity,
  };
}

/** The text of the four inputs, as strings, for the controlled inputs of the form. */
export type TicketTypeFormValues = {
  name: string;
  description: string;
  price: string;
  quantity: string;
};

/** A new ticket type's form: all empty, so the price and the quantity must be typed on purpose. */
export function emptyTicketTypeFormValues(): TicketTypeFormValues {
  return { name: "", description: "", price: "", quantity: "" };
}

/** An existing ticket type's form, prefilled (the price as priceInputText shows it). */
export function ticketTypeFormValues(ticketType: TicketTypeView, currency: unknown): TicketTypeFormValues {
  return {
    name: ticketType.name,
    description: ticketType.description ?? "",
    price: priceInputText(ticketType.priceMinor, currency),
    quantity: String(ticketType.quantity),
  };
}

// ---------------------------------------------------------------------------
// Arguments of the database functions (Part 2)
// ---------------------------------------------------------------------------

export type CreateTicketTypeCall = {
  p_event: string;
  p_name: string;
  p_description: string | null;
  p_price_minor: number;
  p_quantity: number;
};

export type UpdateTicketTypeCall = {
  p_ticket_type: string;
  p_name: string;
  p_description: string | null;
  p_price_minor: number;
  p_quantity: number;
};

export type DeleteTicketTypeCall = { p_ticket_type: string };

/** The arguments of create_ticket_type. The functions always get all four values, never a part. */
export function toCreateTicketTypeCall(eventId: string, values: TicketTypeValues): CreateTicketTypeCall {
  return {
    p_event: eventId,
    p_name: values.name,
    p_description: values.description,
    p_price_minor: values.priceMinor,
    p_quantity: values.quantity,
  };
}

/** The arguments of update_ticket_type. */
export function toUpdateTicketTypeCall(ticketTypeId: string, values: TicketTypeValues): UpdateTicketTypeCall {
  return {
    p_ticket_type: ticketTypeId,
    p_name: values.name,
    p_description: values.description,
    p_price_minor: values.priceMinor,
    p_quantity: values.quantity,
  };
}

/** The arguments of delete_ticket_type. */
export function toDeleteTicketTypeCall(ticketTypeId: string): DeleteTicketTypeCall {
  return { p_ticket_type: ticketTypeId };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Everything the ticket types page may have to say about a failed add, edit or delete. */
export type TicketTypeError =
  | TicketTypeFormError
  | "name_taken"
  | "quantity_below_sold"
  | "ticket_type_in_use"
  | "too_many_ticket_types"
  | "event_locked"
  | "not_allowed"
  | "not_found"
  | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what the three functions raise (see the header) to a friendly key.
 *
 * Extra cases are mapped because they can still happen without the functions' own checks: the table's
 * checks, the unique index on (event_id, lower(name)) (also SQLSTATE 23505: it is the only unique
 * violation a ticket type can cause) and the two foreign keys that stop a delete. An expired session
 * reaches the database as "anon" and fails with 42501, so it reads as not_allowed, the same way the
 * other actions treat it. A missing column grant ("permission denied") is 42501 too.
 */
export function mapTicketTypeError(error: DbError): TicketTypeError {
  const message = error.message ?? "";
  if (message.includes("event_locked")) return "event_locked";
  if (message.includes("name_invalid") || message.includes("ticket_types_name_check")) return "name_invalid";
  if (message.includes("description_invalid")) return "description_invalid";
  if (message.includes("price_invalid") || message.includes("ticket_types_price_minor_check")) {
    return "price_invalid";
  }
  if (message.includes("quantity_below_sold")) return "quantity_below_sold";
  if (message.includes("quantity_invalid") || message.includes("ticket_types_quantity_check")) {
    return "quantity_invalid";
  }
  if (message.includes("name_taken") || message.includes("ticket_types_event_name_key") || error.code === "23505") {
    return "name_taken";
  }
  if (message.includes("too_many_ticket_types")) return "too_many_ticket_types";
  if (
    message.includes("ticket_type_in_use") ||
    message.includes("order_items_ticket_type_id_event_id_fkey") ||
    message.includes("tickets_ticket_type_id_event_id_fkey")
  ) {
    return "ticket_type_in_use";
  }
  if (
    message.includes("ticket_type_not_found") ||
    message.includes("event_not_found") ||
    error.code === "P0002"
  ) {
    return "not_found";
  }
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

/**
 * The input a failed save is about, so the page shows the message under it. Errors that belong to no
 * input (the event is locked, too many types, the type has orders, not allowed, ...) are null and are
 * shown above the button.
 */
export function ticketTypeErrorField(error: TicketTypeError): TicketTypeField | null {
  switch (error) {
    case "name_invalid":
    case "name_taken":
      return "name";
    case "description_invalid":
      return "description";
    case "price_invalid":
      return "price";
    case "quantity_invalid":
    case "quantity_below_sold":
      return "quantity";
    default:
      return null;
  }
}
