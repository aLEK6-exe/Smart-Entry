// The devices panel (3.5 Part 3, DECISION 6 — SCN-11 + RPT-10's list and banner): the event
// dashboard's read of every scan phone of one event, and the staleness banner above it. Pure
// markup, no script: the page keeps the locale, timezone and staleness rules and hands the
// finished texts over (the ticket-type rows' own division), so the unit test renders to a
// string the way ui.test.ts does.
//
// THE BANNER, RPT-10's own words: "N devices haven't synced: totals and over-admission checks
// are incomplete" — in the warning color, because it is a freshness warning, not the danger
// color the over-admission alerts own (RPT-09, 3.6's half). The page interpolates the count and
// passes null when nothing is stale: a banner that showed a lying zero would cry wolf, and a
// quiet one is no banner at all.
//
// Each row: the phone's short id, the operator's e-mail, the gate, the last sync and the
// pending count the phone itself reported — the five facts DECISION 6 lists. A stale row
// carries the warning fill the banner owns, so the eye finds the phones the banner counted.
//
// UI redesign: the list is a DataTable (a table on desktop, labeled rows on phone).

import { Banner } from "@/components/ui/banner";
import { DataTable } from "@/components/ui/data-table";
import { Surface } from "@/components/ui/surface";

/** One device row, every fact already a display string: the page resolved the e-mail, the gate
 *  and the clock (each with its own honest fallback word), pluralized the pending count and
 *  asked the banner's own rule about staleness. */
export type DeviceRowView = {
  /** The React key: the device id, whole. */
  key: string;
  /** The phone's uuid cut to eight characters (shortDeviceId's own cut). */
  shortId: string;
  /** The operator's e-mail, or the page's unknown-operator word. */
  operator: string;
  /** The gate the phone last reported, or the page's no-gate word. */
  gate: string;
  /** The last sync in the event's timezone, the page's never-synced word, or null when it
   *  synced but the time cannot be shown — a line that would lie draws no line. */
  lastSync: string | null;
  /** The phone's own pending report, as a word. */
  pending: string;
  /** The banner's own condition for this row: the warning fill it gets. */
  stale: boolean;
};

/** The panel's texts, all of them finished: the page interpolates (the banner's count) and
 *  translates; the component repeats nothing. */
export type DevicesPanelTexts = {
  title: string;
  /** RPT-10's sentence with the count in it, or null when nothing is stale (no banner). */
  banner: string | null;
  emptyTitle: string;
  emptyBody: string;
  deviceLabel: string;
  operatorLabel: string;
  gateLabel: string;
  lastSyncLabel: string;
  pendingLabel: string;
};

export function DevicesPanel({
  texts,
  devices,
}: {
  texts: DevicesPanelTexts;
  devices: readonly DeviceRowView[];
}) {
  return (
    // One card, title inside, like the payments panel it sits beside on the overview.
    <Surface
      as="section"
      padded={false}
      aria-labelledby="devices-heading"
      className="flex flex-col overflow-hidden"
    >
      <h2
        id="devices-heading"
        className="flex min-h-11 items-center px-4 pt-3 font-display text-lg font-semibold text-fg sm:px-6"
      >
        {texts.title}
      </h2>

      {/* The staleness banner (RPT-10): the count is the stale devices, nothing else. */}
      {texts.banner !== null && (
        <div className="px-4 pt-2 sm:px-6">
          <Banner tone="warning" role="alert">
            {texts.banner}
          </Banner>
        </div>
      )}

      {devices.length === 0 ? (
        /* No phone has synced yet — the devices rows are born at the first sync (the door's
            own upsert), so the empty state says when the list starts, not that it is broken. */
        <div className="p-4 sm:px-6">
          <h3 className="font-body text-sm font-semibold text-fg">{texts.emptyTitle}</h3>
          <p className="font-body text-sm text-fg-muted">{texts.emptyBody}</p>
        </div>
      ) : (
        <div className="pt-2">
          <DataTable
            caption={texts.title}
            columns={[
              { key: "device", header: texts.deviceLabel },
              { key: "operator", header: texts.operatorLabel },
              { key: "gate", header: texts.gateLabel },
              { key: "lastSync", header: texts.lastSyncLabel },
              { key: "pending", header: texts.pendingLabel, align: "end" },
            ]}
            rows={devices.map((device) => ({
              key: device.key,
              // A stale row carries the warning fill the banner owns, so the eye finds the
              // phones the banner counted.
              tone: device.stale ? ("warning" as const) : undefined,
              cells: {
                device: <span className="font-mono">{device.shortId}</span>,
                operator: device.operator,
                gate: device.gate,
                // A time that cannot be shown (null) draws no line rather than a wrong one. The
                // never-synced word is a fact, not a fallback.
                lastSync: device.lastSync,
                pending: device.pending,
              },
            }))}
          />
        </div>
      )}
    </Surface>
  );
}
