// The devices panel (3.5 Part 3, DECISION 6 — SCN-11 + RPT-10's list and banner): the event
// dashboard's read of every scan phone of one event, and the staleness banner above it. Pure
// markup, no script: the page keeps the locale, timezone and staleness rules and hands the
// finished texts over (the ticket-type rows' own division), so the unit test renders to a
// string the way ui.test.ts does.
//
// THE BANNER, RPT-10's own words: "N devices haven't synced: totals and over-admission checks
// are incomplete" — amber (the warnings' color), because it is a freshness warning, not the
// red the over-admission alerts own (RPT-09, 3.6's half). The page interpolates the count and
// passes null when nothing is stale: a banner that showed a lying zero would cry wolf, and a
// quiet one is no banner at all.
//
// Each row: the phone's short id, the operator's e-mail, the gate, the last sync and the
// pending count the phone itself reported — the five facts DECISION 6 lists. A stale row
// carries the amber the banner owns, so the eye finds the phones the banner counted.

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
  /** The banner's own condition for this row: the amber it gets. */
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
    <section className="flex flex-col gap-3" aria-labelledby="devices-heading">
      <h2 id="devices-heading" className="text-lg font-semibold">
        {texts.title}
      </h2>

      {/* The staleness banner (RPT-10): the count is the stale devices, nothing else. */}
      {texts.banner !== null && (
        <p
          role="alert"
          className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-200"
        >
          {texts.banner}
        </p>
      )}

      {devices.length === 0 ? (
        /* No phone has synced yet — the devices rows are born at the first sync (the door's
            own upsert), so the empty state says when the list starts, not that it is broken. */
        <section className="flex flex-col gap-1 rounded-xl border border-white/15 p-4">
          <h3 className="font-semibold">{texts.emptyTitle}</h3>
          <p className="text-sm opacity-70">{texts.emptyBody}</p>
        </section>
      ) : (
        <ul className="flex flex-col gap-2">
          {devices.map((device) => (
            <li
              key={device.key}
              className={`flex flex-col gap-1 rounded-xl border p-4 text-sm ${
                device.stale ? "border-amber-400/40 bg-amber-400/10" : "border-white/15"
              }`}
            >
              <p className="font-mono break-all">{device.shortId}</p>
              <p>
                <span className="opacity-70">{texts.operatorLabel}: </span>
                {device.operator}
              </p>
              <p>
                <span className="opacity-70">{texts.gateLabel}: </span>
                {device.gate}
              </p>
              {/* A time that cannot be shown draws no line rather than a wrong one — the same
                  rule as the buyer's page. The never-synced word is a fact, not a fallback. */}
              {device.lastSync !== null && (
                <p>
                  <span className="opacity-70">{texts.lastSyncLabel}: </span>
                  {device.lastSync}
                </p>
              )}
              <p>
                <span className="opacity-70">{texts.pendingLabel}: </span>
                {device.pending}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
