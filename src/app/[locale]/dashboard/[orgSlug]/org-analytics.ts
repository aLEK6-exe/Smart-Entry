import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/encoding";
import { currencyExponent } from "@/lib/ticket-types";

// The organization-wide figures (UI redesign, organization-wide pages): the one read behind the
// Overview, Tickets and Analytics pages, so their numbers cannot disagree. It calls
// public.get_org_analytics, which answers only an active owner or manager of the organization.
//
// The reader is all-or-nothing: a result it cannot vouch for whole is null, and the page says it
// could not load the data. It never shows zeros in place of numbers it could not read.
//
// Revenue stays a decimal string in minor units, as the database returns it, so a large total
// never passes through a JavaScript number. Currencies are never added together: totals come
// one per currency.

export type OrgTicketTypeFigures = {
  id: string;
  name: string;
  priceMinor: number;
  entriesSold: number;
  capacity: number;
  stockLeft: number;
};

export type OrgEventFigures = {
  id: string;
  title: string;
  /** events.status as stored. Check it with isEventStatus before looking up a label. */
  status: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  currency: string;
  capacity: number;
  entriesSold: number;
  revenueMinor: string;
  awaitingReview: number;
  entriesAdmitted: number;
  ticketTypes: OrgTicketTypeFigures[];
};

export type OrgCurrencyTotal = {
  currency: string;
  events: number;
  entriesSold: number;
  revenueMinor: string;
};

export type OrgAnalytics = {
  /** Latest start first, as the database orders them. */
  events: OrgEventFigures[];
  totalsByCurrency: OrgCurrencyTotal[];
  awaitingReview: number;
  entriesAdmitted: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isMinorAmount(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/.test(value);
}

function isInstant(value: unknown): value is string {
  return isText(value) && Number.isFinite(Date.parse(value));
}

function isCurrency(value: unknown): value is string {
  return typeof value === "string" && currencyExponent(value) !== null;
}

function readTicketType(value: unknown): OrgTicketTypeFigures | null {
  if (!isRecord(value)) return null;
  const { id, name, price_minor, entries_sold, capacity, stock_left } = value;
  if (
    !isText(id) || !isUuid(id) || !isText(name) || !isCount(price_minor) ||
    !isCount(entries_sold) || !isCount(capacity) || !isCount(stock_left)
  ) {
    return null;
  }
  return { id, name, priceMinor: price_minor, entriesSold: entries_sold, capacity, stockLeft: stock_left };
}

function readEvent(value: unknown): OrgEventFigures | null {
  if (!isRecord(value)) return null;
  const { id, title, status, starts_at, ends_at, timezone, currency, capacity, entries_sold } = value;
  const { revenue_minor, awaiting_review, entries_admitted, ticket_types } = value;
  if (
    !isText(id) || !isUuid(id) || !isText(title) || !isText(status) ||
    !isInstant(starts_at) || !isInstant(ends_at) || !isText(timezone) || !isCurrency(currency) ||
    !isCount(capacity) || !isCount(entries_sold) || !isMinorAmount(revenue_minor) ||
    !isCount(awaiting_review) || !isCount(entries_admitted) || !Array.isArray(ticket_types)
  ) {
    return null;
  }
  const ticketTypes: OrgTicketTypeFigures[] = [];
  for (const raw of ticket_types) {
    const type = readTicketType(raw);
    if (type === null) return null;
    ticketTypes.push(type);
  }
  return {
    id,
    title,
    status,
    startsAt: starts_at,
    endsAt: ends_at,
    timezone,
    currency,
    capacity,
    entriesSold: entries_sold,
    revenueMinor: revenue_minor,
    awaitingReview: awaiting_review,
    entriesAdmitted: entries_admitted,
    ticketTypes,
  };
}

function readTotal(value: unknown): OrgCurrencyTotal | null {
  if (!isRecord(value)) return null;
  const { currency, events, entries_sold, revenue_minor } = value;
  if (!isCurrency(currency) || !isCount(events) || !isCount(entries_sold) || !isMinorAmount(revenue_minor)) {
    return null;
  }
  return { currency, events, entriesSold: entries_sold, revenueMinor: revenue_minor };
}

export function readOrgAnalytics(value: unknown): OrgAnalytics | null {
  if (!isRecord(value)) return null;
  const { events, totals_by_currency, awaiting_review, entries_admitted } = value;
  if (
    !Array.isArray(events) || !Array.isArray(totals_by_currency) ||
    !isCount(awaiting_review) || !isCount(entries_admitted)
  ) {
    return null;
  }
  const readEvents: OrgEventFigures[] = [];
  for (const raw of events) {
    const event = readEvent(raw);
    if (event === null) return null;
    readEvents.push(event);
  }
  const totals: OrgCurrencyTotal[] = [];
  for (const raw of totals_by_currency) {
    const total = readTotal(raw);
    if (total === null) return null;
    totals.push(total);
  }
  return {
    events: readEvents,
    totalsByCurrency: totals,
    awaitingReview: awaiting_review,
    entriesAdmitted: entries_admitted,
  };
}

/**
 * The organization's figures and the moment they were read, or null when the read failed or
 * could not be vouched for. The clock is read here, not in the page component, the same way
 * org-events.ts does it.
 */
export async function loadOrgAnalytics(
  supabase: SupabaseClient,
  orgId: string,
): Promise<{ analytics: OrgAnalytics; nowMs: number } | null> {
  const { data, error } = await supabase.rpc("get_org_analytics", { p_org: orgId });
  if (error) return null;
  const analytics = readOrgAnalytics(data);
  return analytics === null ? null : { analytics, nowMs: Date.now() };
}

function startMs(event: { startsAt: string }): number {
  const ms = Date.parse(event.startsAt);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Splits the events into the ones still ahead (not cancelled, and not over yet), soonest start
 * first, and the rest (over, or cancelled), most recent start first. An event that has started
 * but not ended is still ahead, as in the events list.
 */
export function splitOrgEvents<T extends { id: string; status: string; startsAt: string; endsAt: string }>(
  events: readonly T[],
  nowMs: number,
): { current: T[]; past: T[] } {
  const current: T[] = [];
  const past: T[] = [];
  for (const event of events) {
    const endsMs = Date.parse(event.endsAt);
    if (event.status !== "cancelled" && !Number.isNaN(endsMs) && endsMs >= nowMs) current.push(event);
    else past.push(event);
  }
  current.sort((a, b) => startMs(a) - startMs(b) || compareIds(a.id, b.id));
  past.sort((a, b) => {
    const byStart = startMs(b) - startMs(a);
    return byStart !== 0 && !Number.isNaN(byStart) ? byStart : compareIds(a.id, b.id);
  });
  return { current, past };
}
