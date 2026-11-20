import { describe, expect, it } from "vitest";
import { AUDIT_PAGE_SIZE, readAuditLogRows, type AuditLogEntry } from "./audit-log";

// The audit view's reader (2.9 Part 6): what list_audit_log answers, read skeptically. The
// DOOR's behavior (the gate, the 50-row page, the cursor, the keys-only metadata) is pinned by
// supabase/tests/database/list_audit_log.test.sql; these tests pin the READER's side of the
// bargain — the all-or-nothing rule above all.

const TYPE_A = "0a000000-0000-4000-8000-00000000000a";

/** One row exactly as the door returns it, overridable per case. */
function makeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    audit_id: 7,
    audit_created_at: "2026-11-19T12:00:00.000Z",
    audit_actor_email: "owner@hand.test",
    audit_action: "order.approved",
    audit_entity: "order",
    audit_entity_id: TYPE_A,
    audit_metadata_keys: ["source", "tickets_issued"],
    ...overrides,
  };
}

const READ_ROW: AuditLogEntry = {
  id: 7,
  createdAt: "2026-11-19T12:00:00.000Z",
  actorEmail: "owner@hand.test",
  action: "order.approved",
  entity: "order",
  entityId: TYPE_A,
  metadataKeys: ["source", "tickets_issued"],
};

describe("readAuditLogRows", () => {
  it("reads a full row exactly, keys as the door sorted them", () => {
    expect(readAuditLogRows([makeRow()])).toEqual([READ_ROW]);
  });

  it("reads a system row (null actor) as a null e-mail, and a touchless row as a null id", () => {
    expect(
      readAuditLogRows([makeRow({ audit_actor_email: null, audit_entity_id: null, audit_metadata_keys: [] })]),
    ).toEqual([{ ...READ_ROW, actorEmail: null, entityId: null, metadataKeys: [] }]);
  });

  it("answers an empty list as an empty trail, not as a failure", () => {
    expect(readAuditLogRows([])).toEqual([]);
  });

  it("answers null for anything that is not an array of rows", () => {
    expect(readAuditLogRows(null)).toBeNull();
    expect(readAuditLogRows("ok")).toBeNull();
    expect(readAuditLogRows({})).toBeNull();
  });

  it("answers null when ANY row cannot be vouched for — all-or-nothing, like the queue's read", () => {
    const cases: Record<string, unknown>[] = [
      // An id that is not a safe positive integer.
      { ...makeRow(), audit_id: "7" },
      { ...makeRow(), audit_id: 0 },
      { ...makeRow(), audit_id: 1.5 },
      // A clock that is not a clock.
      { ...makeRow(), audit_created_at: "not a date" },
      { ...makeRow(), audit_created_at: 1732000000 },
      // An e-mail that is neither null nor a word.
      { ...makeRow(), audit_actor_email: "" },
      { ...makeRow(), audit_actor_email: 42 },
      // An action or entity that is not one plain line.
      { ...makeRow(), audit_action: "order.approved\n" },
      { ...makeRow(), audit_action: "" },
      { ...makeRow(), audit_entity: "" },
      // An entity id that is not a uuid.
      { ...makeRow(), audit_entity_id: "not-a-uuid" },
      // Metadata keys that are not a list of plain words.
      { ...makeRow(), audit_metadata_keys: "source" },
      { ...makeRow(), audit_metadata_keys: ["ok", ""] },
      { ...makeRow(), audit_metadata_keys: ["ok", 7] },
    ];
    for (const bad of cases) {
      expect(readAuditLogRows([makeRow(), bad]), JSON.stringify(bad)).toBeNull();
    }
  });

  it("pins the page size both sides share: 50, the door's own LIMIT", () => {
    // The "cargar más" rule (a full page came back → there may be more) only tells the truth if
    // this number is the migration's number — audit-log-sql.test.ts pins the other side.
    expect(AUDIT_PAGE_SIZE).toBe(50);
  });
});
