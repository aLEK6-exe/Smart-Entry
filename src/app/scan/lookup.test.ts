// 3.5 Part 2: tests of the manual lookup panel (src/app/scan/lookup.tsx) — SCN-09's row shape
// (holder · type · N of M used, a voided badge), the honest no-matches note, the search form
// and the Close target. Rendered to a string the way entry-sheet.test.ts does; the panel is
// the dumb half — the ladder, the sheet and the log are the parent's roads, so nothing here
// needs a browser.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LookupPanel, type LookupRow } from "./lookup";

const ROWS: LookupRow[] = [
  { ticketId: "t1", holder: "Ana Maria Lopez", typeName: "General", used: 0, entries: 1, voided: false },
  { ticketId: "t2", holder: "Familia Gonzalez", typeName: "General", used: 1, entries: 4, voided: false },
  { ticketId: "t3", holder: "Bo Perez", typeName: "VIP", used: 1, entries: 1, voided: true },
];

function html(rows: readonly LookupRow[], note: string | null = null): string {
  // React's static markup separates adjacent text children with <!-- --> markers; stripping
  // them lets the tests read the panel the way a human does.
  return renderToStaticMarkup(
    createElement(LookupPanel, {
      rows,
      note,
      onSearch: () => undefined,
      onPick: () => undefined,
      onClose: () => undefined,
    }),
  ).replaceAll("<!-- -->", "");
}

describe("LookupPanel (SCN-09's rows)", () => {
  it("lists each match as holder · type · N of M used, in the pack's order", () => {
    const markup = html(ROWS);
    expect(markup).toContain("Ana Maria Lopez");
    expect(markup).toContain("0 of 1 used");
    expect(markup).toContain("1 of 4 used");
    expect(markup).toContain("General");
    expect(markup).toContain("VIP");
  });

  it("badges the voided match — the revocation list rides the rows", () => {
    const markup = html(ROWS);
    expect(markup).toContain("VOIDED");
    expect(markup.match(/VOIDED/g)).toHaveLength(1);
  });

  it("says the pack is the whole world and that a typed code answers like the camera", () => {
    const markup = html(ROWS);
    expect(markup).toContain("this search works offline");
    expect(markup).toContain("exactly what the camera would have said");
  });

  it("shows the honest no-matches note when the parent says so", () => {
    const markup = html([], "No matches — try the holder's full name, or the order reference from the buyer's e-mail.");
    expect(markup).toContain("No matches");
  });

  it("carries the search form (the one box for all three handles) and the Close target", () => {
    const markup = html(ROWS);
    expect(markup).toContain('type="search"');
    expect(markup).toContain('placeholder="Holder name · order reference · ticket code"');
    expect(markup).toContain(">Search</button>");
    expect(markup).toContain(">Close</button>");
  });

  it("gives every row target at least 56 px (UX-04)", () => {
    const markup = html(ROWS);
    const buttons = [...markup.matchAll(/<(button|input)[^>]*>/g)].map((match) => match[0]);
    for (const target of buttons) {
      if (target.startsWith("<input")) continue; // the text field is a field, not a target
      expect(target).toMatch(/class="[^"]*min-h-14[^"]*"/);
    }
  });
});
