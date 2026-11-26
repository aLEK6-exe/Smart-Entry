import { describe, expect, it } from "vitest";
import { eventTabs, type EventTabsInput } from "./event-tabs";

const BASE = "/dashboard/acme/events/1";
const labels = {
  overview: "Overview",
  orders: "Orders",
  tickets: "Tickets",
  mySales: "My sales",
  analytics: "Analytics",
  commissions: "Commissions",
  audit: "Activity",
  settings: "Settings",
};

function tabs(overrides: Partial<EventTabsInput>) {
  return eventTabs({
    base: BASE,
    role: "owner",
    status: "published",
    canReadAnalytics: true,
    awaiting: null,
    labels,
    ...overrides,
  });
}
const names = (overrides: Partial<EventTabsInput>) => tabs(overrides).map((tab) => tab.label);

describe("eventTabs", () => {
  it("an owner and a manager see every section but My sales", () => {
    const all = ["Overview", "Orders", "Tickets", "Analytics", "Commissions", "Activity", "Settings"];
    expect(names({ role: "owner" })).toEqual(all);
    expect(names({ role: "manager" })).toEqual(all);
  });

  it("a payment reviewer sees only the orders", () => {
    expect(names({ role: "payment_reviewer", canReadAnalytics: false })).toEqual(["Orders"]);
  });

  it("door staff see no tab", () => {
    expect(names({ role: "door_staff", canReadAnalytics: false })).toEqual([]);
  });

  it("a promoter sees their sales and commissions, and nothing of a draft", () => {
    expect(names({ role: "rrpp", canReadAnalytics: false })).toEqual(["My sales", "Commissions"]);
    expect(names({ role: "rrpp", canReadAnalytics: false, status: "draft" })).toEqual([]);
  });

  it("a platform admin the database vouched for sees the two read-only sections", () => {
    expect(names({ role: null, canReadAnalytics: true })).toEqual(["Overview", "Analytics"]);
    expect(names({ role: null, canReadAnalytics: false })).toEqual([]);
  });

  it("the overview is the event's own address, exactly; the others are under it", () => {
    const [overview, orders] = tabs({ awaiting: 4 });
    expect(overview).toEqual({ href: BASE, label: "Overview", exact: true });
    expect(orders).toEqual({ href: `${BASE}/orders`, label: "Orders", count: 4 });
  });

  it("the promoter's pages are not prefetched, as their links never were", () => {
    const [sales, commissions] = tabs({ role: "rrpp", canReadAnalytics: false });
    expect(sales?.prefetch).toBe(false);
    expect(commissions?.prefetch).toBe(false);
  });
});
