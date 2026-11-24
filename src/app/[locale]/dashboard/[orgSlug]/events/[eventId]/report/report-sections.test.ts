// 3.6 Part 2: tests of the report page's sections (…/report/report-sections.tsx) — the totals,
// the breakdowns, the per-staff block, the alerts list and the history table. Rendered to a
// string the way ui.test.ts does; the page owns every rule (the doors' calls, the clock, the
// e-mails, the pluralized counts) and hands the finished texts and view rows over.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AlertsSection,
  BreakdownSection,
  HistorySection,
  StaffSection,
  TotalsSection,
  type AlertRowView,
  type BreakdownRow,
  type FactLine,
  type HistoryRowView,
  type StaffRowView,
} from "./report-sections";

function markup(element: ReturnType<typeof createElement>): string {
  // React's static markup separates adjacent text children with <!-- --> markers; stripping
  // them lets the tests read the screen the way a human does.
  return renderToStaticMarkup(element).replaceAll("<!-- -->", "");
}

describe("TotalsSection (SCN-13's totals)", () => {
  const lines: FactLine[] = [
    { key: "scans", label: "Scans", value: "9" },
    { key: "entries", label: "Entries admitted", value: "6" },
    { key: "rejected", label: "Rejected", value: "2" },
  ];

  it("shows every line as label and value, the report's own spine", () => {
    const text = markup(createElement(TotalsSection, { title: "Totals", lines }));
    expect(text).toContain(">Totals</h2>");
    expect(text).toContain(">Scans</span>");
    expect(text).toContain(">9</span>");
    expect(text).toContain(">Entries admitted</span>");
    expect(text).toContain(">6</span>");
  });
});

describe("BreakdownSection (per gate, per device)", () => {
  const rows: BreakdownRow[] = [
    { key: "gate-a", name: "Puerta A", detail: "5 scans · 3 entries" },
    { key: "no-gate", name: "No gate", detail: "4 scans · 3 entries" },
  ];

  it("shows each row's name and detail on one line", () => {
    const text = markup(
      createElement(BreakdownSection, { title: "By gate", emptyBody: "Nothing yet", rows }),
    );
    expect(text).toContain(">By gate</h2>");
    expect(text).toContain("Puerta A");
    expect(text).toContain("5 scans · 3 entries");
    expect(text).toContain("No gate");
  });

  it("the empty state is the one word, never a wounded list", () => {
    const text = markup(
      createElement(BreakdownSection, { title: "By device", emptyBody: "Nothing to count yet", rows: [] }),
    );
    expect(text).toContain("Nothing to count yet");
    expect(text).not.toContain("<ul");
  });
});

describe("StaffSection (the honest core 4.5's full home grows from)", () => {
  const row: StaffRowView = {
    key: "staff-1",
    email: "staff@hand.test",
    scans: "9",
    entries: "6",
    rejected: "2",
    firstScan: "Thu, Dec 4, 2026, 7:00 PM GMT-4",
    lastScan: "Thu, Dec 4, 2026, 8:30 PM GMT-4",
    gates: "Puerta A",
    devices: "00000000…",
  };

  it("shows the e-mail, the counts, both clocks and the gates/devices lines", () => {
    const text = markup(
      createElement(StaffSection, {
        title: "By staff member",
        emptyBody: "Nothing to count yet",
        labels: {
          scans: "Scans:",
          entries: "entries:",
          rejected: "rejects:",
          first: "First:",
          last: "last:",
          gates: "Gates:",
          devices: "devices:",
        },
        rows: [row],
      }),
    );
    expect(text).toContain(">By staff member</h2>");
    expect(text).toContain("staff@hand.test");
    expect(text).toContain("Scans: 9 · entries: 6 · rejects: 2");
    expect(text).toContain("First: Thu, Dec 4, 2026, 7:00 PM GMT-4 · last: Thu, Dec 4, 2026, 8:30 PM GMT-4");
    expect(text).toContain("Gates: Puerta A · devices: 00000000…");
  });

  it("a clock that cannot be shown draws no line rather than a wrong one", () => {
    const text = markup(
      createElement(StaffSection, {
        title: "By staff member",
        emptyBody: "Nothing to count yet",
        labels: {
          scans: "Scans:",
          entries: "entries:",
          rejected: "rejects:",
          first: "First:",
          last: "last:",
          gates: "Gates:",
          devices: "devices:",
        },
        rows: [{ ...row, firstScan: null, lastScan: null }],
      }),
    );
    expect(text).not.toContain("First:");
  });
});

describe("AlertsSection (RPT-09, §6.7 rule 5: open AND closed)", () => {
  const texts = {
    title: "Over-admission alerts",
    emptyTitle: "No alerts",
    emptyBody: "Alerts appear when a pass admits more entries than it was worth.",
    detectedLabel: "Detected",
    noteLabel: "Note",
    loadFailed: "We couldn't load the alerts. Try again.",
  };

  function alertRow(overrides: Partial<AlertRowView> = {}): AlertRowView {
    return {
      key: "alert-1",
      holder: "Familia",
      orderRef: "SR0002",
      allowanceLine: "6 of 4 admitted · 2 over",
      status: "Open",
      tone: "red",
      detected: "Thu, Dec 4, 2026, 8:31 PM GMT-4",
      acknowledged: null,
      resolved: null,
      note: null,
      control: null,
      ...overrides,
    };
  }

  it("shows the holder, the reference, the arithmetic, the detected clock and the note", () => {
    const text = markup(
      createElement(AlertsSection, {
        texts,
        rows: [
          alertRow({
            status: "Resolved",
            tone: "emerald",
            acknowledged: "Acknowledged by staff@hand.test · Thu, Dec 4, 2026, 8:40 PM GMT-4",
            resolved: "Resolved by owner@hand.test · Fri, Dec 5, 2026, 12:00 AM GMT-4",
            note: "Wrong family.",
          }),
        ],
      }),
    );
    expect(text).toContain(">Over-admission alerts</h2>");
    expect(text).toContain("Familia");
    expect(text).toContain("SR0002");
    expect(text).toContain("6 of 4 admitted · 2 over");
    expect(text).toContain("Detected: Thu, Dec 4, 2026, 8:31 PM GMT-4");
    expect(text).toContain("Acknowledged by staff@hand.test · Thu, Dec 4, 2026, 8:40 PM GMT-4");
    expect(text).toContain("Resolved by owner@hand.test · Fri, Dec 5, 2026, 12:00 AM GMT-4");
    expect(text).toContain("Wrong family.");
  });

  it("an open row wears the red the alerts own, a resolved one the emerald of a closed loop", () => {
    const open = markup(createElement(AlertsSection, { texts, rows: [alertRow()] }));
    expect(open).toContain("border-red-400/40");
    expect(open).toContain("bg-red-400/10");

    const resolved = markup(
      createElement(AlertsSection, { texts, rows: [alertRow({ status: "Resolved", tone: "emerald" })] }),
    );
    expect(resolved).toContain("border-emerald-400/40");
  });

  it("the control slot renders exactly what the page hands it — a press for its holders, null for the rest", () => {
    const withControl = markup(
      createElement(AlertsSection, {
        texts,
        rows: [alertRow({ control: createElement("button", { type: "button" }, "Resolve") })],
      }),
    );
    expect(withControl).toContain("<button");
    expect(withControl).toContain("Resolve");

    const without = markup(createElement(AlertsSection, { texts, rows: [alertRow()] }));
    expect(without).not.toContain("<button");
  });

  it("a null list is the section's own load-failed word; an empty one is the empty state", () => {
    const failed = markup(createElement(AlertsSection, { texts, rows: null }));
    expect(failed).toContain("We couldn&#x27;t load the alerts. Try again.");
    expect(failed).toContain('role="alert"');

    const empty = markup(createElement(AlertsSection, { texts, rows: [] }));
    expect(empty).toContain("No alerts");
    expect(empty).toContain("Alerts appear when a pass admits more entries than it was worth.");
  });
});

describe("HistorySection (RPT-07's log)", () => {
  const texts = {
    title: "Scan history",
    loadFailed: "We couldn't load the history. Try again.",
    emptyTitle: "No scans yet",
    emptyBody: "Scans appear here once the phones sync.",
    emptyFiltered: "No scan matches the filter.",
    offlineLine: "Scanned offline",
    notInPackLine: "Not in the pack",
    overLimitLine: "Over the allowance",
    older: "Older scans",
  };

  function historyRow(overrides: Partial<HistoryRowView> = {}): HistoryRowView {
    return {
      key: "scan-1",
      received: "Thu, Dec 4, 2026, 8:30 PM GMT-4",
      holder: "Familia",
      typeName: "General",
      orderRef: "SR0002",
      resultWord: "Admitted",
      resultTone: "emerald",
      reasonWord: null,
      detail: "3 entries · staff@hand.test · Puerta A",
      device: "00000000…",
      offline: true,
      notInPack: false,
      overLimit: false,
      ...overrides,
    };
  }

  it("shows a row's every fact: the server's clock, the holder, the joins, the who/where line, the device", () => {
    const text = markup(createElement(HistorySection, { texts, rows: [historyRow()], olderHref: null, hasFilters: false }));
    expect(text).toContain(">Scan history</h2>");
    expect(text).toContain("Admitted");
    expect(text).toContain("Thu, Dec 4, 2026, 8:30 PM GMT-4");
    // The type name rides its own span (the seam the static markup shows), the devices
    // panel's own reading.
    expect(text).toContain("Familia");
    expect(text).toContain(" · General</span>");
    expect(text).toContain("SR0002");
    expect(text).toContain("3 entries · staff@hand.test · Puerta A");
    expect(text).toContain("00000000…");
    expect(text).toContain("Scanned offline");
  });

  it("a rejected row wears the red word; the over-limit highlight wears the red the alerts own", () => {
    const text = markup(
      createElement(HistorySection, {
        texts,
        rows: [historyRow({ resultWord: "Rejected", resultTone: "red", reasonWord: "Voided", detail: "staff@hand.test · Puerta A", overLimit: true })],
        olderHref: null,
        hasFilters: false,
      }),
    );
    expect(text).toContain("text-red-300");
    expect(text).toContain("Voided");
    expect(text).toContain("Over the allowance");
    expect(text).toContain("border-red-400/40");
    expect(text).toContain("bg-red-400/10");
  });

  it("the amber not-in-the-pack line rides only the rows that carry the flag", () => {
    const amber = markup(
      createElement(HistorySection, { texts, rows: [historyRow({ notInPack: true })], olderHref: null, hasFilters: false }),
    );
    expect(amber).toContain("Not in the pack");
    const plain = markup(
      createElement(HistorySection, { texts, rows: [historyRow()], olderHref: null, hasFilters: false }),
    );
    expect(plain).not.toContain("Not in the pack");
  });

  it("the Older link carries the cursor's page — the next page is one tap, the back button the other", () => {
    const text = markup(
      createElement(HistorySection, {
        texts,
        rows: [historyRow()],
        olderHref: "/es/dashboard/hand-org/events/00000000-0000-0000-0000-000000a52001/report?before=2026-12-04T23%3A00%3A00%2B00%3A00&beforeId=00000000-0000-0000-0000-000000a5c005",
        hasFilters: false,
      }),
    );
    expect(text).toContain(">Older scans</a>");
    expect(text).toContain("beforeId=00000000-0000-0000-0000-000000a5c005");

    const end = markup(
      createElement(HistorySection, { texts, rows: [historyRow()], olderHref: null, hasFilters: false }),
    );
    expect(end).not.toContain("Older scans");
  });

  it("a null list is the section's own load-failed word; an empty one says which empty it is", () => {
    const failed = markup(createElement(HistorySection, { texts, rows: null, olderHref: null, hasFilters: false }));
    expect(failed).toContain("We couldn&#x27;t load the history. Try again.");

    const empty = markup(
      createElement(HistorySection, { texts, rows: [], olderHref: null, hasFilters: false }),
    );
    expect(empty).toContain("No scans yet");
    expect(empty).toContain("Scans appear here once the phones sync.");

    const emptyFiltered = markup(
      createElement(HistorySection, { texts, rows: [], olderHref: null, hasFilters: true }),
    );
    expect(emptyFiltered).toContain("No scan matches the filter.");
    expect(emptyFiltered).not.toContain("Scans appear here once the phones sync.");
  });
});
