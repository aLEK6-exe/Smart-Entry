// The ticket page's and the ticket e-mail's own reads (step 2.7, DLV-01/02): the sceptical readers
// that turn the rows the secret client fetched into what a page or an e-mail may show. The house
// pattern readIssuedTickets set (2.6 Part 3): all-or-nothing, because a buyer shown five of their
// six tickets fears the sixth more than a page that says "try again" — and an e-mail that attaches
// some of the QRs is the same fear with a stamp on it. Pure: no I/O, no Node APIs.
//
// The QR is NOT read here, on the same purpose as readIssuedTickets: the token is minted at render
// from the row plus the current key ring (the FRD-01 design — the row's kid is the issuance
// record, the token carries its own kid at mint, a rotation between the two is harmless).

export type TicketPageView = {
  ticketId: string;
  orderId: string;
  /** The order's 8-character reference, the word the buyer pays with (and now holds). */
  orderReference: string;
  eventId: string;
  eventTitle: string;
  /** ISO text of the event's start and end. */
  eventStartsAt: string;
  eventEndsAt: string;
  eventTimezone: string;
  /** The venue or address line under the title, when the event has one. */
  eventVenue: string | null;
  /** The ticket type's name ("General", "VIP"). */
  typeName: string;
  /** The type's perk label ("incluye bebida"), when it has one. */
  typePerk: string | null;
  holderName: string;
  /** The allowance signed into the QR: 1 for a separate ticket, N for a group pass. */
  entries: number;
  /**
   * Entries admitted by synced scans (DLV-02's "as of the last sync"; maintained by 3.4's sync
   * engine — zero until then). May exceed `entries`: that is over-admission (FRD-09), and the page
   * shows it honestly rather than clamping it.
   */
  entriesUsed: number;
  status: "issued" | "voided";
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isTicketStatus(value: unknown): value is "issued" | "voided" {
  return value === "issued" || value === "voided";
}

/** A one-line string of at most `max` characters, trimmed; null when absent. */
function readLabel(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "" || text.length > max) return null;
  return text;
}

/**
 * The ticket row with its type, its event and its order reference — the one row the page's query
 * brought — or null when any part of it will not vouch (the house scepticism, one row the same way
 * readOrderRow narrows the order page's).
 */
export function readTicketPage(row: unknown): TicketPageView | null {
  if (typeof row !== "object" || row === null) return null;
  const ticket = row as Record<string, unknown>;
  const {
    id,
    order_id,
    holder_name,
    entries,
    entries_used,
    status,
    ticket_types: types,
    events: eventValue,
    orders: orderValue,
  } = ticket;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  if (typeof order_id !== "string" || !UUID.test(order_id)) return null;
  const holder = readLabel(holder_name, 200);
  if (holder === null) return null;
  if (typeof entries !== "number" || !Number.isSafeInteger(entries) || entries < 1) return null;
  if (typeof entries_used !== "number" || !Number.isSafeInteger(entries_used) || entries_used < 0) {
    return null;
  }
  if (!isTicketStatus(status)) return null;

  let type = types;
  if (Array.isArray(type)) type = type[0];
  if (typeof type !== "object" || type === null) return null;
  const typeRow = type as Record<string, unknown>;
  const typeName = readLabel(typeRow.name, 80);
  if (typeName === null) return null;
  const typePerk = readLabel(typeRow.perk_label, 120);

  let event = eventValue;
  if (Array.isArray(event)) event = event[0];
  if (typeof event !== "object" || event === null) return null;
  const eventRow = event as Record<string, unknown>;
  const eventTitle = readLabel(eventRow.title, 140);
  if (eventTitle === null) return null;
  if (typeof eventRow.starts_at !== "string" || eventRow.starts_at === "") return null;
  if (typeof eventRow.ends_at !== "string" || eventRow.ends_at === "") return null;
  if (typeof eventRow.timezone !== "string" || eventRow.timezone === "") return null;
  const venue = readLabel(eventRow.venue_name, 120) ?? readLabel(eventRow.address, 200);

  let order = orderValue;
  if (Array.isArray(order)) order = order[0];
  if (typeof order !== "object" || order === null) return null;
  const orderRow = order as Record<string, unknown>;
  const reference = readLabel(orderRow.reference, 8);
  if (reference === null) return null;

  return {
    ticketId: id,
    orderId: order_id,
    orderReference: reference,
    eventId: typeof eventRow.id === "string" && UUID.test(eventRow.id) ? eventRow.id : "",
    eventTitle,
    eventStartsAt: eventRow.starts_at,
    eventEndsAt: eventRow.ends_at,
    eventTimezone: eventRow.timezone,
    eventVenue: venue,
    typeName,
    typePerk,
    holderName: holder,
    entries,
    entriesUsed: entries_used,
    status,
  };
}

export type SiblingTicket = {
  ticketId: string;
  ticketTypeId: string;
  /** The type's own name, so the list reads "General · Ana R." and not a bare name. */
  typeName: string;
  holderName: string;
  entries: number;
  status: "issued" | "voided";
};

/**
 * The order's other tickets (DLV-02: "a list of the order's tickets, each opening its own
 * unguessable page"), all-or-nothing like everything this page shows. The page's own ticket is in
 * the list too — the caller marks which one it is — because the buyer should see the whole order,
 * not a list with a hole where they are standing. Sorted the way the QR e-mail lists them (the
 * line's sort_order, then the type's created_at, then the type's id, then the holder name), so the
 * e-mail and the page read one order, not two.
 */
export function readSiblingTickets(rows: unknown): readonly SiblingTicket[] | null {
  if (!Array.isArray(rows)) return null;
  const siblings: { sort: [number, string, string, string]; view: SiblingTicket }[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return null;
    const { id, ticket_type_id, holder_name, entries, status, ticket_types: typeValue } = row as Record<
      string,
      unknown
    >;
    if (typeof id !== "string" || !UUID.test(id)) return null;
    if (typeof ticket_type_id !== "string" || !UUID.test(ticket_type_id)) return null;
    const holder = readLabel(holder_name, 200);
    if (holder === null) return null;
    if (typeof entries !== "number" || !Number.isSafeInteger(entries) || entries < 1) return null;
    if (!isTicketStatus(status)) return null;
    let type = typeValue;
    if (Array.isArray(type)) type = type[0];
    if (typeof type !== "object" || type === null) return null;
    const typeRow = type as Record<string, unknown>;
    const typeName = readLabel(typeRow.name, 80);
    if (typeName === null) return null;
    if (typeof typeRow.sort_order !== "number" || !Number.isSafeInteger(typeRow.sort_order)) return null;
    if (typeof typeRow.created_at !== "string" || typeRow.created_at === "") return null;
    siblings.push({
      sort: [typeRow.sort_order, typeRow.created_at, ticket_type_id, holder],
      view: { ticketId: id, ticketTypeId: ticket_type_id, typeName, holderName: holder, entries, status },
    });
  }
  siblings.sort((a, b) => {
    for (let index = 0; index < 4; index += 1) {
      // The tuples are always four long; the fallback only satisfies the type checker.
      const left = a.sort[index] ?? 0;
      const right = b.sort[index] ?? 0;
      if (left !== right) return left < right ? -1 : 1;
    }
    return 0;
  });
  return siblings.map((entry) => entry.view);
}

// ---------------------------------------------------------------------------
// The e-mail's facts (DLV-01): one order, its buyer, its event, and the tickets to attach.
// ---------------------------------------------------------------------------

export type EmailTicketLine = {
  ticketId: string;
  ticketTypeId: string;
  holderName: string;
  entries: number;
  status: "issued" | "voided";
};

export type TicketEmailFacts = {
  orderId: string;
  eventId: string;
  reference: string;
  status: string;
  buyerName: string;
  buyerEmail: string;
  eventTitle: string;
  /** ISO text; the e-mail words it in the event's timezone. */
  eventStartsAt: string;
  eventTimezone: string;
  eventVenue: string | null;
  /** The order's lines as type id → name (the tickets group under their line's name). */
  typeNames: ReadonlyMap<string, string>;
  /** The order's tickets, sorted by their line (sort_order, created_at, id), then holder name. */
  tickets: readonly EmailTicketLine[];
};

type ParsedTicket = {
  sort: [number, string, string, string];
  view: EmailTicketLine;
};

/**
 * The order, its event and its tickets as the QR e-mail needs them — the rows the sender's two
 * queries brought (the order with its event and lines; the tickets of the order) — or null when
 * any part will not vouch. All-or-nothing: an e-mail that attaches some of the QRs a buyer was
 * promised is worse than no e-mail and a log that says 'failed'.
 */
export function readTicketEmailFacts(orderRow: unknown, ticketRows: unknown): TicketEmailFacts | null {
  if (typeof orderRow !== "object" || orderRow === null) return null;
  const order = orderRow as Record<string, unknown>;
  const {
    id,
    event_id,
    reference,
    status,
    buyer_name,
    buyer_email,
    events: eventValue,
    order_items: items,
  } = order;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  if (typeof event_id !== "string" || !UUID.test(event_id)) return null;
  if (typeof reference !== "string" || reference === "" || reference.length > 8) return null;
  if (typeof status !== "string" || status === "") return null;
  const buyerName = readLabel(buyer_name, 200);
  if (buyerName === null) return null;
  if (typeof buyer_email !== "string" || buyer_email === "") return null;

  let event = eventValue;
  if (Array.isArray(event)) event = event[0];
  if (typeof event !== "object" || event === null) return null;
  const eventRow = event as Record<string, unknown>;
  const eventTitle = readLabel(eventRow.title, 140);
  if (eventTitle === null) return null;
  if (typeof eventRow.starts_at !== "string" || eventRow.starts_at === "") return null;
  if (typeof eventRow.timezone !== "string" || eventRow.timezone === "") return null;
  const venue = readLabel(eventRow.venue_name, 120) ?? readLabel(eventRow.address, 200);

  // The lines: one per type, each with the type's name and its sort facts (the order the public
  // side lists types in — the same order readOrderLines sorts by, so the e-mail and the page agree).
  if (!Array.isArray(items)) return null;
  const typeNames = new Map<string, string>();
  const typeSort = new Map<string, [number, string, string]>();
  for (const item of items) {
    if (typeof item !== "object" || item === null) return null;
    let type = (item as Record<string, unknown>).ticket_types;
    if (Array.isArray(type)) type = type[0];
    if (typeof type !== "object" || type === null) return null;
    const typeRow = type as Record<string, unknown>;
    if (typeof typeRow.id !== "string" || !UUID.test(typeRow.id)) return null;
    const name = readLabel(typeRow.name, 80);
    if (name === null) return null;
    if (typeof typeRow.sort_order !== "number" || !Number.isSafeInteger(typeRow.sort_order)) return null;
    if (typeof typeRow.created_at !== "string" || typeRow.created_at === "") return null;
    typeNames.set(typeRow.id, name);
    typeSort.set(typeRow.id, [typeRow.sort_order, typeRow.created_at, typeRow.id]);
  }

  if (!Array.isArray(ticketRows)) return null;
  const parsed: ParsedTicket[] = [];
  for (const row of ticketRows) {
    if (typeof row !== "object" || row === null) return null;
    const { id: ticketId, ticket_type_id, holder_name, entries, status: ticketStatus } = row as Record<
      string,
      unknown
    >;
    if (typeof ticketId !== "string" || !UUID.test(ticketId)) return null;
    if (typeof ticket_type_id !== "string" || !UUID.test(ticket_type_id)) return null;
    const holder = readLabel(holder_name, 200);
    if (holder === null) return null;
    if (typeof entries !== "number" || !Number.isSafeInteger(entries) || entries < 1) return null;
    if (!isTicketStatus(ticketStatus)) return null;
    const sort = typeSort.get(ticket_type_id);
    parsed.push({
      sort: sort === undefined ? [Number.MAX_SAFE_INTEGER, "", "", ""] : [sort[0], sort[1], sort[2], holder],
      view: { ticketId, ticketTypeId: ticket_type_id, holderName: holder, entries, status: ticketStatus },
    });
  }
  parsed.sort((a, b) => {
    for (let index = 0; index < 4; index += 1) {
      // The tuples are always four long; the fallback only satisfies the type checker.
      const left = a.sort[index] ?? 0;
      const right = b.sort[index] ?? 0;
      if (left !== right) return left < right ? -1 : 1;
    }
    return 0;
  });

  return {
    orderId: id,
    eventId: event_id,
    reference,
    status,
    buyerName,
    buyerEmail: buyer_email,
    eventTitle,
    eventStartsAt: eventRow.starts_at,
    eventTimezone: eventRow.timezone,
    eventVenue: venue,
    typeNames,
    tickets: parsed.map((entry) => entry.view),
  };
}

/**
 * The facts the REJECTION e-mail (ORD-10) and the PROOF-NOTICE e-mail (ORD-14) need: the order's
 * reference, buyer address, event title and the event's organization slug — a lighter read than
 * the QR e-mail's, from the same one order row.
 */
export type OrderEmailFacts = {
  orderId: string;
  eventId: string;
  orgSlug: string;
  reference: string;
  buyerName: string;
  buyerEmail: string;
  eventTitle: string;
};

export function readOrderEmailFacts(row: unknown): OrderEmailFacts | null {
  if (typeof row !== "object" || row === null) return null;
  const order = row as Record<string, unknown>;
  const { id, event_id, reference, buyer_name, buyer_email, events: eventValue } = order;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  if (typeof event_id !== "string" || !UUID.test(event_id)) return null;
  if (typeof reference !== "string" || reference === "" || reference.length > 8) return null;
  const buyerName = readLabel(buyer_name, 200);
  if (buyerName === null) return null;
  if (typeof buyer_email !== "string" || buyer_email === "") return null;

  let event = eventValue;
  if (Array.isArray(event)) event = event[0];
  if (typeof event !== "object" || event === null) return null;
  const eventRow = event as Record<string, unknown>;
  const eventTitle = readLabel(eventRow.title, 140);
  if (eventTitle === null) return null;

  let org = eventRow.organizations;
  if (Array.isArray(org)) org = org[0];
  if (typeof org !== "object" || org === null) return null;
  const orgRow = org as Record<string, unknown>;
  if (typeof orgRow.slug !== "string" || orgRow.slug === "") return null;

  return {
    orderId: id,
    eventId: event_id,
    orgSlug: orgRow.slug,
    reference,
    buyerName,
    buyerEmail: buyer_email,
    eventTitle,
  };
}
