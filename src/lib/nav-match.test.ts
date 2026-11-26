import { describe, expect, it } from "vitest";
import { isActivePath } from "./nav-match";

describe("isActivePath", () => {
  it("matches the item's own address and everything under it", () => {
    expect(isActivePath("/dashboard/acme/team", { href: "/dashboard/acme/team" })).toBe(true);
    expect(isActivePath("/dashboard/acme/team/invite", { href: "/dashboard/acme/team" })).toBe(true);
    expect(isActivePath("/dashboard/acme/teams", { href: "/dashboard/acme/team" })).toBe(false);
    expect(isActivePath("/dashboard/acme", { href: "/dashboard/acme/team" })).toBe(false);
  });

  it("exact matches only the address itself", () => {
    const item = { href: "/dashboard/acme", exact: true };
    expect(isActivePath("/dashboard/acme", item)).toBe(true);
    expect(isActivePath("/dashboard/acme/team", item)).toBe(false);
  });

  it("also adds other sections that count as this item", () => {
    const events = { href: "/dashboard/acme", exact: true, also: ["/dashboard/acme/events"] };
    expect(isActivePath("/dashboard/acme/events/123/orders", events)).toBe(true);
    expect(isActivePath("/dashboard/acme/team", events)).toBe(false);
  });

  it("ignores a trailing slash", () => {
    expect(isActivePath("/dashboard/acme/", { href: "/dashboard/acme", exact: true })).toBe(true);
  });
});
