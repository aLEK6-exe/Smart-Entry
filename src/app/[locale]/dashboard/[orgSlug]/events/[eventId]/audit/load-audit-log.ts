import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { readAuditLogRows, type AuditLogEntry } from "@/lib/audit-log";

// The audit page's one read (2.9 Part 6): one event's trail, one page at a time, through the
// signed-in organizer's client so the door's own checks apply (the browser cannot read
// auth.users, so the actor's e-mail is joined inside list_audit_log — the list_team_members
// precedent). `before` is the cursor: the id of the last row already shown, null for the first
// page.
//
// Returns null when the query failed or ANY row could not be read (the all-or-nothing rule of
// readAuditLogRows): the page then says it could not load — a trail an organizer may act on
// must never be a trail that quietly dropped a row.
export async function loadAuditLogPage(
  supabase: SupabaseClient,
  eventId: string,
  before: number | null,
): Promise<AuditLogEntry[] | null> {
  const { data, error } = await supabase.rpc("list_audit_log", {
    p_event: eventId,
    p_before: before,
  });
  if (error || !Array.isArray(data)) return null;
  return readAuditLogRows(data);
}
