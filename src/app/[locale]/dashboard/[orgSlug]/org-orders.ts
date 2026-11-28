import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/encoding";
import { isOrderStatus, type OrderStatus } from "@/lib/order-status";
import { parseQueueStatus, type QueueStatusFilter } from "@/lib/review-queue";

// The orders of a whole organization (UI redesign, organization-wide pages): the list behind
// the cross-event Orders page and the Overview's "payments to review".
//
// No new database function. The orders are read with the signed-in person's client, so
// row-level security applies (owner, manager and payment reviewer read orders; nobody else gets
// a row), and they are filtered by the organization's own event ids, so another organization's
// orders cannot arrive. This is what lets a payment reviewer use the page without being given
// the analytics function.
//
// Paging is by a (created_at, id) cursor: the next page starts after the last row shown, so an
// order placed while someone reads the list never makes a row repeat or go missing.
//
// All or nothing, like the review queue: null when the read failed or any row could not be
// read. A list of money that quietly lost a row is worse than a page that says "try again".

export const ORG_ORDERS_PAGE_SIZE = 50;

export type OrgOrdersCursor = { before: string; beforeId: string };

export type OrgOrdersFilters = {
  /** "awaiting" (the default: proof_submitted), one status, or "all". */
  status: QueueStatusFilter;
  /** One event of this organization, or null for all of them. */
  eventId: string | null;
  cursor: OrgOrdersCursor | null;
};

export type OrgOrderLine = { ticketTypeId: string; quantity: number };

export type OrgOrder = {
  id: string;
  eventId: string;
  reference: string;
  status: OrderStatus;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  placedAt: string;
  /** ISO text or null; the deadline only matters while the hold runs. */
  expiresAt: string | null;
  totalMinor: number;
  currency: string;
  lines: OrgOrderLine[];
};

// A timestamp exactly as PostgREST writes one. The cursor goes back into a filter, so nothing
// looser than this is let through: no quote, comma or parenthesis can ride along.
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

function one(raw: Record<string, string | string[] | undefined>, key: string): string | null {
  const value = raw[key];
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * The filters the address carries. Anything the page does not know is the default: the status
 * falls back to "awaiting", an event that is not one of this organization's to "all", and a
 * cursor that is not a whole (timestamp, id) pair to the first page.
 */
export function readOrgOrdersFilters(
  raw: Record<string, string | string[] | undefined>,
  eventIds: ReadonlySet<string>,
): OrgOrdersFilters {
  const event = one(raw, "event");
  const before = one(raw, "before");
  const beforeId = one(raw, "beforeId");
  const cursorValid =
    before !== null && beforeId !== null && INSTANT.test(before) &&
    Number.isFinite(Date.parse(before)) && isUuid(beforeId);
  return {
    status: parseQueueStatus(one(raw, "status") ?? undefined),
    eventId: event !== null && eventIds.has(event) ? event : null,
    cursor: cursorValid ? { before, beforeId } : null,
  };
}

/** The query string of a page of the list ("" or "?..."): the filters, and a cursor if given. */
export function orgOrdersSearch(
  filters: Pick<OrgOrdersFilters, "status" | "eventId">,
  cursor: OrgOrdersCursor | null = null,
): string {
  const query = new URLSearchParams();
  if (filters.status !== "awaiting") query.set("status", filters.status);
  if (filters.eventId !== null) query.set("event", filters.eventId);
  if (cursor !== null) {
    query.set("before", cursor.before);
    query.set("beforeId", cursor.beforeId);
  }
  const text = query.toString();
  return text === "" ? "" : `?${text}`;
}

function readLine(raw: unknown): OrgOrderLine | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { ticket_type_id, quantity } = raw as Record<string, unknown>;
  if (typeof ticket_type_id !== "string" || !isUuid(ticket_type_id)) return null;
  if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) return null;
  return { ticketTypeId: ticket_type_id, quantity };
}

function readOrder(raw: unknown): OrgOrder | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const { id, event_id, reference, status, buyer_name, buyer_email, buyer_phone } = row;
  const { created_at, expires_at, total_minor, currency, order_items } = row;
  if (typeof id !== "string" || !isUuid(id)) return null;
  if (typeof event_id !== "string" || !isUuid(event_id)) return null;
  if (typeof reference !== "string" || reference === "") return null;
  if (!isOrderStatus(status)) return null;
  if (typeof buyer_name !== "string" || buyer_name === "") return null;
  if (typeof buyer_email !== "string" || buyer_email === "") return null;
  if (typeof buyer_phone !== "string") return null;
  if (typeof created_at !== "string" || !INSTANT.test(created_at)) return null;
  if (expires_at !== null && typeof expires_at !== "string") return null;
  if (typeof total_minor !== "number" || !Number.isSafeInteger(total_minor) || total_minor < 0) return null;
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  if (!Array.isArray(order_items) || order_items.length === 0) return null;
  const lines: OrgOrderLine[] = [];
  for (const item of order_items) {
    const line = readLine(item);
    if (line === null) return null;
    lines.push(line);
  }
  return {
    id,
    eventId: event_id,
    reference,
    status,
    buyerName: buyer_name,
    buyerEmail: buyer_email,
    buyerPhone: buyer_phone,
    placedAt: created_at,
    expiresAt: expires_at,
    totalMinor: total_minor,
    currency,
    lines,
  };
}

export function readOrgOrders(data: unknown): OrgOrder[] | null {
  if (!Array.isArray(data)) return null;
  const orders: OrgOrder[] = [];
  for (const raw of data) {
    const order = readOrder(raw);
    if (order === null) return null;
    orders.push(order);
  }
  return orders;
}

/**
 * One page of the organization's orders, newest first, and the cursor of the next page (null
 * at the end of the list). `eventIds` are the organization's events; with none there is
 * nothing to ask for.
 */
export async function loadOrgOrders(
  supabase: SupabaseClient,
  eventIds: readonly string[],
  filters: OrgOrdersFilters,
  pageSize: number = ORG_ORDERS_PAGE_SIZE,
): Promise<{ orders: OrgOrder[]; next: OrgOrdersCursor | null } | null> {
  if (eventIds.length === 0) return { orders: [], next: null };

  let query = supabase
    .from("orders")
    .select(
      `id, event_id, reference, status, buyer_name, buyer_email, buyer_phone, created_at,
       expires_at, total_minor, currency, order_items ( ticket_type_id, quantity )`,
    )
    .in("event_id", filters.eventId !== null ? [filters.eventId] : eventIds);
  if (filters.status === "awaiting") query = query.eq("status", "proof_submitted");
  else if (filters.status !== "all") query = query.eq("status", filters.status);
  if (filters.cursor !== null) {
    // "Older than the last row shown": an earlier moment, or the same moment and a smaller id.
    // The values were checked by readOrgOrdersFilters; the quotes are PostgREST's own, for a
    // value that holds dots and colons.
    const { before, beforeId } = filters.cursor;
    query = query.or(`created_at.lt."${before}",and(created_at.eq."${before}",id.lt.${beforeId})`);
  }
  // One row more than a page: its presence is how the page knows there is a next one.
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(pageSize + 1);
  if (error) return null;

  const rows = readOrgOrders(data);
  if (rows === null) return null;
  const orders = rows.slice(0, pageSize);
  const last = orders[orders.length - 1];
  const next = rows.length > pageSize && last !== undefined ? { before: last.placedAt, beforeId: last.id } : null;
  return { orders, next };
}

/**
 * The ticket types of the organization's events as id → name, for the lines of each order.
 * Null when the read failed or a row could not be read. A type that is simply gone (deleted
 * after orders were placed on it) is not a failure: it is absent from the map, and the page
 * names the line as a removed type.
 */
export async function loadOrgTicketTypeNames(
  supabase: SupabaseClient,
  eventIds: readonly string[],
): Promise<Map<string, string> | null> {
  if (eventIds.length === 0) return new Map();
  const { data, error } = await supabase.from("ticket_types").select("id, name").in("event_id", eventIds);
  if (error || !Array.isArray(data)) return null;

  const names = new Map<string, string>();
  for (const row of data) {
    if (typeof row !== "object" || row === null) return null;
    const { id, name } = row as Record<string, unknown>;
    if (typeof id !== "string" || !isUuid(id)) return null;
    if (typeof name !== "string" || name === "") return null;
    names.set(id, name);
  }
  return names;
}
