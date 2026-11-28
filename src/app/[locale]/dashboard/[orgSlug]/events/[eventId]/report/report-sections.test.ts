// 3.6 Part 2: tests of the report page's sections (…/report/report-sections.tsx) — the totals,
// the breakdowns, the per-staff blocks, the alerts list, one ticket's scans and the history
// table. Rendered to a string the way ui.test.ts does; the page owns every rule (the doors'
// calls, the clock, the e-mails, the pluralized counts) and hands the finished texts and view
// rows over.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AlertsSection,
  BreakdownSection,
  HistorySection,
  StaffDevicesSection,
  StaffSection,
  TicketScans,
  TotalsSection,
  type AlertRowView,
  type BreakdownRow,
  type FactLine,
  type HistoryRowView,
  type StaffDeviceRowView,
  type StaffRowView,
  type TicketScanView,
} from "./report-sections";

function markup(element: ReturnType<typeof createElement>): string {
  // React's static markup separates adjacent text children with <!-- --> markers; stripping
  // them lets the tests read the screen the way a human does.
  return renderToStaticMarkup(element).replaceAll("<!-- -->", "");
}

/** One table row of a rendered section (the body's, not the header's), by its position. */
function bodyRow(text: string, index = 0): string {
  const body = text.slice(text.indexOf("<tbody"), text.indexOf("</tbody>"));
  const row = body.split("<tr").slice(1)[index];
  if (row === undefined) throw new Error(`the table has no row ${index}`);
  return row;
}

/** What one cell of a table row says, tags removed: the cell is found by its column's header. */
function cellText(row: string, header: string): string {
  const start = row.indexOf(`data-label="${header}"`);
  expect(start, `a cell under "${header}"`).toBeGreaterThan(-1);
  const end = row.indexOf("</td>", start);
  return row.slice(row.indexOf(">", start) + 1, end).replace(/<[^>]+>/g, "");
}

const SCAN_LABELS = { time: "Time", result: "Result", staff: "Staff" };

describe("TotalsSection (SCN-13's totals)", () => {
  const lines: FactLine[] = [
    { key: "scans", label: "Scans", value: "9" },
    { key: "entries", label: "Entries admitted", value: "6" },
    { key: "rejected", label: "Rejected", value: "2", hint: "Voided: 1 · All used: 1" },
  ];

  it("shows every line as label and value, the report's own spine", () => {
    const text = markup(createElement(TotalsSection, { title: "Totals", lines }));
    expect(text).toContain(">Totals</h3>");
    // One stat card per line: the label, then its value.
    expect(text).toMatch(/>Scans<\/p>.*?>9<\/p>/);
    expect(text).toMatch(/>Entries admitted<\/p>.*?>6<\/p>/);
    expect(text).toMatch(/>Rejected<\/p>.*?>2<\/p>/);
    expect(text.split("elevation-card")).toHaveLength(lines.length + 1);
  });

  it("a line's hint rides under its value, and only on the line that has one", () => {
    const text = markup(createElement(TotalsSection, { title: "Totals", lines }));
    expect(text).toMatch(/>2<\/p><p[^>]*>Voided: 1 · All used: 1<\/p>/);
    expect(text.split("Voided: 1")).toHaveLength(2);
  });
});

describe("BreakdownSection (per gate, per device)", () => {
  const labels = { name: "Gate", scans: "Scans", entries: "Entries admitted" };
  const rows: BreakdownRow[] = [
    { key: "gate-a", name: "Puerta A", scans: "5", entries: "3" },
    { key: "no-gate", name: "No gate", scans: "4", entries: "3" },
  ];

  it("shows each row's name and its two counts on one table row", () => {
    const text = markup(
      createElement(BreakdownSection, { title: "By gate", emptyBody: "Nothing yet", labels, rows }),
    );
    expect(text).toContain(">By gate</h3>");
    const [first, second] = [bodyRow(text, 0), bodyRow(text, 1)];
    expect(cellText(first, "Gate")).toBe("Puerta A");
    expect(cellText(first, "Scans")).toBe("5");
    expect(cellText(first, "Entries admitted")).toBe("3");
    expect(cellText(second, "Gate")).toBe("No gate");
    expect(cellText(second, "Scans")).toBe("4");
  });

  it("a device's short id wears the mono the ids wear; a gate's name does not", () => {
    const device = markup(
      createElement(BreakdownSection, {
        title: "By device",
        emptyBody: "Nothing yet",
        labels: { ...labels, name: "Device" },
        rows: [{ key: "device-1", name: "00000000…", code: true, scans: "5", entries: "3" }],
      }),
    );
    expect(device).toContain('<span class="font-mono whitespace-nowrap">00000000…</span>');

    const gate = markup(
      createElement(BreakdownSection, { title: "By gate", emptyBody: "Nothing yet", labels, rows }),
    );
    expect(gate).not.toContain("font-mono");
  });

  it("the empty state is the one word, never a wounded table", () => {
    const text = markup(
      createElement(BreakdownSection, {
        title: "By device",
        emptyBody: "Nothing to count yet",
        labels,
        rows: [],
      }),
    );
    expect(text).toContain(">By device</h3>");
    expect(text).toContain("Nothing to count yet");
    expect(text).not.toContain("<table");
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
  const labels = {
    staff: "Staff",
    scans: "Scans",
    entries: "Entries admitted",
    rejected: "Rejected",
    first: "First:",
    last: "last:",
    gates: "Gate",
    devices: "Device",
  };

  it("shows the e-mail, the counts, both clocks and the gates and devices", () => {
    const text = markup(
      createElement(StaffSection, {
        title: "By staff member",
        emptyBody: "Nothing to count yet",
        labels,
        rows: [row],
      }),
    );
    expect(text).toContain(">By staff member</h3>");
    const only = bodyRow(text);
    // The e-mail, then each clock on its own line.
    expect(cellText(only, "Staff")).toBe(
      "staff@hand.testFirst: Thu, Dec 4, 2026, 7:00 PM GMT-4last: Thu, Dec 4, 2026, 8:30 PM GMT-4",
    );
    expect(cellText(only, "Scans")).toBe("9");
    expect(cellText(only, "Entries admitted")).toBe("6");
    expect(cellText(only, "Rejected")).toBe("2");
    expect(cellText(only, "Gate")).toBe("Puerta A");
    expect(cellText(only, "Device")).toBe("00000000…");
  });

  it("a clock that cannot be shown draws no line rather than a wrong one", () => {
    const text = markup(
      createElement(StaffSection, {
        title: "By staff member",
        emptyBody: "Nothing to count yet",
        labels,
        rows: [{ ...row, firstScan: null, lastScan: null }],
      }),
    );
    expect(text).not.toContain("First:");
    // The cell is the e-mail and nothing else: neither clock's line is there.
    expect(cellText(bodyRow(text), "Staff")).toBe("staff@hand.test");
  });

  it("a clock wraps between its words, never inside one, and an e-mail may break after its @", () => {
    const text = markup(
      createElement(StaffSection, { title: "By staff member", emptyBody: "Nothing to count yet", labels, rows: [row] }),
    );
    expect(text).toContain('<span class="whitespace-nowrap">GMT-4</span>');
    expect(text).toContain("staff@<wbr/>hand.test");
  });

  it("nobody scanned yet: the empty word, never a table of nothing", () => {
    const text = markup(
      createElement(StaffSection, { title: "By staff member", emptyBody: "Nothing to count yet", labels, rows: [] }),
    );
    expect(text).toContain("Nothing to count yet");
    expect(text).not.toContain("<table");
  });
});

describe("StaffDevicesSection (RPT-06's breakdown by gate and device)", () => {
  const labels = {
    staff: "Staff",
    scans: "Scans",
    entries: "Entries admitted",
    rejected: "Rejected",
    lastSync: "Last sync",
  };
  const row: StaffDeviceRowView = {
    key: "0",
    staff: "staff@hand.test",
    gate: "Puerta A",
    device: "00000000…",
    deviceKnown: true,
    scans: "9",
    entries: "6",
    rejected: "2",
    lastSync: "Thu, Dec 4, 2026, 8:31 PM GMT-4",
    pending: "3 pending on device",
  };

  it("shows who, where, on which phone, the counts, and the phone's freshness", () => {
    const text = markup(createElement(StaffDevicesSection, { title: "Staff by gate and device", labels, rows: [row] }));
    expect(text).toContain(">Staff by gate and device</h3>");
    const only = bodyRow(text);
    // The staff member, then the gate and the phone on the line under.
    expect(cellText(only, "Staff")).toBe("staff@hand.testPuerta A · 00000000…");
    expect(cellText(only, "Scans")).toBe("9");
    expect(cellText(only, "Entries admitted")).toBe("6");
    expect(cellText(only, "Rejected")).toBe("2");
    // The last sync, then what the phone still holds.
    expect(cellText(only, "Last sync")).toBe("Thu, Dec 4, 2026, 8:31 PM GMT-43 pending on device");
  });

  it("an unknown device is a word, not an id: it does not wear the mono", () => {
    const known = markup(createElement(StaffDevicesSection, { title: "Staff by gate and device", labels, rows: [row] }));
    expect(known).toContain('<span class="font-mono whitespace-nowrap">00000000…</span>');
    const unknown = markup(
      createElement(StaffDevicesSection, {
        title: "Staff by gate and device",
        labels,
        rows: [{ ...row, device: "Unknown device", deviceKnown: false }],
      }),
    );
    expect(cellText(bodyRow(unknown), "Staff")).toBe("staff@hand.testPuerta A · Unknown device");
    expect(unknown).not.toContain("font-mono");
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

  it("shows the holder, the reference, the arithmetic, the status, the detected clock and the note", () => {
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
    expect(text).toContain(">Resolved</span>");
    expect(text).toContain("Detected: Thu, Dec 4, 2026, 8:31 PM GMT-4");
    expect(text).toContain("Acknowledged by staff@hand.test · Thu, Dec 4, 2026, 8:40 PM GMT-4");
    expect(text).toContain("Resolved by owner@hand.test · Fri, Dec 5, 2026, 12:00 AM GMT-4");
    expect(text).toContain(">Note</span>");
    expect(text).toContain("Wrong family.");
  });

  it("an open row wears the danger the alerts own, an acknowledged one the warning, a resolved one the success of a closed loop", () => {
    const open = markup(createElement(AlertsSection, { texts, rows: [alertRow()] }));
    // The card and its status badge, both in the one red the door owns.
    expect(open).toContain("border-danger bg-danger-soft");
    expect(open).toMatch(/bg-danger-soft text-danger[^>]*>Open<\/span>/);
    expect(open).not.toContain("warning");
    expect(open).not.toContain("success");

    const acknowledged = markup(
      createElement(AlertsSection, { texts, rows: [alertRow({ status: "Acknowledged", tone: "amber" })] }),
    );
    expect(acknowledged).toContain("border-warning bg-warning-soft");
    expect(acknowledged).toMatch(/bg-warning-soft text-warning[^>]*>Acknowledged<\/span>/);
    expect(acknowledged).not.toContain("danger");

    const resolved = markup(
      createElement(AlertsSection, { texts, rows: [alertRow({ status: "Resolved", tone: "emerald" })] }),
    );
    expect(resolved).toMatch(/bg-success-soft text-success[^>]*>Resolved<\/span>/);
    expect(resolved).not.toContain("danger");
    expect(resolved).not.toContain("warning");
  });

  it("no tone is one of the scanner's colors: those belong to the scanner screen", () => {
    const text = markup(
      createElement(AlertsSection, {
        texts,
        rows: [alertRow(), alertRow({ key: "alert-2", tone: "amber" }), alertRow({ key: "alert-3", tone: "emerald" })],
      }),
    );
    expect(text).not.toMatch(/scan-(ok|fail|warn)/);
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

  it("the section's own links ride beside its title, and only when the page hands them", () => {
    const withLink = markup(
      createElement(AlertsSection, {
        texts,
        rows: [],
        actions: createElement("a", { href: "/export?type=alerts" }, "Alerts CSV"),
      }),
    );
    expect(withLink).toContain('<a href="/export?type=alerts">Alerts CSV</a>');

    const without = markup(createElement(AlertsSection, { texts, rows: [] }));
    expect(without).not.toContain("<a");
  });

  it("a null list is the section's own load-failed word; an empty one is the empty state", () => {
    const failed = markup(createElement(AlertsSection, { texts, rows: null }));
    expect(failed).toContain("We couldn&#x27;t load the alerts. Try again.");
    expect(failed).toContain('role="alert"');

    const empty = markup(createElement(AlertsSection, { texts, rows: [] }));
    expect(empty).toContain("No alerts");
    expect(empty).toContain("Alerts appear when a pass admits more entries than it was worth.");
    expect(empty).not.toContain('role="alert"');
  });
});

describe("TicketScans (RPT-09's detail view: who, where, when)", () => {
  function scan(overrides: Partial<TicketScanView> = {}): TicketScanView {
    return {
      key: "scan-1",
      time: "Thu, Dec 4, 2026, 8:30 PM GMT-4",
      resultWord: "Admitted",
      resultTone: "success",
      entries: "3 entries",
      staff: "staff@hand.test",
      gate: "Puerta B",
      device: "00000000…",
      overLimit: false,
      ...overrides,
    };
  }
  const props = {
    caption: "Up to 50 scans for this ticket, with over-limit scans first",
    labels: SCAN_LABELS,
    overLimitLine: "Over the allowance",
  };

  it("shows each scan's clock, result, entries, staff, gate and device", () => {
    const text = markup(createElement(TicketScans, { ...props, rows: [scan()] }));
    expect(text).toContain(">Up to 50 scans for this ticket, with over-limit scans first</p>");
    const only = bodyRow(text);
    expect(cellText(only, "Time")).toBe("Thu, Dec 4, 2026, 8:30 PM GMT-4");
    // The result, then the entries on the line under.
    expect(cellText(only, "Result")).toBe("Admitted3 entries");
    // Who, then where and on which phone on the line under.
    expect(cellText(only, "Staff")).toBe("staff@hand.testPuerta B · 00000000…");
  });

  it("the scan that went over the allowance says so, in the danger badge on a highlighted row", () => {
    const text = markup(
      createElement(TicketScans, { ...props, rows: [scan({ overLimit: true }), scan({ key: "scan-2" })] }),
    );
    const [over, plain] = [bodyRow(text, 0), bodyRow(text, 1)];
    expect(cellText(over, "Result")).toBe("AdmittedOver the allowance3 entries");
    expect(over).toMatch(/bg-danger-soft text-danger[^>]*>Over the allowance<\/span>/);
    expect(over).toContain("bg-warning-soft");
    expect(plain).not.toContain("Over the allowance");
    expect(plain).not.toContain("bg-warning-soft");
  });

  it("a result word the page does not know and a scan with no phone draw nothing, not a wrong word", () => {
    const text = markup(
      createElement(TicketScans, { ...props, rows: [scan({ resultWord: null, resultTone: "neutral", device: null })] }),
    );
    const only = bodyRow(text);
    expect(only).not.toContain("Admitted");
    expect(cellText(only, "Result")).toBe("3 entries");
    expect(only).not.toContain("font-mono");
    expect(cellText(only, "Staff")).toBe("staff@hand.testPuerta B");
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
  const labels = { ...SCAN_LABELS, ticket: "Ticket" };

  function historyRow(overrides: Partial<HistoryRowView> = {}): HistoryRowView {
    return {
      key: "scan-1",
      received: "Thu, Dec 4, 2026, 8:30 PM GMT-4",
      holder: "Familia",
      typeName: "General",
      orderRef: "SR0002",
      resultWord: "Admitted",
      resultTone: "success",
      reasonWord: null,
      entries: "3 entries",
      staff: "staff@hand.test",
      gate: "Puerta A",
      device: "00000000…",
      offline: true,
      notInPack: false,
      overLimit: false,
      ...overrides,
    };
  }

  function history(rows: HistoryRowView[] | null, more: { olderHref?: string | null; hasFilters?: boolean } = {}) {
    return markup(
      createElement(HistorySection, {
        texts,
        labels,
        rows,
        olderHref: more.olderHref ?? null,
        hasFilters: more.hasFilters ?? false,
      }),
    );
  }

  it("shows a row's every fact: the server's clock, the holder, the joins, the entries, who, where and the device", () => {
    const text = history([historyRow()]);
    expect(text).toContain(">Scan history</h2>");
    const only = bodyRow(text);
    expect(cellText(only, "Time")).toBe("Thu, Dec 4, 2026, 8:30 PM GMT-4");
    // In the table the clock is two lines, the date and then the time, so the hour keeps its PM.
    expect(only).toMatch(/<span class="md:block">.*?>2026,<\/span><\/span> <span class="md:block"><span[^>]*>8:30<\/span>/);
    // The holder, then the type and the order's reference on the line under it.
    expect(cellText(only, "Ticket")).toBe("FamiliaGeneral · SR0002");
    // The result and what rides with it, then the entries on the line under.
    expect(cellText(only, "Result")).toBe("AdmittedScanned offline3 entries");
    // Who, then where and on which phone on the line under, the id in the mono the ids wear.
    expect(cellText(only, "Staff")).toBe("staff@hand.testPuerta A · 00000000…");
    expect(only).toContain('<span class="font-mono whitespace-nowrap">00000000…</span>');

    const noPhone = bodyRow(history([historyRow({ device: null, orderRef: null })]));
    expect(cellText(noPhone, "Staff")).toBe("staff@hand.testPuerta A");
    expect(noPhone).not.toContain("font-mono");
  });

  it("each result wears its own badge: admitted success, by hand info, rejected danger, cancelled neutral", () => {
    const badge = (row: Partial<HistoryRowView>) => {
      const only = bodyRow(history([historyRow({ offline: false, ...row })]));
      return /<span class="([^"]*)">(?:Admitted|Admitted \(manual\)|Rejected|Cancelled)<\/span>/.exec(only)?.[1] ?? "";
    };
    expect(badge({ resultWord: "Admitted", resultTone: "success" })).toContain("bg-success-soft text-success");
    expect(badge({ resultWord: "Admitted (manual)", resultTone: "info" })).toContain("bg-info-soft text-info");
    expect(badge({ resultWord: "Rejected", resultTone: "danger" })).toContain("bg-danger-soft text-danger");
    expect(badge({ resultWord: "Cancelled", resultTone: "neutral" })).toContain("bg-surface-2 text-fg");
    // The scanner's own colors belong to the scanner screen and nowhere else.
    expect(history([historyRow(), historyRow({ key: "scan-2", resultTone: "danger", overLimit: true, notInPack: true })]))
      .not.toMatch(/scan-(ok|fail|warn)/);
  });

  it("a rejected row wears the danger word and its reason; the over-limit highlight wears the row's fill and the danger the alerts own", () => {
    const text = history([
      historyRow({ resultWord: "Rejected", resultTone: "danger", reasonWord: "Voided", entries: null, overLimit: true }),
      historyRow({ key: "scan-2", offline: false }),
    ]);
    const [over, plain] = [bodyRow(text, 0), bodyRow(text, 1)];
    expect(over).toMatch(/bg-danger-soft text-danger[^>]*>Rejected<\/span>/);
    expect(over).toContain("Voided");
    expect(over).toMatch(/bg-danger-soft text-danger[^>]*>Over the allowance<\/span>/);
    // The row tied to an over-limit alert is the highlighted one; its neighbor is not.
    expect(over).toContain("bg-warning-soft");
    expect(plain).not.toContain("bg-warning-soft");
    expect(plain).not.toContain("Over the allowance");
    expect(plain).not.toContain("danger");
  });

  it("a read that admitted nobody shows no entries count", () => {
    const only = bodyRow(history([historyRow({ resultWord: "Cancelled", resultTone: "neutral", entries: null })]));
    expect(cellText(only, "Result")).toBe("CancelledScanned offline");
    expect(only).not.toContain("entries");
  });

  it("the warning not-in-the-pack badge rides only the rows that carry the flag", () => {
    const flagged = history([historyRow({ notInPack: true })]);
    expect(flagged).toMatch(/bg-warning-soft text-warning[^>]*>Not in the pack<\/span>/);
    const plain = history([historyRow()]);
    expect(plain).not.toContain("Not in the pack");
    expect(plain).not.toContain("warning");
  });

  it("the offline badge is a quiet one, and only on the rows that synced later", () => {
    const offline = bodyRow(history([historyRow()]));
    expect(offline).toMatch(/bg-surface-2 text-fg[^>]*>Scanned offline<\/span>/);
    expect(history([historyRow({ offline: false })])).not.toContain("Scanned offline");
  });

  it("an undone admission says so on its row, with when and how many entries came back", () => {
    const text = history([
      historyRow({ reversalLabel: "Admission undone", reversalDetail: "Undone at: Thu, Dec 4, 2026, 9:00 PM GMT-4 · Entries restored: 3" }),
    ]);
    expect(text).toContain(">Admission undone</span>");
    expect(cellText(bodyRow(text), "Result")).toBe(
      "AdmittedScanned offline3 entriesAdmission undoneUndone at: Thu, Dec 4, 2026, 9:00 PM GMT-4 · Entries restored: 3",
    );
    expect(history([historyRow()])).not.toContain("Admission undone");
  });

  it("the Older link carries the cursor's page — the next page is one tap, the back button the other", () => {
    const text = history([historyRow()], {
      olderHref: "/es/dashboard/hand-org/events/00000000-0000-0000-0000-000000a52001/report?before=2026-12-04T23%3A00%3A00%2B00%3A00&beforeId=00000000-0000-0000-0000-000000a5c005",
    });
    expect(text).toContain(">Older scans</a>");
    expect(text).toContain("beforeId=00000000-0000-0000-0000-000000a5c005");

    const end = history([historyRow()]);
    expect(end).not.toContain("Older scans");
  });

  it("a null list is the section's own load-failed word; an empty one says which empty it is", () => {
    const failed = history(null);
    expect(failed).toContain("We couldn&#x27;t load the history. Try again.");
    expect(failed).toContain('role="alert"');
    expect(failed).not.toContain("<table");

    const empty = history([]);
    expect(empty).toContain("No scans yet");
    expect(empty).toContain("Scans appear here once the phones sync.");
    expect(empty).not.toContain("<table");

    const emptyFiltered = history([], { hasFilters: true });
    expect(emptyFiltered).toContain("No scan matches the filter.");
    expect(emptyFiltered).not.toContain("Scans appear here once the phones sync.");
  });
});
