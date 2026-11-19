// Pure helpers for the checkout form (step 2.2, ORD-01..03): cleaning the buyer fields, reading
// the chosen quantities, and mapping what the database function `create_order` (2.1) raises onto
// friendly messages the page can put under the right field. No database or framework imports, so
// they are easy to unit test. The page owns the WORDS (ES/EN messages); this file owns the RULES.
// The database function stays the real authority on what may be bought: everything here only
// reads what it was given and never widens it, and create_order re-checks every rule under the
// locks anyway (a bad request never takes a lock, and a stale page never oversells).
//
// This header is the spec of the action that calls create_order (`placeOrder`) and of the form
// that shows its answers. Builds on org-settings.ts (`charLength`, `readBankDetails`,
// `isBankDetailsSet`, the bank fields), public-event.ts (`PublicTicketTypeView`, the view the
// public pages read), ticket-type-options.ts (`saleWindowState`, the window read exactly as
// create_order reads it) and ticket-types.ts (`TICKET_TYPES_MAX_PER_EVENT`); none is changed and
// no rule is copied from them that they do not already own.
//
// THE BUYER FIELDS, in the order create_order checks them (the first problem is the one the form
// reports; the database raises the same words, and `mapOrderError` below knows them):
//   name: 1-200 characters after btrim(x, E' \t\r\n') (buyer_name_invalid);
//   email: lower-cased (BY the database; the form lower-cases too, so both agree), 5-320
//     characters and the shape local@host.tld, one @ and a dot at the end of the last label
//     (buyer_email_invalid);
//   phone: 5-30 characters, digits with spaces and + ( ) - as decoration only, 5-15 digits once
//     the decoration is gone (buyer_phone_invalid); what the organizer dials is the digits;
//   id number: optional; null or empty after trimming means not given, otherwise 1-50 characters
//     (buyer_id_number_invalid).
// One-line-ness is the FORM's job (the 2.1 header said so): a line break inside any buyer field
// is refused here, so a value that reaches the database is always one line.
//
// THE LINES, again in create_order's order: the form sends one select per ticket type named
// `qty-{typeId}`; the action reads them into lines, merging two lines for the same type (the 2.1
// header: "the form merges them" — a crafted request that sends the same type twice is summed,
// never refused as duplicate_ticket_type). A quantity of 0 means "not buying this type" and is
// dropped. Everything else the database would refuse (a non-number, a negative, a 7-digit
// overflow, a type id that is not a uuid) is `items_invalid` here, because the form cannot
// produce it. The structure rides alongside, in fields the form names `mode-{typeId}` (one radio
// value) and `name-{typeId}-{index}` (one text field per name, the count Part 4's form decides):
// the action reads them with `cleanTicketStructure` (ticket-structure.ts, 2.6 Part 3), which
// owns those rules — this file only carries the answer.
//
// THE PRE-CHECKS are create_order's own checks, in its own order, read against the PUBLIC view
// (`get_public_event`, the same door the page used, re-read at submit time so the page's age
// cannot decide): the event on sale, the event's cap (too_many_entries), then each line in
// ascending type id order (the order create_order reports): available (ticket_type_not_available),
// sale window (window_not_open), minimum (quantity_below_min), maximum (quantity_above_max),
// stock (sold_out). They exist so the form fails fast with a message under the right line; the
// database is the one that cannot be fooled, and when IT refuses (something changed between the
// pre-check and the locks), `attributeOrderError` finds the line to put the message under.
//
// WHAT 2.2 STILL DOES NOT DO, on purpose: the friendly STRUCTURE cleaning (ORD-19/20) lives in
// ticket-structure.ts (2.6 Part 3), and the action runs it per line before these pre-checks —
// this file only carries the cleaned members into p_items (`orderItemsParam`). Still not here:
// payment proofs (2.3), the order-status magic link (2.4), the hold-expiry job (2.8 — a pending
// order holds its stock until then), and RRPP attribution (Phase 4). ORD-13's app half (2.9
// Part 5) lives where each piece belongs instead: the buyer's address is read HERE
// (`buyerIpFromForwardedFor` below, called by the action), the three limit words are in the map
// below, and the Turnstile verification is in turnstile-server.ts — never here, because this
// file is imported by the "use client" checkout form and the secret key must stay server-side.
//
// Error messages the app maps to friendly text (SQLSTATE in brackets; the messages test pins one
// ES/EN text per code):
//   buyer_name_invalid, buyer_email_invalid, buyer_phone_invalid, buyer_id_number_invalid [22023]
//   open_orders_email_limit, open_orders_phone_limit, open_orders_ip_limit [22023]
//     (2.9 Part 3's open-order limits, raised by create_order after the buyer fields and before
//     the first lock; each count its OWN word, so the page can say WHICH wait is the buyer's)
//   items_invalid, duplicate_ticket_type, too_many_entries, quantity_below_min,
//   quantity_above_max [22023]
//   event_not_on_sale, ticket_type_not_available, window_not_open, sold_out [55000]
//   reference_collision [23505]
// plus three that never come from the database: no_lines (the form sent only zeros),
// captcha_failed (Turnstile's refusal, 2.9 Part 5 — the action's own word, raised when
// TURNSTILE_SECRET_KEY is set and the token is missing or failed, so `mapOrderError` does not
// know it), and generic (anything the map does not recognize).

import {
  BANK_DETAIL_FIELDS,
  charLength,
  isBankDetailsSet,
  readBankDetails,
  type BankDetails,
} from "./org-settings";
import type { PublicTicketTypeView } from "./public-event";
import type { DeliveryMode, LineStructureInput, StructureDbError } from "./ticket-structure";
import { saleWindowState } from "./ticket-type-options";
import { TICKET_TYPES_MAX_PER_EVENT } from "./ticket-types";

// ---------------------------------------------------------------------------
// The buyer fields
// ---------------------------------------------------------------------------

/** Longest buyer name, in characters, counted the way Postgres counts them. */
export const BUYER_NAME_MAX = 200;
/** Email bounds in characters; the database refuses anything outside them. */
export const BUYER_EMAIL_MIN = 5;
export const BUYER_EMAIL_MAX = 320;
/** Phone bounds: the whole typed value, and the digits the organizer dials. */
export const BUYER_PHONE_MAX = 30;
export const BUYER_PHONE_DIGITS_MIN = 5;
export const BUYER_PHONE_DIGITS_MAX = 15;
/** The optional id number, in characters. */
export const BUYER_ID_NUMBER_MAX = 50;

/** What the form does with one buyer field. */
export type BuyerField = "name" | "email" | "phone" | "idNumber";

/** The buyer-field errors the database raises (and the form refuses early with the same words). */
export type BuyerFieldError = "buyer_name_invalid" | "buyer_email_invalid" | "buyer_phone_invalid" | "buyer_id_number_invalid";

/** The buyer fields as the action sends them to create_order. */
export type BuyerFormValues = {
  name: string;
  email: string;
  phone: string;
  /** null means "not given"; empty and blank-only input mean the same. */
  idNumber: string | null;
};

/** The trimmed value the way btrim(x, E' \t\r\n') trims it: only those four characters go. */
function btrim(value: string): string {
  let start = 0;
  let end = value.length;
  const isEdge = (ch: string | undefined): boolean =>
    ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
  while (start < end && isEdge(value[start])) start += 1;
  while (end > start && isEdge(value[end - 1])) end -= 1;
  return value.slice(start, end);
}

/** One line of text only: a carriage return or a line feed anywhere is refused. */
function isOneLine(value: string): boolean {
  return !value.includes("\n") && !value.includes("\r");
}

// The same shape the database demands: local@host.tld, one @, a dot at the end of the last label.
// Lower case on purpose, because the value is lower-cased before the check, exactly like
// create_order lower-cases it before its own.
const EMAIL_SHAPE = /^[a-z0-9][a-z0-9._%+-]*@[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/;

/** The digits of a phone: spaces, ( ) and - are decoration, one leading + is a country code. */
function phoneDigits(phone: string): string {
  return phone.replace(/[ ()-]/g, "").replace(/^\+/, "");
}

export type CleanBuyerResult =
  | { ok: true; values: BuyerFormValues }
  | { ok: false; error: BuyerFieldError; field: BuyerField };

/**
 * Cleans the buyer fields the way create_order does, in its order, with its words. The input is
 * raw form values (unknown from FormData); anything that is not a string is an invalid value, not
 * a crash. One line only, lengths counted in characters and never cut short, the phone judged on
 * its digits but stored as typed, an absent id number answered as null.
 */
export function cleanBuyerForm(input: {
  name: unknown;
  email: unknown;
  phone: unknown;
  idNumber: unknown;
}): CleanBuyerResult {
  if (typeof input.name !== "string") return { ok: false, error: "buyer_name_invalid", field: "name" };
  const name = btrim(input.name);
  if (name === "" || !isOneLine(name) || charLength(name) > BUYER_NAME_MAX) {
    return { ok: false, error: "buyer_name_invalid", field: "name" };
  }

  if (typeof input.email !== "string") return { ok: false, error: "buyer_email_invalid", field: "email" };
  const email = btrim(input.email).toLowerCase();
  if (
    email === "" ||
    !isOneLine(email) ||
    charLength(email) < BUYER_EMAIL_MIN ||
    charLength(email) > BUYER_EMAIL_MAX ||
    !EMAIL_SHAPE.test(email)
  ) {
    return { ok: false, error: "buyer_email_invalid", field: "email" };
  }

  if (typeof input.phone !== "string") return { ok: false, error: "buyer_phone_invalid", field: "phone" };
  const phone = btrim(input.phone);
  const digits = phoneDigits(phone);
  if (
    phone === "" ||
    !isOneLine(phone) ||
    charLength(phone) > BUYER_PHONE_MAX ||
    !new RegExp(`^[0-9]{${BUYER_PHONE_DIGITS_MIN},${BUYER_PHONE_DIGITS_MAX}}$`).test(digits)
  ) {
    return { ok: false, error: "buyer_phone_invalid", field: "phone" };
  }

  // The id number is the optional field: absent means "not given", while a value that is not
  // text (a crafted request) is refused, like every other field.
  if (input.idNumber !== null && input.idNumber !== undefined && typeof input.idNumber !== "string") {
    return { ok: false, error: "buyer_id_number_invalid", field: "idNumber" };
  }
  const idNumber = input.idNumber === null || input.idNumber === undefined ? "" : btrim(input.idNumber);
  const idTooLong = idNumber !== "" && (!isOneLine(idNumber) || charLength(idNumber) > BUYER_ID_NUMBER_MAX);
  if (idTooLong) {
    return { ok: false, error: "buyer_id_number_invalid", field: "idNumber" };
  }

  return { ok: true, values: { name, email, phone, idNumber: idNumber === "" ? null : idNumber } };
}

// ---------------------------------------------------------------------------
// The error map
// ---------------------------------------------------------------------------

/** Every answer placeOrder can give, from the database's words or the form's own. */
export type OrderError =
  | BuyerFieldError
  | "items_invalid"
  | "duplicate_ticket_type"
  | "too_many_entries"
  | "quantity_below_min"
  | "quantity_above_max"
  | "event_not_on_sale"
  | "ticket_type_not_available"
  | "window_not_open"
  | "sold_out"
  | "reference_collision"
  /**
   * The three open-order limits (2.9 Part 3, ORD-13), raised by create_order after the buyer
   * fields and before the first lock: this email, this phone's digits or this address already
   * hold the limit's worth of open orders for the event. Each count its own word — the page says
   * WHICH wait is the buyer's, quoting the number from constants.ts through errorValues.
   */
  | "open_orders_email_limit"
  | "open_orders_phone_limit"
  | "open_orders_ip_limit"
  /** Never raised by the database: the form sent only zero quantities. */
  | "no_lines"
  /**
   * Turnstile's refusal (2.9 Part 5, ORD-13), raised by the action itself when
   * TURNSTILE_SECRET_KEY is set and the token is missing or failed — the check fails closed.
   * Never a database word, so `mapOrderError` does not know it.
   */
  | "captcha_failed"
  | "generic"
  /**
   * The three structure words of 2.6 (ORD-19/20), raised by the database and by the friendly
   * copy alike: ticket-structure.ts owns them and their messages, and `mapStructureError` (not
   * `mapOrderError`) is the map that recognizes them — the action chains the two.
   */
  | StructureDbError;

type DbError = { message?: string | null; code?: string | null };

const DB_MESSAGES: readonly OrderError[] = [
  "buyer_name_invalid",
  "buyer_email_invalid",
  "buyer_phone_invalid",
  "buyer_id_number_invalid",
  // The open-order limits, in the door's own order: after the buyer fields, before the locks.
  "open_orders_email_limit",
  "open_orders_phone_limit",
  "open_orders_ip_limit",
  "items_invalid",
  "duplicate_ticket_type",
  "too_many_entries",
  "quantity_below_min",
  "quantity_above_max",
  "event_not_on_sale",
  "ticket_type_not_available",
  "window_not_open",
  "sold_out",
  "reference_collision",
];

/**
 * What create_order answered, as one of the codes above. PostgREST hands the raised exception's
 * text over as the error message, so the exact words match (2.9's open-order limits included —
 * each count its own word, so the page can say WHICH wait is the buyer's); a unique violation
 * that somehow escapes the function's own retries (code 23505) reads as reference_collision, the
 * one unique index it can come from. Anything else is generic: an error the map does not know is
 * shown as "try again", never as a rule the buyer could act on.
 */
export function mapOrderError(error: DbError): OrderError {
  const message = error.message ?? "";
  for (const code of DB_MESSAGES) {
    if (message.includes(code)) return code;
  }
  if (error.code === "23505") return "reference_collision";
  return "generic";
}

/**
 * Which buyer field an error belongs to, so its message can sit right under that field. null
 * means the message is about the whole form (or one ticket line — the action says which line
 * separately, through `lineTypeId`).
 */
export function checkoutErrorField(error: OrderError): BuyerField | null {
  switch (error) {
    case "buyer_name_invalid":
      return "name";
    case "buyer_email_invalid":
      return "email";
    case "buyer_phone_invalid":
      return "phone";
    case "buyer_id_number_invalid":
      return "idNumber";
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// The buyer's address (2.9 Part 5, ORD-13)
// ---------------------------------------------------------------------------

/**
 * The buyer's address out of the request's x-forwarded-for header: the LEFTMOST entry — the
 * client the first proxy saw — trimmed. A proxy chain APPENDS, so every entry after the first is
 * a proxy's own addition and forgeable; the leftmost is the one the door counts (and the one
 * Turnstile's siteverify receives as remoteip, the same address both times). Absent, empty or
 * blank-only means null, never "": create_order treats null as "not given" and counts no IP,
 * which is exactly how the local stack (no proxy, no header) keeps working.
 */
export function buyerIpFromForwardedFor(header: string | null | undefined): string | null {
  if (typeof header !== "string") return null;
  const leftmost = header.split(",")[0]?.trim() ?? "";
  return leftmost === "" ? null : leftmost;
}

// ---------------------------------------------------------------------------
// The lines
// ---------------------------------------------------------------------------

/** One chosen line: a ticket type and how many entries of it. */
export type CheckoutLine = {
  ticketTypeId: string;
  quantity: number;
};

/** The maximum digits create_order accepts in a quantity, and the only shape the form sends. */
const QUANTITY_SHAPE = /^[0-9]{1,7}$/;
const TYPE_ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ReadLinesResult = { ok: true; lines: CheckoutLine[] } | { ok: false; error: "items_invalid" };

/**
 * Reads the quantities out of the form: every entry named `qty-{typeId}` with a plain whole
 * number, 0 dropped ("not buying"), two lines for the same type summed (the 2.1 header: the form
 * merges them). The form cannot produce anything else; anything else is items_invalid, the
 * database's own answer to a request it cannot read.
 */
export function readCheckoutLines(entries: Iterable<[string, FormDataEntryValue]>): ReadLinesResult {
  const byType = new Map<string, number>();
  for (const [key, value] of entries) {
    if (!key.startsWith("qty-")) continue;
    if (typeof value !== "string" || !QUANTITY_SHAPE.test(value)) return { ok: false, error: "items_invalid" };
    const ticketTypeId = key.slice("qty-".length).toLowerCase();
    if (!TYPE_ID_SHAPE.test(ticketTypeId)) return { ok: false, error: "items_invalid" };
    const quantity = Number(value);
    if (quantity === 0) continue;
    const merged = (byType.get(ticketTypeId) ?? 0) + quantity;
    // The sum of two crafted lines obeys the same bound a single line does.
    if (!QUANTITY_SHAPE.test(String(merged))) return { ok: false, error: "items_invalid" };
    byType.set(ticketTypeId, merged);
  }
  return { ok: true, lines: [...byType].map(([ticketTypeId, quantity]) => ({ ticketTypeId, quantity })) };
}

/** One order line as create_order receives it: the two original members plus the 2.6 structure. */
export type OrderItemParam = {
  ticket_type_id: string;
  quantity: number;
  delivery_mode?: DeliveryMode;
  holder_names?: string[];
};

/**
 * What goes into create_order's p_items: one object per line with a ticket type and a quantity,
 * plus the line's two structure members (2.6, ORD-19/20) when the caller cleaned them. A line
 * without a structure keeps the two-key shape, which means the same thing to the function as a
 * separate line with no names: its own defaults.
 */
export function orderItemsParam(
  lines: readonly CheckoutLine[],
  structures?: ReadonlyMap<string, LineStructureInput>,
): OrderItemParam[] {
  return lines.map((line) => {
    const structure = structures?.get(line.ticketTypeId);
    if (structure === undefined) {
      return { ticket_type_id: line.ticketTypeId, quantity: line.quantity };
    }
    return {
      ticket_type_id: line.ticketTypeId,
      quantity: line.quantity,
      delivery_mode: structure.deliveryMode,
      holder_names: structure.holderNames,
    };
  });
}

// ---------------------------------------------------------------------------
// The pre-checks and the line attribution (create_order's own order)
// ---------------------------------------------------------------------------

/** One line's problem, in create_order's order of checks. null when the line is fine. */
type LineProblem = "ticket_type_not_available" | "window_not_open" | "quantity_below_min" | "quantity_above_max" | "sold_out";

function lineProblem(
  line: CheckoutLine,
  type: PublicTicketTypeView | undefined,
  now: Date,
): LineProblem | null {
  if (type === undefined) return "ticket_type_not_available";
  // The window is read the way create_order reads it: start counts, end does not. An unreadable
  // answer fails closed as window_not_open — the database says the truth a moment later anyway.
  if (saleWindowState(type.saleStartsAt, type.saleEndsAt, now) !== "on_sale") return "window_not_open";
  if (line.quantity < type.minPerOrder) return "quantity_below_min";
  if (type.maxPerOrder !== null && line.quantity > type.maxPerOrder) return "quantity_above_max";
  if (line.quantity > type.remaining) return "sold_out";
  return null;
}

/** The lines in ascending type id order: the order create_order checks and reports them in. */
function byTypeId(lines: readonly CheckoutLine[]): CheckoutLine[] {
  return [...lines].sort((a, b) => (a.ticketTypeId < b.ticketTypeId ? -1 : a.ticketTypeId > b.ticketTypeId ? 1 : 0));
}

export type PreCheckResult =
  | { ok: true }
  | { ok: false; error: OrderError; lineTypeId: string | null };

/**
 * create_order's own checks against the fresh public view, in its own order, so the form fails
 * fast with a message under the right line instead of a round trip that ends in the same refusal.
 * `types` is what `get_public_event` just returned (for a checkout opened on one link-only type,
 * exactly that one); `maxEntriesPerOrder` is the event's cap; `now` is the caller's clock. The
 * database re-checks everything under its locks — this is the friendly copy, never the referee.
 */
export function preCheckLines(
  lines: readonly CheckoutLine[],
  options: { types: readonly PublicTicketTypeView[]; now: Date; maxEntriesPerOrder: number },
): PreCheckResult {
  if (lines.length === 0) return { ok: false, error: "no_lines", lineTypeId: null };
  if (lines.length > TICKET_TYPES_MAX_PER_EVENT) {
    return { ok: false, error: "items_invalid", lineTypeId: null };
  }
  // EVT-05: the cap counts entries (people), across every line of the order.
  const total = lines.reduce((sum, line) => sum + line.quantity, 0);
  if (total > options.maxEntriesPerOrder) return { ok: false, error: "too_many_entries", lineTypeId: null };

  for (const line of byTypeId(lines)) {
    const type = options.types.find((candidate) => candidate.id === line.ticketTypeId);
    const problem = lineProblem(line, type, options.now);
    if (problem !== null) return { ok: false, error: problem, lineTypeId: line.ticketTypeId };
  }
  return { ok: true };
}

/**
 * After create_order itself refused (something changed between the pre-check and its locks),
 * which line the message belongs to: the first line, in the function's own order, whose FIRST
 * problem is the one it reported. null means the state changed again and no line explains it any
 * more — the message then shows above the button instead of under a line that may be innocent.
 * Only the five line codes are attributed; every other error belongs to the whole form.
 */
export function attributeOrderError(
  error: OrderError,
  lines: readonly CheckoutLine[],
  options: { types: readonly PublicTicketTypeView[]; now: Date },
): string | null {
  for (const line of byTypeId(lines)) {
    const type = options.types.find((candidate) => candidate.id === line.ticketTypeId);
    if (lineProblem(line, type, options.now) === error) return line.ticketTypeId;
  }
  return null;
}

// ---------------------------------------------------------------------------
// What create_order returns, and the bank details (ORD-03)
// ---------------------------------------------------------------------------

// The shape of the two ids in create_order's answer, the same every other action file uses.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What the confirmation shows (the reference, the amount, the currency, the hold's end) plus the
 * two ids the proof upload (2.3) needs: the order's own id and the event's, both returned by the
 * server, never taken from anything the buyer typed.
 */
export type PlacedOrder = {
  id: string;
  eventId: string;
  reference: string;
  totalMinor: number;
  currency: string;
  /** ISO text; the page formats it in the event's timezone. */
  expiresAt: string;
};

/**
 * Reads create_order's jsonb answer. null when it cannot be read: the order exists, but a result
 * the page cannot trust is shown as a failure to place it rather than as made-up numbers. The two
 * ids are read with the same scepticism: the proof upload sends them back, and a wrong-looking id
 * is a result nobody can act on either.
 */
export function readOrderResult(data: unknown): PlacedOrder | null {
  if (typeof data !== "object" || data === null) return null;
  const { id, event_id, reference, total_minor, currency, expires_at } = data as Record<string, unknown>;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  if (typeof event_id !== "string" || !UUID.test(event_id)) return null;
  if (typeof reference !== "string" || reference === "" || !isOneLine(reference) || reference.length > 64) {
    return null;
  }
  if (
    typeof total_minor !== "number" ||
    !Number.isSafeInteger(total_minor) ||
    total_minor < 0
  ) {
    return null;
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  if (typeof expires_at !== "string" || Number.isNaN(Date.parse(expires_at))) return null;
  return {
    id: id.toLowerCase(),
    eventId: event_id.toLowerCase(),
    reference,
    totalMinor: total_minor,
    currency,
    expiresAt: expires_at,
  };
}

/**
 * One row of the bank-details read (`events` with `organizations` embedded), whatever shape
 * PostgREST chose for the embed: an object for a to-one relationship, an array in the other
 * shapes. Anything unreadable reads as "no bank details", never as a failure of the order.
 */
export function readBankRow(data: unknown): { override: unknown; orgBank: unknown } {
  if (typeof data !== "object" || data === null) return { override: undefined, orgBank: undefined };
  const row = data as Record<string, unknown>;
  let org = row.organizations;
  if (Array.isArray(org)) org = org[0];
  const orgBank =
    typeof org === "object" && org !== null
      ? (org as Record<string, unknown>).bank_details
      : undefined;
  return { override: row.bank_details_override, orgBank };
}

/**
 * The details the buyer pays to (ORD-03): the event's override when it is set, the
 * organization's otherwise (EVT-06, 1.10: an empty override means "use the organization's").
 * null when neither is set — the confirmation then says the organizer will send the instructions,
 * because the order is placed either way and that must not read as a failure.
 */
export function readCheckoutBankDetails(override: unknown, orgBank: unknown): BankDetails | null {
  const fromOverride = readBankDetails(override);
  if (isBankDetailsSet(fromOverride)) return fromOverride;
  const fromOrg = readBankDetails(orgBank);
  if (isBankDetailsSet(fromOrg)) return fromOrg;
  return null;
}

/** The bank fields in display order, for the confirmation's rows. */
export const CHECKOUT_BANK_FIELDS = BANK_DETAIL_FIELDS;
