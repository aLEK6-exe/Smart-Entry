import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { loadAwaitingPreview, readAwaitingPreview } from "./load-awaiting-preview";

vi.mock("server-only", () => ({}));

const eventId = "7e4005b0-5bc2-4d42-8f2a-8329586bccbd";
const row = {
  id: "0b0c1f0e-6f0a-4f2f-9a53-0d7c5f6b1a01",
  reference: "TKT-0001",
  buyer_name: "Andrea Vera",
  total_minor: 150000,
  currency: "PYG",
  created_at: "2026-11-20T12:00:00Z",
};

function supabaseFor(serve: (url: URL) => Response) {
  return createClient("https://supabase.example.test", "local-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input) => serve(new URL(input instanceof Request ? input.url : input)) },
  });
}

describe("readAwaitingPreview", () => {
  it("reads the rows it is given", () => {
    expect(readAwaitingPreview([row])).toEqual([
      {
        id: row.id,
        reference: "TKT-0001",
        buyerName: "Andrea Vera",
        totalMinor: 150000,
        currency: "PYG",
        placedAt: "2026-11-20T12:00:00Z",
      },
    ]);
    expect(readAwaitingPreview([])).toEqual([]);
  });

  it("refuses the whole list when one row cannot be read: a queue never quietly drops an order", () => {
    expect(readAwaitingPreview(null)).toBeNull();
    expect(readAwaitingPreview([row, { ...row, total_minor: "150000" }])).toBeNull();
    expect(readAwaitingPreview([{ ...row, total_minor: -1 }])).toBeNull();
    expect(readAwaitingPreview([{ ...row, reference: "" }])).toBeNull();
    expect(readAwaitingPreview(["nope"])).toBeNull();
  });
});

describe("loadAwaitingPreview", () => {
  it("asks for this event's five longest-waiting proofs, and nothing wider", async () => {
    const asked: URL[] = [];
    const supabase = supabaseFor((url) => {
      asked.push(url);
      return Response.json([row]);
    });
    const orders = await loadAwaitingPreview(supabase, eventId);
    expect(orders).toHaveLength(1);
    expect(asked).toHaveLength(1);
    const url = asked[0];
    expect(url?.pathname).toBe("/rest/v1/orders");
    expect(url?.searchParams.get("select")).toBe("id,reference,buyer_name,total_minor,currency,created_at");
    expect(url?.searchParams.get("event_id")).toBe(`eq.${eventId}`);
    expect(url?.searchParams.get("status")).toBe("eq.proof_submitted");
    expect(url?.searchParams.get("order")).toBe("created_at.asc");
    expect(url?.searchParams.get("limit")).toBe("5");
  });

  it("is null when the read fails", async () => {
    const supabase = supabaseFor(() => Response.json({ message: "boom" }, { status: 500 }));
    expect(await loadAwaitingPreview(supabase, eventId)).toBeNull();
  });
});
