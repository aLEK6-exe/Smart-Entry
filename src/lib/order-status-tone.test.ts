import { describe, expect, it } from "vitest";
import { ORDER_STATUSES } from "./order-status";
import { orderStatusTone } from "./order-status-tone";

describe("orderStatusTone", () => {
  it("gives every status a Daylight tone, and none the legacy cyan", () => {
    expect(ORDER_STATUSES.map((status) => orderStatusTone(status))).toEqual([
      "info",
      "warning",
      "success",
      "danger",
      "neutral",
      "neutral",
    ]);
  });

  it("is neutral for a status it does not know", () => {
    expect(orderStatusTone("refunded")).toBe("neutral");
    expect(orderStatusTone(null)).toBe("neutral");
  });
});
