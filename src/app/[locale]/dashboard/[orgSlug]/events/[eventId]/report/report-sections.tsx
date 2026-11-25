import type { ReactNode } from "react";

// The report page's sections (3.6 Part 2, DECISION 2): the totals, the per-gate/per-device/
// per-staff blocks, the alerts list with its lifecycle presses, and the scan history — all
// pure markup, no script. The page owns every rule (the doors' calls, the clock, the e-mails,
// the pluralized counts) and hands the finished texts and view rows over (the devices panel's
// own division), so the unit test renders to a string the way ui.test.ts does.
//
// THE COLORS are the door's own honesty, one spelling each: emerald for what entered, red for
// what the door refused and for the alerts that wait for a human, amber for what a human should
// look at but the door already handled (the not-in-the-pack admission, the acknowledged alert).
// The over-limit row (RPT-07's highlight) wears the red the alerts own, because it is exactly
// the row that made one.

// ---------------------------------------------------------------------------
// The totals
// ---------------------------------------------------------------------------

/** One line of the totals: a label and its value, already words. */
export type FactLine = { key: string; label: string; value: string };

export function TotalsSection({ title, lines }: { title: string; lines: readonly FactLine[] }) {
  return (
    <section className="flex flex-col gap-2" aria-labelledby="report-totals-heading">
      <h2 id="report-totals-heading" className="text-lg font-semibold">
        {title}
      </h2>
      <ul className="flex flex-col gap-1 rounded-xl border border-white/15 p-4 text-sm">
        {lines.map((line) => (
          <li key={line.key} className="flex items-baseline justify-between gap-3">
            <span className="opacity-70">{line.label}</span>
            <span className="font-semibold">{line.value}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The per-gate / per-device breakdowns
// ---------------------------------------------------------------------------

/** One row of a breakdown: a name ("Puerta A", a short device id) and its detail line. */
export type BreakdownRow = { key: string; name: string; detail: string };

export function BreakdownSection({
  title,
  emptyBody,
  rows,
}: {
  title: string;
  emptyBody: string;
  rows: readonly BreakdownRow[];
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm opacity-70">{emptyBody}</p>
      ) : (
        <ul className="flex flex-col gap-1 rounded-xl border border-white/15 p-4 text-sm">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
              <span className="min-w-0 wrap-anywhere">{row.name}</span>
              <span className="min-w-0 wrap-anywhere opacity-70 sm:text-right">{row.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The per-staff block (the honest core 4.5's full home will grow from)
// ---------------------------------------------------------------------------

export type StaffRowView = {
  key: string;
  email: string;
  scans: string;
  entries: string;
  rejected: string;
  firstScan: string | null;
  lastScan: string | null;
  gates: string;
  devices: string;
};

export function StaffSection({
  title,
  emptyBody,
  labels,
  rows,
}: {
  title: string;
  emptyBody: string;
  labels: { scans: string; entries: string; rejected: string; first: string; last: string; gates: string; devices: string };
  rows: readonly StaffRowView[];
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm opacity-70">{emptyBody}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-col gap-1 rounded-xl border border-white/15 p-4 text-sm">
              <p className="break-all">{row.email}</p>
              <p className="opacity-70">
                {labels.scans} {row.scans} · {labels.entries} {row.entries} · {labels.rejected} {row.rejected}
              </p>
              {/* A clock that cannot be shown draws no line rather than a wrong one — the same
                  rule as every organizer screen. */}
              {row.firstScan !== null && row.lastScan !== null && (
                <p className="opacity-70">
                  {labels.first} {row.firstScan} · {labels.last} {row.lastScan}
                </p>
              )}
              <p className="opacity-70">
                {labels.gates} {row.gates} · {labels.devices} {row.devices}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The alerts list (RPT-09, §6.7 rule 5: open AND closed, never auto-closed)
// ---------------------------------------------------------------------------

export type AlertRowView = {
  key: string;
  holder: string;
  orderRef: string | null;
  /** "6 of 4 admitted · 2 over" — the arithmetic the page interpolated. */
  allowanceLine: string;
  status: string;
  tone: "red" | "amber" | "emerald";
  detected: string | null;
  acknowledged: string | null;
  resolved: string | null;
  note: string | null;
  details?: ReactNode;
  /** The lifecycle presses, rendered by the page only for resolve_alerts holders — the
   *  component draws exactly what it is handed, never a press the door would refuse. */
  control: ReactNode;
};

const ALERT_TONE_CLASS: Record<AlertRowView["tone"], string> = {
  red: "border-red-400/40 bg-red-400/10",
  amber: "border-amber-400/40 bg-amber-400/10",
  emerald: "border-emerald-400/40 bg-emerald-400/10",
};

export function AlertsSection({
  texts,
  rows,
}: {
  texts: {
    title: string;
    emptyTitle: string;
    emptyBody: string;
    detectedLabel: string;
    noteLabel: string;
    loadFailed: string;
  };
  /** Null while the read failed: the list says so, the page keeps the rest. */
  rows: readonly AlertRowView[] | null;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{texts.title}</h2>
      {rows === null ? (
        <p role="alert" className="text-sm text-amber-300">
          {texts.loadFailed}
        </p>
      ) : rows.length === 0 ? (
        <section className="flex flex-col gap-1 rounded-xl border border-white/15 p-4">
          <h3 className="font-semibold">{texts.emptyTitle}</h3>
          <p className="text-sm opacity-70">{texts.emptyBody}</p>
        </section>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li
              key={row.key}
              className={`flex flex-col gap-1 rounded-xl border p-4 text-sm ${ALERT_TONE_CLASS[row.tone]}`}
            >
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 break-all font-semibold">{row.holder}</p>
                {row.orderRef !== null && (
                  <p className="font-mono text-xs opacity-70">{row.orderRef}</p>
                )}
              </div>
              <p>{row.allowanceLine}</p>
              {row.detected !== null && (
                <p className="opacity-70">
                  {texts.detectedLabel}: {row.detected}
                </p>
              )}
              {row.acknowledged !== null && <p className="opacity-70">{row.acknowledged}</p>}
              {row.resolved !== null && <p className="opacity-70">{row.resolved}</p>}
              {row.note !== null && (
                <div className="flex flex-col gap-0.5">
                  <span className="opacity-70">{texts.noteLabel}</span>
                  <p className="whitespace-pre-line">{row.note}</p>
                </div>
              )}
              {row.details}
              {row.control}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The scan history (RPT-07's log)
// ---------------------------------------------------------------------------

export type HistoryRowView = {
  key: string;
  received: string | null;
  holder: string;
  typeName: string | null;
  orderRef: string | null;
  /** The result word, already translated; the tone decides its color. */
  resultWord: string;
  resultTone: "emerald" | "red" | "neutral";
  /** The reject reason's word, only on the rejected rows. */
  reasonWord: string | null;
  /** The who/where/entries line, finished by the page: "2 entradas · staff · Puerta A". */
  detail: string;
  /** The phone's short id, its own line in the mono the ids wear. */
  device: string;
  offline: boolean;
  notInPack: boolean;
  overLimit: boolean;
  /** SCN-14: localized reversal information, when confirmed. */
  reversalLabel?: string;
  reversalDetail?: string;
};

const RESULT_TONE_CLASS: Record<HistoryRowView["resultTone"], string> = {
  emerald: "text-emerald-300",
  red: "text-red-300",
  neutral: "opacity-70",
};

export function HistorySection({
  texts,
  rows,
  olderHref,
  hasFilters,
}: {
  texts: {
    title: string;
    loadFailed: string;
    emptyTitle: string;
    emptyBody: string;
    emptyFiltered: string;
    offlineLine: string;
    notInPackLine: string;
    overLimitLine: string;
    older: string;
  };
  rows: readonly HistoryRowView[] | null;
  /** The next page's link (the last row's own pair as the cursor), or null at the log's end. */
  olderHref: string | null;
  /** Whether the current view carries any filter — the empty word differs, the rows do not. */
  hasFilters: boolean;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{texts.title}</h2>
      {rows === null ? (
        <p role="alert" className="text-sm text-amber-300">
          {texts.loadFailed}
        </p>
      ) : rows.length === 0 ? (
        <section className="flex flex-col gap-1 rounded-xl border border-white/15 p-4">
          <h3 className="font-semibold">{texts.emptyTitle}</h3>
          <p className="text-sm opacity-70">{hasFilters ? texts.emptyFiltered : texts.emptyBody}</p>
        </section>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {rows.map((row) => (
              <li
                key={row.key}
                className={`flex flex-col gap-1 rounded-xl border p-4 text-sm ${
                  row.overLimit ? "border-red-400/40 bg-red-400/10" : "border-white/15"
                }`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <p className={`font-semibold ${RESULT_TONE_CLASS[row.resultTone]}`}>{row.resultWord}</p>
                  {/* The server's clock first (the row carries the device's own too, below) —
                      the one clock both sides can trust. */}
                  {row.received !== null && (
                    <p className="whitespace-nowrap text-xs opacity-70">{row.received}</p>
                  )}
                </div>
                <p className="min-w-0 break-all">
                  {row.holder}
                  {row.typeName !== null && <span className="opacity-70"> · {row.typeName}</span>}
                  {row.orderRef !== null && (
                    <span className="font-mono text-xs opacity-70"> · {row.orderRef}</span>
                  )}
                </p>
                <p className="opacity-70">{row.detail}</p>
                {row.reversalLabel !== undefined && (
                  <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-2 text-amber-300">
                    <p className="font-semibold">{row.reversalLabel}</p>
                    {row.reversalDetail !== undefined && <p className="mt-1 text-xs">{row.reversalDetail}</p>}
                  </div>
                )}
                <p className="break-all font-mono text-xs opacity-70">{row.device}</p>
                {row.reasonWord !== null && <p className="opacity-70">{row.reasonWord}</p>}
                {row.offline && <p className="opacity-70">{texts.offlineLine}</p>}
                {row.notInPack && <p className="text-amber-300">{texts.notInPackLine}</p>}
                {row.overLimit && <p className="text-red-300">{texts.overLimitLine}</p>}
              </li>
            ))}
          </ul>
          {/* The cursor is the last row's own (received_at, id) pair, carried in the address:
              a plain link, shared and bookmarkable, and the browser's back button is the
              "newer" direction — the honest price of a cursor that never skips a row. */}
          {olderHref !== null && (
            <a href={olderHref} className="self-start text-sm underline">
              {texts.older}
            </a>
          )}
        </>
      )}
    </section>
  );
}
