import { describe, expect, it, vi } from "vitest";
import { isActivePath } from "@/lib/nav-match";
import { orgNavItems } from "./shell-nav";

// shell-nav only needs AppShell's item TYPE; the mock keeps next-intl's navigation (which the
// component file imports) out of this unit test.
vi.mock("@/i18n/navigation", () => ({ Link: () => null, usePathname: () => "/" }));

const labels = {
  overview: "Overview",
  events: "Events",
  orders: "Orders",
  tickets: "Tickets",
  analytics: "Analytics",
  team: "Team",
  settings: "Settings",
};
const names = (role: Parameters<typeof orgNavItems>[1]) => orgNavItems("acme", role, labels).map((item) => item.label);

describe("orgNavItems", () => {
  it("shows each role only the sections it can open", () => {
    expect(names("owner")).toEqual(["Overview", "Events", "Orders", "Tickets", "Analytics", "Team", "Settings"]);
    expect(names("manager")).toEqual(["Overview", "Events", "Orders", "Tickets", "Analytics", "Team"]);
    expect(names("payment_reviewer")).toEqual(["Events", "Orders"]);
    expect(names("door_staff")).toEqual(["Events"]);
    expect(names("rrpp")).toEqual(["Events"]);
  });

  it("starts with Overview, Events and Orders: the three the phone tab bar shows before More", () => {
    expect(names("owner").slice(0, 3)).toEqual(["Overview", "Events", "Orders"]);
  });

  it("each section has its own address under the organization", () => {
    const hrefs = Object.fromEntries(orgNavItems("acme", "owner", labels).map((item) => [item.label, item.href]));
    expect(hrefs).toEqual({
      Overview: "/dashboard/acme",
      Events: "/dashboard/acme/events",
      Orders: "/dashboard/acme/orders",
      Tickets: "/dashboard/acme/tickets",
      Analytics: "/dashboard/acme/analytics",
      Team: "/dashboard/acme/team",
      Settings: "/dashboard/acme/settings",
    });
  });

  it("the Overview is only the root address; the events item owns everything under /events", () => {
    const items = orgNavItems("acme", "owner", labels);
    const active = (pathname: string) => items.filter((item) => isActivePath(pathname, item)).map((item) => item.label);
    expect(active("/dashboard/acme")).toEqual(["Overview"]);
    expect(active("/dashboard/acme/events")).toEqual(["Events"]);
    expect(active("/dashboard/acme/events/7e4005b0-5bc2-4d42-8f2a-8329586bccbd/orders")).toEqual(["Events"]);
    expect(active("/dashboard/acme/orders")).toEqual(["Orders"]);
    expect(active("/dashboard/acme/tickets")).toEqual(["Tickets"]);
    expect(active("/dashboard/acme/analytics")).toEqual(["Analytics"]);
  });
});
