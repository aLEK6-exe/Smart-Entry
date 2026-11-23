import { createClient } from "@/lib/supabase/server";

// POST /api/scan/signout — the scanner's own logout (3.4 Part 2, SCN-20: "warn before
// logout while scans are pending" needs a logout to warn about). The scanner is a plain
// fetch app with no supabase-js in its bundle (3.2's DECISION 5), so the session ends
// through this cookie-session route the way the dashboard's signOut server action ends it —
// same createClient, same auth.signOut, one round trip.
//
// The pending warning is the CLIENT's (the Setup tab's confirm names the count before it
// ever calls here); the rows themselves stay in IndexedDB either way — the log's truth is
// the phone's, and the next sign-in uploads it. Idempotent: signing out twice is fine.
// no-store: a session change must never be served from any cache.

export async function POST(): Promise<Response> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
