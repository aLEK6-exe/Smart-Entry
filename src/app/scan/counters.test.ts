// 3.5 Part 2: tests of the counters strip (src/app/scan/counters.tsx) — DECISION 4's three
// lines: admitted/total overall, one line per type, and this staff member's own count.
// Rendered to a string the way entry-sheet.test.ts does.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CountersStrip } from "./counters";
import type { Counters } from "@/lib/scan-counters";

function countersOf(partial: Partial<Counters> = {}): Counters {
  return {
    admitted: 37,
    total: 120,
    byType: [
      { typeId: "t-general", name: "General", admitted: 30, total: 100 },
      { typeId: "t-vip", name: "VIP", admitted: 7, total: 20 },
    ],
    own: 12,
    ...partial,
  };
}

function html(counters: Counters): string {
  // React's static markup separates adjacent text children with <!-- --> markers; stripping
  // them lets the tests read the strip the way a human does.
  return renderToStaticMarkup(createElement(CountersStrip, { counters })).replaceAll("<!-- -->", "");
}

describe("CountersStrip (DECISION 4: the phone's honest belief, in entries)", () => {
  it("shows the overall line: admitted of total ENTRIES — people, never QR codes", () => {
    expect(html(countersOf())).toContain("Admitted 37 of 120 entries");
  });

  it("shows one line per ticket type, joined with dots", () => {
    expect(html(countersOf())).toContain("General 30 of 100 · VIP 7 of 20");
  });

  it("shows this staff member's own count", () => {
    expect(html(countersOf())).toContain("You admitted 12");
  });

  it("omits the type line when the pack has no types, and says the rest anyway", () => {
    const markup = html(countersOf({ byType: [] }));
    expect(markup).toContain("Admitted 37 of 120 entries");
    expect(markup).toContain("You admitted 12");
    expect(markup).not.toContain("·");
  });
});
