// 3.3 Part 2: tests of the entry sheet (src/app/scan/entry-sheet.tsx) — SCN-21's shape
// ("N of M used · R left", the stepper's bounds, the two quick buttons), SCN-24's cap as the
// clamp, DECISION 6's single "Admit" when one entry is left, the amber variant, and UX-04's
// ≥ 56 px targets. Rendered to a string the way ui.test.ts does; nothing here needs a browser.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EntrySheet, clampCount, sheetView, type SheetOutcome } from "./entry-sheet";

const INFO = { typeName: "General", holder: "Ana", perk: "Side stage" as string | null };

function entrySheet(partial: { used: number; allowance: number }): SheetOutcome {
  return { kind: "entry_sheet", ticketId: "t1", eventId: "e1", info: INFO, ...partial };
}

function notInPack(partial: { used: number; allowance: number }): SheetOutcome {
  return { kind: "not_in_pack", ticketId: "t2", eventId: "e1", ...partial };
}

function html(outcome: SheetOutcome): string {
  // React's static markup separates adjacent text children with <!-- --> markers; stripping
  // them lets the tests read the sheet the way a human does.
  return renderToStaticMarkup(
    createElement(EntrySheet, { outcome, onAdmit: () => undefined, onCancel: () => undefined }),
  ).replaceAll("<!-- -->", "");
}

function buttons(markup: string): string[] {
  return [...markup.matchAll(/<button[^>]*>/g)].map((match) => match[0]);
}

describe("sheetView", () => {
  it("reads the pack's own words for a green sheet", () => {
    expect(sheetView(entrySheet({ used: 2, allowance: 4 }))).toEqual({
      amber: false,
      holder: "Ana",
      typeName: "General",
      perk: "Side stage",
      used: 2,
      allowance: 4,
      left: 2,
    });
  });

  it("reads the amber sheet as what it is: no holder, type or perk, the device's own count", () => {
    expect(sheetView(notInPack({ used: 1, allowance: 4 }))).toEqual({
      amber: true,
      holder: null,
      typeName: null,
      perk: null,
      used: 1,
      allowance: 4,
      left: 3,
    });
  });
});

describe("clampCount (SCN-24: never more than the scanner believes is left)", () => {
  it("stays inside 1..left and pulls every bad input home", () => {
    expect(clampCount(2, 4)).toBe(2);
    expect(clampCount(0, 4)).toBe(1);
    expect(clampCount(9, 4)).toBe(4);
    expect(clampCount(2.5, 4)).toBe(1);
    expect(clampCount(1, 0)).toBe(1);
  });
});

describe("the sheet with 2+ left (SCN-21)", () => {
  const markup = html(entrySheet({ used: 2, allowance: 4 }));

  it("shows holder, type, perk and the count line", () => {
    expect(markup).toContain("ENTRIES");
    expect(markup).toContain("Ana · General · Side stage");
    expect(markup).toContain("2 of 4 used · 2 left");
  });

  it("shows the stepper, the count pop, and the two quick buttons", () => {
    expect(markup).toContain("sheet-count-pop");
    expect(markup).toContain(">−<");
    expect(markup).toContain(">+<");
    expect(markup).toContain(">1</span>");
    expect(markup).toContain("Admit 1");
    expect(markup).toContain("Admit all remaining (2)");
    expect(markup).toContain("Cancel");
  });

  it("has exactly one 'Admit 1' — the stepper's confirm appears only past a deliberate step", () => {
    // The hand test's catch: a primary "Admit 1" beside the quick "Admit 1" was two buttons
    // with the same word. The primary now exists only when the stepper leaves 1, so the
    // initial sheet is exactly SCN-21's shape and never ambiguous.
    expect(markup.match(/>Admit 1</g)).toHaveLength(1);
  });

  it("gives every target at least 56 px (UX-04)", () => {
    const targets = buttons(markup);
    expect(targets.length).toBeGreaterThanOrEqual(5);
    for (const target of targets) {
      expect(target).toMatch(/class="[^"]*(min-h-14|h-16)[^"]*"/);
    }
  });
});

describe("the amber sheet (DECISION 6)", () => {
  it("warns in the pack's own words and counts from this phone's log alone", () => {
    const markup = html(notInPack({ used: 1, allowance: 4 }));
    expect(markup).toContain("NOT IN PACK");
    expect(markup).toContain("1 of 4 used · 3 left");
    expect(markup).toContain("Look at the party in front of you before admitting");
    // No holder or type: the pack cannot vouch for them, so the sheet must not invent any.
    expect(markup).not.toContain("Ana");
  });
});

describe("the one-entry sheet (DECISION 6: 'Admit' for a 1-entry ticket)", () => {
  const markup = html(notInPack({ used: 0, allowance: 1 }));

  it("offers a single Admit — nothing to choose", () => {
    expect(markup).toContain(">Admit</button>");
    expect(markup).not.toContain("Admit 1");
    expect(markup).not.toContain("Admit all remaining");
    expect(markup).not.toContain("sheet-count-pop");
    expect(markup).toContain("0 of 1 used · 1 left");
  });
});
