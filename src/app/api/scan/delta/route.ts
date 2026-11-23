import { createClient } from "@/lib/supabase/server";
import { parseSince, scanDoorStatus } from "@/lib/scan-sync";

// GET /api/scan/delta?event=&since= — the download half of 3.4 (§6.4, DECISION 6): a plain
// Next route handler on the cookie session, in front of the ONE SQL door
// `public.get_scan_delta` (supabase/migrations/20261202120000_sync_scans.sql — its header is
// the spec of the gate and the cursor).
//
// The door's own words become status codes, exactly the pack route's map: not authenticated
// [28000] → 401, not allowed [42501] → 403 — unknown, foreign and null ids answer the same
// word, so no id can be probed. A malformed event uuid or a `since` that is not a clock
// reading is a 400 before the door is even called.
//
// The cursor is the RECEIVED clock (server time — the one clock both sides trust): the phone
// sends the stored pack's createdAt, the answer's `next` is its next cursor. An absent since
// answers a full delta (a phone with no cursor reads everything on top of its pack).
//
// The answer is the door's jsonb verbatim ({next, tickets[], voided[], scans[]}) — the
// engine reads it through the skeptical readDeltaAnswer, so nothing is reshaped here.
// no-store: a delta is a moment in time, never an HTTP-cacheable one.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const event = params.get("event") ?? "";
  if (!UUID.test(event)) {
    return Response.json({ error: "bad_event" }, { status: 400 });
  }
  const since = parseSince(params.get("since"));
  if (!since.ok) {
    return Response.json({ error: "bad_since" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user === null) {
    return Response.json({ error: "not_authenticated" }, { status: 401 });
  }

  const { data, error } = await supabase.rpc("get_scan_delta", {
    p_event: event,
    p_since: since.since,
  });
  if (error) {
    if (error.code === "28000" || error.code === "42501") {
      return Response.json(
        { error: error.code === "28000" ? "not_authenticated" : "not_allowed" },
        { status: scanDoorStatus(error.code) },
      );
    }
    return Response.json({ error: "read_failed" }, { status: 500 });
  }
  if (data === null) {
    return Response.json({ error: "read_failed" }, { status: 500 });
  }

  return new Response(JSON.stringify(data), {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
