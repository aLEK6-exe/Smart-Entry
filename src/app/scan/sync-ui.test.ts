// 3.4 Part 2: tests of the sync surfaces (src/app/scan/sync-ui.tsx) — the pending badge
// (SCN-20), the last-sync line and the amber conflict banner (DECISION 8). Rendered to a
// string the way ui.test.ts does; nothing here needs a browser.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConflictBanner, conflictName, LastSyncLine, PendingBadge } from "./sync-ui";
import type { ConflictTicket } from "@/lib/scan-sync";

const T1 = "00000000-0000-0000-0000-00000000a111";
const T2 = "00000000-0000-0000-0000-00000000a222";

function markup(element: ReturnType<typeof createElement>): string {
  // React's static markup separates adjacent text children with <!-- --> markers; stripping
  // them lets the tests read the screen the way a human does.
  return renderToStaticMarkup(element).replaceAll("<!-- -->", "");
}

describe("PendingBadge (SCN-20)", () => {
  it("carries the count and the screen-reader sentence, in the warning tokens", () => {
    const text = markup(createElement(PendingBadge, { pending: 3 }));
    expect(text).toContain(">3</span>");
    expect(text).toContain('aria-label="3 scans pending sync"');
    expect(text).toContain("bg-warning-soft");
    expect(text).toContain("text-warning");
  });
});

describe("LastSyncLine (DECISION 7)", () => {
  it("says never before the first successful cycle, and the clock afterwards", () => {
    expect(markup(createElement(LastSyncLine, { lastSync: null }))).toContain("Never synced");
    expect(markup(createElement(LastSyncLine, { lastSync: "2026-12-02T12:02:00Z" }))).toContain("Last sync:");
  });
});

describe("conflictName (DECISION 8: name the ticket either way)", () => {
  it("uses the pack's holder when it knows the ticket, the short id when it does not", () => {
    expect(conflictName({ ticketId: T1, holder: "Ana" })).toBe("Ana");
    expect(conflictName({ ticketId: T1, holder: null })).toBe(`${T1.slice(0, 8)}…`);
  });
});

describe("ConflictBanner (SCN-06's amber conflict — sync detects it, offline cannot)", () => {
  const conflicts: ConflictTicket[] = [
    { ticketId: T1, holder: "Ana" },
    { ticketId: T2, holder: null },
  ];

  it("names each ticket, says the organizers were alerted, and stays honest about the rows", () => {
    const text = markup(createElement(ConflictBanner, { conflicts }));
    expect(text).toContain("Conflicts detected on sync");
    expect(text).toContain("Ana: this ticket&#x27;s entries were exceeded");
    expect(text).toContain(`${T2.slice(0, 8)}…: this ticket&#x27;s entries were exceeded`);
    expect(text).toContain("the organizers were alerted.");
    expect(text).toContain("This phone&#x27;s admissions are still recorded. Nothing was deleted.");
  });

  it("renders in the warning tokens, and live so the door hears it", () => {
    const text = markup(createElement(ConflictBanner, { conflicts }));
    expect(text).toContain("border-warning");
    expect(text).toContain("bg-warning-soft");
    expect(text).toContain('aria-live="polite"');
  });
});
