// The comp/cash form's own rules (step 2.9, Part 4, ORD-11): the source select's two words, the
// friendly map of what `create_comp_cash_order` (Part 1) raises, and the sceptical reader of
// what it returns. Pure rules, no I/O, testable without a server — the same division as
// checkout.ts (the buyer form's own rules): the page owns the WORDS (ES/EN messages), this file
// owns the shape of the answer; the door itself stays the referee on every buying rule, because
// it composes create_order verbatim (Part 1's one structural decision) and the action below
// only reads the form, cleans it with the buyer form's own helpers, and maps the door's words.
//
// WHAT THE DOOR RAISES (the migration header is its spec — comp-order-sql.test.ts pins that
// this map and that header agree; the SQLSTATEs are Part 1's):
//   not authenticated [28000] · not allowed [42501] — the door's own authority, owner/manager
//     only (the matrix's row; a payment_reviewer who may approve may not comp)
//   source_invalid [22023] — p_source is exactly 'comp' or 'cash'
//   kid_invalid [22023] — the signing kid outside 1..255; a server misconfiguration
//     (SIGNING_KID), never the organizer's mistake, so it reads generic: the reviews' own rule
//     for the same word (mapReviewError's kid_invalid)
//   then, from create_order, verbatim: buyer_* [22023] · items_invalid, duplicate_ticket_type,
//     names_invalid, names_required, delivery_mode_not_allowed, too_many_entries [22023] ·
//     event_not_on_sale, ticket_type_not_available, window_not_open, sold_out [55000] ·
//     reference_collision [23505] — checkout.ts's map owns these words (one buyer, one voice),
//     and mapStructureError owns the structure words; this map chains both, exactly the way
//     placeOrder does.
//   A word outside the source enum dies at the transport boundary as 22P02 (a malformed
//   request): the app never sends one, because readCompSource refuses the form's own value
//   first; if the transport answers anyway, the answer is generic.
//
// WHAT THE DOOR RETURNS: {id, event_id, reference, status, total_minor, currency,
//   tickets_issued} — the order born approved, its reference and total for the confirmation,
//   and the count the copy reads without a second query. status is always 'approved' from this
//   door; anything else is a drifted shape, and a drifted shape is refused whole.
//
// WHAT THIS FILE DELIBERATELY DOES NOT OWN: the buyer fields (cleanBuyerForm), the lines
// (readCheckoutLines), the per-line structure (cleanTicketStructure) — checkout.ts and
// ticket-structure.ts own them, and the comp form is their second caller, not their copy.

import { mapOrderError, type OrderError } from "@/lib/checkout";
import { mapStructureError } from "@/lib/ticket-structure";

/** The two words the source select offers: a comp (nothing collected) or a cash sale. */
export const COMP_SOURCES = ["comp", "cash"] as const;

/** What the form sends as p_source. */
export type CompSource = (typeof COMP_SOURCES)[number];

/**
 * Reads the source out of the form: exactly one of the two words, anything else (a crafted
 * request, a blank) refused here with the door's own word, so the answer lands under the select
 * without a round trip the door would end the same way.
 */
export function readCompSource(raw: unknown): CompSource | null {
  if (raw === "comp" || raw === "cash") return raw;
  return null;
}

/**
 * Every answer the comp/cash action can give: the buyer form's words (checkout.ts's, plus the
 * structure words ticket-structure.ts owns, both carried by OrderError) with the door's own
 * additions — source_invalid, the authority word, and the action's no_lines for a selection of
 * zeros (the door sees a valid empty-less request; the form refuses the selection the buyer
 * door's way).
 */
export type CompError = OrderError | "source_invalid" | "comp_not_allowed" | "rrpp_not_available";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what create_comp_cash_order raises to a friendly key. The buyer-side words are checkout's
 * own map (one voice for the same rules), the structure words its chained partner; kid_invalid
 * needs no line of its own because the map knows no 22023 catch-all — an unrecognized word
 * falls to generic, which is exactly what the reviews' map says kid_invalid must read.
 */
export function mapCompError(error: DbError): CompError {
  const message = error.message ?? "";
  if (message.includes("source_invalid")) return "source_invalid";
  if (message === "rrpp_not_available") return "rrpp_not_available";
  if (message.includes("kid_invalid")) return "generic";
  // The buyer's map knows every word create_order raises; a match is the answer, and its own
  // generic (no 22023 catch-all) leaves the two authority codes below their names.
  const order = mapStructureError(error) ?? mapOrderError(error);
  if (order !== "generic") return order;
  if (
    error.code === "42501" ||
    error.code === "28000" ||
    message.includes("not allowed") ||
    message.includes("not authenticated")
  ) {
    return "comp_not_allowed";
  }
  return "generic";
}

/** What the door returns, read into the confirmation's facts. */
export type CompOrderResult = {
  id: string;
  eventId: string;
  reference: string;
  /** Always 'approved' from this door — a different word is a shape nobody can act on. */
  status: "approved";
  totalMinor: number;
  currency: string;
  /** How many tickets the door issued in its own transaction, read once, never re-queried. */
  ticketsIssued: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isOneLine(value: string): boolean {
  return !value.includes("\n") && !value.includes("\r");
}

/**
 * Reads create_comp_cash_order's jsonb answer, the readOrderResult habit: a result that does not
 * read back — a wrong uuid, a reference that is not one line, a total that is not a safe whole
 * number, a status that is not 'approved' (the only word this door ever writes), a count that is
 * not a whole number of tickets — is null, because a result nobody can act on is not a result.
 */
export function readCompOrderResult(data: unknown): CompOrderResult | null {
  if (typeof data !== "object" || data === null) return null;
  const row = data as Record<string, unknown>;
  const { id, event_id, reference, status, total_minor, currency, tickets_issued } = row;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  if (typeof event_id !== "string" || !UUID.test(event_id)) return null;
  if (typeof reference !== "string" || reference === "" || !isOneLine(reference) || reference.length > 64) {
    return null;
  }
  if (status !== "approved") return null;
  if (
    typeof total_minor !== "number" ||
    !Number.isSafeInteger(total_minor) ||
    total_minor < 0
  ) {
    return null;
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  if (typeof tickets_issued !== "number" || !Number.isInteger(tickets_issued) || tickets_issued < 0) {
    return null;
  }
  return {
    id: id.toLowerCase(),
    eventId: event_id.toLowerCase(),
    reference,
    status: "approved",
    totalMinor: total_minor,
    currency,
    ticketsIssued: tickets_issued,
  };
}
