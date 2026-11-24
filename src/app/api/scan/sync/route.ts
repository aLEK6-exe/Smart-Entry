import { createClient } from "@/lib/supabase/server";
import { readSyncRequest, readSyncAlerts, scanDoorStatus } from "@/lib/scan-sync";
import { sendAlertEmail } from "@/lib/mail/tickets-email";

// POST /api/scan/sync — the upload half of 3.4 (§6.4, DECISION 7): a plain Next route
// handler on the cookie session, in front of the ONE SQL door `public.sync_scans`
// (supabase/migrations/20261202120000_sync_scans.sql — its header is the spec of the gate,
// the batch and the answer).
//
// The door's own words become status codes, exactly the pack route's map: not authenticated
// [28000] → 401, not allowed [42501] → 403 — and because the door answers unknown, foreign
// and null ids with the same not allowed, this route leaks nothing either. A malformed body
// (bad uuids, a non-array batch) is a 400 before the door is even called; the door's own
// 22023 row words arrive as a 500, which is honest — our engine is the only caller, and a
// bad row is a bug, not a user's typo.
//
// The answer is the door's jsonb verbatim ({next, scans:[{id, stored, over_limit}]}) — the
// engine reads it through the skeptical readSyncAnswer, so nothing is reshaped here.
// no-store: a sync answer is a moment in time, never an HTTP-cacheable one.
//
// 3.5 grew the door's signature by p_pending (integer, default null — the migration
// 20261203120000_manual_lookup.sql): the body's optional `pending` rides it through, and an
// absent field passes null, which the door treats as "the phone did not speak".

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  const parsed = readSyncRequest(body);
  if (parsed === null) {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user === null) {
    return Response.json({ error: "not_authenticated" }, { status: 401 });
  }

  const { data, error } = await supabase.rpc("sync_scans", {
    p_event: parsed.event,
    p_device: parsed.device,
    p_gate: parsed.gate,
    p_scans: parsed.scans,
    // 3.5's phone report (RPT-10): null when the caller said nothing — the door leaves
    // devices.pending_scans alone exactly then, so a pre-3.5 phone changes nothing.
    p_pending: parsed.pending,
  });
  if (error) {
    if (error.code === "28000" || error.code === "42501") {
      return Response.json(
        { error: error.code === "28000" ? "not_authenticated" : "not_allowed" },
        { status: scanDoorStatus(error.code) },
      );
    }
    return Response.json({ error: "sync_failed" }, { status: 500 });
  }
  if (data === null) {
    return Response.json({ error: "sync_failed" }, { status: 500 });
  }

  // 3.6 decision 6, RPT-09's e-mail half: the answer's `alerts` — the alerts NEWLY OPENED by
  // THIS call only (an idempotent replay answers none; a live alert's update was already
  // reported) — is the ROUTE's read; the phone's own reader ignores the key by convention, so
  // the answer is still returned verbatim below. The send is fire-logged and NEVER blocks the
  // phone's sync: the sender catches everything into the delivery log, this .catch is the
  // belt-and-braces, and the answer has already left the building whatever the mail door does.
  const alerts = readSyncAlerts(data);
  if (alerts !== null && alerts.length > 0) {
    void sendAlertEmail(parsed.event, alerts).catch(() => {});
  }

  return new Response(JSON.stringify(data), {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
