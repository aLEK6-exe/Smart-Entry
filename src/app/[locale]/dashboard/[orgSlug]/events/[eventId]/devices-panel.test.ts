// 3.5 Part 3: tests of the devices panel (src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/
// devices-panel.tsx) — RPT-10's list and banner. Rendered to a string the way ui.test.ts does;
// nothing here needs a browser, and the page owns every rule (staleness, e-mails, formatting).
// UI redesign: the list is a DataTable (a table on desktop, labeled rows on phone) and the
// banner a Banner in the warning color.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DevicesPanel, type DeviceRowView, type DevicesPanelTexts } from "./devices-panel";

const D1 = "00000000-0000-0000-0000-00000000d111";
const D2 = "00000000-0000-0000-0000-00000000d222";

function markup(element: ReturnType<typeof createElement>): string {
  // React's static markup separates adjacent text children with <!-- --> markers; stripping
  // them lets the tests read the screen the way a human does.
  return renderToStaticMarkup(element).replaceAll("<!-- -->", "");
}

const TEXTS: DevicesPanelTexts = {
  title: "Devices",
  banner: null,
  emptyTitle: "No devices yet",
  emptyBody: "Phones appear here after their first sync.",
  deviceLabel: "Device",
  operatorLabel: "Operator",
  gateLabel: "Gate",
  lastSyncLabel: "Last sync",
  pendingLabel: "Pending",
};

function row(overrides: Partial<DeviceRowView> = {}): DeviceRowView {
  return {
    key: D1,
    shortId: "00000000…",
    operator: "staff@hand.test",
    gate: "Puerta A",
    lastSync: "Thu, Dec 3, 2026, 5:59 PM GMT-4",
    pending: "0",
    stale: false,
    ...overrides,
  };
}

describe("DevicesPanel (RPT-10's list)", () => {
  it("shows the five facts DECISION 6 lists, on every row, under their labels", () => {
    const text = markup(
      createElement(DevicesPanel, { texts: TEXTS, devices: [row(), row({ key: D2, shortId: "11111111…" })] }),
    );
    expect(text).toContain(">Devices</h2>");
    for (const header of ["Device", "Operator", "Gate", "Last sync", "Pending"]) {
      expect(text.match(new RegExp(`data-label="${header}"`, "g"))?.length, header).toBe(2);
    }
    expect(text).toContain("00000000…");
    expect(text).toContain("11111111…");
    expect(text).toContain("staff@hand.test");
    expect(text).toContain("Puerta A");
    expect(text).toContain("Thu, Dec 3, 2026, 5:59 PM GMT-4");
  });

  it("a fresh row is plain, a stale one wears the warning fill the banner owns", () => {
    const fresh = markup(createElement(DevicesPanel, { texts: TEXTS, devices: [row()] }));
    expect(fresh).not.toContain("bg-warning-soft");

    const stale = markup(
      createElement(DevicesPanel, { texts: TEXTS, devices: [row({ stale: true, pending: "3" })] }),
    );
    expect(stale.match(/bg-warning-soft/g)?.length).toBe(1);
    expect(stale).toMatch(/data-label="Pending"[^>]*><span[^>]*>3<\/span>/);
  });

  it("the empty state says when the list starts, not that it is broken", () => {
    const text = markup(createElement(DevicesPanel, { texts: TEXTS, devices: [] }));
    expect(text).toContain("No devices yet");
    expect(text).toContain("Phones appear here after their first sync.");
    expect(text).not.toContain("<table");
  });

  it("a row whose e-mail or clock the page could not resolve says so in words, never in blanks", () => {
    const text = markup(
      createElement(DevicesPanel, {
        texts: TEXTS,
        devices: [row({ operator: "Unknown operator", gate: "No gate", lastSync: "Never synced" })],
      }),
    );
    expect(text).toContain("Unknown operator");
    expect(text).toContain("No gate");
    expect(text).toContain("Never synced");
  });

  it("a sync time that cannot be shown draws no line on phone rather than a wrong one", () => {
    const text = markup(
      createElement(DevicesPanel, { texts: TEXTS, devices: [row({ lastSync: null })] }),
    );
    expect(text).toMatch(/data-label="Last sync" class="hidden md:table-cell/);
  });
});

describe("DevicesPanel's banner (RPT-10's own words)", () => {
  it("carries the sentence with the count, in the warning color", () => {
    const text = markup(
      createElement(DevicesPanel, {
        texts: { ...TEXTS, banner: "2 devices haven't synced: totals and over-admission checks are incomplete" },
        devices: [row({ stale: true }), row({ key: D2, stale: true })],
      }),
    );
    expect(text).toContain("2 devices haven&#x27;t synced: totals and over-admission checks are incomplete");
    expect(text).toContain("border-warning");
    expect(text).toContain('role="alert"');
    expect(text).not.toContain("danger");
  });

  it("a null banner is no banner at all, never a lying zero", () => {
    const text = markup(createElement(DevicesPanel, { texts: TEXTS, devices: [row()] }));
    expect(text).not.toContain('role="alert"');
    expect(text).not.toContain("haven&#x27;t synced");
  });
});
