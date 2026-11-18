import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { groupEventsByTime } from "@/lib/event-list";

export type OrgEvent = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  /** The event's own IANA timezone: its start is shown in this one, not the viewer's. */
  timezone: string;
  /** events.status as stored. Check it with isEventStatus before looking up a label. */
  status: string;
};

type EventRow = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  status: string;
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
    .select("id, title, starts_at, ends_at, timezone, status")
    .eq("org_id", orgId);
  if (error || !Array.isArray(data)) return null;

  const events = (data as EventRow[]).map((row) => ({
    id: row.id,
    title: row.title,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timezone: row.timezone,
    status: row.status,
  }));
  // The clock is read here, not in the page component, the same way pending.ts does it.
  return groupEventsByTime(events, Date.now());
}
