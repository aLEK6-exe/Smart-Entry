import { describe, expect, it } from "vitest";
import { isMigratedRoute } from "./migrated-routes";

describe("isMigratedRoute", () => {
  it("the events list and an event's overview are migrated", () => {
    expect(isMigratedRoute([])).toBe(true);
    expect(isMigratedRoute(["events", "7e4005b0-5bc2-4d42-8f2a-8329586bccbd"])).toBe(true);
  });

  it("every other page still shows its legacy look", () => {
    expect(isMigratedRoute(["team"])).toBe(false);
    expect(isMigratedRoute(["settings"])).toBe(false);
    expect(isMigratedRoute(["events", "new"])).toBe(false);
    expect(isMigratedRoute(["events", "7e4005b0-5bc2-4d42-8f2a-8329586bccbd", "orders"])).toBe(false);
    expect(isMigratedRoute(["events", "7e4005b0-5bc2-4d42-8f2a-8329586bccbd", "orders", "new"])).toBe(false);
  });
});
