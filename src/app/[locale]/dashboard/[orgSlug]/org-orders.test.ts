import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  loadOrgOrders,
  loadOrgTicketTypeNames,
  orgOrdersSearch,
  readOrgOrders,
  readOrgOrdersFilters,
  type OrgOrdersFilters,
} from "./org-orders";

vi.mock("server-only", () => ({}));

const eventA = "7e4005b0-5bc2-4d42-8f2a-8329586bccbd";
const eventB = "0f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
const typeId = "55554600-0000-4000-8000-000000000001";
const row = {
  id: "0b0c1f0e-6f0a-4f2f-9a53-0d7c5f6b1a01",
  event_id: eventA,
  reference: "TKT-0001",
  status: "proof_submitted",
  buyer_name: "Andrea Vera",
  buyer_email: "andrea@example.test",
  buyer_phone: "0971000000",
  created_at: "2026-11-20T12:00:00.123456+00:00",
  expires_at: "2026-11-21T12:00:00+00:00",
  total_minor: 150000,
  currency: "PYG",
  order_items: [{ ticket_type_id: typeId, quantity: 2 }],
};
const firstPage: OrgOrdersFilters = { status: "awaiting", eventId: null, cursor: null };

function supabaseFor(serve: (url: URL) => Response) {
  return createClient("https://supabase.example.test", "local-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input) => serve(new URL(input instanceof Request ? input.url : input)) },
  });
}

describe("readOrgOrdersFilters", () => {
  const events = new Set([eventA, eventB]);

  it("opens on the orders awaiting review, across every event, at the first page", () => {
    expect(readOrgOrdersFilters({}, events)).toEqual(firstPage);
  });

  it("reads a status, an event of this organization and a whole cursor", () => {
    expect(
      readOrgOrdersFilters(
        { status: "approved", event: eventB, before: "2026-11-20T12:00:00.123456+00:00", beforeId: row.id },
        events,
      ),
    ).toEqual({
      status: "approved",
      eventId: eventB,
      cursor: { before: "2026-11-20T12:00:00.123456+00:00", beforeId: row.id },
    });
    expect(readOrgOrdersFilters({ status: "all" }, events).status).toBe("all");
  });

  it("falls back to the default for anything it does not know", () => {
    expect(readOrgOrdersFilters({ status: "paid" }, events).status).toBe("awaiting");
    expect(readOrgOrdersFilters({ status: ["all", "approved"] }, events).status).toBe("awaiting");
    // An event of another organization, or no event at all, is "all events", never an empty list.
    expect(readOrgOrdersFilters({ event: "11111111-1111-4111-8111-111111111111" }, events).eventId).toBeNull();
    expect(readOrgOrdersFilters({ event: "everything" }, events).eventId).toBeNull();
  });

  it("refuses a cursor that is not a timestamp and an id, so nothing else reaches the filter", () => {
    const before = "2026-11-20T12:00:00+00:00";
    expect(readOrgOrdersFilters({ before }, events).cursor).toBeNull();
    expect(readOrgOrdersFilters({ beforeId: row.id }, events).cursor).toBeNull();
    expect(readOrgOrdersFilters({ before: "yesterday", beforeId: row.id }, events).cursor).toBeNull();
    expect(readOrgOrdersFilters({ before, beforeId: "1" }, events).cursor).toBeNull();
    expect(
      readOrgOrdersFilters({ before: `${before}",id.gt.0,created_at.gt."2000`, beforeId: row.id }, events).cursor,
    ).toBeNull();
    expect(readOrgOrdersFilters({ before: "2026-13-45T99:00:00Z", beforeId: row.id }, events).cursor).toBeNull();
  });
});

describe("orgOrdersSearch", () => {
  it("is empty for the default view, and carries only what differs from it", () => {
    expect(orgOrdersSearch({ status: "awaiting", eventId: null })).toBe("");
    expect(orgOrdersSearch({ status: "all", eventId: eventA })).toBe(`?status=all&event=${eventA}`);
  });

  it("carries the cursor, which reads back as the same cursor", () => {
    const cursor = { before: "2026-11-20T12:00:00.123456+00:00", beforeId: row.id };
    const search = orgOrdersSearch({ status: "approved", eventId: null }, cursor);
    const raw = Object.fromEntries(new URLSearchParams(search));
    expect(readOrgOrdersFilters(raw, new Set())).toEqual({ status: "approved", eventId: null, cursor });
  });
});

describe("readOrgOrders", () => {
  it("reads the rows it is given", () => {
    expect(readOrgOrders([row])).toEqual([
      {
        id: row.id,
        eventId: eventA,
        reference: "TKT-0001",
        status: "proof_submitted",
        buyerName: "Andrea Vera",
        buyerEmail: "andrea@example.test",
        buyerPhone: "0971000000",
        placedAt: row.created_at,
        expiresAt: row.expires_at,
        totalMinor: 150000,
        currency: "PYG",
        lines: [{ ticketTypeId: typeId, quantity: 2 }],
      },
    ]);
    expect(readOrgOrders([])).toEqual([]);
  });

  it("refuses the whole list when one row cannot be read: a list of money never drops an order", () => {
    expect(readOrgOrders(null)).toBeNull();
    expect(readOrgOrders([row, { ...row, total_minor: "150000" }])).toBeNull();
    expect(readOrgOrders([{ ...row, status: "paid" }])).toBeNull();
    expect(readOrgOrders([{ ...row, event_id: null }])).toBeNull();
    expect(readOrgOrders([{ ...row, created_at: "2026-11-20 12:00" }])).toBeNull();
    expect(readOrgOrders([{ ...row, order_items: [] }])).toBeNull();
    expect(readOrgOrders([{ ...row, order_items: [{ ticket_type_id: typeId, quantity: 0 }] }])).toBeNull();
    expect(readOrgOrders(["nope"])).toBeNull();
  });
});

describe("loadOrgOrders", () => {
  it("asks for the organization's events, the awaiting proofs, newest first, one row past a page", async () => {
    const asked: URL[] = [];
    const supabase = supabaseFor((url) => {
      asked.push(url);
      return Response.json([row]);
    });
    const page = await loadOrgOrders(supabase, [eventA, eventB], firstPage);
    expect(page?.orders).toHaveLength(1);
    expect(page?.next).toBeNull();
    expect(asked).toHaveLength(1);
    const url = asked[0];
    expect(url?.pathname).toBe("/rest/v1/orders");
    expect(url?.searchParams.get("event_id")).toBe(`in.(${eventA},${eventB})`);
    expect(url?.searchParams.get("status")).toBe("eq.proof_submitted");
    expect(url?.searchParams.get("order")).toBe("created_at.desc,id.desc");
    expect(url?.searchParams.get("limit")).toBe("51");
    expect(url?.searchParams.has("or")).toBe(false);
  });

  it("narrows to one event and one status, and leaves the status out for all", async () => {
    const asked: URL[] = [];
    const supabase = supabaseFor((url) => {
      asked.push(url);
      return Response.json([]);
    });
    await loadOrgOrders(supabase, [eventA, eventB], { status: "approved", eventId: eventB, cursor: null });
    await loadOrgOrders(supabase, [eventA, eventB], { status: "all", eventId: null, cursor: null });
    expect(asked[0]?.searchParams.get("event_id")).toBe(`in.(${eventB})`);
    expect(asked[0]?.searchParams.get("status")).toBe("eq.approved");
    expect(asked[1]?.searchParams.has("status")).toBe(false);
  });

  it("starts the next page after the cursor: an earlier moment, or the same moment and a smaller id", async () => {
    const asked: URL[] = [];
    const supabase = supabaseFor((url) => {
      asked.push(url);
      return Response.json([]);
    });
    const cursor = { before: "2026-11-20T12:00:00.123456+00:00", beforeId: row.id };
    await loadOrgOrders(supabase, [eventA], { status: "all", eventId: null, cursor });
    expect(asked[0]?.searchParams.get("or")).toBe(
      `(created_at.lt."${cursor.before}",and(created_at.eq."${cursor.before}",id.lt.${cursor.beforeId}))`,
    );
  });

  it("shows a page and hands out the cursor of its last row when there is more", async () => {
    const rows = [1, 2, 3].map((n) => ({
      ...row,
      id: `0b0c1f0e-6f0a-4f2f-9a53-0d7c5f6b1a0${n}`,
      created_at: `2026-11-20T12:00:0${3 - n}+00:00`,
    }));
    const supabase = supabaseFor(() => Response.json(rows));
    const page = await loadOrgOrders(supabase, [eventA], firstPage, 2);
    expect(page?.orders.map((order) => order.id)).toEqual([rows[0]?.id, rows[1]?.id]);
    expect(page?.next).toEqual({ before: rows[1]?.created_at, beforeId: rows[1]?.id });
  });

  it("asks nothing for an organization without events", async () => {
    let calls = 0;
    const supabase = supabaseFor(() => {
      calls += 1;
      return Response.json([]);
    });
    expect(await loadOrgOrders(supabase, [], firstPage)).toEqual({ orders: [], next: null });
    expect(calls).toBe(0);
  });

  it("is null when the read fails or a row cannot be read", async () => {
    const failing = supabaseFor(() => Response.json({ message: "boom" }, { status: 500 }));
    expect(await loadOrgOrders(failing, [eventA], firstPage)).toBeNull();
    const garbled = supabaseFor(() => Response.json([{ ...row, reference: "" }]));
    expect(await loadOrgOrders(garbled, [eventA], firstPage)).toBeNull();
  });
});

describe("loadOrgTicketTypeNames", () => {
  it("reads the names of the organization's ticket types", async () => {
    const asked: URL[] = [];
    const supabase = supabaseFor((url) => {
      asked.push(url);
      return Response.json([{ id: typeId, name: "General" }]);
    });
    const names = await loadOrgTicketTypeNames(supabase, [eventA, eventB]);
    expect(names?.get(typeId)).toBe("General");
    expect(asked[0]?.pathname).toBe("/rest/v1/ticket_types");
    expect(asked[0]?.searchParams.get("event_id")).toBe(`in.(${eventA},${eventB})`);
  });

  it("is null when the read fails or a name is missing", async () => {
    const failing = supabaseFor(() => Response.json({ message: "boom" }, { status: 500 }));
    expect(await loadOrgTicketTypeNames(failing, [eventA])).toBeNull();
    const garbled = supabaseFor(() => Response.json([{ id: typeId, name: "" }]));
    expect(await loadOrgTicketTypeNames(garbled, [eventA])).toBeNull();
  });
});
