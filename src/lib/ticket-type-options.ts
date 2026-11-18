// Pure helpers for the OPTIONS of a ticket type (step 1.12, Parts 1.1 and 1.2): the sale window,
// min/max per order, visibility and perk label (TKT-01, TKT-02, TKT-03) and hide/show and move.
// No database or framework imports, so they are easy to unit test. The database functions of Part 2
// stay the real authority: everything here cleans the values and says which field to fix; if a rule
// here and the database ever disagree, the database wins and the person sees a friendly error.
//
// This file holds the FORM side (Part 1.1: cleaning what the options form sends) and the ROW, CALL
// and MESSAGE side (Part 1.2: reading a row, filling the form, showing the window, the arguments of
// the three database functions and their error texts). Its header is the spec of Part 2 (below).
// Nothing here compares min or max with the quantity (that changes through `update_ticket_type`;
// stock below min only means "sold out" for buyers) and nothing requires the sale window to end
// before the event ends (the event's dates stay editable and checkout stops at the event's end
// anyway). Builds on events.ts (time zones),
// event-edit.ts (optional one-line text), event-settings.ts (whole numbers), org-settings.ts
// (character counting) and ticket-types.ts (quantity limit, error type, the mapper it falls back
// to); none is changed.
//
// Decisions (1.12 plan, (d) to (g)):
//   - Sale window: typed as `datetime-local` in the EVENT'S timezone (read on the server, never from
//     the form); empty means no limit, either side may be alone; end must be after start; a time that
//     does not exist (clocks jump forward) is refused; a time that happens twice takes the first.
//   - Min per order: whole number 1..TICKET_QUANTITY_MAX; EMPTY means 1 (the table default and the
//     least restrictive value, so unlike a price it is safe to default). Max: empty means no limit,
//     otherwise min..TICKET_QUANTITY_MAX. Both count ENTRIES (people), not QR codes.
//   - Visibility: public, link_only or rrpp_only; anything else (including missing) is refused,
//     never guessed (fails closed).
//   - Perk label: optional, one line, 1 to 40 characters counted the way Postgres counts (an emoji
//     is one); too long is refused and never cut short; empty means none (null).
//
// Decisions of Part 1.2:
//   - Reading a row FAILS CLOSED: a row it cannot read (an instant that is not a date, min below 1,
//     max below min, an end not after the start, a visibility this file does not know, is_active not
//     a real boolean) is null, so the page shows the same notice as for an unreadable ticket type
//     instead of a guess. A hidden type must never look active, nor a limited window look open. The
//     table's own checks make all of this impossible in practice. A perk label that is not text is
//     read as none (it is only a tag). An instant is kept as an ISO string in UTC.
//   - saleWindowState: starts_at <= now < ends_at is on sale. The start counts and the end does not
//     (a type whose end is this very second has ended): Phase 2 must read the window the same way.
//     Either side may be missing. Anything unreadable (an instant, or `now`) answers null, "cannot
//     tell", never a guess. is_active and visibility are NOT part of it: a hidden type has its own mark.
//   - The edit form's values show a stored instant as the clock of the EVENT'S timezone. When that
//     cannot be done (an unknown zone) the values are null and the page shows the unreadable notice:
//     an empty field that a Save turns into "no limit" would wipe the window without a word. Known
//     limit, as in event-edit.ts: an instant in the second pass of a repeated clock hour is shown as,
//     and saved back as, the first pass (one hour earlier), and milliseconds are dropped.
//   - formatSaleInstant: a new small formatter (nothing like it existed in events.ts or event-list.ts,
//     which only name the timezone): same fields as the organization home's event rows, over Intl.
//
// All three database functions are security definer, reached by RPC with the signed-in client, and
// return nothing the page reads.
//
// What Part 2 writes the three database functions to raise (SQLSTATE in brackets), in this order, the
// first problem being the one reported:
//
//   set_ticket_type_options(p_ticket_type, p_sale_starts_at, p_sale_ends_at, p_min_per_order,
//                           p_max_per_order, p_visibility, p_perk_label)
//     not authenticated [28000] · not allowed [42501] (also answers an unknown ticket type) ·
//     event_locked [55000] ·
//     sale_window_invalid, min_per_order_invalid, max_per_order_invalid, visibility_invalid,
//     perk_label_invalid [22023] · ticket_type_not_found [P0002]
//   set_ticket_type_active(p_ticket_type, p_is_active)
//     not authenticated [28000] · not allowed [42501] (also answers an unknown ticket type) ·
//     event_locked [55000] ·
//     is_active_invalid [22023] (a null: no form field is behind it, so the mapper gives it no
//     friendly text and it reads as generic) · ticket_type_not_found [P0002]
//   move_ticket_type(p_ticket_type, p_direction)
//     not authenticated [28000] · not allowed [42501] (also answers an unknown ticket type) ·
//     event_locked [55000] · direction_invalid [22023] · ticket_type_not_found [P0002]
//
// not allowed also answers an unknown ticket type, so nobody can probe which ids exist;
// ticket_type_not_found is only left for the row disappearing between the first check and the lock.
// event_locked is checked right after authority (an event that cannot be changed at all outranks bad
// values) and again after the locks. The values are checked in the order of the list above, which is
// the order of the form: window, min, max, visibility, perk label. A call that leaves the type exactly
// as it is (the same options, the same is_active, a move at the first or last place) is NOT an error:
// nothing is written and there is no audit entry. The three functions use the error names of
// ticket-types.ts that they share (not authenticated, not allowed, event_locked, ticket_type_not_found).
//
// What the database must check for itself, because it cannot trust this file:
//   * authority: owner or manager of the EVENT'S organization (the permission is manage_events),
//     before anything else, and again after the locks, which are taken in this order: organization,
//     event, ticket type (all `for no key update`), because a removal or a suspension may commit
//     meanwhile. Platform admins keep going through the server, as in 1.7 to 1.11;
//   * the status, read again after the locks: only draft, published and sales_closed (the statuses of
//     canChangeTicketTypes); anything else is event_locked;
//   * the sale window: when both are set the end is after the start (sale_window_invalid);
//     `infinity` and `-infinity` are refused too. It does NOT have to end before the event ends, and
//     either side may be in the past, in draft, published and sales_closed alike;
//   * min: not null, a whole number 1 to 100,000 (min_per_order_invalid). The function does not turn
//     a null into 1: the helper already sends 1 for an empty field;
//   * max: null, or a whole number from min to 100,000 (max_per_order_invalid), also when only the min
//     is the one being changed. Neither is compared with the quantity;
//   * visibility: `p_visibility` must be of type TEXT, tested against public, link_only and
//     rrpp_only and only then cast. If the parameter had the enum type an unknown word would fail with
//     22P02 before the function could raise visibility_invalid (the mapper reads that 22P02 text too,
//     in case the enum is ever reached directly);
//   * perk label: null, or 1 to 40 characters once trimmed with inner whitespace collapsed (as
//     private.clean_one_line does); blank means null; too long is perk_label_invalid; stored cleaned;
//   * direction: exactly `up` or `down` (direction_invalid);
//   * is_active: not null (is_active_invalid);
//   * what changed: compared value by value (instants as instants, the label after cleaning); no UPDATE
//     at all, and no audit entry, when nothing differs. The audit entries hold ids and field NAMES only,
//     never values: ticket_type.updated (event id, ticket type id and which of sale_starts_at,
//     sale_ends_at, min_per_order, max_per_order, visibility, perk_label, or is_active, changed) and
//     ticket_type.moved (event id and ticket type id);
//   * a move goes ONE place from where the type is NOW (never to a number the page sent), over all the
//     types of the event, hidden ones included, ordered by (sort_order, created_at, id). At the first
//     or last place nothing is written, not even the renumbering. Anywhere else it first renumbers
//     the event's types 1..N in that order (1.11 left them all at 0, and swapping two zeros does
//     nothing) and then swaps with the neighbour. Another event's rows are never touched;
//   * create_ticket_type (same signature, `create or replace`) gives a new type
//     coalesce(max(sort_order), 0) + 1, counted under the event lock it already holds, so it is
//     always last, also while old types still tie at 0;
//   * the grant: the browser's direct UPDATE of sale_starts_at, sale_ends_at, min_per_order,
//     max_per_order, visibility, perk_label, sort_order and is_active is revoked, so these functions
//     are the only way to change them (this replaces decisions (d) and (e) of the 1.11 migration).
//
// Errors the table raises on its own are mapped too, in case a function is ever bypassed:
// ticket_types_min_per_order_check, and the unknown-enum text of `ticket_visibility`. The table's two
// checks that name two columns (the window, and max against min) get names from Postgres that this
// file cannot tell apart, and a wrong friendly message is worse than the generic one, so they are NOT
// guessed. Part 2 may give them real names with `rename constraint`: the mapper already knows
// `ticket_types_sale_window_check` and `ticket_types_max_per_order_check`. Until then, they read as
// generic, which can only happen if the revoke above is missing.

import { cleanOptionalLine } from "./event-edit";
import { cleanWholeNumber } from "./event-settings";
import { cleanTimezone, utcToZonedLocal, zonedLocalToUtc } from "./events";
import { DEFAULT_FORMAT_LOCALE } from "./constants";
import { TICKET_QUANTITY_MAX, mapTicketTypeError, type TicketTypeError } from "./ticket-types";

// ---------------------------------------------------------------------------
// Limits and visibility
// ---------------------------------------------------------------------------

/** Printed on a ticket and on a scanner result (TKT-03), which are small. */
export const PERK_LABEL_MAX = 40;

/** The table's own check: min_per_order >= 1. The upper bound is TICKET_QUANTITY_MAX. */
export const PER_ORDER_MIN = 1;

/** Matches the enum `public.ticket_visibility`. */
export const TICKET_VISIBILITIES = ["public", "link_only", "rrpp_only"] as const;
export type TicketVisibility = (typeof TICKET_VISIBILITIES)[number];

/** The exact enum word, or null: an unknown value is never guessed (fails closed). */
export function parseTicketVisibility(raw: unknown): TicketVisibility | null {
  return TICKET_VISIBILITIES.find((v) => v === raw) ?? null;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** What the options form can get wrong, before anything is sent to the database. */
export type TicketTypeOptionsFormError =
  | "sale_window_invalid"
  | "min_per_order_invalid"
  | "max_per_order_invalid"
  | "visibility_invalid"
  | "perk_label_invalid";

/** Everything the options, hide/show and move actions may have to say (`mapTicketTypeOptionsError` fills it). */
export type TicketTypeOptionsError =
  | TicketTypeOptionsFormError
  | "direction_invalid"
  | TicketTypeError;

/** The inputs of the options form: what an error can be shown under. */
export type TicketTypeOptionsField =
  | "saleStartsAt"
  | "saleEndsAt"
  | "minPerOrder"
  | "maxPerOrder"
  | "visibility"
  | "perkLabel";

/**
 * Which input an error belongs under; null when it belongs to no input. A database
 * `sale_window_invalid` is about the end not being after the start, so it goes under the end.
 * `direction_invalid` and the errors shared with the four-field form (name, price, quantity, locked,
 * not allowed...) have no input on THIS form, so they come back null (shown above the button).
 */
export function ticketTypeOptionsErrorField(error: TicketTypeOptionsError): TicketTypeOptionsField | null {
  switch (error) {
    case "sale_window_invalid":
      return "saleEndsAt";
    case "min_per_order_invalid":
      return "minPerOrder";
    case "max_per_order_invalid":
      return "maxPerOrder";
    case "visibility_invalid":
      return "visibility";
    case "perk_label_invalid":
      return "perkLabel";
    default:
      return null; // direction_invalid and the errors shared with the four-field form: no input here
  }
}

// ---------------------------------------------------------------------------
// The sale window
// ---------------------------------------------------------------------------

/** Why a window was refused: unreadable text, a time inside the skipped hour, an unknown zone, end not after start. */
export type SaleWindowReason = "unreadable" | "not_exist" | "timezone" | "order";

export type CleanSaleWindowResult =
  | { ok: true; startsAt: string | null; endsAt: string | null }
  | { ok: false; field: "saleStartsAt" | "saleEndsAt"; reason: SaleWindowReason };

function isEmptyInput(raw: unknown): boolean {
  return raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "");
}

/**
 * Reads the two `datetime-local` texts in `timeZone` (the event's) as UTC instants (ISO strings).
 * Empty is null (no limit). The zone is only needed, and only checked, when something is typed, so
 * an unknown zone is reported under the first typed field. First problem wins: start, then end,
 * then the end not being after the start (under the end).
 */
export function cleanSaleWindow(
  startsLocal: unknown,
  endsLocal: unknown,
  timeZone: unknown,
): CleanSaleWindowResult {
  const zone = cleanTimezone(timeZone);
  const read = (
    raw: unknown,
    field: "saleStartsAt" | "saleEndsAt",
  ): { ok: true; iso: string | null } | { ok: false; field: typeof field; reason: SaleWindowReason } => {
    if (isEmptyInput(raw)) return { ok: true, iso: null };
    if (zone === null) return { ok: false, field, reason: "timezone" };
    const result = zonedLocalToUtc(typeof raw === "string" ? raw.trim() : raw, zone);
    if (result.ok) return { ok: true, iso: result.iso };
    const reason: SaleWindowReason =
      result.reason === "gap" ? "not_exist" : result.reason === "timezone" ? "timezone" : "unreadable";
    return { ok: false, field, reason };
  };

  const start = read(startsLocal, "saleStartsAt");
  if (!start.ok) return start;
  const end = read(endsLocal, "saleEndsAt");
  if (!end.ok) return end;

  if (start.iso !== null && end.iso !== null && Date.parse(end.iso) <= Date.parse(start.iso)) {
    return { ok: false, field: "saleEndsAt", reason: "order" };
  }
  return { ok: true, startsAt: start.iso, endsAt: end.iso };
}

// ---------------------------------------------------------------------------
// Min and max per order
// ---------------------------------------------------------------------------

export type CleanPerOrderResult =
  | { ok: true; min: number; max: number | null }
  | { ok: false; error: "min_per_order_invalid" | "max_per_order_invalid" };

/**
 * Min: whole number 1..TICKET_QUANTITY_MAX, empty means 1. Max: empty means no limit (null), else a
 * whole number min..TICKET_QUANTITY_MAX. `1.000` is refused, not read as a thousand. Neither is
 * compared with the quantity. Min is checked first, so a bad min wins over a bad max.
 */
export function cleanPerOrder(minRaw: unknown, maxRaw: unknown): CleanPerOrderResult {
  const min = isEmptyInput(minRaw) ? PER_ORDER_MIN : cleanWholeNumber(minRaw, PER_ORDER_MIN, TICKET_QUANTITY_MAX);
  if (min === null) return { ok: false, error: "min_per_order_invalid" };

  if (isEmptyInput(maxRaw)) return { ok: true, min, max: null };
  const max = cleanWholeNumber(maxRaw, min, TICKET_QUANTITY_MAX);
  if (max === null) return { ok: false, error: "max_per_order_invalid" };
  return { ok: true, min, max };
}

// ---------------------------------------------------------------------------
// The perk label
// ---------------------------------------------------------------------------

export type CleanPerkLabelResult = { ok: true; value: string | null } | { ok: false };

/** One line, at most 40 characters; empty is null; too long is refused, never cut short. */
export function cleanPerkLabel(raw: unknown): CleanPerkLabelResult {
  const result = cleanOptionalLine(raw, PERK_LABEL_MAX);
  return result.ok ? { ok: true, value: result.value } : { ok: false };
}

// ---------------------------------------------------------------------------
// The whole options form
// ---------------------------------------------------------------------------

/** What the form sends. Everything arrives as text (or is missing); nothing is trusted. */
export type TicketTypeOptionsFormInput = {
  saleStartsAt?: unknown;
  saleEndsAt?: unknown;
  minPerOrder?: unknown;
  maxPerOrder?: unknown;
  visibility?: unknown;
  perkLabel?: unknown;
};

/** The six values of the type's options once cleaned (`is_active` is not part of this form). */
export type TicketTypeOptionsValues = {
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  minPerOrder: number;
  maxPerOrder: number | null;
  visibility: TicketVisibility;
  perkLabel: string | null;
};

export type CleanTicketTypeOptionsResult =
  | { ok: true; options: TicketTypeOptionsValues }
  | {
      ok: false;
      error: TicketTypeOptionsFormError;
      /** The input to show it under. */
      field: TicketTypeOptionsField;
      /** Only for the sale window: what exactly was wrong, so the message can say it. */
      reason?: SaleWindowReason;
    };

/**
 * Cleans the options form. `timeZone` is the EVENT'S timezone, read by the page from the event,
 * never typed. Reports the first problem in form order: sale start, sale end (and the end not being
 * after the start), min, max, visibility, perk label.
 */
export function cleanTicketTypeOptionsForm(
  input: TicketTypeOptionsFormInput,
  timeZone: unknown,
): CleanTicketTypeOptionsResult {
  const window = cleanSaleWindow(input.saleStartsAt, input.saleEndsAt, timeZone);
  if (!window.ok) {
    return { ok: false, error: "sale_window_invalid", field: window.field, reason: window.reason };
  }

  const perOrder = cleanPerOrder(input.minPerOrder, input.maxPerOrder);
  if (!perOrder.ok) {
    return {
      ok: false,
      error: perOrder.error,
      field: perOrder.error === "min_per_order_invalid" ? "minPerOrder" : "maxPerOrder",
    };
  }

  const visibility = parseTicketVisibility(input.visibility);
  if (visibility === null) return { ok: false, error: "visibility_invalid", field: "visibility" };

  const perkLabel = cleanPerkLabel(input.perkLabel);
  if (!perkLabel.ok) return { ok: false, error: "perk_label_invalid", field: "perkLabel" };

  return {
    ok: true,
    options: {
      saleStartsAt: window.startsAt,
      saleEndsAt: window.endsAt,
      minPerOrder: perOrder.min,
      maxPerOrder: perOrder.max,
      visibility,
      perkLabel: perkLabel.value,
    },
  };
}

// ---------------------------------------------------------------------------
// Reading a row, filling the form (Part 1.2)
// ---------------------------------------------------------------------------

/** The columns the ticket types page selects for this step, next to the ones of `TicketTypeRow`. */
export type TicketTypeOptionsRow = {
  sale_starts_at?: unknown;
  sale_ends_at?: unknown;
  min_per_order?: unknown;
  max_per_order?: unknown;
  visibility?: unknown;
  perk_label?: unknown;
  is_active?: unknown;
};

/** The options of a ticket type as the page handles them. Instants are ISO strings in UTC. */
export type TicketTypeOptionsView = {
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  minPerOrder: number;
  maxPerOrder: number | null;
  visibility: TicketVisibility;
  perkLabel: string | null;
  isActive: boolean;
};

/** An instant as milliseconds, from a Date or the text the database returns; null when unreadable. */
function instantMs(value: unknown): number | null {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  if (date === null) return null;
  const ms = date.getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** A side of the window that may be missing: null for none (null or undefined), undefined for unreadable. */
function optionalInstantMs(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  return instantMs(value) ?? undefined;
}

// PostgREST sends an integer as a JSON number; a client may hand it over as text. Both are fine.
function readCount(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
  if (typeof value === "string" && /^[0-9]{1,15}$/.test(value)) return Number(value);
  return null;
}

/** A nullable instant column: null stays null; text must be a real date; anything else is unreadable (undefined). */
function readNullableInstant(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const ms = instantMs(value);
  return ms === null ? undefined : new Date(ms).toISOString();
}

/**
 * Reads the options of a row for the page. null when the row cannot be read (see the header: it fails
 * closed), so the page shows the same notice as for a row `ticketTypeFromRow` cannot read.
 */
export function ticketTypeOptionsFromRow(row: TicketTypeOptionsRow): TicketTypeOptionsView | null {
  const saleStartsAt = readNullableInstant(row.sale_starts_at);
  const saleEndsAt = readNullableInstant(row.sale_ends_at);
  const minPerOrder = readCount(row.min_per_order);
  const visibility = parseTicketVisibility(row.visibility);
  if (
    saleStartsAt === undefined ||
    saleEndsAt === undefined ||
    minPerOrder === null ||
    minPerOrder < PER_ORDER_MIN ||
    visibility === null ||
    typeof row.is_active !== "boolean"
  ) {
    return null;
  }
  if (saleStartsAt !== null && saleEndsAt !== null && Date.parse(saleEndsAt) <= Date.parse(saleStartsAt)) {
    return null;
  }
  let maxPerOrder: number | null = null;
  if (row.max_per_order !== null) {
    maxPerOrder = readCount(row.max_per_order);
    if (maxPerOrder === null || maxPerOrder < minPerOrder) return null;
  }
  return {
    saleStartsAt,
    saleEndsAt,
    minPerOrder,
    maxPerOrder,
    visibility,
    perkLabel: typeof row.perk_label === "string" && row.perk_label.trim() !== "" ? row.perk_label : null,
    isActive: row.is_active,
  };
}

/** The text of the options form's inputs, for its controlled inputs. */
export type TicketTypeOptionsFormValues = {
  saleStartsAt: string;
  saleEndsAt: string;
  minPerOrder: string;
  maxPerOrder: string;
  visibility: TicketVisibility;
  perkLabel: string;
};

/**
 * An existing type's options form, prefilled: the window as the clock of `timeZone` (the EVENT'S),
 * min and max as plain numbers (an empty max means no limit), the perk label as stored. They go back
 * through `cleanTicketTypeOptionsForm` to exactly the same options, except for the known limit in the
 * header. null when a stored instant cannot be shown in that zone (an unknown zone): the page then
 * shows the unreadable notice, because an empty field that a Save turns into "no limit" would wipe
 * the window silently. With no window the zone is not needed, as in `cleanSaleWindow`.
 */
export function ticketTypeOptionsFormValues(
  view: TicketTypeOptionsView,
  timeZone: unknown,
): TicketTypeOptionsFormValues | null {
  const zone = cleanTimezone(timeZone);
  const show = (iso: string | null): string | null => {
    if (iso === null) return "";
    return zone === null ? null : utcToZonedLocal(iso, zone);
  };
  const saleStartsAt = show(view.saleStartsAt);
  const saleEndsAt = show(view.saleEndsAt);
  if (saleStartsAt === null || saleEndsAt === null) return null;
  return {
    saleStartsAt,
    saleEndsAt,
    minPerOrder: String(view.minPerOrder),
    maxPerOrder: view.maxPerOrder === null ? "" : String(view.maxPerOrder),
    visibility: view.visibility,
    perkLabel: view.perkLabel ?? "",
  };
}

// ---------------------------------------------------------------------------
// The sale window as a state, and showing its instants
// ---------------------------------------------------------------------------

/** Where `now` is in the window: before it, inside it, or after it. */
export type SaleWindowState = "not_started" | "on_sale" | "ended";

/**
 * Where `now` stands against the window: `not_started` before the start, `ended` at or after the end,
 * `on_sale` otherwise (so the start counts and the end does not). A missing side (null or undefined)
 * is no limit. `now` is passed in (no hidden clock); the instants and `now` are Dates or ISO texts.
 * null when anything given is unreadable: "cannot tell", never a guess. For the organizer's list now
 * and for TKT-05 on the public page (1.14).
 */
export function saleWindowState(startsAt: unknown, endsAt: unknown, now: unknown): SaleWindowState | null {
  const nowMs = instantMs(now);
  const start = optionalInstantMs(startsAt);
  const end = optionalInstantMs(endsAt);
  if (nowMs === null || start === undefined || end === undefined) return null;
  if (start !== null && nowMs < start) return "not_started";
  if (end !== null && nowMs >= end) return "ended";
  return "on_sale";
}

const saleFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * An instant of the sale window for the organizer's list, as the clocks of `timeZone` (the EVENT'S)
 * read then, in the page's language: "jue, 15 jul 2027, 20:00 GMT-4" / "Thu, Jul 15, 2027, 8:00 PM EDT".
 * The same fields as the event rows of the organization home. null when the instant is unreadable,
 * the zone is not one this runtime knows, or the locale is not a valid language tag.
 */
export function formatSaleInstant(
  iso: unknown,
  timeZone: unknown,
  locale: string = DEFAULT_FORMAT_LOCALE,
): string | null {
  const ms = instantMs(iso);
  const zone = cleanTimezone(timeZone);
  if (ms === null || zone === null) return null;
  try {
    const key = `${locale}|${zone}`;
    let formatter = saleFormatters.get(key);
    if (formatter === undefined) {
      formatter = new Intl.DateTimeFormat(locale, {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: zone,
        timeZoneName: "short",
      });
      saleFormatters.set(key, formatter);
    }
    return formatter.format(ms);
  } catch {
    return null; // RangeError: an unknown timezone or a bad language tag
  }
}

// ---------------------------------------------------------------------------
// Arguments of the database functions (Part 2)
// ---------------------------------------------------------------------------

/** Matches the `p_direction` of move_ticket_type: exactly these two words. */
export const MOVE_DIRECTIONS = ["up", "down"] as const;
export type MoveDirection = (typeof MOVE_DIRECTIONS)[number];

/** The direction named by a form field, or null. Exact words only: the page must not guess. */
export function parseMoveDirection(raw: unknown): MoveDirection | null {
  return MOVE_DIRECTIONS.find((d) => d === raw) ?? null;
}

export type SetTicketTypeOptionsCall = {
  p_ticket_type: string;
  p_sale_starts_at: string | null;
  p_sale_ends_at: string | null;
  p_min_per_order: number;
  p_max_per_order: number | null;
  p_visibility: TicketVisibility;
  p_perk_label: string | null;
};

export type SetTicketTypeActiveCall = { p_ticket_type: string; p_is_active: boolean };

export type MoveTicketTypeCall = { p_ticket_type: string; p_direction: MoveDirection };

/** The arguments of set_ticket_type_options. The function always gets all six values, never a part. */
export function toSetTicketTypeOptionsCall(
  ticketTypeId: string,
  options: TicketTypeOptionsValues,
): SetTicketTypeOptionsCall {
  return {
    p_ticket_type: ticketTypeId,
    p_sale_starts_at: options.saleStartsAt,
    p_sale_ends_at: options.saleEndsAt,
    p_min_per_order: options.minPerOrder,
    p_max_per_order: options.maxPerOrder,
    p_visibility: options.visibility,
    p_perk_label: options.perkLabel,
  };
}

/** The arguments of set_ticket_type_active (hide is false, show is true). */
export function toSetTicketTypeActiveCall(ticketTypeId: string, isActive: boolean): SetTicketTypeActiveCall {
  return { p_ticket_type: ticketTypeId, p_is_active: isActive };
}

/** The arguments of move_ticket_type. */
export function toMoveTicketTypeCall(ticketTypeId: string, direction: MoveDirection): MoveTicketTypeCall {
  return { p_ticket_type: ticketTypeId, p_direction: direction };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what the three functions raise (see the header) to a friendly key. The new messages are tested
 * first; everything else, the errors the four-field form shares (event_locked, not allowed, not found,
 * ...), goes to `mapTicketTypeError` unchanged, with its fallbacks: 42501 and 28000 or the texts
 * "not allowed" and "not authenticated" are not_allowed (an expired session reaches the database as
 * "anon" and fails with 42501), P0002 or a not-found text is not_found, anything else is generic.
 * `is_active_invalid` has no friendly text and reads as generic.
 */
export function mapTicketTypeOptionsError(error: DbError): TicketTypeOptionsError {
  const message = error.message ?? "";
  if (message.includes("sale_window_invalid") || message.includes("ticket_types_sale_window_check")) {
    return "sale_window_invalid";
  }
  if (message.includes("min_per_order_invalid") || message.includes("ticket_types_min_per_order_check")) {
    return "min_per_order_invalid";
  }
  if (message.includes("max_per_order_invalid") || message.includes("ticket_types_max_per_order_check")) {
    return "max_per_order_invalid";
  }
  if (message.includes("visibility_invalid") || message.includes("enum ticket_visibility")) {
    return "visibility_invalid";
  }
  if (message.includes("perk_label_invalid")) return "perk_label_invalid";
  if (message.includes("direction_invalid")) return "direction_invalid";
  return mapTicketTypeError(error);
}
