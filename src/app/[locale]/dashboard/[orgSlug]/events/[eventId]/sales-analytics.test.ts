import type { SupabaseClient } from "@supabase/supabase-js";
import { createFormatter, createTranslator } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import messages from "../../../../../../../messages/en.app.json";
import { SalesAnalytics } from "./sales-analytics";
import { formatMinorTotal, readSalesAnalytics } from "./sales-analytics-data";

vi.mock("next-intl/server", () => ({
  getFormatter: async () => createFormatter({ locale: "en" }),
  getLocale: async () => "en",
  getTranslations: async (namespace: "SalesAnalytics" | "Order.statuses") =>
    createTranslator({ locale: "en", messages, namespace }),
}));

const eventId = "44444500-0000-4000-8000-000000000001";
const sales = {
  currency: "USD",
  timezone: "America/Asuncion",
  orders_by_status: {
    approved: 3, pending_payment: 4, proof_submitted: 5, rejected: 6, expired: 7, voided: 8,
  },
  totals: { entries_sold: 9, qr_issued: 3, group_passes: 1, revenue_minor: "9007199254740993" },
  by_type: [{
    id: "55554500-0000-4000-8000-000000000001", name: "General", entries_sold: 9, capacity: 20, stock_left: 2,
  }],
  by_day: [{ day: "2026-12-14", orders: 3, entries_sold: 9, revenue_minor: "9007199254740993" }],
  by_rrpp: [{
    id: null, code: null, email: null, orders: 3, entries_sold: 9, revenue_minor: "9007199254740993",
  }],
};

function reportClient(data: unknown, error: unknown = null) {
  const rpc = vi.fn(async () => ({ data, error }));
  return { rpc, supabase: { rpc } as unknown as SupabaseClient };
}

it("rejects an incomplete sales payload or a rounded minor-unit number", () => {
  expect(readSalesAnalytics({ ...sales, orders_by_status: { ...sales.orders_by_status, approved: undefined } })).toBeNull();
  expect(readSalesAnalytics({ ...sales, totals: { ...sales.totals, revenue_minor: 9007199254740992 } })).toBeNull();
  expect(readSalesAnalytics(sales)).toEqual(sales);
});

it("renders the analytics figures from the event RPC", async () => {
  const { supabase, rpc } = reportClient(sales);
  const html = renderToStaticMarkup(await SalesAnalytics({ supabase, eventId }));

  expect(rpc).toHaveBeenCalledWith("get_event_sales_analytics", { p_event: eventId });
  expect(html).toContain('id="sales"');
  expect(html).toContain("90,071,992,547,409.93");
  expect(html).toContain("QR tickets issued");
  expect(html).toContain("Group passes");
  expect(html).toContain("Payment sent");
  expect(html).toContain("Voided");
  expect(html).toContain("General");
  expect(html).toContain("9 of 20 entries sold");
  expect(html).toContain("Stock left");
  expect(html).toContain('dateTime="2026-12-14"');
  expect(html).toContain("Unattributed");
});

it("the report's four totals are stat cards, each label with its own figure", async () => {
  const { supabase } = reportClient(sales);
  const html = renderToStaticMarkup(await SalesAnalytics({ supabase, eventId }));

  // A stat card is its label, then its value in the display figure.
  const figure = (label: string) =>
    new RegExp(`>${label}</p></div><p class="font-display text-2xl[^"]*">([^<]*)</p>`).exec(html)?.[1];
  expect(figure("Approved revenue")).toContain("90,071,992,547,409.93");
  expect(figure("Entries sold")).toBe("9");
  expect(figure("QR tickets issued")).toBe("3");
  expect(figure("Group passes")).toBe("1");
});

it("draws the links it is handed beside the title, and none of its own", async () => {
  const { supabase } = reportClient(sales);
  const link = createElement("a", { href: "/export?type=orders" }, "Orders CSV");
  const withLink = renderToStaticMarkup(await SalesAnalytics({ supabase, eventId, actions: link }));
  expect(withLink).toContain('Sales</h2><a href="/export?type=orders">Orders CSV</a>');

  const without = renderToStaticMarkup(await SalesAnalytics({ supabase, eventId }));
  expect(without).not.toContain("<a");
});

it("the overview shows only the ticket and promoter breakdowns: the page above draws the totals", async () => {
  const { supabase } = reportClient(sales);
  const html = renderToStaticMarkup(await SalesAnalytics({ supabase, eventId, overview: true }));

  expect(html).toContain('id="sales-overview"');
  expect(html).toContain("General");
  expect(html).toContain("Unattributed");
  expect(html).not.toContain("Pending orders");
  expect(html).not.toContain("Approved revenue");
  expect(html).not.toContain("QR tickets issued");
  expect(html).not.toContain("Sales over time");
});

it("formats a minor-unit total as money without losing cents above the safe integer range", () => {
  const text = formatMinorTotal("9007199254740993", "USD", "en");
  expect(text).toContain("USD");
  expect(text).toContain("90,071,992,547,409.93");
  expect(formatMinorTotal("150000", "PYG", "en")).toContain("150,000");
});

it("renders a load error when the sales RPC fails", async () => {
  const { supabase } = reportClient(null, { message: "RPC unavailable" });
  const html = renderToStaticMarkup(await SalesAnalytics({ supabase, eventId }));

  expect(html).toContain('role="alert"');
  expect(html).toContain("Refresh the page");
  expect(html).not.toContain("Approved revenue");
  // "Could not load" is the warning color, never the danger one.
  expect(html).toContain("bg-warning-soft");
  expect(html).not.toContain("danger");
});

it("the overview says the load error in a quiet line: the page above already shows the banner", async () => {
  const { supabase } = reportClient(null, { message: "RPC unavailable" });
  const html = renderToStaticMarkup(await SalesAnalytics({ supabase, eventId, overview: true }));

  expect(html).toContain('id="sales-overview"');
  expect(html).toContain('role="alert"');
  expect(html).toContain("Refresh the page");
  expect(html).not.toContain("bg-warning-soft");
});
