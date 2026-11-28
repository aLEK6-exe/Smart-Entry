// 3.3 Part 2: tests of the result screens' view model and card (src/app/scan/scan-result.tsx).
// Rendered to a string the way ui.test.ts does — the card is markup only, and the whole
// §6.3 mapping (SCN-06, SCN-21's closing line, SCN-23's hand-over count) is pure.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Admission } from "@/lib/scan-decision";
import { ADMISSIONS_SHOWN, ScanResultCard, TONE_BG, resultView } from "./scan-result";

const INFO = { typeName: "General", holder: "Ana", perk: "Side stage" as string | null };

// React's static markup separates adjacent text children with <!-- --> markers; stripping
// them lets the tests read the card the way a human does.
function html(view: Parameters<typeof ScanResultCard>[0]["view"]): string {
  return renderToStaticMarkup(createElement(ScanResultCard, { view })).replaceAll("<!-- -->", "");
}

function admitted(partial: { used: number; allowance: number; admitted: number; notInPack?: boolean; info?: typeof INFO | null }) {
  return {
    kind: "admitted" as const,
    ticketId: "t1",
    eventId: "e1",
    ...partial,
    info: partial.info === undefined ? INFO : partial.info,
    notInPack: partial.notInPack ?? false,
  };
}

describe("resultView: green (SCN-06, SCN-21, SCN-23)", () => {
  it("a one-entry ticket's only admission says 'Last entry', with no big line", () => {
    const view = resultView(admitted({ used: 1, allowance: 1, admitted: 1 }));
    expect(view).toMatchObject({ tone: "good", title: "ADMITTED", detail: "Last entry", big: null });
    expect(view.lines).toEqual(["General", "Ana", "Side stage"]);
  });

  it("a partial admission says what is left", () => {
    const view = resultView(admitted({ used: 1, allowance: 4, admitted: 1 }));
    expect(view.detail).toBe("Admitted 1 · 3 left");
    expect(view.big).toBeNull();
  });

  it("admit-all shows the hand-over count 'N × Type' in the big line (SCN-23)", () => {
    // used 4 of allowance 4 AFTER admitting 2: the pass started with 2 used, staff admitted
    // the remaining 2 — `used` already counts the admission, so 0 is left.
    const view = resultView(admitted({ used: 4, allowance: 4, admitted: 2 }));
    expect(view.detail).toBe("Admitted 2 · 0 left");
    expect(view.big).toBe("2 × General");
  });

  it("an amber admission (no info) flags itself and counts entries instead of a type", () => {
    const view = resultView(admitted({ used: 3, allowance: 4, admitted: 3, notInPack: true, info: null }));
    expect(view.big).toBe("3 entries");
    expect(view.lines).toEqual(["Not in the pack — flagged"]);
  });

  it("a ticket with no perk renders type and holder only", () => {
    const view = resultView(admitted({ used: 1, allowance: 1, admitted: 1, info: { ...INFO, perk: null } }));
    expect(view.lines).toEqual(["General", "Ana"]);
  });
});

describe("resultView: red and warn", () => {
  it("all_used carries the used count and the earlier admissions", () => {
    const admissions: Admission[] = [
      { at: 2, gate: "Puerta B", staff: "b@hand.test", entries: 1, own: false },
      { at: 1, gate: "Puerta A", staff: "a@hand.test", entries: 1, own: true },
    ];
    const view = resultView({
      kind: "all_used",
      ticketId: "t1",
      eventId: "e1",
      used: 3,
      allowance: 4,
      info: INFO,
      admissions,
    });
    expect(view).toMatchObject({ tone: "bad", title: "ALL ENTRIES USED", detail: "3 of 4 already admitted", big: null });
    expect(view.admissions).toBe(admissions);
  });

  it("voided, forged, invalid and wrong event each say their own word", () => {
    expect(
      resultView({ kind: "voided", ticketId: "t1", eventId: "e1", allowance: 1, info: INFO, admissions: [] }).title,
    ).toBe("VOIDED");
    expect(resultView({ kind: "forged" })).toMatchObject({ tone: "bad", title: "FORGED", lines: [] });
    expect(resultView({ kind: "invalid" })).toMatchObject({ tone: "bad", title: "INVALID CODE", lines: [] });
    expect(resultView({ kind: "wrong_event" })).toMatchObject({ tone: "bad", title: "WRONG EVENT", lines: [] });
  });

  it("voided carries the earlier admissions like all_used (DECISION 9's own pair)", () => {
    const admissions: Admission[] = [{ at: 1, gate: "Puerta A", staff: "a@hand.test", entries: 2, own: false }];
    const view = resultView({
      kind: "voided",
      ticketId: "t1",
      eventId: "e1",
      allowance: 4,
      info: INFO,
      admissions,
    });
    expect(view.admissions).toBe(admissions);
  });

  it("a cancelled sheet warns that nobody was admitted (SCN-25)", () => {
    expect(resultView({ kind: "cancelled", ticketId: "t1", eventId: "e1", allowance: 4 })).toMatchObject({
      tone: "warn",
      title: "NOTHING ADMITTED",
    });
  });

  it("a failed write is the one red screen that is not a verdict about the ticket", () => {
    expect(resultView({ kind: "storage_error" })).toMatchObject({ tone: "bad", title: "NOT SAVED" });
  });
});

describe("ScanResultCard", () => {
  it("caps the earlier admissions at three rows plus '+N more'", () => {
    const admissions: Admission[] = [10, 9, 8, 7, 6].map((at) => ({ at, gate: null, staff: null, entries: 1, own: true }));
    const markup = html(
      resultView({
        kind: "all_used",
        ticketId: "t1",
        eventId: "e1",
        used: 5,
        allowance: 5,
        info: null,
        admissions,
      }),
    );
    const shown = admissions.slice(0, ADMISSIONS_SHOWN);
    for (const row of shown) {
      expect(markup).toContain(`· ${row.entries} entry`);
    }
    expect(markup).toContain("+2 more");
    expect(markup).not.toContain("+3 more");
  });

  it("renders the big hand-over count as the largest line (SCN-23)", () => {
    const markup = html(resultView(admitted({ used: 4, allowance: 4, admitted: 2 })));
    expect(markup).toContain("text-5xl");
    expect(markup).toContain("2 × General");
  });
});

describe("TONE_BG (UX-02: fixed scanner tokens, never brandable)", () => {
  it("draws each tone with its fixed token, and always with the colour of what is written on it", () => {
    // The fills are the spike's own colours (green 700, red 700, amber 500): globals.css holds
    // them. The on-colour is not optional: the scanner follows the theme, and a fill alone
    // would take the page's text colour.
    expect(TONE_BG.good).toBe("bg-scan-ok text-scan-ok-on");
    expect(TONE_BG.bad).toBe("bg-scan-fail text-scan-fail-on");
    expect(TONE_BG.warn).toBe("bg-scan-warn text-scan-warn-on");
  });
});
