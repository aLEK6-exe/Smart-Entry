import "server-only";

// Reads the public event for the public pages (step 1.14, Part 3).
//
// It calls `get_public_event` with the ordinary server client: `anon` has EXECUTE on that function and
// no table grant at all, so a visitor with no session reads exactly what the function returns and
// nothing else. A signed-in organizer opening the same link is not a special case: the function is
// `security definer` and never reads `auth.uid()`, so both get the same answer.
//
// THREE ANSWERS, and the difference matters:
//   * `ok`: there is an event to show.
//   * `not_found`: a wrong slug, a draft, a suspended organization, or a payload the helpers cannot
//     read. The page answers 404, which is also what an unpublished event must look like.
//   * `error`: the call itself failed (the database is down, the network died). NOT a 404: telling a
//     buyer that a shared link does not exist because of a hiccup would be a lie, and they would not
//     try again. The page shows a message with the reason instead.
//
// `now` is read ONCE here and returned, so the event's state and every type's state are judged against
// the same instant instead of two clocks a few milliseconds apart. It is a Date and not a number: the
// helpers of 1.12 and 1.14 read a Date or an ISO text and treat anything else as "cannot tell", so a
// millisecond count would quietly turn every state into null (found by hand: the page said "sales
// ended" for a live event).
//
// Wrapped in React's `cache`, so `generateMetadata` and the page share one call per request: the
// public page is the one that has to be fast on a phone (EVT-04), and asking the database twice for
// the same row would be the easiest way to waste that.

import { cache } from "react";
import { publicEventPage, type PublicEventPage } from "@/lib/public-event";
import { createClient } from "@/lib/supabase/server";

export type PublicEventLoad =
  | { status: "ok"; page: PublicEventPage; now: Date }
  | { status: "not_found" }
  | { status: "error" };

/**
 * The public event of a slug, or one of the two failures above. `ticketTypeId` is Part 4's link-only
 * route: it opens exactly that type, and the database decides whether its visibility allows it.
 */
export const loadPublicEvent = cache(
  async (slug: string, ticketTypeId: string | null = null): Promise<PublicEventLoad> => {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_public_event", {
      p_slug: slug,
      p_ticket_type: ticketTypeId,
    });
    if (error !== null) return { status: "error" };

    const now = new Date();
    const page = publicEventPage(data, now);
    return page === null ? { status: "not_found" } : { status: "ok", page, now };
  },
);
