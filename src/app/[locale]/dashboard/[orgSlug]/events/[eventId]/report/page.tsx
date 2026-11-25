import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getPathname, Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { shortDeviceId, staleDeviceCount } from "@/lib/event-devices";
import { eventTimeZone } from "@/lib/event-list";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import {
  SCAN_REJECT_REASONS,
  SCAN_RESULT_WORDS,
  alertTone,
  readAlertBanner,
  isScanResultWord,
  type ScanHistoryRow,
  type ScanRejectReason,
} from "@/lib/scan-report";
import { AlertBanner } from "../alert-banner";
import { loadEventDevices } from "../load-devices";
import { SalesAnalytics } from "../sales-analytics";
import { CheckInProgress, DoorFlow } from "./door-highlights";
import { readReportFilters, reportQuery, type HistoryFilters } from "./filters";
import { LiveRefresh } from "./live-refresh";
import { loadReport } from "./load-report";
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

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, orgSlug, eventId } = await params;
  const raw = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("ScanReport");
  const tDashboard = await getTranslations("EventDashboard");
  const tAnalytics = await getTranslations("EventAnalytics");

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
  const canExport = can({ role }, "export_data");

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
  if (!can({ role }, "view_analytics")) {
    const { data: allowed } = await supabase.rpc("can_read_event_analytics", { p_event: event.id });
    if (allowed !== true) notFound();
  }

  const timezone = eventTimeZone(event.timezone);
  const { filters, rangeInvalid } = readReportFilters(raw, timezone);
  const hasFilters = reportQuery(filters).size > 0;
  const [loaded, freshness] = await Promise.all([
    loadReport(supabase, event.id, org.id, filters, rangeInvalid),
    loadEventDevices(supabase, event.id, org.id),
  ]);
  const stale = freshness === null ? 0 : staleDeviceCount(freshness.devices, freshness.nowMs, 30);
  const reportAlerts = loaded.report?.alerts;
  const banner = reportAlerts === undefined ? readAlertBanner(loaded.alerts) : {
    count: reportAlerts.open + reportAlerts.acknowledged,
    excess: reportAlerts.liveExcess,
  };
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const instant = (iso: string | null): string | null =>
    iso === null ? null : formatSaleInstant(iso, timezone, formatLocale);
  const staffNames = new Map(loaded.report?.byStaff.map((staff) => [staff.staff, staff.email]));
  const alertStaffNames = new Map(loaded.options?.byStaff.map((staff) => [staff.staff, staff.email]));

  const dashboardPath = `/dashboard/${org.slug}/events/${event.id}`;
  const reportPath = `${dashboardPath}/report`;
  const formAction = getPathname({ href: reportPath, locale });
  const exportPath = getPathname({ href: `${reportPath}/export`, locale });
  const exportLink = (type: string) => {
    const query = type === "history" || type === "staff" ? reportQuery(filters) : new URLSearchParams();
    query.set("type", type);
    return `${exportPath}?${query}`;
  };
  const shownAlert = typeof raw.alert === "string"
    ? loaded.alerts?.find((row) => row.id === raw.alert)
    : undefined;
  const detailRead = shownAlert === undefined ? null : await supabase
    .from("scan_events")
    .select("id, scanned_at, result, entries, gate, device_id, staff_user_id, over_limit")
    .eq("event_id", event.id).eq("ticket_id", shownAlert.ticketId)
    .order("over_limit", { ascending: false })
    .order("scanned_at", { ascending: false }).order("id", { ascending: false }).limit(50);
  const detailUrl = (id: string | null) => {
    const query = reportQuery(filters);
    if (id !== null) query.set("alert", id);
    return `${formAction}${query.size === 0 ? "" : `?${query}`}#alerts`;
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <Link
          href={`/dashboard/${org.slug}/events/${event.id}`}
          className="text-sm opacity-70 underline"
        >
          {t("back")}
        </Link>
        <h1 className="text-2xl font-bold">{tAnalytics("title")}</h1>
        <p className="break-words text-sm opacity-70">{event.title}</p>
      </header>

      <nav aria-label={tAnalytics("title")} className="flex flex-wrap gap-3">
        {(["sales", "door", "staff", "history"] as const).map((section) => (
          <a key={section} href={`#${section}`} className="inline-flex min-h-11 items-center underline">
            {tAnalytics(section)}
          </a>
        ))}
      </nav>
      <LiveRefresh pause={tAnalytics("pause")} resume={tAnalytics("resume")} active={tAnalytics("live")} />
      {banner !== null && banner.count > 0 && (
        <AlertBanner sentence={tDashboard("alertBanner", { count: banner.count, excess: banner.excess })} href="#alerts" />
      )}
      {freshness === null ? (
        <p role="alert" className="text-sm text-fg-muted">{tDashboard("loadFailed")}</p>
      ) : stale > 0 && (
        <p role="status" className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-200">
          {tDashboard("banner", { count: stale })}
        </p>
      )}

      <SalesAnalytics supabase={supabase} eventId={event.id} />
      {loaded.door !== null && <CheckInProgress progress={loaded.door.progress} />}

      <form method="get" action={formAction} id="analytics-filters" className="grid gap-3 sm:grid-cols-2">
        <h2 className="text-xl font-bold sm:col-span-2">{tAnalytics("filters")}</h2>
        <p className="text-sm text-fg-muted sm:col-span-2">{tAnalytics("filterZone", { timezone })}</p>
        {(["from", "to"] as const).map((bound) => (
          <label className="flex min-w-0 flex-col gap-2 text-sm" key={bound}>
            <span>{tAnalytics(bound)}</span>
            <input type="datetime-local" name={bound} aria-invalid={rangeInvalid}
              defaultValue={(bound === "from" ? filters.fromLocal : filters.toLocal) ?? ""} className={input} />
          </label>
        ))}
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
            {filters.gate !== null && !loaded.options?.byGate.some((row) => row.gate === filters.gate) && (
              <option value={filters.gate}>{filters.gate}</option>
            )}
            {loaded.options?.byGate.filter((row) => row.gate !== null).map((row) => (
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
            {filters.device !== null && !loaded.options?.byDevice.some((row) => row.device === filters.device) && (
              <option value={filters.device}>{shortDeviceId(filters.device)}</option>
            )}
            {loaded.options?.byDevice.map(({ device }) => device === null ? null : (
              <option key={device} value={device}>
                {shortDeviceId(device)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-2 text-sm">
          <span className="opacity-70">{t("filterStaff")}</span>
          <select name="staff" defaultValue={filters.staff ?? ""} className={input}>
            <option value="">{t("filterAll")}</option>
            {filters.staff !== null && !loaded.options?.byStaff.some((row) => row.staff === filters.staff) && (
              <option value={filters.staff}>{t("unknownStaff")}</option>
            )}
            {loaded.options?.byStaff.map((row) => (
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
        {hasFilters && <Link href={reportPath} className="inline-flex min-h-11 items-center self-start underline">{tAnalytics("clear")}</Link>}
      </form>


      {canExport && (
        <nav aria-label={tAnalytics("exports")} className="flex flex-wrap gap-3">
          {(["orders", "attendees", "report", "history", "staff", "alerts"] as const)
            .filter((type) => !rangeInvalid || (type !== "history" && type !== "staff"))
            .map((type) => (
              <a key={type} href={exportLink(type)} className="inline-flex min-h-11 items-center text-sm underline">
                {tAnalytics(`export.${type}`)}
              </a>
            ))}
        </nav>
      )}

      {rangeInvalid ? (
        <p role="alert" className="text-sm text-amber-300">{tAnalytics("invalidRange")}</p>
      ) : loaded.report === null ? (
        /* The report door is the page's own spine: a door that will not vouch is a page that
            says so, never half of a reconciliation. */
        <p role="alert" className="text-sm text-amber-300">
          {t("loadFailed")}
        </p>
      ) : (
        <>
          <section id="door" className="flex scroll-mt-4 flex-col gap-4">
            <h2 className="text-xl font-bold">{tAnalytics("door")}</h2>
            {loaded.door === null ? (
              <p role="alert" className="text-sm text-amber-300">{t("loadFailed")}</p>
            ) : (
              <DoorFlow rows={loaded.door.flow} timeZone={timezone} />
            )}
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
                  key: row.device ?? "unknown-device",
                  name: row.device === null ? tAnalytics("unknownDevice") : shortDeviceId(row.device),
                  detail: t("breakdownLine", { scans: row.scans, entries: row.entries }),
                }),
              )}
            />

          </section>
          <section id="staff" className="flex scroll-mt-4 flex-col gap-4">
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

            {loaded.door !== null && loaded.door.staffBreakdown.length > 0 && (
              <BreakdownSection
                title={tAnalytics("staffBreakdown")}
                emptyBody={t("breakdownEmpty")}
                rows={loaded.door.staffBreakdown.map((row, index): BreakdownRow => ({
                  key: String(index),
                  name: [
                    staffNames.get(row.staff) ?? t("unknownStaff"),
                    row.gate ?? tDashboard("noGate"),
                    row.device === null ? tAnalytics("unknownDevice") : shortDeviceId(row.device),
                  ].join(" · "),
                  detail: [
                    t("breakdownLine", { scans: row.scans, entries: row.entries }),
                    tAnalytics("rejectedCount", { count: row.rejected }),
                    tAnalytics("sync", { time: instant(row.lastSyncAt) ?? tAnalytics("syncUnknown") }),
                    tAnalytics("pending", { count: row.pendingScans === null ? "—" : String(row.pendingScans) }),
                  ].join(" · "),
                }))}
              />
            )}
          </section>
          <div id="history" className="scroll-mt-4">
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
                  received: instant(row.scannedAt ?? row.receivedAt),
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
          </div>
        </>
      )}
      <div id="alerts" className="scroll-mt-4">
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
              details: (
                <div className="flex flex-col gap-2">
                  <a href={detailUrl(shownAlert?.id === row.id ? null : row.id)}
                    className="inline-flex min-h-11 items-center self-start underline">
                    {tAnalytics(shownAlert?.id === row.id ? "hideTicketScans" : "showTicketScans")}
                  </a>
                  {shownAlert?.id === row.id && (
                    detailRead?.error || !Array.isArray(detailRead?.data) ? (
                      <p role="alert">{t("historyLoadFailed")}</p>
                    ) : detailRead.data.length === 0 ? (
                      <p>{t("historyEmptyBody")}</p>
                    ) : (
                      <div className="flex flex-col gap-1">
                        <p className="text-xs text-fg-muted">{tAnalytics("recentTicketScans")}</p>
                        <ul className="flex flex-col gap-2">
                          {detailRead.data.map((scan) => (
                            <li key={scan.id} className="break-words">
                              {[instant(scan.scanned_at), isScanResultWord(scan.result) ? t(`results.${scan.result}`) : null,
                                t("entriesCount", { count: scan.entries }),
                                alertStaffNames.get(scan.staff_user_id)
                                  ?? loaded.resolverEmails.get(scan.staff_user_id) ?? t("unknownStaff"),
                                scan.gate ?? tDashboard("noGate"),
                                scan.device_id === null ? null : shortDeviceId(scan.device_id),
                                scan.over_limit ? t("overLimitLine") : null,
                              ].filter((value) => value !== null).join(" · ")}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )
                  )}
                </div>
              ),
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
      </div>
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
  const query = reportQuery(filters);
  query.set("before", last.receivedAt);
  query.set("beforeId", last.id);
  const search = query.toString();
  return `${getPathname({ href: reportPath, locale })}?${search}#history`;
}
