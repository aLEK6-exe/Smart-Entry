import { describe, expect, it } from "vitest";
import { orgRootRedirect } from "./org-home";

describe("orgRootRedirect", () => {
  it("keeps the people who may see analytics on the Overview", () => {
    expect(orgRootRedirect("owner")).toBeNull();
    expect(orgRootRedirect("manager")).toBeNull();
  });

  it("sends a payment reviewer to Orders", () => {
    expect(orgRootRedirect("payment_reviewer")).toBe("orders");
  });

  it("sends a promoter and a door staff member to Events", () => {
    expect(orgRootRedirect("rrpp")).toBe("events");
    expect(orgRootRedirect("door_staff")).toBe("events");
  });
});
