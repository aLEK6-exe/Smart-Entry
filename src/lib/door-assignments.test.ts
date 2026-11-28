import { describe, expect, it } from "vitest";
import {
  ASSIGNED_FIELD,
  GATE_MAX_LENGTH,
  assignmentChanges,
  cleanGate,
  gateField,
  hasChanges,
  readDoorAssignmentsForm,
} from "./door-assignments";

const ANA = "11111111-1111-4111-8111-111111111111";
const BETO = "22222222-2222-4222-8222-222222222222";
const CARO = "33333333-3333-4333-8333-333333333333";

function form(entries: [string, string][]): FormData {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

describe("cleanGate", () => {
  it("trims, joins inner spaces, and turns blank into no gate", () => {
    expect(cleanGate("  Puerta   A ")).toBe("Puerta A");
    expect(cleanGate("   ")).toBeNull();
    expect(cleanGate("")).toBeNull();
    expect(cleanGate(null)).toBeNull();
    expect(cleanGate(new Blob())).toBeNull();
  });
});

describe("readDoorAssignmentsForm", () => {
  it("reads the chosen members with their gates", () => {
    const result = readDoorAssignmentsForm(
      form([
        [ASSIGNED_FIELD, ANA],
        [gateField(ANA), " Puerta A "],
        [ASSIGNED_FIELD, BETO],
        [gateField(BETO), ""],
        // Caro has a gate typed but is not chosen: she is not assigned.
        [gateField(CARO), "VIP"],
      ]),
      [ANA, BETO, CARO],
    );
    expect(result).toEqual({
      ok: true,
      assignments: new Map([
        [ANA, "Puerta A"],
        [BETO, null],
      ]),
    });
  });

  it("drops anyone who is not door staff of the organization", () => {
    const result = readDoorAssignmentsForm(
      form([
        [ASSIGNED_FIELD, ANA],
        [ASSIGNED_FIELD, CARO],
        [ASSIGNED_FIELD, "not-an-id"],
      ]),
      [ANA],
    );
    expect(result).toEqual({ ok: true, assignments: new Map([[ANA, null]]) });
  });

  it("counts a member named twice once, with the first gate", () => {
    const result = readDoorAssignmentsForm(
      form([
        [ASSIGNED_FIELD, ANA],
        [ASSIGNED_FIELD, ANA],
        [gateField(ANA), "Norte"],
      ]),
      [ANA],
    );
    expect(result).toEqual({ ok: true, assignments: new Map([[ANA, "Norte"]]) });
  });

  it("an empty form means nobody is assigned", () => {
    expect(readDoorAssignmentsForm(form([]), [ANA])).toEqual({ ok: true, assignments: new Map() });
  });

  it("refuses a gate name that is too long, and accepts one at the limit", () => {
    const atLimit = "x".repeat(GATE_MAX_LENGTH);
    expect(
      readDoorAssignmentsForm(form([[ASSIGNED_FIELD, ANA], [gateField(ANA), atLimit]]), [ANA]),
    ).toEqual({ ok: true, assignments: new Map([[ANA, atLimit]]) });
    expect(
      readDoorAssignmentsForm(form([[ASSIGNED_FIELD, ANA], [gateField(ANA), `${atLimit}x`]]), [ANA]),
    ).toEqual({ ok: false, error: "gate_too_long" });
  });

  it("does not judge the gate of someone who is not chosen", () => {
    const tooLong = "x".repeat(GATE_MAX_LENGTH + 1);
    expect(readDoorAssignmentsForm(form([[gateField(ANA), tooLong]]), [ANA])).toEqual({
      ok: true,
      assignments: new Map(),
    });
  });
});

describe("assignmentChanges", () => {
  it("adds, changes the gate and removes, and leaves the rest alone", () => {
    const current = new Map<string, string | null>([
      [ANA, "Puerta A"],
      [BETO, null],
      [CARO, "VIP"],
    ]);
    const wanted = new Map<string, string | null>([
      [ANA, "Puerta A"], // unchanged
      [BETO, "Puerta B"], // gate set
      ["new", null], // added
    ]);
    const changes = assignmentChanges(current, wanted);
    expect(changes).toEqual({
      add: [{ membershipId: "new", gate: null }],
      regate: [{ membershipId: BETO, gate: "Puerta B" }],
      remove: [CARO],
    });
    expect(hasChanges(changes)).toBe(true);
  });

  it("clearing a gate is a change", () => {
    const changes = assignmentChanges(new Map([[ANA, "Puerta A"]]), new Map([[ANA, null]]));
    expect(changes.regate).toEqual([{ membershipId: ANA, gate: null }]);
  });

  it("the same assignments mean nothing to write", () => {
    const same = new Map<string, string | null>([[ANA, null]]);
    const changes = assignmentChanges(same, new Map(same));
    expect(changes).toEqual({ add: [], regate: [], remove: [] });
    expect(hasChanges(changes)).toBe(false);
  });
});
