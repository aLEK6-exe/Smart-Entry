import { describe, expect, it } from "vitest";
import {
  PICKS_PARAM,
  encodePicks,
  firstQuantity,
  pickedEntries,
  quantityOptions,
  readPicks,
  stepQuantity,
  withPicks,
  type PickableType,
} from "./ticket-picks";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const general: PickableType = { id: A, minPerOrder: 1, maxSelectable: 4 };
const table: PickableType = { id: B, minPerOrder: 4, maxSelectable: 6 };

describe("quantityOptions", () => {
  it("offers 0, then the minimum up to the most one order may take", () => {
    expect(quantityOptions(general, true)).toEqual([0, 1, 2, 3, 4]);
    expect(quantityOptions(table, true)).toEqual([0, 4, 5, 6]);
  });

  it("a group-only event offers no quantity 1: a pass of one is not a thing", () => {
    expect(firstQuantity(general, false)).toBe(2);
    expect(quantityOptions(general, false)).toEqual([0, 2, 3, 4]);
    expect(quantityOptions(table, false)).toEqual([0, 4, 5, 6]);
  });

  it("offers only 0 when nothing above zero fits", () => {
    expect(quantityOptions({ id: A, minPerOrder: 1, maxSelectable: 1 }, false)).toEqual([0]);
  });
});

describe("stepQuantity", () => {
  it("+ from 0 lands on the first quantity, and − from it lands back on 0", () => {
    expect(stepQuantity(table, true, 0, 1)).toBe(4);
    expect(stepQuantity(table, true, 4, -1)).toBe(0);
    expect(stepQuantity(general, false, 0, 1)).toBe(2);
    expect(stepQuantity(general, false, 2, -1)).toBe(0);
  });

  it("walks one quantity at a time in between", () => {
    expect(stepQuantity(general, true, 2, 1)).toBe(3);
    expect(stepQuantity(general, true, 2, -1)).toBe(1);
  });

  it("stays where it is at either end", () => {
    expect(stepQuantity(general, true, 0, -1)).toBe(0);
    expect(stepQuantity(general, true, 4, 1)).toBe(4);
  });

  it("treats a quantity the type does not offer as the nearest one below it", () => {
    expect(stepQuantity(table, true, 2, 1)).toBe(4);
    expect(stepQuantity(table, true, 99, -1)).toBe(5);
  });
});

describe("encodePicks and withPicks", () => {
  it("writes one part per picked type and leaves out the rest", () => {
    expect(encodePicks({ [A]: 2, [B]: 0 })).toBe(`${A}.2`);
    expect(encodePicks({ [A]: 2, [B]: 4 })).toBe(`${A}.2_${B}.4`);
    expect(encodePicks({})).toBe("");
  });

  it("writes nothing that is not a type id and a whole number above zero", () => {
    expect(encodePicks({ "not-an-id": 2, [A]: 1.5, [B]: -1 })).toBe("");
  });

  it("adds the picks to a path, after whatever query it already has", () => {
    expect(withPicks("/e/noche/checkout", { [A]: 2 })).toBe(`/e/noche/checkout?${PICKS_PARAM}=${A}.2`);
    expect(withPicks("/e/noche/checkout?r=ana", { [A]: 2 })).toBe(`/e/noche/checkout?r=ana&${PICKS_PARAM}=${A}.2`);
    expect(withPicks("/e/noche/checkout", {})).toBe("/e/noche/checkout");
  });
});

describe("readPicks", () => {
  const types = [general, table];

  it("reads back what encodePicks wrote", () => {
    expect(readPicks(encodePicks({ [A]: 2, [B]: 4 }), types, true)).toEqual({ [A]: 2, [B]: 4 });
  });

  it("drops a type that is not on sale on this page, and anything malformed", () => {
    const other = "33333333-3333-4333-8333-333333333333";
    expect(readPicks(`${other}.2_${A}.1`, types, true)).toEqual({ [A]: 1 });
    expect(readPicks(`${A}.0_${B}.x_garbage_${A}`, types, true)).toEqual({});
    expect(readPicks(`${A}.-2`, types, true)).toEqual({});
  });

  it("keeps the first of a repeated type", () => {
    expect(readPicks(`${A}.2_${A}.4`, types, true)).toEqual({ [A]: 2 });
  });

  it("moves a quantity the type does not offer now to the nearest one it does", () => {
    expect(readPicks(`${A}.9`, types, true)).toEqual({ [A]: 4 });
    expect(readPicks(`${B}.1`, types, true)).toEqual({ [B]: 4 });
    expect(readPicks(`${A}.1`, types, false)).toEqual({ [A]: 2 });
  });

  it("drops a type that offers nothing above zero", () => {
    expect(readPicks(`${A}.1`, [{ id: A, minPerOrder: 1, maxSelectable: 1 }], false)).toEqual({});
  });

  it("answers nothing for what is not one address value", () => {
    expect(readPicks(undefined, types, true)).toEqual({});
    expect(readPicks([`${A}.2`], types, true)).toEqual({});
    expect(readPicks(`${A}.2_`.repeat(200), types, true)).toEqual({});
  });

  it("accepts an upper-case id, as an address may be retyped", () => {
    expect(readPicks(`${A.toUpperCase()}.2`, types, true)).toEqual({ [A]: 2 });
  });
});

describe("pickedEntries", () => {
  it("adds up the quantities", () => {
    expect(pickedEntries({ [A]: 2, [B]: 4 })).toBe(6);
    expect(pickedEntries({})).toBe(0);
  });
});
