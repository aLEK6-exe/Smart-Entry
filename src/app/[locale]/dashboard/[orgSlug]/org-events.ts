import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { groupEventsByTime } from "@/lib/event-list";

export type OrgEvent = {
  id: string;
  title: string;
  slug: string;
  startsAt: string;
  endsAt: string;
  /** The event's own IANA timezone: its start is shown in this one, not the viewer's. */
  timezone: string;
  /** events.status as stored. Check it with isEventStatus before looking up a label. */
  status: string;
  /** events.cover_image_path as stored, or null. The page turns it into a public address. */
  coverPath: string | null;
};

type EventRow = {
  id: string;
  title: string;
  slug: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  status: string;
  cover_image_path: string | null;
};

// The events of ONE organization, exactly as row-level security returns them: owners, managers
// and payment reviewers see all of them, door staff only the events they are assigned to, RRPP
// only the ones that are not drafts. The org_id filter is not decoration: a person who belongs
// to two organizations (or a platform admin) can read events of both, and this page is about one.
//
// Returns null when the list could not be loaded, so the page can say so. An empty list would
// look like "there are no events" and could be mistaken for the truth.
export async function loadOrgEvents(
  supabase: SupabaseClient,
  orgId: string,
): Promise<{ upcoming: OrgEvent[]; past: OrgEvent[] } | null> {
  const { data, error } = await supabase
    .from("events")
    .select("id, title, slug, starts_at, ends_at, timezone, status, cover_image_path")
    .eq("org_id", orgId);
  if (error || !Array.isArray(data)) return null;

  const events = (data as EventRow[]).map((row) => ({
    id: row.id,
    title: row.title,
    slug: row.slug,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timezone: row.timezone,
    status: row.status,
    coverPath: typeof row.cover_image_path === "string" ? row.cover_image_path : null,
  }));
  // The clock is read here, not in the page component, the same way pending.ts does it.
  return groupEventsByTime(events, Date.now());
}

// ORD-14's count for the events list (2.5, Part 3): how many orders of each event are waiting on
// the organizer, in ONE query for the whole list (the per-event reader the edit page uses is
// countAwaitingReview in the orders page folder; both count exactly status = 'proof_submitted').
// Read through the signed-in client, so row-level security applies: a payment reviewer reads their
// own org's orders, and the query is filtered by these event ids, so another org's rows cannot
// even arrive. A count is a number on a link, never a gate: null (the read failed) means the page
// shows the links without numbers, not that it hides the queue.
export async function loadAwaitingCounts(
  supabase: SupabaseClient,
  eventIds: readonly string[],
): Promise<Map<string, number> | null> {
  if (eventIds.length === 0) return new Map();
  const { data, error } = await supabase
    .from("orders")
    .select("event_id")
    .eq("status", "proof_submitted")
    .in("event_id", eventIds);
  if (error || !Array.isArray(data)) return null;

  const counts = new Map<string, number>();
  for (const row of data) {
    const eventId = row.event_id;
    if (typeof eventId !== "string") return null;
    counts.set(eventId, (counts.get(eventId) ?? 0) + 1);
  }
  return counts;
}
