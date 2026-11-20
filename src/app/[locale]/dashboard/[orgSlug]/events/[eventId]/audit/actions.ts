"use server";

import { AUDIT_PAGE_SIZE, readAuditLogRows } from "@/lib/audit-log";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { AuditMoreState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The audit page's "cargar más" (2.9 Part 6): ONE more page of the trail, fetched when the
// organizer asks for it, appended by the client list to what the page already holds. The order
// of the work is the queue doors' own (orders/actions.ts): the ids (a value that is not a UUID
// makes Postgres throw, so it is stopped here), then who is asking — view_audit_log, the
// capability that IS the door's set — then the event must belong to the organization of the
// address, then the call, through the signed-in client so the door's own checks apply twice.
//
// Every refusal is one shape: { status: "error" }. The list keeps what it holds and says it
// could not load more — a "cargar más" that quietly showed nothing new would read as "the trail
// ends here", and that is a lie this action refuses to tell.
//
// A PAGE IS NOT A WRITE: this action only reads (the page's own rule — the log is append-only,
// and no code path on this route writes anything).
export async function loadMoreAudit(
  _previous: AuditMoreState,
  formData: FormData,
): Promise<AuditMoreState> {
  const orgIdValue = formData.get("orgId");
  const eventIdValue = formData.get("eventId");
  const beforeValue = formData.get("before");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  const eventId = typeof eventIdValue === "string" ? eventIdValue.trim() : "";
  if (!UUID.test(orgId) || !UUID.test(eventId)) return { status: "error" };

  // The cursor: the id of the last row already shown. Anything that is not a plain positive
  // integer reads as "start over" — the door then answers the FIRST page, which is honest (the
  // list would draw duplicates, but a crafted field is not the organizer's press).
  const beforeText = typeof beforeValue === "string" ? beforeValue.trim() : "";
  const before = /^[0-9]{1,15}$/.test(beforeText) ? Number(beforeText) : null;
  if (before !== null && before < 1) return { status: "error" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error" };

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "view_audit_log")) return { status: "error" };

  // An event of another organization is a refusal, the same 404-shape the page gives.
  const { data: event } = await supabase
    .from("events")
    .select("id")
    .eq("id", eventId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!event) return { status: "error" };

  const { data, error } = await supabase.rpc("list_audit_log", {
    p_event: eventId,
    p_before: before,
  });
  if (error || !Array.isArray(data)) return { status: "error" };
  const entries = readAuditLogRows(data);
  if (entries === null) return { status: "error" };
  return { status: "more", entries, hasMore: entries.length === AUDIT_PAGE_SIZE };
}
