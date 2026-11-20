import { createClient } from "@/lib/supabase/server";

// GET /api/scan/pack?event=… — the event pack download (3.2 Part 2, DECISION 5): a plain Next
// route handler on the cookie session, in front of the ONE SQL door `public.get_event_pack`
// (supabase/migrations/20261201120000_event_pack.sql — its header is the spec of the gate).
//
// The door's own words become status codes: not authenticated [28000] → 401, not allowed
// [42501] → 403 — and because the door answers unknown, foreign and null ids with the same
// not allowed, this route leaks nothing either. A malformed event param is a 400 before the
// door is even called.
//
// The scanner stores the pack as raw TEXT and reads it back through the skeptical
// readEventPack, so the body goes out as the door's jsonb and nothing is reshaped here.
// no-store: the service worker must never serve a stale pack from the HTTP cache — the Setup
// tab's IndexedDB store is the pack's only home on the device.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request): Promise<Response> {
  const event = new URL(request.url).searchParams.get("event") ?? "";
  if (!UUID.test(event)) {
    return Response.json({ error: "bad_event" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user === null) {
    return Response.json({ error: "not_authenticated" }, { status: 401 });
  }

  const { data, error } = await supabase.rpc("get_event_pack", { p_event: event });
  if (error) {
    if (error.code === "28000") {
      return Response.json({ error: "not_authenticated" }, { status: 401 });
    }
    if (error.code === "42501") {
      return Response.json({ error: "not_allowed" }, { status: 403 });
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
