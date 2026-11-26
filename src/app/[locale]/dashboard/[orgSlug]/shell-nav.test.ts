import { describe, expect, it, vi } from "vitest";
import { orgNavItems } from "./shell-nav";

// shell-nav only needs AppShell's item TYPE; the mock keeps next-intl's navigation (which the
// component file imports) out of this unit test.
vi.mock("@/i18n/navigation", () => ({ Link: () => null, usePathname: () => "/" }));

const labels = { events: "Events", team: "Team", settings: "Settings" };
const names = (role: Parameters<typeof orgNavItems>[1]) => orgNavItems("acme", role, labels).map((item) => item.label);

describe("orgNavItems", () => {
  it("shows each role only the sections it can open", () => {
    expect(names("owner")).toEqual(["Events", "Team", "Settings"]);
    expect(names("manager")).toEqual(["Events", "Team"]);
    expect(names("payment_reviewer")).toEqual(["Events"]);
    expect(names("door_staff")).toEqual(["Events"]);
    expect(names("rrpp")).toEqual(["Events"]);
  });

  it("the events item is the organization's root and also owns everything under /events", () => {
    const [events, team] = orgNavItems("acme", "owner", labels);
    expect(events).toEqual({
      href: "/dashboard/acme",
      label: "Events",
      icon: "calendar",
      exact: true,
      also: ["/dashboard/acme/events"],
    });
    expect(team?.href).toBe("/dashboard/acme/team");
  });
});
