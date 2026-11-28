import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { loadOrgAnalytics, readOrgAnalytics, splitOrgEvents } from "./org-analytics";

vi.mock("server-only", () => ({}));

const orgId = "22224600-0000-4000-8000-000000000001";
const type = {
  id: "55554600-0000-4000-8000-000000000001",
  name: "General",
  price_minor: 2000,
  entries_sold: 6,
  capacity: 30,
  stock_left: 22,
};
const event = {
  id: "44444600-0000-4000-8000-000000000001",
  title: "Alpha",
  status: "published",
  starts_at: "2026-12-20T21:00:00+00:00",
  ends_at: "2026-12-21T03:00:00+00:00",
  timezone: "America/Asuncion",
  currency: "USD",
  capacity: 40,
  entries_sold: 6,
  revenue_minor: "8000",
  awaiting_review: 1,
  entries_admitted: 3,
  ticket_types: [type],
};
const report = {
  events: [event],
  totals_by_currency: [{ currency: "USD", events: 1, entries_sold: 6, revenue_minor: "8000" }],
  awaiting_review: 1,
  entries_admitted: 3,
};

function supabaseFor(serve: (url: URL, body: string) => Response) {
  return createClient("https://supabase.example.test", "local-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: async (input, init) =>
        serve(new URL(input instanceof Request ? input.url : input), String(init?.body ?? "")),
    },
  });
}

describe("readOrgAnalytics", () => {
  it("reads the report it is given", () => {
    expect(readOrgAnalytics(report)).toEqual({
      events: [
        {
          id: event.id,
          title: "Alpha",
          status: "published",
          startsAt: event.starts_at,
          endsAt: event.ends_at,
          timezone: "America/Asuncion",
          currency: "USD",
          capacity: 40,
          entriesSold: 6,
          revenueMinor: "8000",
          awaitingReview: 1,
          entriesAdmitted: 3,
          ticketTypes: [
            { id: type.id, name: "General", priceMinor: 2000, entriesSold: 6, capacity: 30, stockLeft: 22 },
          ],
        },
      ],
      totalsByCurrency: [{ currency: "USD", events: 1, entriesSold: 6, revenueMinor: "8000" }],
      awaitingReview: 1,
      entriesAdmitted: 3,
    });
  });

  it("reads an organization with no events", () => {
    expect(
      readOrgAnalytics({ events: [], totals_by_currency: [], awaiting_review: 0, entries_admitted: 0 }),
    ).toEqual({ events: [], totalsByCurrency: [], awaitingReview: 0, entriesAdmitted: 0 });
  });

  it("keeps a total larger than a JavaScript number can hold exactly", () => {
    const huge = "900719925474099312345";
    const read = readOrgAnalytics({
      ...report,
      totals_by_currency: [{ currency: "USD", events: 1, entries_sold: 6, revenue_minor: huge }],
    });
    expect(read?.totalsByCurrency[0]?.revenueMinor).toBe(huge);
  });

  it("refuses the whole report when any part cannot be read: never zeros in place of numbers", () => {
    expect(readOrgAnalytics(null)).toBeNull();
    expect(readOrgAnalytics([])).toBeNull();
    expect(readOrgAnalytics({ ...report, awaiting_review: "1" })).toBeNull();
    expect(readOrgAnalytics({ ...report, entries_admitted: -1 })).toBeNull();
    expect(readOrgAnalytics({ ...report, events: [{ ...event, revenue_minor: 8000 }] })).toBeNull();
    expect(readOrgAnalytics({ ...report, events: [{ ...event, currency: "dollars" }] })).toBeNull();
    expect(readOrgAnalytics({ ...report, events: [{ ...event, starts_at: "soon" }] })).toBeNull();
    expect(readOrgAnalytics({ ...report, events: [{ ...event, id: "not-a-uuid" }] })).toBeNull();
    expect(
      readOrgAnalytics({ ...report, events: [{ ...event, ticket_types: [{ ...type, stock_left: null }] }] }),
    ).toBeNull();
    expect(
      readOrgAnalytics({ ...report, totals_by_currency: [{ currency: "USD", events: 1, entries_sold: 6 }] }),
    ).toBeNull();
  });
});

describe("loadOrgAnalytics", () => {
  it("asks the one function for this organization", async () => {
    const asked: { url: URL; body: string }[] = [];
    const supabase = supabaseFor((url, body) => {
      asked.push({ url, body });
      return Response.json(report);
    });
    const loaded = await loadOrgAnalytics(supabase, orgId);
    expect(loaded?.analytics.events).toHaveLength(1);
    expect(typeof loaded?.nowMs).toBe("number");
    expect(asked).toHaveLength(1);
    expect(asked[0]?.url.pathname).toBe("/rest/v1/rpc/get_org_analytics");
    expect(JSON.parse(asked[0]?.body ?? "")).toEqual({ p_org: orgId });
  });

  it("is null when the database refuses or the answer cannot be read", async () => {
    const refused = supabaseFor(() => Response.json({ message: "not allowed", code: "42501" }, { status: 403 }));
    expect(await loadOrgAnalytics(refused, orgId)).toBeNull();
    const garbled = supabaseFor(() => Response.json({ events: "none" }));
    expect(await loadOrgAnalytics(garbled, orgId)).toBeNull();
  });
});

describe("splitOrgEvents", () => {
  const now = Date.parse("2026-12-21T00:00:00Z");
  const at = (id: string, status: string, startsAt: string, endsAt: string) => ({ id, status, startsAt, endsAt });
  const tonight = at("a", "published", "2026-12-20T21:00:00Z", "2026-12-21T03:00:00Z");
  const nextWeek = at("b", "published", "2026-12-27T21:00:00Z", "2026-12-28T03:00:00Z");
  const lastWeek = at("c", "ended", "2026-12-13T21:00:00Z", "2026-12-14T03:00:00Z");
  const cancelled = at("d", "cancelled", "2027-01-03T21:00:00Z", "2027-01-04T03:00:00Z");
  const older = at("e", "ended", "2026-11-13T21:00:00Z", "2026-11-14T03:00:00Z");

  it("an event that has started but not ended is still ahead, soonest first", () => {
    const { current } = splitOrgEvents([nextWeek, tonight], now);
    expect(current.map((event) => event.id)).toEqual(["a", "b"]);
  });

  it("an event that is over or cancelled is past, most recent start first", () => {
    const { current, past } = splitOrgEvents([older, cancelled, lastWeek, tonight], now);
    expect(current.map((event) => event.id)).toEqual(["a"]);
    expect(past.map((event) => event.id)).toEqual(["d", "c", "e"]);
  });

  it("an event whose dates cannot be read is past, and does not break the order", () => {
    const broken = at("z", "published", "?", "?");
    const { current, past } = splitOrgEvents([broken, lastWeek], now);
    expect(current).toEqual([]);
    expect(past.map((event) => event.id)).toEqual(["c", "z"]);
  });
});
