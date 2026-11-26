import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

// The event overview's "next payments to review" (UI redesign): the few orders that have waited
// longest for a decision. A small read of its own, not the review queue's loader: that one
// loads every order of the event with its lines and proofs, and the overview refreshes every
// 20 seconds.
//
// Read with the signed-in organizer's client, so row-level security applies (owner, manager and
// payment reviewer read orders; nobody else gets a row), and filtered by the event, so another
// event's orders cannot arrive.
//
// All or nothing, like the queue: null when the read failed OR any row could not be read. The
// page then says it could not load them; it never shows a list that quietly lost an order.

export type AwaitingPreviewOrder = {
  id: string;
  reference: string;
  buyerName: string;
  totalMinor: number;
  currency: string;
  placedAt: string;
};

const PREVIEW_LIMIT = 5;

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

export function readAwaitingPreview(data: unknown): AwaitingPreviewOrder[] | null {
  if (!Array.isArray(data)) return null;
  const orders: AwaitingPreviewOrder[] = [];
  for (const raw of data) {
    if (typeof raw !== "object" || raw === null) return null;
    const { id, reference, buyer_name, total_minor, currency, created_at } = raw as Record<string, unknown>;
    if (
      !isText(id) ||
      !isText(reference) ||
      typeof buyer_name !== "string" ||
      typeof total_minor !== "number" ||
      !Number.isSafeInteger(total_minor) ||
      total_minor < 0 ||
      !isText(currency) ||
      !isText(created_at)
    ) {
      return null;
    }
    orders.push({
      id,
      reference,
      buyerName: buyer_name,
      totalMinor: total_minor,
      currency,
      placedAt: created_at,
    });
  }
  return orders;
}

/** Up to five orders with a proof awaiting review, the longest-waiting first. */
export async function loadAwaitingPreview(
  supabase: SupabaseClient,
  eventId: string,
): Promise<AwaitingPreviewOrder[] | null> {
  const { data, error } = await supabase
    .from("orders")
    .select("id, reference, buyer_name, total_minor, currency, created_at")
    .eq("event_id", eventId)
    .eq("status", "proof_submitted")
    .order("created_at", { ascending: true })
    .limit(PREVIEW_LIMIT);
  if (error) return null;
  return readAwaitingPreview(data);
}
