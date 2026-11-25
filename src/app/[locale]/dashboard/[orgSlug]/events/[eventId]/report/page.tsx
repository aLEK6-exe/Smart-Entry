import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getPathname, Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { shortDeviceId } from "@/lib/event-devices";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import {
  SCAN_REJECT_REASONS,
  SCAN_RESULT_WORDS,
  alertTone,
  isScanResultWord,
  type ScanHistoryRow,
  type ScanRejectReason,
} from "@/lib/scan-report";
import { loadReport, type HistoryFilters } from "./load-report";
import { AlertPress } from "./alert-control";
import {
  AlertsSection,
  BreakdownSection,
  HistorySection,
  StaffSection,
  TotalsSection,
  type AlertRowView,
  type BreakdownRow,
  type HistoryRowView,
  type StaffRowView,
} from "./report-sections";

// A value that is not a UUID makes Postgres throw when it is compared with a uuid column, so it
// is turned away here, before any query, with the same 404 as an event that does not exist.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The history door's own page size (its LIMIT, pinned by the pgtap suite): a full page is the
// "there may be more" signal that draws the Older link — the audit list's own rule.
const HISTORY_PAGE_SIZE = 50;

// The edit form's own input style: the report's filter selects are the dashboard's inputs too.
const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

// 3.6 Part 2, DECISION 2: THE REPORT — one page, the scanner's reconciliation (SCN-13, RPT-07,
// RPT-09). The totals, the per-gate/per-device/per-staff blocks, the alerts list with its
// lifecycle presses, and the scan history with search, filters and the cursor pagination — 4.5's
// Analytics History section reuses these doors, it does not rebuild them.
//
// WHO MAY OPEN IT: owner and manager (view_event_dashboard — the devices panel's own set, which
// is the report doors' organizer arm and the alerts read policy). Everyone else, a removed
// member and a payment_reviewer included, gets the same 404 as a wrong address, so nobody can
// tell the page exists. The Acknowledge/Resolve presses render ONLY for resolve_alerts holders
// (owner/manager — the alerts UPDATE policy's own set), so the page gate and the write gate are
// one word and can never disagree.
//
// THE HISTORY'S STATE IS THE ADDRESS (the orders queue's own rule): a plain GET form, no
// script, so the filter is shareable and bookmarkable; the cursor is the last row's own
// (received_at, id) pair carried in the query string, and the browser's back button is the
// "newer" direction — a cursor that never skips a row is worth one full load.
export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
  searchParams: Promise<{
    q?: string | string[];
    result?: string | string[];
    gate?: string | string[];
    device?: string | string[];
    staff?: string | string[];
    before?: string | string[];
    beforeId?: string | string[];
  }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  const raw = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("ScanReport");
  const tDashboard = await getTranslations("EventDashboard");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see that user is set.
    return null;
  }

  // Row-level security hides organizations the user does not belong to, so a wrong or foreign
  // address is a plain 404 and does not reveal whether the organization exists.
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) notFound();

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "view_event_dashboard")) notFound();

  // The presses' own gate, one word with the door (the alerts UPDATE policy's set).
  const canResolve = can({ role }, "resolve_alerts");

  if (!UUID_PATTERN.test(eventId)) notFound();

  // Read with the signed-in client, never the service role, and filtered by the organization of
  // the address: an event of another organization is a 404 here even if the person can read it.
  // No event-status gate — a reconciliation is history, whatever the event's lifecycle says
  // today (the door's own decision, mirrored here).
  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, title, timezone")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) notFound();

  // The filters the address carries. Every word is guarded here, because the door's own guards
  // die at the transport (a result word outside the enum is a 22P02 the page would have to
  // catch): a stale or foreign value is no filter at all (the whole log), never an empty list —
  // the same rule the queue's type filter follows.
  const one = (value: string | string[] | undefined): string | null =>
    typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  const filters: HistoryFilters = {
    query: one(raw.q),
    result: isScanResultWord(typeof raw.result === "string" ? raw.result : undefined)
      ? (raw.result as ScanHistoryRow["result"])
      : null,
    gate: one(raw.gate),
    device: one(raw.device) !== null && UUID_PATTERN.test(one(raw.device)!) ? one(raw.device) : null,
    staff: one(raw.staff) !== null && UUID_PATTERN.test(one(raw.staff)!) ? one(raw.staff) : null,
    before: null,
    beforeId: null,
  };
  // The cursor is a pair: both halves valid, or neither (the door's own rule — a half cursor
  // would die at the transport, and dropping it whole is the honest fresh page).
  const rawBefore = one(raw.before);
  const rawBeforeId = one(raw.beforeId);
  if (
    rawBefore !== null &&
    rawBeforeId !== null &&
    UUID_PATTERN.test(rawBeforeId) &&
    !Number.isNaN(Date.parse(rawBefore))
  ) {
    filters.before = rawBefore;
    filters.beforeId = rawBeforeId;
  }
  const hasFilters =
    filters.query !== null ||
    filters.result !== null ||
    filters.gate !== null ||
    filters.device !== null ||
    filters.staff !== null;

  const loaded = await loadReport(supabase, event.id, org.id, filters);

  // The page's language for the clock: the event's own timezone, the same rule every organizer
  // page follows. Spanish uses the Paraguayan format (D16), English its own.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const timezone = typeof event.timezone === "string" ? event.timezone : "";
  const instant = (iso: string | null): string | null =>
    iso === null ? null : formatSaleInstant(iso, timezone, formatLocale);

  const reportPath = `/dashboard/${org.slug}/events/${event.id}/report`;
  const formAction = getPathname({ href: reportPath, locale });

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <Link
          href={`/dashboard/${org.slug}/events/${event.id}`}
          className="text-sm opacity-70 underline"
        >
          {t("back")}
        </Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="break-words text-sm opacity-70">{event.title}</p>
      </header>

      {loaded.report === null ? (
        /* The report door is the page's own spine: a door that will not vouch is a page that
            says so, never half of a reconciliation. */
        <p role="alert" className="text-sm text-amber-300">
          {t("loadFailed")}
        </p>
      ) : (
        <>
          <TotalsSection
            title={t("totalsTitle")}
            lines={[
              { key: "scans", label: t("totalScans"), value: String(loaded.report.totals.scans) },
              { key: "entries", label: t(loaded.report.totals.reversedAdmissions === undefined ? "totalEntries" : "netEntries"), value: String(loaded.report.totals.entriesAdmitted) },
              ...(loaded.report.totals.reversedAdmissions !== undefined && loaded.report.totals.entriesRestored !== undefined
                ? [
                    { key: "reversed", label: t("reversedAdmissions"), value: String(loaded.report.totals.reversedAdmissions) },
                    { key: "restored", label: t("entriesRestored"), value: String(loaded.report.totals.entriesRestored) },
                  ]
                : []),
              { key: "unique", label: t("totalUnique"), value: String(loaded.report.totals.uniqueTickets) },
              { key: "admitted", label: t("resultAdmitted"), value: String(loaded.report.totals.admitted) },
              { key: "manual", label: t("resultManual"), value: String(loaded.report.totals.manualAdmitted) },
              { key: "cancelled", label: t("resultCancelled"), value: String(loaded.report.totals.cancelled) },
              { key: "rejected", label: t("resultRejected"), value: String(loaded.report.totals.rejected) },
              // The five reasons ride only when they happened: a zero reason is a noise line,
              // and the rejected total above already owns the zero.
              ...SCAN_REJECT_REASONS.filter(
                (reason: ScanRejectReason) => loaded.report!.totals.byRejectReason[reason] > 0,
              ).map((reason: ScanRejectReason) => ({
                key: reason,
                label: t(`reasons.${reason}`),
                value: String(loaded.report!.totals.byRejectReason[reason]),
              })),
              ...(loaded.report.totals.notInPack > 0
                ? [{ key: "notInPack", label: t("totalNotInPack"), value: String(loaded.report.totals.notInPack) }]
                : []),
              ...(loaded.report.totals.repeatReads.reads > 0
                ? [
                    {
                      key: "repeat",
                      label: t("repeatReads"),
                      value: t("repeatReadsValue", {
                        reads: loaded.report.totals.repeatReads.reads,
                        tickets: loaded.report.totals.repeatReads.tickets,
                      }),
                    },
                  ]
                : []),
            ]}
          />

          <BreakdownSection
            title={t("gatesTitle")}
            emptyBody={t("breakdownEmpty")}
            rows={loaded.report.byGate.map(
              (row): BreakdownRow => ({
                key: row.gate ?? "no-gate",
                name: row.gate ?? tDashboard("noGate"),
                detail: t("breakdownLine", { scans: row.scans, entries: row.entries }),
              }),
            )}
          />

          <BreakdownSection
            title={t("devicesTitle")}
            emptyBody={t("breakdownEmpty")}
            rows={loaded.report.byDevice.map(
              (row): BreakdownRow => ({
                key: row.device,
                name: shortDeviceId(row.device),
                detail: t("breakdownLine", { scans: row.scans, entries: row.entries }),
              }),
            )}
          />

          <StaffSection
            title={t("staffTitle")}
            emptyBody={t("breakdownEmpty")}
            labels={{
              scans: t("staffScans"),
              entries: t("staffEntries"),
              rejected: t("staffRejected"),
              first: t("staffFirst"),
              last: t("staffLast"),
              gates: t("staffGates"),
              devices: t("staffDevices"),
            }}
            rows={loaded.report.byStaff.map(
              (row): StaffRowView => ({
                key: row.staff,
                email: row.email ?? t("unknownStaff"),
                scans: String(row.scans),
                entries: String(row.entries),
                rejected: String(row.rejected),
                firstScan: instant(row.firstScan),
                lastScan: instant(row.lastScan),
                gates: row.gates.length > 0 ? row.gates.join(", ") : tDashboard("noGate"),
                devices: row.devices.map((device) => shortDeviceId(device)).join(", "),
              }),
            )}
          />

          <AlertsSection
            texts={{
              title: t("alertsTitle"),
              emptyTitle: t("alertsEmptyTitle"),
              emptyBody: t("alertsEmptyBody"),
              detectedLabel: t("detectedLabel"),
              noteLabel: t("noteLabel"),
              loadFailed: t("alertsLoadFailed"),
            }}
            rows={(loaded.alerts?.map(
              (row): AlertRowView => ({
                key: row.id,
                holder: row.holder ?? t("unknownHolder"),
                orderRef: row.orderRef,
                allowanceLine: t("alertAllowanceLine", {
                  admitted: row.admitted,
                  allowance: row.allowance,
                  excess: row.excess,
                }),
                status: t(`status.${row.status}`),
                tone: alertTone(row.status),
                detected: instant(row.firstDetectedAt),
                acknowledged:
                  row.acknowledgedAt !== null
                    ? t("acknowledgedLine", {
                        who: loaded.resolverEmails.get(row.acknowledgedBy ?? "") ?? t("unknownStaff"),
                        time: instant(row.acknowledgedAt) ?? "",
                      })
                    : null,
                resolved:
                  row.resolvedAt !== null
                    ? t("resolvedLine", {
                        who: loaded.resolverEmails.get(row.resolvedBy ?? "") ?? t("unknownStaff"),
                        time: instant(row.resolvedAt) ?? "",
                      })
                    : null,
                note: row.note,
                // The presses render ONLY for the door's own set (resolve_alerts) and the
                // lifecycle's own states (no door back from resolved): a button that would
                // always answer not_allowed or alert_not_open is a lie, and the page refuses
                // to draw one.
                control:
                  canResolve && row.status !== "resolved" ? (
                    <div className="flex flex-wrap gap-2">
                      {row.status === "open" && (
                        <AlertPress orgId={org.id} eventId={event.id} alertId={row.id} mode="acknowledge" />
                      )}
                      <AlertPress orgId={org.id} eventId={event.id} alertId={row.id} mode="resolve" />
                    </div>
                  ) : null,
              }),
            )) ?? null}
          />

          {/* The history's filters, a plain GET form (the address is the whole state): the
              query's two rules are the door's own (holder substring, order reference whole
              word), the words are the enum's own, and the selects offer exactly what the
              report's own blocks know — the event's real gates, devices and staff. */}
          <form method="get" action={formAction} className="flex flex-col gap-3">
            <label className="flex flex-col gap-2 text-sm">
              <span className="opacity-70">{t("filterQuery")}</span>
              <input
                type="search"
                name="q"
                defaultValue={filters.query ?? ""}
                className={input}
              />
            </label>
            <label className="flex flex-col gap-2 text-sm">
              <span className="opacity-70">{t("filterResult")}</span>
              <select name="result" defaultValue={filters.result ?? ""} className={input}>
                <option value="">{t("filterAll")}</option>
                {SCAN_RESULT_WORDS.map((word) => (
                  <option key={word} value={word}>
                    {t(`results.${word}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2 text-sm">
              <span className="opacity-70">{t("filterGate")}</span>
              <select name="gate" defaultValue={filters.gate ?? ""} className={input}>
                <option value="">{t("filterAll")}</option>
                {loaded.report.byGate.map((row) => (
                  <option key={row.gate ?? "no-gate"} value={row.gate ?? ""}>
                    {row.gate ?? tDashboard("noGate")}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2 text-sm">
              <span className="opacity-70">{t("filterDevice")}</span>
              <select name="device" defaultValue={filters.device ?? ""} className={input}>
                <option value="">{t("filterAll")}</option>
                {loaded.report.byDevice.map((row) => (
                  <option key={row.device} value={row.device}>
                    {shortDeviceId(row.device)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2 text-sm">
              <span className="opacity-70">{t("filterStaff")}</span>
              <select name="staff" defaultValue={filters.staff ?? ""} className={input}>
                <option value="">{t("filterAll")}</option>
                {loaded.report.byStaff.map((row) => (
                  <option key={row.staff} value={row.staff}>
                    {row.email ?? t("unknownStaff")}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              className="self-start rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold"
            >
              {t("filterApply")}
            </button>
          </form>

          <HistorySection
            texts={{
              title: t("historyTitle"),
              loadFailed: t("historyLoadFailed"),
              emptyTitle: t("historyEmptyTitle"),
              emptyBody: t("historyEmptyBody"),
              emptyFiltered: t("historyEmptyFiltered"),
              offlineLine: t("offlineLine"),
              notInPackLine: t("notInPackLine"),
              overLimitLine: t("overLimitLine"),
              older: t("older"),
            }}
            rows={(loaded.history?.map(
              (row): HistoryRowView => ({
                key: row.id,
                received: instant(row.receivedAt),
                holder: row.holder ?? t("unknownHolder"),
                typeName: row.typeName,
                orderRef: row.orderRef,
                resultWord: t(`results.${row.result}`),
                resultTone:
                  row.result === "admitted" || row.result === "manual_admitted"
                    ? "emerald"
                    : row.result === "rejected"
                      ? "red"
                      : "neutral",
                reasonWord: row.rejectReason !== null ? t(`reasons.${row.rejectReason}`) : null,
                detail: [
                  row.entries > 0 ? t("entriesCount", { count: row.entries }) : null,
                  row.staffEmail ?? t("unknownStaff"),
                  row.gate ?? tDashboard("noGate"),
                ]
                  .filter((part) => part !== null)
                  .join(" · "),
                device: row.device === null ? "—" : shortDeviceId(row.device),
                offline: row.syncedOffline,
                notInPack: row.notInPack,
                overLimit: row.overLimit,
                ...(row.reversalId != null && row.reversedAt != null
                  ? {
                      reversalLabel: t("admissionUndone"),
                      reversalDetail: [
                        `${t("reversedAt")}: ${instant(row.reversedAt) ?? row.reversedAt}`,
                        `${t("entriesRestored")}: ${row.entries}`,
                      ].join(" · "),
                    }
                  : {}),
              }),
            )) ?? null}
            olderHref={olderHref(locale, reportPath, filters, loaded.history)}
            hasFilters={hasFilters}
          />
        </>
      )}
    </main>
  );
}

// The Older link's href: the last row's own (received_at, id) pair as the cursor, the filters
// preserved, the locale prefix kept — one indexed page older, never a skipped row. Drawn only
// when the page came back full (the door's LIMIT): an honest "there may be more", which the
// next page answers with the empty word if there was not.
function olderHref(
  locale: string,
  reportPath: string,
  filters: HistoryFilters,
  history: readonly ScanHistoryRow[] | null,
): string | null {
  if (history === null || history.length < HISTORY_PAGE_SIZE) return null;
  const last = history[history.length - 1];
  if (last === undefined) return null;
  const query = new URLSearchParams();
  if (filters.query !== null) query.set("q", filters.query);
  if (filters.result !== null) query.set("result", filters.result);
  if (filters.gate !== null) query.set("gate", filters.gate);
  if (filters.device !== null) query.set("device", filters.device);
  if (filters.staff !== null) query.set("staff", filters.staff);
  query.set("before", last.receivedAt);
  query.set("beforeId", last.id);
  const search = query.toString();
  return getPathname({ href: reportPath, locale }) + (search === "" ? "" : `?${search}`);
}
