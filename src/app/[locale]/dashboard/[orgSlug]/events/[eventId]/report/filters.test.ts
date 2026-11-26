import { expect, it } from "vitest";
import { doorArgs, historyArgs, readReportFilters, reportQuery } from "./filters";

const EVENT = "10000000-0000-4000-8000-000000000001";
const DEVICE = "10000000-0000-4000-8000-000000000002";

it("uses the event timezone and keeps the scope identical for history and CSV links", () => {
  const { filters, rangeInvalid } = readReportFilters({
    from: "2026-11-25T20:00", to: "2026-11-26T01:00", gate: " North ",
    device: DEVICE, q: " Ticket ", result: "rejected",
    before: "2026-11-26T01:00:00.123456Z", beforeId: EVENT,
  }, "America/Asuncion");

  expect(rangeInvalid).toBe(false);
  const args = doorArgs(EVENT, filters);
  expect(args).toEqual({
    p_event: EVENT, p_from: "2026-11-25T23:00:00.000Z", p_to: "2026-11-26T04:00:00.000Z",
    p_gate: "North", p_device: DEVICE,
  });
  expect(historyArgs(EVENT, filters)).toMatchObject({
    ...args, p_query: "Ticket", p_result: "rejected", p_before: "2026-11-26T01:00:00.123456Z",
  });
  const query = reportQuery(filters);
  expect(query.get("from")).toBe("2026-11-25T20:00");
  expect(query.get("to")).toBe("2026-11-26T01:00");
  expect(query.get("before")).toBeNull();
  expect(readReportFilters(Object.fromEntries(query), "America/Asuncion").filters)
    .toMatchObject({ ...filters, before: null, beforeId: null });
});

it("flags a backwards range and never silently shifts a nonexistent local time", () => {
  expect(readReportFilters({ from: "2026-11-26T01:00", to: "2026-11-25T20:00" }, "UTC").rangeInvalid).toBe(true);
  expect(readReportFilters({ from: "2026-03-08T02:30" }, "America/New_York").rangeInvalid).toBe(true);
});
