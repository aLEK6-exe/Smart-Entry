// How an order's status reads on the buyer's status page (step 2.4, ORD-05): which steps of the
// timeline are done, where the order stands, what colour the badge is, and which statuses still
// take a payment proof. Pure data-to-presentation, so the page renders and this decides — the
// same division of work as saleWindowState on the public side. The statuses themselves are the
// database's (public.order_status); nothing here writes anything.
// 2.6 Part 3 added the order's issued tickets to this file's business (readIssuedTickets below)
// and Part 5 the order's lines (readOrderLines): the buyer's page owns both, and the readers are
// as pure as everything around it.

import { structureForDisplay, type LineStructure } from "./ticket-structure";

/** The words of the database enum order_status, in life order. */
export const ORDER_STATUSES = [
  "pending_payment",
  "proof_submitted",
  "approved",
  "rejected",
  "expired",
  "voided",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Reads the enum back from an untrusted row; null for anything the page must not trust. */
export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && (ORDER_STATUSES as readonly string[]).includes(value);
}

/** The three milestones every buyer's order walks, in walk order. */
export type OrderStepName = "placed" | "proof" | "approved";

/** done: passed · current: where the order stands · danger: the step that failed · todo: not yet. */
export type OrderStepState = "done" | "current" | "danger" | "todo";

/**
 * The timeline each status shows, in walk order (placed, proof, approved).
 *
 *   pending_payment  [current, todo,     todo    ] the order exists, the payment is on the buyer
 *   proof_submitted  [done,   current,   todo    ] the proof is in, the review is on the organizer
 *   approved         [done,   done,      done    ] nothing left to show but the way out
 *   rejected         [done,   danger,    todo    ] the proof failed; the re-upload starts here
 *   expired          [danger, todo,      todo    ] the hold elapsed before a proof was accepted
 *   voided           [todo,   todo,      todo    ] the organizer annulled it; no walk to show
 */
export function orderStepStates(status: OrderStatus): Record<OrderStepName, OrderStepState> {
  switch (status) {
    case "pending_payment":
      return { placed: "current", proof: "todo", approved: "todo" };
    case "proof_submitted":
      return { placed: "done", proof: "current", approved: "todo" };
    case "approved":
      return { placed: "done", proof: "done", approved: "done" };
    case "rejected":
      return { placed: "done", proof: "danger", approved: "todo" };
    case "expired":
      return { placed: "danger", proof: "todo", approved: "todo" };
    case "voided":
      return { placed: "todo", proof: "todo", approved: "todo" };
  }
}

/**
 * The Badge tone of each status. The 1.13 finding left "no success tone yet — decide when Phase 2
 * needs them" to this step: the decision is to use the tones that exist. `accent` reads positive on
 * Noche Neón (an approved order is the product's happy ending), `cyan` is the in-progress pair
 * (waiting on the buyer, waiting on the organizer), `danger` speaks for itself, and the two
 * dead ends are `neutral`. A green success tone can still come when a page needs more contrast
 * than violet gives, not before.
 */
export function orderBadgeTone(
  status: OrderStatus,
): "accent" | "cyan" | "danger" | "neutral" {
  switch (status) {
    case "approved":
      return "accent";
    case "pending_payment":
    case "proof_submitted":
      return "cyan";
    case "rejected":
      return "danger";
    case "expired":
    case "voided":
      return "neutral";
  }
}

/**
 * The statuses whose page still shows the hold's deadline. They are exactly the ones whose orders
 * the expiry job (2.8) will move to `expired`, and exactly the ones the proof RPC accepts — the
 * buyer's page and the database agree on what "still alive" means without either reading the other.
 */
export function orderHolding(status: OrderStatus): boolean {
  return status === "pending_payment" || status === "proof_submitted" || status === "rejected";
}

// ---------------------------------------------------------------------------
// The tickets an approval issued (2.6 Part 3, ORD-22) and the lines it issued them from (Part 5)
// ---------------------------------------------------------------------------

/** One issued ticket as the buyer's page shows it: who it is for and how many it admits. */
export type IssuedTicket = {
  /** The ticket's own id — 2.7's tickets block mints each ticket's page link from it. */
  ticketId: string;
  /**
   * The ticket TYPE this ticket was issued from — the line it belongs to. An order carries at
   * most one line per type (create_order refuses duplicates), so the type id is the line key the
   * page groups its tickets under (Part 5).
   */
  ticketTypeId: string;
  holderName: string;
  /**
   * How many people this ticket admits: 1 for a separate ticket, the line's whole quantity for a
   * group pass ("admits N", ORD-21 — the page words it, this only counts).
   */
  entries: number;
};

/**
 * Reads the tickets of ONE order (the rows the page's query brought, in the order it asked for):
 * every row a holder name (a stored name — one line, 1..200 characters, never blank), a whole
 * entries, and the ticket type it belongs to, or the answer is null, whole — the house
 * scepticism, all-or-nothing the way readQueueOrders is. A buyer shown five of their six tickets
 * would fear the sixth more than they would ever fear a page that says "try again", so no
 * partial list is ever returned.
 *
 * THE QR ITSELF IS NOT READ HERE, on purpose: the token is minted at render from the row plus the
 * current key ring (2.7's e-mail and web page, 3.2's event pack — the FRD-01 design), so what
 * this reader returns is the data, and minting is the page's own business. The reader lives here,
 * beside its order's other presentation facts; if 2.7's ticket page wants its own module, it gets
 * lifted the way event-when.ts was.
 */
export function readIssuedTickets(rows: unknown): readonly IssuedTicket[] | null {
  if (!Array.isArray(rows)) return null;
  const tickets: IssuedTicket[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return null;
    const { id, ticket_type_id, holder_name, entries } = row as Record<string, unknown>;
    if (typeof id !== "string" || id === "") return null;
    if (typeof ticket_type_id !== "string" || ticket_type_id === "") return null;
    if (typeof holder_name !== "string" || holder_name === "" || holder_name.length > 200) return null;
    if (holder_name.includes("\n") || holder_name.includes("\r")) return null;
    if (typeof entries !== "number" || !Number.isSafeInteger(entries) || entries < 1) return null;
    tickets.push({ ticketId: id, ticketTypeId: ticket_type_id, holderName: holder_name, entries });
  }
  return tickets;
}

/** One order line as the buyer's page shows it (Part 5, ORD-21): what was bought, and how. */
export type OrderLineView = {
  /** The line's key: the ticket type (one line per type, the same key the tickets group by). */
  ticketTypeId: string;
  /** The ticket type's name, read by this reader (a label, not a fact to check). */
  typeName: string;
  /** The people on the line — what EVT-05 counts, never the QR codes. */
  quantity: number;
  /**
   * The ORD-21 structure when the row reads whole (structureForDisplay's own scepticism); null
   * shows the line bare — quantity and name — never a made-up structure.
   */
  structure: LineStructure | null;
};

/**
 * Reads the lines of ONE order (the order_items the page's query embedded, each with its ticket
 * type): sorted the way the public side lists types (sort_order, then created_at, then id — the
 * order get_public_event lists them in, so the buyer reads one product, not two), all-or-nothing
 * like everything on this page. The structure of each line is structureForDisplay's business —
 * this reader only vouches for the line's own basics (a whole quantity, a named type).
 */
export function readOrderLines(rows: unknown): readonly OrderLineView[] | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  type Parsed = { sort: [number, string, string]; view: OrderLineView };
  const parsed: Parsed[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return null;
    const { quantity, delivery_mode, holder_names, ticket_types } = row as Record<string, unknown>;
    if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) return null;
    // The embed is to-one: an object, or an array in the shapes PostgREST sometimes chooses.
    let type = ticket_types;
    if (Array.isArray(type)) type = type[0];
    if (typeof type !== "object" || type === null) return null;
    const typeRow = type as Record<string, unknown>;
    if (typeof typeRow.id !== "string" || typeRow.id === "") return null;
    if (typeof typeRow.name !== "string" || typeRow.name === "") return null;
    if (typeof typeRow.sort_order !== "number" || !Number.isSafeInteger(typeRow.sort_order)) return null;
    if (typeof typeRow.created_at !== "string" || typeRow.created_at === "") return null;
    const structure = structureForDisplay({
      typeName: typeRow.name,
      quantity,
      deliveryMode: delivery_mode,
      holderNames: holder_names,
    });
    parsed.push({
      sort: [typeRow.sort_order, typeRow.created_at, typeRow.id],
      view: { ticketTypeId: typeRow.id, typeName: typeRow.name, quantity, structure },
    });
  }
  parsed.sort((a, b) => {
    const [aSort, aCreated, aId] = a.sort;
    const [bSort, bCreated, bId] = b.sort;
    if (aSort !== bSort) return aSort < bSort ? -1 : 1;
    if (aCreated !== bCreated) return aCreated < bCreated ? -1 : 1;
    if (aId !== bId) return aId < bId ? -1 : 1;
    return 0;
  });
  return parsed.map((entry) => entry.view);
}
