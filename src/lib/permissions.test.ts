import { describe, expect, it } from "vitest";
import { can, ORG_ROLES, type Capability, type OrgRole } from "./permissions";

// Independent copy of requirements §3.1. Columns: Admin, Owner, Manager, Reviewer, Door, RRPP.
// 1 = allowed. Door staff manual admit is conditional and tested separately.
const MATRIX: Array<[Capability, 0 | 1, 0 | 1, 0 | 1, 0 | 1, 0 | 1, 0 | 1]> = [
  ["manage_organization", 1, 1, 0, 0, 0, 0],
  ["manage_team", 1, 1, 1, 0, 0, 0], // Manager follows §3 ("manages the team except ownership")
  ["manage_events", 1, 1, 1, 0, 0, 0],
  ["view_orders", 1, 1, 1, 1, 0, 0],
  ["view_audit_log", 1, 1, 1, 0, 0, 0], // The audit read policy's own set (schema v0)
  ["review_payments", 0, 1, 1, 1, 0, 0],
  ["create_comp_orders", 0, 1, 1, 0, 0, 0],
  ["void_tickets", 0, 1, 1, 0, 0, 0],
  ["view_event_dashboard", 1, 1, 1, 0, 0, 0],
  ["view_analytics", 1, 1, 1, 0, 0, 0],
  ["resolve_alerts", 0, 1, 1, 0, 0, 0],
  ["view_own_sales", 0, 0, 0, 0, 0, 1],
  ["scan_tickets", 0, 1, 1, 0, 1, 0],
  ["manual_admit", 0, 1, 1, 0, 0, 0],
  ["export_data", 0, 1, 1, 0, 0, 0],
  ["unlist_event", 1, 0, 0, 0, 0, 0],
];

const ROLE_COLUMNS: OrgRole[] = ["owner", "manager", "payment_reviewer", "door_staff", "rrpp"];

describe("permission matrix", () => {
  for (const [capability, admin, ...roleFlags] of MATRIX) {
    it(capability, () => {
      expect(can({ platformAdmin: true }, capability)).toBe(admin === 1);
      ROLE_COLUMNS.forEach((role, index) => {
        expect(can({ role }, capability), `${role} / ${capability}`).toBe(roleFlags[index] === 1);
      });
    });
  }

  it("covers every role", () => {
    expect([...ORG_ROLES].sort()).toEqual([...ROLE_COLUMNS].sort());
  });

  it("door staff manual admit needs the event setting", () => {
    expect(can({ role: "door_staff" }, "manual_admit")).toBe(false);
    expect(can({ role: "door_staff" }, "manual_admit", { doorManualAdmit: false })).toBe(false);
    expect(can({ role: "door_staff" }, "manual_admit", { doorManualAdmit: true })).toBe(true);
  });

  it("a user with no role can do nothing", () => {
    expect(can({}, "scan_tickets")).toBe(false);
    expect(can({ role: null }, "view_orders")).toBe(false);
  });

  it("platform admin plus a role combines both", () => {
    expect(can({ platformAdmin: true, role: "payment_reviewer" }, "review_payments")).toBe(true);
    expect(can({ platformAdmin: true, role: "rrpp" }, "unlist_event")).toBe(true);
  });
});
