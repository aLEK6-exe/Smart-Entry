import { Fragment, useId, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { buttonClasses } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { StatCard } from "@/components/ui/stat-card";
import { Surface } from "@/components/ui/surface";

// The report page's sections (3.6 Part 2, DECISION 2): the totals, the per-gate/per-device/
// per-staff blocks, the alerts list with its lifecycle presses, and the scan history — all
// pure markup, no script. The page owns every rule (the doors' calls, the clock, the e-mails,
// the pluralized counts) and hands the finished texts and view rows over (the devices panel's
// own division), so the unit test renders to a string the way ui.test.ts does.
//
// UI redesign: the totals are stat cards, every breakdown and the history are a DataTable (a
// table on desktop, labeled rows on phone) inside its own card, and each alert is a card of
// its own, because it holds a note, a list of scans and the lifecycle's forms.
//
// THE COLORS are the door's own honesty, one status color each, and never the scanner's own
// colors (those belong to the scanner screen): success for what entered by its code, info for
// what a human let in by hand, danger for what the door refused and for the alerts that wait
// for a human, warning for what a human should look at but the door already handled (the
// not-in-the-pack admission, the acknowledged alert). The over-limit row (RPT-07's highlight)
// carries the table's warning fill and the danger badge the alerts own, because it is exactly
// the row that made one.
//
// THE WIDTHS: a table has the least room just after the sidebar appears, so no table has more
// than six columns (who scanned, where and on which phone share one cell; a scan's entries ride
// under its result), and the cells that hold a sentence keep a small minimum width from the
// table's breakpoint up, so a name or a clock wraps between its words instead of in the middle
// of one.

const SECTION_HEADING = "font-display text-lg font-semibold text-fg";
const CARD_HEADING = "font-display text-base font-semibold text-fg";
/** A count in a table: digits that line up and never break. */
const COUNT = "tabular-nums whitespace-nowrap";
/** An id or a reference: the mono the ids wear, never broken in the middle. */
const CODE = "font-mono whitespace-nowrap";

/** A clock (or a line made of one), word by word: it wraps between its words and never inside
 *  one, so "GMT-3" stays whole. */
function Clock({ value }: { value: string }) {
  return value.split(" ").map((word, index) => (
    // The words of one clock never reorder, so the position is the key.
    <Fragment key={index}>
      {index > 0 && " "}
      <span className="whitespace-nowrap">{word}</span>
    </Fragment>
  ));
}

/** A scan's clock in a table: the date and then the time, each on its own line from the table's
 *  breakpoint up (the page's clocks put the time after their last comma), so a narrow column
 *  never parts the hour from its "PM". On a phone it is one line while it fits. */
function ScanClock({ value }: { value: string }) {
  const cut = value.lastIndexOf(", ");
  if (cut === -1) return <Clock value={value} />;
  return (
    <>
      <span className="md:block">
        <Clock value={value.slice(0, cut + 1)} />
      </span>{" "}
      <span className="md:block">
        <Clock value={value.slice(cut + 2)} />
      </span>
    </>
  );
}

/** A staff member's e-mail (or the page's unknown word): it may break after its @ before it
 *  has to break anywhere else. */
function Email({ value }: { value: string }) {
  const at = value.indexOf("@");
  if (at === -1) return value;
  return (
    <>
      {value.slice(0, at + 1)}
      <wbr />
      {value.slice(at + 1)}
    </>
  );
}

/** Who scanned and where, in one cell: the staff member, then the gate and the phone on the
 *  line under it. */
function ScannedBy({
  staff,
  gate,
  device,
  deviceIsId = true,
  strong = false,
}: {
  staff: string;
  gate: string;
  /** The phone's short id (or the page's word for an unknown one); null draws no phone. */
  device: string | null;
  /** False when the device is a word, which does not wear the mono the ids wear. */
  deviceIsId?: boolean;
  strong?: boolean;
}) {
  return (
    <span className="block md:min-w-28">
      <span className={cx("block", strong && "font-medium")}>
        <Email value={staff} />
      </span>
      <span className="block text-fg-muted">
        {gate}
        {device !== null && (
          <>
            {" · "}
            {deviceIsId ? <span className={CODE}>{device}</span> : device}
          </>
        )}
      </span>
    </span>
  );
}

/** A section's title with the links that belong to it (a CSV download) at the end of its line. */
function SectionHeading({ id, title, actions }: { id: string; title: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h2 id={id} className={SECTION_HEADING}>
        {title}
      </h2>
      {actions}
    </div>
  );
}

/** One card that holds a table edge to edge under its own title (the devices panel's shape),
 *  or the one sentence that says there is nothing to list. */
function TableCard({
  title,
  emptyBody,
  children,
}: {
  title: string;
  /** The empty sentence, or null when there are rows to show. */
  emptyBody: string | null;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <Surface as="section" padded={false} aria-labelledby={headingId} className="flex min-w-0 flex-col overflow-hidden">
      <h3 id={headingId} className={cx(CARD_HEADING, "px-4 pt-4 sm:px-6 sm:pt-5")}>
        {title}
      </h3>
      {emptyBody !== null ? (
        <p className="px-4 pt-1 pb-4 font-body text-sm text-fg-muted sm:px-6 sm:pb-5">{emptyBody}</p>
      ) : (
        <div className="pt-3">{children}</div>
      )}
    </Surface>
  );
}

// ---------------------------------------------------------------------------
// The totals
// ---------------------------------------------------------------------------

/** One total: a label and its value, already words, and an optional line under the value
 *  (the reasons behind the rejected count, the tickets behind the repeat reads). */
export type FactLine = { key: string; label: string; value: string; hint?: string };

export function TotalsSection({ title, lines }: { title: string; lines: readonly FactLine[] }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="report-totals-heading">
      <h3 id="report-totals-heading" className={CARD_HEADING}>
        {title}
      </h3>
      {/* Two to a row on a phone as well: the totals are many and each one is a short number. */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {lines.map((line) => (
          <StatCard key={line.key} label={line.label} value={line.value} hint={line.hint} />
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The per-gate / per-device breakdowns
// ---------------------------------------------------------------------------

/** One row of a breakdown: a name ("Puerta A", a short device id) and its two counts. */
export type BreakdownRow = {
  key: string;
  name: string;
  /** The name is an id (a device), so it wears the mono the ids wear. */
  code?: boolean;
  scans: string;
  entries: string;
};

export function BreakdownSection({
  title,
  emptyBody,
  labels,
  rows,
}: {
  title: string;
  emptyBody: string;
  /** The three column headers: what the rows are (gate, device) and the two counts. */
  labels: { name: string; scans: string; entries: string };
  rows: readonly BreakdownRow[];
}) {
  return (
    <TableCard title={title} emptyBody={rows.length === 0 ? emptyBody : null}>
      <DataTable
        caption={title}
        columns={[
          { key: "name", header: labels.name },
          { key: "scans", header: labels.scans, align: "end" },
          { key: "entries", header: labels.entries, align: "end" },
        ]}
        rows={rows.map((row) => ({
          key: row.key,
          cells: {
            name: row.code ? <span className={CODE}>{row.name}</span> : row.name,
            scans: <span className={COUNT}>{row.scans}</span>,
            entries: <span className={COUNT}>{row.entries}</span>,
          },
        }))}
      />
    </TableCard>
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
  /** The column headers, plus the two words of the clocks' lines ("First:" / "last:"). */
  labels: {
    staff: string;
    scans: string;
    entries: string;
    rejected: string;
    first: string;
    last: string;
    gates: string;
    devices: string;
  };
  rows: readonly StaffRowView[];
}) {
  return (
    <TableCard title={title} emptyBody={rows.length === 0 ? emptyBody : null}>
      <DataTable
        caption={title}
        columns={[
          { key: "staff", header: labels.staff },
          { key: "gates", header: labels.gates },
          { key: "devices", header: labels.devices },
          { key: "scans", header: labels.scans, align: "end" },
          { key: "entries", header: labels.entries, align: "end" },
          { key: "rejected", header: labels.rejected, align: "end" },
        ]}
        rows={rows.map((row) => ({
          key: row.key,
          cells: {
            staff: (
              <span className="block md:min-w-28">
                <span className="block font-medium">
                  <Email value={row.email} />
                </span>
                {/* A clock that cannot be shown draws no line rather than a wrong one — the same
                    rule as every organizer screen. Each clock has its own line, so its word
                    starts with a capital there. */}
                {row.firstScan !== null && row.lastScan !== null && (
                  <>
                    <span className="block text-fg-muted">
                      {labels.first} <Clock value={row.firstScan} />
                    </span>
                    <span className="block text-fg-muted first-letter:uppercase">
                      {labels.last} <Clock value={row.lastScan} />
                    </span>
                  </>
                )}
              </span>
            ),
            gates: <span className="block md:min-w-16">{row.gates}</span>,
            // The short ids, one after another: the list wraps between two ids, never inside one.
            devices:
              row.devices === "" ? null : (
                <span className="font-mono">
                  <Clock value={row.devices} />
                </span>
              ),
            scans: <span className={COUNT}>{row.scans}</span>,
            entries: <span className={COUNT}>{row.entries}</span>,
            rejected: <span className={COUNT}>{row.rejected}</span>,
          },
        }))}
      />
    </TableCard>
  );
}

// ---------------------------------------------------------------------------
// Staff by gate and device (RPT-06's breakdown, with each phone's freshness)
// ---------------------------------------------------------------------------

/** One staff member at one gate on one phone, every fact already words. */
export type StaffDeviceRowView = {
  key: string;
  staff: string;
  gate: string;
  /** The phone's short id, or the page's unknown-device word. */
  device: string;
  /** False when the device is the unknown word, which is not an id. */
  deviceKnown: boolean;
  scans: string;
  entries: string;
  rejected: string;
  /** The phone's last sync, or the page's unknown word. */
  lastSync: string;
  /** "3 pending on device": what the phone still holds, as the page's own sentence. */
  pending: string;
};

export function StaffDevicesSection({
  title,
  labels,
  rows,
}: {
  title: string;
  labels: { staff: string; scans: string; entries: string; rejected: string; lastSync: string };
  rows: readonly StaffDeviceRowView[];
}) {
  return (
    <TableCard title={title} emptyBody={null}>
      <DataTable
        caption={title}
        columns={[
          { key: "staff", header: labels.staff },
          { key: "scans", header: labels.scans, align: "end" },
          { key: "entries", header: labels.entries, align: "end" },
          { key: "rejected", header: labels.rejected, align: "end" },
          { key: "lastSync", header: labels.lastSync },
        ]}
        rows={rows.map((row) => ({
          key: row.key,
          cells: {
            staff: (
              <ScannedBy staff={row.staff} gate={row.gate} device={row.device} deviceIsId={row.deviceKnown} strong />
            ),
            scans: <span className={COUNT}>{row.scans}</span>,
            entries: <span className={COUNT}>{row.entries}</span>,
            rejected: <span className={COUNT}>{row.rejected}</span>,
            // The phone's freshness: when it last synced, and what it still holds — unsynced
            // scans are not counted yet, so the two are read together.
            lastSync: (
              <span className="block md:min-w-24">
                <span className="block">
                  <Clock value={row.lastSync} />
                </span>
                <span className="block text-fg-muted">{row.pending}</span>
              </span>
            ),
          },
        }))}
      />
    </TableCard>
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

// The lifecycle's three colors (alertTone's words, the door's own): an open alert is the danger
// color the over-admission banner owns, an acknowledged one is a caution somebody has seen, and
// a resolved one is a plain card with the success word on it.
const ALERT_CARD_CLASS: Record<AlertRowView["tone"], string> = {
  red: "border-danger bg-danger-soft",
  amber: "border-warning bg-warning-soft",
  emerald: "border-line bg-surface-1",
};

const ALERT_BADGE_TONE: Record<AlertRowView["tone"], "danger" | "warning" | "success"> = {
  red: "danger",
  amber: "warning",
  emerald: "success",
};

// A badge's fill is the card's own fill on the two tinted cards, so the status badge gets a
// line in its own color there to stay a badge.
const ALERT_BADGE_OUTLINED: Record<AlertRowView["tone"], boolean> = {
  red: true,
  amber: true,
  emerald: false,
};

export function AlertsSection({
  texts,
  rows,
  actions,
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
  /** The section's own links (the alerts CSV), beside its title. */
  actions?: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="report-alerts-heading">
      <SectionHeading id="report-alerts-heading" title={texts.title} actions={actions} />
      {rows === null ? (
        <Banner tone="warning" role="alert">
          {texts.loadFailed}
        </Banner>
      ) : rows.length === 0 ? (
        <EmptyState title={texts.emptyTitle} body={texts.emptyBody} headingLevel={3} />
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => (
            <li
              key={row.key}
              className={cx(
                "flex min-w-0 flex-col gap-3 rounded-ui-md border p-4 font-body text-sm text-fg elevation-card sm:p-6",
                ALERT_CARD_CLASS[row.tone],
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                <div className="min-w-0">
                  <p className="text-base font-semibold wrap-anywhere">{row.holder}</p>
                  {row.orderRef !== null && <p className={cx(CODE, "text-fg-muted")}>{row.orderRef}</p>}
                </div>
                <Badge tone={ALERT_BADGE_TONE[row.tone]} outlined={ALERT_BADGE_OUTLINED[row.tone]}>
                  {row.status}
                </Badge>
              </div>
              <p className="font-medium">{row.allowanceLine}</p>
              {(row.detected !== null || row.acknowledged !== null || row.resolved !== null) && (
                <div className="flex flex-col gap-0.5 wrap-anywhere text-fg-muted">
                  {row.detected !== null && (
                    <p>
                      {texts.detectedLabel}: {row.detected}
                    </p>
                  )}
                  {row.acknowledged !== null && <p>{row.acknowledged}</p>}
                  {row.resolved !== null && <p>{row.resolved}</p>}
                </div>
              )}
              {row.note !== null && (
                <div className="flex flex-col gap-1 rounded-ui-sm border border-line bg-surface-1 p-3">
                  <span className="font-medium text-fg-muted">{texts.noteLabel}</span>
                  <p className="wrap-anywhere whitespace-pre-line">{row.note}</p>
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
// One ticket's scans (RPT-09's detail view: who, where, when), under its alert
// ---------------------------------------------------------------------------

/** The tone of a result's badge: admitted by its code, admitted by hand, refused, or a read
 *  that admitted nobody. */
export type ScanResultTone = "success" | "info" | "danger" | "neutral";

/** The column headers the scan tables share. The result column also holds the scan's entries,
 *  and the staff column the gate and the phone, each on the line under. */
export type ScanColumnLabels = {
  time: string;
  result: string;
  staff: string;
};

export type TicketScanView = {
  key: string;
  time: string | null;
  /** Null when the stored word is one the page does not know: the badge is not drawn. */
  resultWord: string | null;
  resultTone: ScanResultTone;
  /** "3 entries": the count the page pluralized. */
  entries: string;
  staff: string;
  gate: string;
  /** The phone's short id, or null when the scan carries none. */
  device: string | null;
  overLimit: boolean;
};

export function TicketScans({
  caption,
  labels,
  overLimitLine,
  rows,
}: {
  /** The sentence above the table, which also names it. */
  caption: string;
  labels: ScanColumnLabels;
  overLimitLine: string;
  rows: readonly TicketScanView[];
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="font-body text-sm text-fg-muted">{caption}</p>
      <div className="overflow-hidden rounded-ui-sm border border-line bg-surface-1">
        <DataTable
          caption={caption}
          columns={[
            { key: "time", header: labels.time },
            { key: "result", header: labels.result },
            { key: "staff", header: labels.staff },
          ]}
          rows={rows.map((row) => ({
            key: row.key,
            // The scans that pushed the ticket past its allowance are the ones the alert is
            // about: they carry the table's warning fill and the danger badge.
            tone: row.overLimit ? ("warning" as const) : undefined,
            cells: {
              time:
                row.time === null ? null : (
                  <span className="block md:min-w-32">
                    <ScanClock value={row.time} />
                  </span>
                ),
              result: (
                <span className="flex flex-col items-end gap-1.5 md:items-start">
                  {(row.resultWord !== null || row.overLimit) && (
                    <span className="flex flex-wrap justify-end gap-1.5 md:justify-start">
                      {row.resultWord !== null && <Badge tone={row.resultTone}>{row.resultWord}</Badge>}
                      {row.overLimit && <Badge tone="danger">{overLimitLine}</Badge>}
                    </span>
                  )}
                  <span className="text-fg-muted">{row.entries}</span>
                </span>
              ),
              staff: <ScannedBy staff={row.staff} gate={row.gate} device={row.device} />,
            },
          }))}
        />
      </div>
    </div>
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
  /** The result word, already translated; the tone decides its badge. */
  resultWord: string;
  resultTone: ScanResultTone;
  /** The reject reason's word, only on the rejected rows. */
  reasonWord: string | null;
  /** "2 entries": how many the read let in, pluralized by the page; null when it admitted
   *  nobody. */
  entries: string | null;
  /** Who scanned: the staff member's e-mail, or the page's unknown word. */
  staff: string;
  /** Where: the gate, or the page's no-gate word. */
  gate: string;
  /** The phone's short id, in the mono the ids wear; null when the scan carries none. */
  device: string | null;
  offline: boolean;
  notInPack: boolean;
  overLimit: boolean;
  /** SCN-14: localized reversal information, when confirmed. */
  reversalLabel?: string;
  reversalDetail?: string;
};

export function HistorySection({
  texts,
  labels,
  rows,
  olderHref,
  hasFilters,
  actions,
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
  /** The column headers: the scan tables' own, plus the ticket's. */
  labels: ScanColumnLabels & { ticket: string };
  rows: readonly HistoryRowView[] | null;
  /** The next page's link (the last row's own pair as the cursor), or null at the log's end. */
  olderHref: string | null;
  /** Whether the current view carries any filter — the empty word differs, the rows do not. */
  hasFilters: boolean;
  /** The section's own links (the history CSV), beside its title. */
  actions?: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="report-history-heading">
      <SectionHeading id="report-history-heading" title={texts.title} actions={actions} />
      {rows === null ? (
        <Banner tone="warning" role="alert">
          {texts.loadFailed}
        </Banner>
      ) : rows.length === 0 ? (
        <EmptyState
          title={texts.emptyTitle}
          body={hasFilters ? texts.emptyFiltered : texts.emptyBody}
          headingLevel={3}
        />
      ) : (
        <>
          <Surface padded={false} className="overflow-hidden">
            <DataTable
              caption={texts.title}
              columns={[
                { key: "time", header: labels.time },
                { key: "ticket", header: labels.ticket },
                { key: "result", header: labels.result },
                { key: "staff", header: labels.staff },
              ]}
              rows={rows.map((row) => ({
                key: row.key,
                // RPT-07's highlight: a row tied to an over-limit alert carries the table's
                // warning fill, and the danger badge below says why.
                tone: row.overLimit ? ("warning" as const) : undefined,
                cells: {
                  // The server's clock first (the row carries the device's own too) — the one
                  // clock both sides can trust.
                  time:
                    row.received === null ? null : (
                      <span className="block md:min-w-32">
                        <ScanClock value={row.received} />
                      </span>
                    ),
                  ticket: (
                    <span className="block md:min-w-20">
                      <span className="block font-medium">{row.holder}</span>
                      {(row.typeName !== null || row.orderRef !== null) && (
                        <span className="block text-fg-muted">
                          {row.typeName}
                          {row.typeName !== null && row.orderRef !== null && " · "}
                          {row.orderRef !== null && <span className={CODE}>{row.orderRef}</span>}
                        </span>
                      )}
                    </span>
                  ),
                  result: (
                    <span className="flex flex-col items-end gap-1.5 md:max-w-64 md:items-start">
                      <span className="flex flex-wrap justify-end gap-1.5 md:justify-start">
                        <Badge tone={row.resultTone}>{row.resultWord}</Badge>
                        {row.offline && <Badge>{texts.offlineLine}</Badge>}
                        {/* The line in its own color keeps it a badge on the highlighted row,
                            whose fill is the badge's own. */}
                        {row.notInPack && (
                          <Badge tone="warning" outlined>
                            {texts.notInPackLine}
                          </Badge>
                        )}
                        {row.overLimit && <Badge tone="danger">{texts.overLimitLine}</Badge>}
                      </span>
                      {row.entries !== null && <span className="text-fg-muted">{row.entries}</span>}
                      {row.reasonWord !== null && <span className="text-fg-muted">{row.reasonWord}</span>}
                      {row.reversalLabel !== undefined && (
                        <span className="block rounded-ui-sm border border-warning bg-warning-soft px-2.5 py-1.5 text-left">
                          <span className="block font-semibold">{row.reversalLabel}</span>
                          {row.reversalDetail !== undefined && (
                            <span className="block text-fg-muted">
                              <Clock value={row.reversalDetail} />
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                  ),
                  staff: <ScannedBy staff={row.staff} gate={row.gate} device={row.device} />,
                },
              }))}
            />
          </Surface>
          {/* The cursor is the last row's own (received_at, id) pair, carried in the address:
              a plain link, shared and bookmarkable, and the browser's back button is the
              "newer" direction — the honest price of a cursor that never skips a row. */}
          {olderHref !== null && (
            <a href={olderHref} className={buttonClasses("secondary", "self-end")}>
              {texts.older}
            </a>
          )}
        </>
      )}
    </section>
  );
}
