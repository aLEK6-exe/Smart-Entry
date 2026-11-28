import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Surface } from "@/components/ui/surface";
import { textLinkClasses } from "@/components/ui/text-link";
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
  type ScanResultWord,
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
  StaffDevicesSection,
  StaffSection,
  TicketScans,
  TotalsSection,
  type AlertRowView,
  type BreakdownRow,
  type HistoryRowView,
  type ScanColumnLabels,
  type ScanResultTone,
  type StaffDeviceRowView,
  type StaffRowView,
  type TicketScanView,
} from "./report-sections";

// The Analytics tab of one event (RPT-04): Sales, Door, Staff and History, the over-admission
// alerts, and the filters of the three door sections. The event's title, status and tabs are
// the layout's; this page is the content.

// A value that is not a UUID makes Postgres throw when it is compared with a uuid column, so it
// is turned away here, before any query, with the same 404 as an event that does not exist.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The history door's own page size (its LIMIT, pinned by the pgtap suite): a full page is the
// "there may be more" signal that draws the Older link — the audit list's own rule.
const HISTORY_PAGE_SIZE = 50;

const SECTION_HEADING = "font-display text-lg font-semibold text-fg";
const SECTION_HEADING_ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-1";

type ExportType = "orders" | "attendees" | "report" | "history" | "staff" | "alerts";

// The badge of a scan's result: what entered by its code is success, what a human let in by
// hand is info, what the door refused is danger, and a read that admitted nobody is neutral.
function scanResultTone(result: ScanResultWord): ScanResultTone {
  if (result === "admitted") return "success";
  if (result === "manual_admitted") return "info";
  if (result === "rejected") return "danger";
  return "neutral";
}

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

  // The CSV downloads lead somewhere the tabs do not, so each one stays: a small group of links
  // beside the title of the section it exports. Drawn only for the people who may export.
  const exportLinks = (types: readonly ExportType[]) =>
    canExport ? (
      <div role="group" aria-label={tAnalytics("exports")} className="flex flex-wrap gap-x-5">
        {types.map((type) => (
          <a key={type} href={exportLink(type)} className={textLinkClasses()}>
            {tAnalytics(`export.${type}`)}
          </a>
        ))}
      </div>
    ) : undefined;
  // The history and staff downloads carry the filters, so a range that cannot be read offers
  // neither. When the report itself would not load, their sections are not drawn, and the two
  // links ride beside the door's own download so that no download is lost with the section.
  const doorExports: readonly ExportType[] =
    loaded.report === null && !rangeInvalid ? ["report", "history", "staff"] : ["report"];

  // The headers the scan tables share (the history, and one ticket's scans under its alert).
  const scanLabels: ScanColumnLabels = {
    time: t("historyTime"),
    result: t("filterResult"),
    staff: t("filterStaff"),
  };

  return (
    <main className="flex flex-col gap-6">
      <h2 className="sr-only">{tAnalytics("title")}</h2>

      {banner !== null && banner.count > 0 && (
        <AlertBanner sentence={tDashboard("alertBanner", { count: banner.count, excess: banner.excess })} href="#alerts" />
      )}
      {freshness === null ? (
        <Banner tone="warning" role="alert">
          {tDashboard("loadFailed")}
        </Banner>
      ) : stale > 0 && (
        <Banner tone="warning" role="status">
          {tDashboard("banner", { count: stale })}
        </Banner>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <LiveRefresh pause={tAnalytics("pause")} resume={tAnalytics("resume")} active={tAnalytics("live")} />
        {/* The page is long: these jump to its own sections, which the tabs above do not. */}
        <nav aria-label={tAnalytics("title")} className="flex flex-wrap gap-x-5">
          {(["sales", "door", "staff", "history"] as const).map((section) => (
            <a key={section} href={`#${section}`} className={textLinkClasses()}>
              {tAnalytics(section)}
            </a>
          ))}
        </nav>
      </div>

      <SalesAnalytics supabase={supabase} eventId={event.id} actions={exportLinks(["orders", "attendees"])} />

      {/* A plain GET form, no script: the address is the whole state of the filters, so a view
          can be shared, bookmarked and reloaded. */}
      <Surface as="section" aria-labelledby="analytics-filters-heading" className="flex flex-col gap-4">
        <div>
          <h2 id="analytics-filters-heading" className={SECTION_HEADING}>
            {tAnalytics("filters")}
          </h2>
          <p className="mt-1 font-body text-sm text-fg-muted">{tAnalytics("filterZone", { timezone })}</p>
        </div>
        <form
          method="get"
          action={formAction}
          id="analytics-filters"
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {(["from", "to"] as const).map((bound) => (
            <Field key={bound} label={tAnalytics(bound)} className="min-w-0">
              {(control) => (
                <Input
                  {...control}
                  type="datetime-local"
                  name={bound}
                  aria-invalid={rangeInvalid ? true : undefined}
                  defaultValue={(bound === "from" ? filters.fromLocal : filters.toLocal) ?? ""}
                />
              )}
            </Field>
          ))}
          <Field label={t("filterGate")} className="min-w-0">
            {(control) => (
              <Select {...control} name="gate" defaultValue={filters.gate ?? ""}>
                <option value="">{t("filterAll")}</option>
                {filters.gate !== null && !loaded.options?.byGate.some((row) => row.gate === filters.gate) && (
                  <option value={filters.gate}>{filters.gate}</option>
                )}
                {loaded.options?.byGate.filter((row) => row.gate !== null).map((row) => (
                  <option key={row.gate ?? "no-gate"} value={row.gate ?? ""}>
                    {row.gate ?? tDashboard("noGate")}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("filterDevice")} className="min-w-0">
            {(control) => (
              <Select {...control} name="device" defaultValue={filters.device ?? ""}>
                <option value="">{t("filterAll")}</option>
                {filters.device !== null && !loaded.options?.byDevice.some((row) => row.device === filters.device) && (
                  <option value={filters.device}>{shortDeviceId(filters.device)}</option>
                )}
                {loaded.options?.byDevice.map(({ device }) => device === null ? null : (
                  <option key={device} value={device}>
                    {shortDeviceId(device)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("filterStaff")} className="min-w-0">
            {(control) => (
              <Select {...control} name="staff" defaultValue={filters.staff ?? ""}>
                <option value="">{t("filterAll")}</option>
                {filters.staff !== null && !loaded.options?.byStaff.some((row) => row.staff === filters.staff) && (
                  <option value={filters.staff}>{t("unknownStaff")}</option>
                )}
                {loaded.options?.byStaff.map((row) => (
                  <option key={row.staff} value={row.staff}>
                    {row.email ?? t("unknownStaff")}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("filterResult")} className="min-w-0">
            {(control) => (
              <Select {...control} name="result" defaultValue={filters.result ?? ""}>
                <option value="">{t("filterAll")}</option>
                {SCAN_RESULT_WORDS.map((word) => (
                  <option key={word} value={word}>
                    {t(`results.${word}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("filterQuery")} className="min-w-0">
            {(control) => <Input {...control} type="search" name="q" defaultValue={filters.query ?? ""} />}
          </Field>
          <div className="flex flex-col gap-x-4 gap-y-1 sm:flex-row sm:flex-wrap sm:items-center sm:self-end">
            <Button type="submit" variant="secondary">
              {t("filterApply")}
            </Button>
            {hasFilters && (
              <Link href={reportPath} className={textLinkClasses("standalone", "self-center")}>
                {tAnalytics("clear")}
              </Link>
            )}
          </div>
        </form>
      </Surface>

      <section id="door" aria-labelledby="door-heading" className="flex scroll-mt-4 flex-col gap-4">
        <div className={SECTION_HEADING_ROW}>
          <h2 id="door-heading" className={SECTION_HEADING}>
            {tAnalytics("door")}
          </h2>
          {exportLinks(doorExports)}
        </div>
        {rangeInvalid ? (
          <Banner tone="danger" role="alert">
            {tAnalytics("invalidRange")}
          </Banner>
        ) : loaded.report === null && (
          /* The report door is the page's own spine: a door that will not vouch is a page that
              says so, never half of a reconciliation. */
          <Banner tone="warning" role="alert">
            {t("loadFailed")}
          </Banner>
        )}
        {rangeInvalid || loaded.report === null ? (
          /* The progress is the whole event's, whatever the filters say, so it stays. */
          loaded.door !== null && <CheckInProgress progress={loaded.door.progress} />
        ) : (
          <>
            {loaded.door === null ? (
              <Banner tone="warning" role="alert">
                {t("loadFailed")}
              </Banner>
            ) : (
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <CheckInProgress progress={loaded.door.progress} />
                <DoorFlow rows={loaded.door.flow} timeZone={timezone} />
              </div>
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
                {
                  key: "rejected",
                  label: t("resultRejected"),
                  value: String(loaded.report.totals.rejected),
                  // The five reasons ride only when they happened, as the rejected card's own
                  // second line: a zero reason is noise, and the rejected total above already
                  // owns the zero.
                  hint:
                    SCAN_REJECT_REASONS.filter(
                      (reason: ScanRejectReason) => loaded.report!.totals.byRejectReason[reason] > 0,
                    )
                      .map(
                        (reason: ScanRejectReason) =>
                          `${t(`reasons.${reason}`)}: ${loaded.report!.totals.byRejectReason[reason]}`,
                      )
                      .join(" · ") || undefined,
                },
                ...(loaded.report.totals.notInPack > 0
                  ? [{ key: "notInPack", label: t("totalNotInPack"), value: String(loaded.report.totals.notInPack) }]
                  : []),
                ...(loaded.report.totals.repeatReads.reads > 0
                  ? [
                      {
                        key: "repeat",
                        label: t("repeatReads"),
                        value: String(loaded.report.totals.repeatReads.reads),
                        hint: t("repeatReadsValue", {
                          reads: loaded.report.totals.repeatReads.reads,
                          tickets: loaded.report.totals.repeatReads.tickets,
                        }),
                      },
                    ]
                  : []),
              ]}
            />

            <div className="grid gap-4 lg:grid-cols-2">
              <BreakdownSection
                title={t("gatesTitle")}
                emptyBody={t("breakdownEmpty")}
                labels={{ name: t("filterGate"), scans: t("totalScans"), entries: t("totalEntries") }}
                rows={loaded.report.byGate.map(
                  (row): BreakdownRow => ({
                    key: row.gate ?? "no-gate",
                    name: row.gate ?? tDashboard("noGate"),
                    scans: String(row.scans),
                    entries: String(row.entries),
                  }),
                )}
              />

              <BreakdownSection
                title={t("devicesTitle")}
                emptyBody={t("breakdownEmpty")}
                labels={{ name: t("filterDevice"), scans: t("totalScans"), entries: t("totalEntries") }}
                rows={loaded.report.byDevice.map(
                  (row): BreakdownRow => ({
                    key: row.device ?? "unknown-device",
                    name: row.device === null ? tAnalytics("unknownDevice") : shortDeviceId(row.device),
                    code: row.device !== null,
                    scans: String(row.scans),
                    entries: String(row.entries),
                  }),
                )}
              />
            </div>
          </>
        )}
      </section>

      {!rangeInvalid && loaded.report !== null && (
        <>
          <section id="staff" aria-labelledby="staff-heading" className="flex scroll-mt-4 flex-col gap-4">
            <div className={SECTION_HEADING_ROW}>
              <h2 id="staff-heading" className={SECTION_HEADING}>
                {tAnalytics("staff")}
              </h2>
              {exportLinks(["staff"])}
            </div>
            <StaffSection
              title={t("staffTitle")}
              emptyBody={t("breakdownEmpty")}
              labels={{
                staff: t("filterStaff"),
                scans: t("totalScans"),
                entries: t("totalEntries"),
                rejected: t("resultRejected"),
                first: t("staffFirst"),
                last: t("staffLast"),
                gates: t("filterGate"),
                devices: t("filterDevice"),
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
              <StaffDevicesSection
                title={tAnalytics("staffBreakdown")}
                labels={{
                  staff: t("filterStaff"),
                  scans: t("totalScans"),
                  entries: t("totalEntries"),
                  rejected: t("resultRejected"),
                  lastSync: tDashboard("lastSyncLabel"),
                }}
                rows={loaded.door.staffBreakdown.map((row, index): StaffDeviceRowView => ({
                  key: String(index),
                  staff: staffNames.get(row.staff) ?? t("unknownStaff"),
                  gate: row.gate ?? tDashboard("noGate"),
                  device: row.device === null ? tAnalytics("unknownDevice") : shortDeviceId(row.device),
                  deviceKnown: row.device !== null,
                  scans: String(row.scans),
                  entries: String(row.entries),
                  rejected: String(row.rejected),
                  lastSync: instant(row.lastSyncAt) ?? tAnalytics("syncUnknown"),
                  pending: tAnalytics("pending", { count: row.pendingScans === null ? "—" : String(row.pendingScans) }),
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
              labels={{ ...scanLabels, ticket: t("historyTicket") }}
              rows={(loaded.history?.map(
                (row): HistoryRowView => ({
                  key: row.id,
                  received: instant(row.scannedAt ?? row.receivedAt),
                  holder: row.holder ?? t("unknownHolder"),
                  typeName: row.typeName,
                  orderRef: row.orderRef,
                  resultWord: t(`results.${row.result}`),
                  resultTone: scanResultTone(row.result),
                  reasonWord: row.rejectReason !== null ? t(`reasons.${row.rejectReason}`) : null,
                  // The count rides only the reads that let somebody in.
                  entries: row.entries > 0 ? t("entriesCount", { count: row.entries }) : null,
                  staff: row.staffEmail ?? t("unknownStaff"),
                  gate: row.gate ?? tDashboard("noGate"),
                  device: row.device === null ? null : shortDeviceId(row.device),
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
              actions={exportLinks(["history"])}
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
          actions={exportLinks(["alerts"])}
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
                  <a
                    href={detailUrl(shownAlert?.id === row.id ? null : row.id)}
                    className={textLinkClasses("standalone", "self-start")}
                  >
                    {tAnalytics(shownAlert?.id === row.id ? "hideTicketScans" : "showTicketScans")}
                  </a>
                  {shownAlert?.id === row.id && (
                    detailRead?.error || !Array.isArray(detailRead?.data) ? (
                      <Banner tone="warning" role="alert">
                        {t("historyLoadFailed")}
                      </Banner>
                    ) : detailRead.data.length === 0 ? (
                      <p className="font-body text-sm text-fg-muted">{t("historyEmptyBody")}</p>
                    ) : (
                      <TicketScans
                        caption={tAnalytics("recentTicketScans")}
                        labels={scanLabels}
                        overLimitLine={t("overLimitLine")}
                        rows={detailRead.data.map(
                          (scan): TicketScanView => ({
                            key: scan.id,
                            time: instant(scan.scanned_at),
                            resultWord: isScanResultWord(scan.result) ? t(`results.${scan.result}`) : null,
                            resultTone: isScanResultWord(scan.result) ? scanResultTone(scan.result) : "neutral",
                            entries: t("entriesCount", { count: scan.entries }),
                            staff:
                              alertStaffNames.get(scan.staff_user_id)
                              ?? loaded.resolverEmails.get(scan.staff_user_id) ?? t("unknownStaff"),
                            gate: scan.gate ?? tDashboard("noGate"),
                            device: scan.device_id === null ? null : shortDeviceId(scan.device_id),
                            overLimit: Boolean(scan.over_limit),
                          }),
                        )}
                      />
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
