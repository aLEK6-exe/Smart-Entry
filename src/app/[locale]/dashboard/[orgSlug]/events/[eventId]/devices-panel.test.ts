// 3.5 Part 3: tests of the devices panel (src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/
// devices-panel.tsx) — RPT-10's list and banner. Rendered to a string the way ui.test.ts does;
// nothing here needs a browser, and the page owns every rule (staleness, e-mails, formatting).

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
  it("shows the five facts DECISION 6 lists, on every row", () => {
    const text = markup(
      createElement(DevicesPanel, { texts: TEXTS, devices: [row(), row({ key: D2, shortId: "00000000…" })] }),
    );
    expect(text).toContain(">Devices</h2>");
    expect(text).toContain("00000000…");
    expect(text).toContain("Operator: ");
    expect(text).toContain("staff@hand.test");
    expect(text).toContain("Gate: ");
    expect(text).toContain("Puerta A");
    expect(text).toContain("Last sync: ");
    expect(text).toContain("Thu, Dec 3, 2026, 5:59 PM GMT-4");
    expect(text).toContain("Pending: ");
    expect(text).toContain("0");
  });

  it("a fresh row wears the neutral border, a stale one the banner's own amber", () => {
    const fresh = markup(createElement(DevicesPanel, { texts: TEXTS, devices: [row()] }));
    expect(fresh).toContain("border-white/15");
    expect(fresh).not.toContain("border-amber-400/40");

    const stale = markup(
      createElement(DevicesPanel, {
        texts: TEXTS,
        devices: [row({ stale: true, pending: "3" })],
      }),
    );
    expect(stale).toContain("border-amber-400/40");
    expect(stale).toContain("Pending: </span>3");
  });

  it("the empty state says when the list starts, not that it is broken", () => {
    const text = markup(createElement(DevicesPanel, { texts: TEXTS, devices: [] }));
    expect(text).toContain("No devices yet");
    expect(text).toContain("Phones appear here after their first sync.");
    expect(text).not.toContain("<ul");
  });

  it("a row whose e-mail or clock the page could not resolve says so in words, never in blanks", () => {
    const text = markup(
      createElement(DevicesPanel, {
        texts: TEXTS,
        devices: [
          row({ operator: "Unknown operator", gate: "No gate", lastSync: "Never synced" }),
        ],
      }),
    );
    // The label rides its own span (the opacity the dashboard's facts wear), so the value
    // follows the span's close — the screen a human reads, with the markup's seam showing.
    expect(text).toContain("Operator: </span>Unknown operator");
    expect(text).toContain("Gate: </span>No gate");
    expect(text).toContain("Last sync: </span>Never synced");
  });

  it("a sync time that cannot be shown draws no line rather than a wrong one", () => {
    const text = markup(
      createElement(DevicesPanel, { texts: TEXTS, devices: [row({ lastSync: null })] }),
    );
    expect(text).not.toContain("Last sync: ");
  });
});

describe("DevicesPanel's banner (RPT-10's own words)", () => {
  it("carries the sentence with the count, in the amber the warnings own", () => {
    const text = markup(
      createElement(DevicesPanel, {
        texts: { ...TEXTS, banner: "2 devices haven't synced: totals and over-admission checks are incomplete" },
        devices: [row({ stale: true }), row({ key: D2, stale: true })],
      }),
    );
    expect(text).toContain("2 devices haven&#x27;t synced: totals and over-admission checks are incomplete");
    expect(text).toContain("border-amber-400/40");
    expect(text).toContain("bg-amber-400/10");
    expect(text).toContain('role="alert"');
  });

  it("a null banner is no banner at all — never a lying zero", () => {
    const text = markup(createElement(DevicesPanel, { texts: TEXTS, devices: [row()] }));
    expect(text).not.toContain("role=");
    expect(text).not.toContain("haven&#x27;t synced");
  });
});
