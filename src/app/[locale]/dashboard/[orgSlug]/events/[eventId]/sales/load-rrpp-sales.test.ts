import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { loadRrppSales } from "./load-rrpp-sales";

vi.mock("server-only", () => ({}));

const eventId = "7e4005b0-5bc2-4d42-8f2a-8329586bccbd";
const item = { id: "item-a", ticket_type: "General", quantity: 4 };
const order = {
  id: "order-a",
  reference: "TKT-0001",
  buyer_name: "Andrea Vera",
  status: "approved",
  created_at: "2026-11-20T12:00:00Z",
  rrpp_order_items: [item],
};

function supabaseFor(serve: (url: URL) => Response) {
  return createClient("https://supabase.example.test", "local-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: async (input) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.pathname !== "/rest/v1/rrpp_orders"
          || url.searchParams.get("event_id") !== `eq.${eventId}`) {
          return Response.json({ message: "Expected event-scoped RRPP orders" }, { status: 400 });
        }
        return serve(url);
      },
    },
  });
}

it("reads orders with their projected ticket lines and totals the quantities by status", async () => {
  const supabase = supabaseFor((url) => {
    if (url.searchParams.get("select")
      !== "id,reference,buyer_name,status,created_at,rrpp_order_items(id,ticket_type,quantity)") {
      return Response.json({ message: "Unexpected sales projection" }, { status: 400 });
    }
    return Response.json([
      { ...order, rrpp_order_items: [item, { ...item, id: "item-b", ticket_type: "VIP", quantity: 2 }] },
      {
        ...order,
        id: "order-b",
        buyer_name: "José Vera",
        status: "proof_submitted",
        rrpp_order_items: [{ ...item, id: "item-c", quantity: 3 }],
      },
    ]);
  });

  const sales = await loadRrppSales(supabase, eventId);
  expect(sales?.entriesByStatus).toEqual({
    approved: 6,
    proof_submitted: 3,
    pending_payment: 0,
    rejected: 0,
    expired: 0,
    voided: 0,
  });
  expect(sales?.orders.find(({ id }) => id === "order-a")).toEqual({
    id: "order-a",
    reference: "TKT-0001",
    buyerName: "Andrea Vera",
    status: "approved",
    items: [
      { id: "item-a", ticketType: "General", quantity: 4 },
      { id: "item-b", ticketType: "VIP", quantity: 2 },
    ],
  });
});

it("includes the quantities from continuation pages", async () => {
  const supabase = supabaseFor((url) => {
    const limit = Number(url.searchParams.get("limit"));
    expect(limit).toBeGreaterThan(0);
    const cursor = url.searchParams.get("id");
    if (cursor === null) {
      return Response.json(Array.from({ length: limit }, (_, index) => ({
        ...order,
        id: `order-${String(index).padStart(4, "0")}`,
        rrpp_order_items: [{ ...item, quantity: 1 }],
      })));
    }
    expect(cursor).toBe(`gt.order-${String(limit - 1).padStart(4, "0")}`);
    return Response.json([{ ...order, id: "order-last" }]);
  });

  const sales = await loadRrppSales(supabase, eventId);
  expect(sales?.orders.some(({ id }) => id === "order-last")).toBe(true);
  expect(sales?.entriesByStatus.approved).toBe((sales?.orders.length ?? 0) + 3);
});

it("reports a failed continuation query instead of displaying partial sales totals", async () => {
  const supabase = supabaseFor((url) => {
    if (url.searchParams.has("id")) {
      return Response.json({ message: "Invalid projection" }, { status: 400 });
    }
    const limit = Number(url.searchParams.get("limit"));
    return Response.json(Array.from({ length: limit }, (_, index) => ({
      ...order,
      id: `order-${String(index).padStart(4, "0")}`,
    })));
  });

  expect(await loadRrppSales(supabase, eventId)).toBeNull();
});
