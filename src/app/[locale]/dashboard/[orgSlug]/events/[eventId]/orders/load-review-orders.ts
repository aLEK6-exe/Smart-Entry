import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { readQueueOrders, type QueueOrder } from "@/lib/review-queue";

// The review queue's one read (step 2.5, Part 3): every order of the event with its lines and its
// proofs, read with the signed-in organizer's client so row-level security applies (owner, manager
// and payment_reviewer read all three tables — schema v0's review-role policies; the storage objects
// carry their own read policy). The filters run in memory on the page (review-queue.ts), because the
// awaiting count needs the whole set anyway; one query, one truth.
//
// Returns null when the query failed or ANY row could not be read (the all-or-nothing rule of
// readQueueOrders): the page then says it could not load the orders — a queue an organizer may
// approve half of must never be a queue that quietly dropped a row.

export async function loadReviewOrders(
  supabase: SupabaseClient,
  eventId: string,
): Promise<QueueOrder[] | null> {
  const { data, error } = await supabase
    .from("orders")
    .select(
      `id, reference, status, buyer_name, buyer_email, buyer_phone, created_at, expires_at,
       reject_reason, total_minor, currency, rrpp_membership_id,
       order_items ( ticket_type_id, quantity, unit_price_minor ),
       payment_proofs ( storage_path, file_hash, mime_type, size_bytes, uploaded_at )`,
    )
    .eq("event_id", eventId)
    .order("created_at", { ascending: false });
  if (error || !Array.isArray(data)) return null;
  return readQueueOrders(data);
}

/** ORD-14's count, for the pages that link to the queue: null when the count could not be read. */
export async function countAwaitingReview(
  supabase: SupabaseClient,
  eventId: string,
): Promise<number | null> {
  const { count, error } = await supabase
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("event_id", eventId)
    .eq("status", "proof_submitted");
  if (error || count === null) return null;
  return count;
}

// The ticket types of the event as an id → name map, for the rows' lines and the type filter.
// The queue is all-or-nothing about its own rows; it is all-or-nothing about their names too: a
// list that cannot be read (or a row of it) is null, and the page says it could not load — a line
// the queue cannot NAME is a line the organizer cannot judge. A type that is simply GONE (deleted
// after orders were placed on it, so absent from this map) is not a failure: the order's history
// is real, and the row names the line as a removed type instead.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The event's ticket types as id → name, ordered by sort_order then created_at (the tickets
 *  page's order, so the filter reads the same list). Null when the read failed. */
export async function loadTicketTypeNames(
  supabase: SupabaseClient,
  eventId: string,
): Promise<Map<string, string> | null> {
  const { data, error } = await supabase
    .from("ticket_types")
    .select("id, name")
    .eq("event_id", eventId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error || !Array.isArray(data)) return null;

  const names = new Map<string, string>();
  for (const row of data) {
    if (typeof row !== "object" || row === null) return null;
    const { id, name } = row as Record<string, unknown>;
    if (typeof id !== "string" || !UUID.test(id)) return null;
    if (typeof name !== "string" || name === "") return null;
    names.set(id, name);
  }
  return names;
}
