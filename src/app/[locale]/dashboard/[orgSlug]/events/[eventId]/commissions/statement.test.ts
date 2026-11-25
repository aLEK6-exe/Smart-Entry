import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { commissionTotals, formatCommission, loadCommissionCsv, loadCommissionPage } from "./statement";

vi.mock("server-only", () => ({}));

const eventId = "7e4005b0-5bc2-4d42-8f2a-8329586bccbd";
const orderId = (index: number) => `07995750-eff9-48aa-a42d-${String(index).padStart(12, "0")}`;
const row = {
  order_id: orderId(1),
  order_reference: "TKT-1234",
  approved_at: "2026-11-25T12:00:00+00:00",
  entries: 3,
  currency: "USD",
  commission_minor: "9007199254740993",
  promoter_code: "ABC123",
};

function supabaseFor(serve: (after: string | null, limit: number) => Response) {
  return createClient("https://supabase.example.test", "local-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        const args = await request.json();
        if (url.pathname !== "/rest/v1/rpc/rrpp_commission_statement"
          || args.p_event !== eventId
          || url.searchParams.get("order") !== "order_id.asc") {
          return Response.json({ message: "Expected the event commission projection" }, { status: 400 });
        }
        return serve(args.p_after_order ?? null, Number(url.searchParams.get("limit")));
      },
    },
  });
}

it("uses the last visible order as the cursor and totals only the visible rows", async () => {
  const client = supabaseFor((after, limit) => {
    const first = after === null ? 1 : Number(after.slice(-12)) + 1;
    return Response.json(Array.from({ length: Math.min(limit, 51 - first + 1) }, (_, index) => ({
      ...row, order_id: orderId(first + index), commission_minor: "2",
    })));
  });
  const first = await loadCommissionPage(client, eventId, null);
  expect(first?.next).toBe(orderId(50));
  expect(commissionTotals(first?.rows ?? [])).toEqual(new Map([["USD", BigInt(100)]]));
  const remaining = await loadCommissionPage(client, eventId, first?.next ?? null);
  expect(remaining?.rows.map(({ orderId }) => orderId)).toEqual([orderId(51)]);
  expect(remaining?.next).toBeNull();
});

it("totals separate currencies and formats decimal commissions without losing precision", async () => {
  const client = supabaseFor(() => Response.json([
    row,
    { ...row, order_id: orderId(2), commission_minor: "4" },
    { ...row, order_id: orderId(3), currency: "PYG", commission_minor: "1200" },
  ]));
  const page = await loadCommissionPage(client, eventId, null);
  const totals = commissionTotals(page?.rows ?? []);
  expect(totals).toEqual(new Map([["USD", BigInt("9007199254740997")], ["PYG", BigInt(1200)]]));
  const usd = totals.get("USD");
  expect(usd && formatCommission(usd, "USD", "en-US")).toBe("USD\u00a090,071,992,547,409.97");
  expect(formatCommission("1200", "PYG", "en-US")).toBe("PYG\u00a01,200");
});

it("exports every page with exact values and only statement fields", async () => {
  const client = supabaseFor((after, limit) => {
    if (after === null) {
      return Response.json(Array.from({ length: limit }, (_, index) => ({ ...row, order_id: orderId(index + 1) })));
    }
    expect(after).toBe(orderId(500));
    return Response.json([{
      ...row, order_id: orderId(501), order_reference: '=1+"X"', buyer_email: "buyer@example.test",
    }]);
  });
  const csv = await loadCommissionCsv(client, eventId);
  expect(csv?.split("\r\n")).toHaveLength(503);
  expect(csv).toMatch(/^\uFEFForder_id,order_reference,approved_at,entries,currency,commission_minor,promoter_code\r\n/);
  expect(csv).toContain(`${orderId(500)},TKT-1234,2026-11-25T12:00:00+00:00,3,USD,9007199254740993,ABC123\r\n`);
  expect(csv).toContain(`${orderId(501)},"'=1+""X""",2026-11-25T12:00:00+00:00,3,USD,9007199254740993,ABC123\r\n`);
  expect(csv).not.toContain("buyer@example.test");
});

it("does not produce a partial CSV if a continuation query fails", async () => {
  const client = supabaseFor((after, limit) => after === null
    ? Response.json(Array.from({ length: limit }, (_, index) => ({ ...row, order_id: orderId(index + 1) })))
    : Response.json({ message: "No longer authorized" }, { status: 403 }));
  expect(await loadCommissionCsv(client, eventId)).toBeNull();
});

it("rejects a numeric commission returned by a mismatched RPC contract", async () => {
  const client = supabaseFor(() => Response.json([{ ...row, commission_minor: 9007199254740992 }]));
  expect(await loadCommissionPage(client, eventId, null)).toBeNull();
});
