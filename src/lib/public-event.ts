// Pure helpers for the public event page (step 1.14, Part 1): reading what the database function
// `get_public_event` returns, deciding which ticket types a buyer sees and in what state, the
// per-order bounds, the lowest price, the dates in the event's own timezone and the canonical
// address. No database or framework imports, so they are easy to unit test. The page owns the
// WORDS (ES/EN messages); this file owns the RULES. The database function stays the real authority
// on what is public: everything here only reads what it was given and never widens it.
//
// This header is the spec of Part 2 (what `get_public_event` returns) and of Part 3 (what the page
// reads). Builds on events.ts (timezones), event-list.ts (the status enum), ticket-types.ts (price
// formatting, the free price), ticket-type-options.ts (`saleWindowState`, the window read exactly
// as Phase 2 will read it) and event-cover.ts (`coverPublicUrl`); none is changed and no rule is
// copied from them. A small whole-number and instant reader lives here because the ones in
// ticket-types.ts and ticket-type-options.ts are private to those files.
//
// WHAT `get_public_event(p_slug text, p_ticket_type uuid default null)` RETURNS (Part 2), one jsonb:
//   {
//     "event": {
//       "id", "slug", "title", "description", "cover_image_path",
//       "starts_at", "ends_at", "timezone", "venue_name", "address", "map_url",
//       "category", "city", "status", "currency", "max_entries_per_order",
//       "organization": { "name", "slug" }
//     },
//     "ticket_types": [
//       { "id", "name", "description", "price_minor", "quantity", "committed",
//         "sale_starts_at", "sale_ends_at", "min_per_order", "max_per_order", "perk_label" }
//     ]
//   }
// Only PUBLIC columns are in it: no organization id, no bank details, no settings the checkout will
// need (2.1 reads those through the secret key), and no `is_active` or `visibility`, because the
// function already filtered on them. `committed` is `private.ticket_type_committed` (TKT-04: the
// entries sold or reserved). The whole thing is null when the slug is not an event a buyer may see
// (see the next paragraph). The types come in `(sort_order, created_at, id)` order.
//
// WHAT IS VISIBLE (decision (b) of the step):
//   - `draft` is NOT: the function returns null and the page answers 404, so an unpublished event
//     cannot be reached by guessing its address.
//   - `published`, `sales_closed`, `ended` and `cancelled` all open, because a buyer holds a shared
//     link and a ticket. The page decides what to say; this file says how the sale stands.
//   - `listed_publicly` is NOT read here. It is the agenda's flag (step 5.1); a published event
//     opens at its slug whether or not it is listed anywhere.
//
// WHICH TYPES: SQL filters out inactive types. Public types appear in the listing, link-only
// types open by direct ID, and RRPP-only types require an active referral from the event's
// organization in the listing or on a direct link.
//
// THE BUYER-FACING STATE (TKT-05, decision (d)), in this precedence:
//   not_started -> ended -> sold_out -> on_sale
// The sale window is checked BEFORE the stock on purpose: "sales start on Monday" is something a
// buyer can act on, and stock can come back when a hold expires, while "sold out" for a type that
// cannot be bought yet is only noise. `sold_out` is `quantity - committed < min_per_order`, the rule
// of 1.12 (a): remaining stock below the minimum means nothing can be bought. The window is read
// with `saleWindowState`, which counts the start and not the end, so Phase 2 can reuse the same
// reading.
//
// The EVENT has its own state, because the status alone is not enough: nothing sets `ended` yet
// (1.10, decision (b)), so an event from last night is still `published`. `eventSaleState` therefore
// reads `ends_at` against `now` for a published event, and the page never offers tickets for an
// event that is over.
//
// FAILING CLOSED: every reader here returns null for anything it cannot read (an unreadable instant,
// an unknown status, a currency that is not three capitals, a timezone this runtime does not know)
// instead of guessing. A wrong date or a wrong price shown to a buyer is worse than a 404, and a
// timezone is not defaulted the way `eventTimeZone` defaults it for the organizer's own list: on the
// public page a fallback would print the wrong clock time to everybody.
//
// A type that cannot be read is counted, not silently dropped: `publicTicketTypes` answers the rows
// it could read plus how many it could not, so the page can say so instead of hiding a type.

import { DEFAULT_FORMAT_LOCALE } from "./constants";
import { RECIPIENT_NAMES_MODES, type RecipientNamesMode } from "./event-settings";
import { cleanTimezone } from "./events";
import { isEventStatus, type EventStatus } from "./event-list";
import { isValidSlug } from "./slug";
import { formatPriceMinor, isFreePrice } from "./ticket-types";
import { saleWindowState } from "./ticket-type-options";

// ---------------------------------------------------------------------------
// What the database returns
// ---------------------------------------------------------------------------

/** The public columns of one event, as `get_public_event` sends them. Nothing is trusted. */
export type PublicEventRow = {
  id?: unknown;
  slug?: unknown;
  title?: unknown;
  description?: unknown;
  cover_image_path?: unknown;
  starts_at?: unknown;
  ends_at?: unknown;
  timezone?: unknown;
  venue_name?: unknown;
  address?: unknown;
  map_url?: unknown;
  category?: unknown;
  city?: unknown;
  status?: unknown;
  currency?: unknown;
  max_entries_per_order?: unknown;
  allow_separate?: unknown;
  allow_group?: unknown;
  recipient_names?: unknown;
  organization?: unknown;
};

/** One listed ticket type, as `get_public_event` sends it. */
export type PublicTicketTypeRow = {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  price_minor?: unknown;
  quantity?: unknown;
  committed?: unknown;
  sale_starts_at?: unknown;
  sale_ends_at?: unknown;
  min_per_order?: unknown;
  max_per_order?: unknown;
  perk_label?: unknown;
};

/** The whole jsonb of `get_public_event`, before anything is trusted. */
export type PublicEventPayload = {
  event?: unknown;
  ticket_types?: unknown;
};

// ---------------------------------------------------------------------------
// Small readers
// ---------------------------------------------------------------------------

/** An instant as milliseconds, from a Date or the text the database returns; null when unreadable. */
function instantMs(value: unknown): number | null {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  if (date === null) return null;
  const ms = date.getTime();
  return Number.isNaN(ms) ? null : ms;
}

// PostgREST sends a bigint or an integer as a JSON number; a client may hand it over as text.
function readWholeNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === "string" && /^[0-9]{1,15}$/.test(value)) return Number(value);
  return null;
}

/** A nullable instant column: null stays null, text must be a real date, anything else is unreadable. */
function readNullableInstant(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const ms = instantMs(value);
  return ms === null ? undefined : new Date(ms).toISOString();
}

/** One line of text, trimmed; null when it is missing or blank. Inner line breaks are kept. */
function readText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text === "" ? null : text;
}

/** A label the page only prints: missing or blank is null, and a non-text is null too. */
function readLabel(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

const CURRENCY_SHAPE = /^[A-Z]{3}$/;

/** Reads the names rule back from an untrusted row: the three EVT-10 words or nothing. */
function isRecipientNamesMode(value: unknown): value is RecipientNamesMode {
  return typeof value === "string" && (RECIPIENT_NAMES_MODES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// The event
// ---------------------------------------------------------------------------

/** The event as the public page handles it. Instants are ISO strings in UTC. */
export type PublicEventView = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  coverImagePath: string | null;
  startsAt: string;
  endsAt: string;
  /** Cleaned; a name this runtime does not know is unreadable, never defaulted. */
  timezone: string;
  venueName: string | null;
  address: string | null;
  mapUrl: string | null;
  category: string | null;
  city: string | null;
  status: EventStatus;
  currency: string;
  maxEntriesPerOrder: number;
  /**
   * The three structure settings the checkout form renders (2.6 Part 4, EVT-10/ORD-19/20): which
   * delivery modes the picker may offer, and whether holder names are off, optional or required.
   * Public page data by nature — the buyer's own browser draws the picker — read through the same
   * anonymous door as everything else here; how to PAY still never leaves the server.
   */
  allowSeparate: boolean;
  allowGroup: boolean;
  recipientNames: RecipientNamesMode;
  /** The organizer's name and address; null when the payload does not carry them. */
  organization: { name: string; slug: string } | null;
};

/** The organizer's block, or null: it is a label, so a malformed one does not close the page. */
function readOrganization(value: unknown): { name: string; slug: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const { name, slug } = value as { name?: unknown; slug?: unknown };
  if (typeof name !== "string" || name.trim() === "") return null;
  if (typeof slug !== "string" || slug.trim() === "") return null;
  return { name: name.trim(), slug: slug.trim() };
}

/**
 * Reads the event for the public page. null when it cannot be read: no id, no slug, a slug that is
 * not a slug, no title, an unreadable or reversed pair of dates, an unknown timezone, a status this
 * file does not know, a currency that is not three capitals, or a `max_entries_per_order` that is
 * not a whole number above 0. The page then answers 404, which is the same answer it gives for an
 * event that does not exist: a broken row must not tell a stranger that it exists.
 */
export function publicEventFromRow(row: PublicEventRow | null | undefined): PublicEventView | null {
  if (typeof row !== "object" || row === null) return null;

  const id = typeof row.id === "string" && row.id !== "" ? row.id : null;
  const slug = typeof row.slug === "string" && isValidSlug(row.slug) ? row.slug : null;
  const title = typeof row.title === "string" && row.title.trim() !== "" ? row.title.trim() : null;
  const startMs = instantMs(row.starts_at);
  const endMs = instantMs(row.ends_at);
  const timezone = cleanTimezone(row.timezone);
  const status = isEventStatus(row.status) ? row.status : null;
  const currency =
    typeof row.currency === "string" && CURRENCY_SHAPE.test(row.currency) ? row.currency : null;
  const maxEntriesPerOrder = readWholeNumber(row.max_entries_per_order);
  // The structure settings (2.6 Part 4): three whole answers or the row is unreadable — a form
  // that cannot know which picker to draw must not guess one.
  const allowSeparate = row.allow_separate === true;
  const allowGroup = row.allow_group === true;
  const recipientNames = isRecipientNamesMode(row.recipient_names) ? row.recipient_names : null;

  if (
    id === null ||
    slug === null ||
    title === null ||
    startMs === null ||
    endMs === null ||
    endMs <= startMs ||
    timezone === null ||
    status === null ||
    currency === null ||
    maxEntriesPerOrder === null ||
    maxEntriesPerOrder < 1 ||
    recipientNames === null ||
    (!allowSeparate && !allowGroup)
  ) {
    return null;
  }

  return {
    id,
    slug,
    title,
    description: readText(row.description),
    coverImagePath: readLabel(row.cover_image_path),
    startsAt: new Date(startMs).toISOString(),
    endsAt: new Date(endMs).toISOString(),
    timezone,
    venueName: readText(row.venue_name),
    address: readText(row.address),
    mapUrl: readText(row.map_url),
    category: readText(row.category),
    city: readText(row.city),
    status,
    currency,
    maxEntriesPerOrder,
    allowSeparate,
    allowGroup,
    recipientNames,
    organization: readOrganization(row.organization),
  };
}

// ---------------------------------------------------------------------------
// How the sale stands
// ---------------------------------------------------------------------------

/** What a buyer may do with this event as a whole. */
export type EventSaleState = "on_sale" | "sales_closed" | "ended" | "cancelled" | "not_published";

/**
 * The event's own sale state. A `published` event whose `ends_at` has passed reads as `ended`, even
 * though nothing sets that status yet (1.10, decision (b)): the page must not offer tickets for an
 * event that is over. `now` is passed in (no hidden clock). null when the status or `now` cannot be
 * read, or when a published event has no readable end: "cannot tell", never a guess.
 */
export function eventSaleState(status: unknown, endsAt: unknown, now: unknown): EventSaleState | null {
  const nowMs = instantMs(now);
  if (nowMs === null || !isEventStatus(status)) return null;
  switch (status) {
    case "draft":
      return "not_published";
    case "cancelled":
      return "cancelled";
    case "ended":
      return "ended";
    case "sales_closed":
      return "sales_closed";
    case "published": {
      const endMs = instantMs(endsAt);
      if (endMs === null) return null;
      return endMs <= nowMs ? "ended" : "on_sale";
    }
  }
}

/** What a buyer may do with one ticket type. */
export type TicketTypeSaleState = "not_started" | "ended" | "sold_out" | "on_sale";

/**
 * The state of one type, in the precedence of the header: `not_started`, `ended`, `sold_out`,
 * `on_sale`. `remaining` is `quantity - committed` (never below 0) and `minPerOrder` the type's own
 * minimum, because stock below the minimum is sold out. null when anything is unreadable.
 */
export function ticketTypeSaleState(
  type: { saleStartsAt: unknown; saleEndsAt: unknown; remaining: unknown; minPerOrder: unknown },
  now: unknown,
): TicketTypeSaleState | null {
  const window = saleWindowState(type.saleStartsAt, type.saleEndsAt, now);
  if (window === null) return null;
  if (window === "not_started") return "not_started";
  if (window === "ended") return "ended";

  const remaining = readWholeNumber(type.remaining);
  const minPerOrder = readWholeNumber(type.minPerOrder);
  if (remaining === null || minPerOrder === null || minPerOrder < 1) return null;
  return remaining < minPerOrder ? "sold_out" : "on_sale";
}

// ---------------------------------------------------------------------------
// The listed ticket types
// ---------------------------------------------------------------------------

/** One listed type as the page handles it. */
export type PublicTicketTypeView = {
  id: string;
  name: string;
  description: string | null;
  priceMinor: number;
  quantity: number;
  /** The entries sold or reserved (TKT-04), as `private.ticket_type_committed` counts them. */
  committed: number;
  /** `quantity - committed`, never below 0. */
  remaining: number;
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  minPerOrder: number;
  maxPerOrder: number | null;
  perkLabel: string | null;
  /**
   * The most entries one order may take: the least of `max_per_order` (when set), the remaining
   * stock and the event's `max_entries_per_order` (EVT-05), and never below `minPerOrder`, so a
   * picker never gets an impossible range. A sold-out type shows no picker at all (decision (e)).
   */
  maxSelectable: number;
  state: TicketTypeSaleState;
  /** `remaining < minPerOrder`, whatever the window says. What `sold_out` is made of. */
  soldOut: boolean;
};

/** The types the page may show, and how many rows it could not read. */
export type PublicTicketTypeList = {
  types: PublicTicketTypeView[];
  /** Rows that could not be read. The page shows its "cannot load" notice when this is above 0. */
  unreadable: number;
};

/** One row, or null when it cannot be read (an id, a name, a price, a quantity, a minimum...). */
function publicTicketTypeFromRow(
  row: PublicTicketTypeRow,
  options: { now: unknown; maxEntriesPerOrder: number },
): PublicTicketTypeView | null {
  const id = typeof row.id === "string" && row.id !== "" ? row.id : null;
  const name = typeof row.name === "string" && row.name.trim() !== "" ? row.name.trim() : null;
  const priceMinor = readWholeNumber(row.price_minor);
  const quantity = readWholeNumber(row.quantity);
  const committed = row.committed === null || row.committed === undefined ? 0 : readWholeNumber(row.committed);
  const minPerOrder = readWholeNumber(row.min_per_order);
  const saleStartsAt = readNullableInstant(row.sale_starts_at);
  const saleEndsAt = readNullableInstant(row.sale_ends_at);

  if (
    id === null ||
    name === null ||
    priceMinor === null ||
    quantity === null ||
    committed === null ||
    minPerOrder === null ||
    minPerOrder < 1 ||
    saleStartsAt === undefined ||
    saleEndsAt === undefined
  ) {
    return null;
  }
  if (saleStartsAt !== null && saleEndsAt !== null && Date.parse(saleEndsAt) <= Date.parse(saleStartsAt)) {
    return null;
  }

  let maxPerOrder: number | null = null;
  if (row.max_per_order !== null && row.max_per_order !== undefined) {
    maxPerOrder = readWholeNumber(row.max_per_order);
    if (maxPerOrder === null || maxPerOrder < minPerOrder) return null;
  }

  const remaining = Math.max(quantity - committed, 0);
  const state = ticketTypeSaleState({ saleStartsAt, saleEndsAt, remaining, minPerOrder }, options.now);
  if (state === null) return null;

  const maxSelectable = Math.max(
    minPerOrder,
    Math.min(maxPerOrder ?? Number.POSITIVE_INFINITY, remaining, options.maxEntriesPerOrder),
  );

  return {
    id,
    name,
    description: readText(row.description),
    priceMinor,
    quantity,
    committed,
    remaining,
    saleStartsAt,
    saleEndsAt,
    minPerOrder,
    maxPerOrder,
    perkLabel: readLabel(row.perk_label),
    maxSelectable,
    state,
    soldOut: remaining < minPerOrder,
  };
}

/**
 * Reads the listed types, in the order they were given (Part 2 orders them in SQL). A row that
 * cannot be read is counted in `unreadable` and left out, so the page can say that something is
 * missing instead of dropping a type without a word.
 */
export function publicTicketTypes(
  rows: unknown,
  options: { now: unknown; maxEntriesPerOrder: unknown },
): PublicTicketTypeList {
  const maxEntriesPerOrder = readWholeNumber(options.maxEntriesPerOrder) ?? 0;
  if (!Array.isArray(rows)) return { types: [], unreadable: 0 };

  const types: PublicTicketTypeView[] = [];
  let unreadable = 0;
  for (const row of rows) {
    if (typeof row !== "object" || row === null) {
      unreadable += 1;
      continue;
    }
    const type = publicTicketTypeFromRow(row as PublicTicketTypeRow, {
      now: options.now,
      maxEntriesPerOrder,
    });
    if (type === null) unreadable += 1;
    else types.push(type);
  }
  return { types, unreadable };
}

/** The cheapest listed price, or null when nothing is listed. A free type makes it 0. */
export function lowestPriceMinor(types: readonly PublicTicketTypeView[]): number | null {
  if (types.length === 0) return null;
  let lowest = types[0]?.priceMinor;
  if (lowest === undefined) return null;
  for (const type of types) if (type.priceMinor < lowest) lowest = type.priceMinor;
  return lowest;
}

/** A price for the page: the formatted amount, or the free word the page passes in. */
export function publicPriceText(
  priceMinor: unknown,
  currency: unknown,
  freeLabel: string,
  locale: string = DEFAULT_FORMAT_LOCALE,
): string | null {
  if (isFreePrice(priceMinor)) return freeLabel;
  return formatPriceMinor(priceMinor, currency, locale);
}

/**
 * The cheapest price as a page words it: "From PYG 80,000", or just the free word. "Desde
 * Gratis" is not Spanish and "From Free" is not English, so a free cheapest type says only
 * "Gratis" / "Free", and only a real amount goes through `withFrom` (the page's "from {price}"
 * message). null when there is no price to show, or one that cannot be formatted.
 */
export function publicPriceFromText(
  priceMinor: number | null,
  currency: unknown,
  freeLabel: string,
  locale: string,
  withFrom: (price: string) => string,
): string | null {
  if (priceMinor === null) return null;
  const price = publicPriceText(priceMinor, currency, freeLabel, locale);
  if (price === null) return null;
  return isFreePrice(priceMinor) ? price : withFrom(price);
}

// ---------------------------------------------------------------------------
// The whole payload
// ---------------------------------------------------------------------------

/** What the page reads once: the event and its listed types. */
export type PublicEventPage = {
  event: PublicEventView;
  ticketTypes: PublicTicketTypeList;
};

/**
 * Reads the whole jsonb of `get_public_event`. null when there is no event to show: a wrong slug, a
 * payload that is not the expected shape, or a DRAFT. The draft check is a second lock, not the
 * real one (Part 2 already returns nothing for an unpublished event): if the function is ever
 * bypassed, an unpublished event still cannot reach a browser. The page answers 404 either way.
 */
export function publicEventPage(payload: unknown, now: unknown): PublicEventPage | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { event, ticket_types } = payload as PublicEventPayload;
  const view = publicEventFromRow(event as PublicEventRow | null | undefined);
  if (view === null) return null;
  if (eventSaleState(view.status, view.endsAt, now) === "not_published") return null;
  return {
    event: view,
    ticketTypes: publicTicketTypes(ticket_types, {
      now,
      maxEntriesPerOrder: view.maxEntriesPerOrder,
    }),
  };
}

// ---------------------------------------------------------------------------
// Dates, in the event's own timezone
// ---------------------------------------------------------------------------

/** The parts of "when", so the ES/EN template joins them instead of this file writing words. */
export type EventWhenText = {
  startDay: string; // "jue, 15 jul 2027" / "Thu, Jul 15, 2027"
  startTime: string; // "20:00" / "8:00 PM"
  endDay: string;
  endTime: string;
  /** Both instants fall on the same calendar day in the event's timezone. */
  sameDay: boolean;
};

type WhenFormatters = {
  day: Intl.DateTimeFormat;
  time: Intl.DateTimeFormat;
  dateKey: Intl.DateTimeFormat;
};

// Building a formatter is slow, using one is cheap: one set per language and timezone.
const whenFormatters = new Map<string, WhenFormatters>();

function whenFormattersFor(locale: string, zone: string): WhenFormatters | null {
  const key = `${locale}|${zone}`;
  const cached = whenFormatters.get(key);
  if (cached !== undefined) return cached;
  try {
    const made: WhenFormatters = {
      day: new Intl.DateTimeFormat(locale, {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: zone,
      }),
      time: new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: zone }),
      // Only compared with itself, so its format does not matter as long as it names the day.
      dateKey: new Intl.DateTimeFormat("en-US", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        timeZone: zone,
      }),
    };
    whenFormatters.set(key, made);
    return made;
  } catch {
    return null; // RangeError: an unknown timezone or a bad language tag
  }
}

/**
 * The start and end as the clocks of `timeZone` (the EVENT'S) read then, in the page's language, as
 * parts. null when an instant is unreadable, the zone is not one this runtime knows, or the locale
 * is not a valid language tag.
 */
export function formatEventWhen(
  startsAt: unknown,
  endsAt: unknown,
  timeZone: unknown,
  locale: string = DEFAULT_FORMAT_LOCALE,
): EventWhenText | null {
  const startMs = instantMs(startsAt);
  const endMs = instantMs(endsAt);
  const zone = cleanTimezone(timeZone);
  if (startMs === null || endMs === null || zone === null) return null;
  const formatters = whenFormattersFor(locale, zone);
  if (formatters === null) return null;
  return {
    startDay: formatters.day.format(startMs),
    startTime: formatters.time.format(startMs),
    endDay: formatters.day.format(endMs),
    endTime: formatters.time.format(endMs),
    sameDay: formatters.dateKey.format(startMs) === formatters.dateKey.format(endMs),
  };
}

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------

// `publicEventUrl` and `publicTicketTypeUrl` were written here in 1.14, for 1.15 to use, and Part 5
// did not: the address an organizer hands out has to follow the dashboard's language (an English
// message must open an English page, the rule Part 4 set), and those two always built the unprefixed
// address. Building it with `pageUrl` instead — the one helper the whole product uses for absolute
// page addresses — left them with no caller, so they are gone rather than kept as a second way to
// say the same thing. `isValidSlug` still guards the slug where the public view is read.
