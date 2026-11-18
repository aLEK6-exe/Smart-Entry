import { describe, expect, it } from "vitest";
import {
  cleanHolderName,
  cleanTicketStructure,
  defaultDeliveryMode,
  holderFieldCount,
  mapStructureError,
  modePickerVisible,
  nameFieldsVisible,
  structureForDisplay,
  structurePeopleTotal,
  HOLDER_NAME_MAX,
  type StructureSettings,
} from "./ticket-structure";

// Both modes on, names optional: the table's defaults, and the shape every event had until EVT-10
// said otherwise.
const bothOptional: StructureSettings = { allowSeparate: true, allowGroup: true, recipientNames: "optional" };
const offEvent: StructureSettings = { allowSeparate: true, allowGroup: true, recipientNames: "off" };
const requiredEvent: StructureSettings = { allowSeparate: true, allowGroup: true, recipientNames: "required" };
const groupOnly: StructureSettings = { allowSeparate: false, allowGroup: true, recipientNames: "optional" };

describe("cleanHolderName", () => {
  it("collapses every run of whitespace and control characters into one space, edges gone", () => {
    expect(cleanHolderName("  Bo \t Paz ")).toBe("Bo Paz");
    expect(cleanHolderName("Luz\r\nPaz")).toBe("Luz Paz");
    expect(cleanHolderName("Ana\u00a0R.\u2003Paz")).toBe("Ana R. Paz");
    expect(cleanHolderName("Uno\x01dos\x7fTres")).toBe("Uno dos Tres");
  });

  it("cleans to empty exactly when nothing readable is left", () => {
    expect(cleanHolderName("")).toBe("");
    expect(cleanHolderName(" \t\r\n\u00a0")).toBe("");
  });
});

describe("cleanTicketStructure", () => {
  it("reads a separate line: the names cleaned, one per person, in the order sent", () => {
    const result = cleanTicketStructure(
      { quantity: 3, mode: "separate", names: ["  Bo ", "Luz\r\nPaz", "Cai"] },
      bothOptional,
    );
    expect(result).toEqual({ ok: true, line: { deliveryMode: "separate", holderNames: ["Bo", "Luz Paz", "Cai"] } });
  });

  it("reads a group line: one name for the whole pass", () => {
    const result = cleanTicketStructure(
      { quantity: 4, mode: "group", names: ["Familia Paz"] },
      bothOptional,
    );
    expect(result).toEqual({ ok: true, line: { deliveryMode: "group", holderNames: ["Familia Paz"] } });
  });

  it("a missing mode is 'separate' and missing names are none: the shape every order had until 2.6", () => {
    expect(cleanTicketStructure({ quantity: 2, mode: undefined, names: [] }, bothOptional)).toEqual({
      ok: true,
      line: { deliveryMode: "separate", holderNames: [] },
    });
  });

  it("drops blank names instead of sending them: the database's blank refusal and ORD-20's optional blanks both stay true", () => {
    const result = cleanTicketStructure(
      { quantity: 3, mode: "separate", names: ["Bo", "   ", "Cai", undefined, null] },
      bothOptional,
    );
    expect(result).toEqual({ ok: true, line: { deliveryMode: "separate", holderNames: ["Bo", "Cai"] } });
  });

  it("accepts a name of exactly 200 characters and refuses 201, counting code points", () => {
    const atLimit = "a".repeat(HOLDER_NAME_MAX);
    const overLimit = "a".repeat(HOLDER_NAME_MAX + 1);
    const emoji = "😀".repeat(HOLDER_NAME_MAX);
    expect(cleanTicketStructure({ quantity: 1, mode: "separate", names: [atLimit] }, bothOptional).ok).toBe(true);
    expect(cleanTicketStructure({ quantity: 1, mode: "separate", names: [emoji] }, bothOptional).ok).toBe(true);
    expect(cleanTicketStructure({ quantity: 1, mode: "separate", names: [overLimit] }, bothOptional)).toEqual({
      ok: false,
      error: "items_invalid",
    });
  });

  it("refuses a mode that is not exactly one of the two words, case included", () => {
    for (const mode of ["Group", "SEPARATE", "single", "", 2, {}]) {
      expect(cleanTicketStructure({ quantity: 2, mode, names: [] }, bothOptional)).toEqual({
        ok: false,
        error: "items_invalid",
      });
    }
  });

  it("refuses a group line of quantity 1: a line of one has no choice (ORD-19)", () => {
    expect(cleanTicketStructure({ quantity: 1, mode: "group", names: ["Bo"] }, bothOptional)).toEqual({
      ok: false,
      error: "items_invalid",
    });
  });

  it("refuses a non-string name: a crafted request is not a blank field", () => {
    expect(cleanTicketStructure({ quantity: 2, mode: "separate", names: [7] }, bothOptional)).toEqual({
      ok: false,
      error: "items_invalid",
    });
  });

  it("refuses the cardinality the table's own check forbids: over 1 for a group, over the quantity for separate", () => {
    expect(cleanTicketStructure({ quantity: 4, mode: "group", names: ["A", "B"] }, bothOptional)).toEqual({
      ok: false,
      error: "names_invalid",
    });
    expect(cleanTicketStructure({ quantity: 2, mode: "separate", names: ["A", "B", "C"] }, bothOptional)).toEqual({
      ok: false,
      error: "names_invalid",
    });
  });

  it("refuses the mode the event does not allow (EVT-10)", () => {
    expect(cleanTicketStructure({ quantity: 2, mode: "separate", names: [] }, groupOnly)).toEqual({
      ok: false,
      error: "delivery_mode_not_allowed",
    });
  });

  it("refuses any name at all on a names-off event", () => {
    expect(cleanTicketStructure({ quantity: 2, mode: "separate", names: ["Bo"] }, offEvent)).toEqual({
      ok: false,
      error: "names_invalid",
    });
    // And the same line without names is the legal shape such an event sells.
    expect(cleanTicketStructure({ quantity: 2, mode: "separate", names: [] }, offEvent).ok).toBe(true);
  });

  it("refuses a short names list on a names-required event: the quantity for separate, one for group", () => {
    expect(cleanTicketStructure({ quantity: 3, mode: "separate", names: ["Bo", "Cai"] }, requiredEvent)).toEqual({
      ok: false,
      error: "names_required",
    });
    expect(cleanTicketStructure({ quantity: 4, mode: "group", names: [] }, requiredEvent)).toEqual({
      ok: false,
      error: "names_required",
    });
    // A quantity-1 line owes exactly one name, and one is enough.
    expect(cleanTicketStructure({ quantity: 1, mode: "separate", names: [] }, requiredEvent)).toEqual({
      ok: false,
      error: "names_required",
    });
    expect(cleanTicketStructure({ quantity: 1, mode: "separate", names: ["Bo"] }, requiredEvent).ok).toBe(true);
  });

  it("reports Part 1's within-line order: shape before cardinality, cardinality before settings", () => {
    // A group of one (shape) carrying two names (cardinality): items_invalid wins.
    expect(cleanTicketStructure({ quantity: 1, mode: "group", names: ["A", "B"] }, bothOptional)).toEqual({
      ok: false,
      error: "items_invalid",
    });
    // A refused mode (settings) carrying an over-full list (cardinality): names_invalid wins.
    expect(cleanTicketStructure({ quantity: 4, mode: "group", names: ["A", "B"] }, groupOnly)).toEqual({
      ok: false,
      error: "names_invalid",
    });
    // A refused mode (settings) on a names-off event with a name: delivery_mode_not_allowed wins.
    expect(cleanTicketStructure({ quantity: 2, mode: "separate", names: ["Bo"] }, { ...groupOnly, recipientNames: "off" })).toEqual({
      ok: false,
      error: "delivery_mode_not_allowed",
    });
  });
});

describe("mapStructureError", () => {
  it("recognizes the three new words and nothing else", () => {
    expect(mapStructureError({ message: "names_invalid" })).toBe("names_invalid");
    expect(mapStructureError({ message: "names_required" })).toBe("names_required");
    expect(mapStructureError({ message: "delivery_mode_not_allowed" })).toBe("delivery_mode_not_allowed");
    expect(mapStructureError({ message: "items_invalid" })).toBeNull();
    expect(mapStructureError({ message: "sold out, sorry" })).toBeNull();
    expect(mapStructureError({ message: null, code: "23505" })).toBeNull();
  });
});

describe("structureForDisplay", () => {
  it("reads a separate line: one QR per person, the names as stored", () => {
    expect(
      structureForDisplay({
        typeName: "General",
        quantity: 3,
        deliveryMode: "separate",
        holderNames: ["Bo", "Cai", "Luz"],
      }),
    ).toEqual({
      typeName: "General",
      quantity: 3,
      mode: "separate",
      qrCount: 3,
      holderNames: ["Bo", "Cai", "Luz"],
    });
  });

  it("reads a group line: one QR admitting the whole pass", () => {
    expect(
      structureForDisplay({
        typeName: "General",
        quantity: 4,
        deliveryMode: "group",
        holderNames: ["Familia Paz"],
      }),
    ).toEqual({
      typeName: "General",
      quantity: 4,
      mode: "group",
      qrCount: 1,
      holderNames: ["Familia Paz"],
    });
  });

  it("reads the legacy shape: a missing mode is 'separate' and missing names are none", () => {
    expect(
      structureForDisplay({ typeName: "General", quantity: 2, deliveryMode: undefined, holderNames: undefined }),
    ).toEqual({
      typeName: "General",
      quantity: 2,
      mode: "separate",
      qrCount: 2,
      holderNames: [],
    });
    // The stored empty list ('{}') is the same row.
    expect(
      structureForDisplay({ typeName: "General", quantity: 2, deliveryMode: "separate", holderNames: [] }),
    ).toEqual({ typeName: "General", quantity: 2, mode: "separate", qrCount: 2, holderNames: [] });
  });

  it("refuses a quantity that is not a whole number of entries", () => {
    for (const quantity of [0, -1, 1.5, "3", null, Number.MAX_SAFE_INTEGER + 1]) {
      expect(
        structureForDisplay({ typeName: "G", quantity, deliveryMode: "separate", holderNames: [] }),
      ).toBeNull();
    }
  });

  it("refuses a mode that is not one of the two words", () => {
    expect(
      structureForDisplay({ typeName: "G", quantity: 2, deliveryMode: "Group", holderNames: [] }),
    ).toBeNull();
  });

  it("refuses names that are not stored names: not a list, not text, blank, two lines, or too long", () => {
    expect(structureForDisplay({ typeName: "G", quantity: 2, deliveryMode: "separate", holderNames: "Bo" })).toBeNull();
    expect(structureForDisplay({ typeName: "G", quantity: 2, deliveryMode: "separate", holderNames: [7] })).toBeNull();
    expect(structureForDisplay({ typeName: "G", quantity: 2, deliveryMode: "separate", holderNames: [""] })).toBeNull();
    expect(structureForDisplay({ typeName: "G", quantity: 2, deliveryMode: "separate", holderNames: ["Bo\nPaz"] })).toBeNull();
    expect(
      structureForDisplay({ typeName: "G", quantity: 2, deliveryMode: "separate", holderNames: ["a".repeat(201)] }),
    ).toBeNull();
    // Exactly 200 is a stored name.
    expect(
      structureForDisplay({ typeName: "G", quantity: 1, deliveryMode: "separate", holderNames: ["a".repeat(200)] }),
    ).not.toBeNull();
  });

  it("refuses a cardinality the table's own check forbids", () => {
    expect(structureForDisplay({ typeName: "G", quantity: 4, deliveryMode: "group", holderNames: ["A", "B"] })).toBeNull();
    expect(structureForDisplay({ typeName: "G", quantity: 2, deliveryMode: "separate", holderNames: ["A", "B", "C"] })).toBeNull();
    // Within the bounds is fine: fewer names than people is the honest half-named row.
    expect(
      structureForDisplay({ typeName: "G", quantity: 3, deliveryMode: "separate", holderNames: ["A"] }),
    ).not.toBeNull();
  });
});

describe("structurePeopleTotal", () => {
  it("counts people, never QR codes: 4 on a group pass plus 2 separate is 6", () => {
    const group = structureForDisplay({ typeName: "G", quantity: 4, deliveryMode: "group", holderNames: ["Paz"] });
    const separate = structureForDisplay({ typeName: "V", quantity: 2, deliveryMode: "separate", holderNames: ["A", "B"] });
    if (group === null || separate === null) throw new Error("the fixture lines must read");
    expect(structurePeopleTotal([group, separate])).toBe(6);
    expect(structurePeopleTotal([])).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The form side (Part 4): what the checkout form renders per line
// ---------------------------------------------------------------------------

describe("defaultDeliveryMode", () => {
  it("separate when the event allows it, the only other mode when it does not", () => {
    expect(defaultDeliveryMode(bothOptional)).toBe("separate");
    expect(defaultDeliveryMode(groupOnly)).toBe("group");
  });
});

describe("holderFieldCount", () => {
  it("one field per person for separate, one for a group pass", () => {
    expect(holderFieldCount("separate", 4)).toBe(4);
    expect(holderFieldCount("group", 4)).toBe(1);
  });

  it("a line of one person still gets its one field: a names-required event demands it", () => {
    expect(holderFieldCount("separate", 1)).toBe(1);
  });
});

describe("modePickerVisible", () => {
  it("a choice exists only when both modes are allowed and the line has more than one person", () => {
    expect(modePickerVisible(4, bothOptional)).toBe(true);
    expect(modePickerVisible(1, bothOptional)).toBe(false);
    expect(modePickerVisible(0, bothOptional)).toBe(false);
  });

  it("no picker on a one-mode event: the field set is forced, not asked", () => {
    expect(modePickerVisible(4, groupOnly)).toBe(false);
    expect(modePickerVisible(4, { allowSeparate: true, allowGroup: false, recipientNames: "optional" })).toBe(false);
  });
});

describe("nameFieldsVisible", () => {
  it("never on a names-off event, for every chosen line otherwise (ORD-20)", () => {
    expect(nameFieldsVisible(4, bothOptional)).toBe(true);
    expect(nameFieldsVisible(1, bothOptional)).toBe(true);
    expect(nameFieldsVisible(4, offEvent)).toBe(false);
    expect(nameFieldsVisible(1, offEvent)).toBe(false);
    expect(nameFieldsVisible(0, bothOptional)).toBe(false);
  });
});
