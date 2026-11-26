import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Banner } from "@/components/ui/banner";
import { DataTable } from "@/components/ui/data-table";
import { SalesChart } from "@/components/ui/sales-chart";
import { StatCard } from "@/components/ui/stat-card";
import { Surface } from "@/components/ui/surface";
import { getPathname, Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { isStaleDevice, shortDeviceId, staleDeviceCount } from "@/lib/event-devices";
import { can } from "@/lib/permissions";
import { readAlertBanner, readDoorProgress } from "@/lib/scan-report";
import { createClient } from "@/lib/supabase/server";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { formatPriceMinor } from "@/lib/ticket-types";
import { loadOrgContext } from "../../org-context";
import { AlertBanner } from "./alert-banner";
import { DevicesPanel, type DeviceRowView } from "./devices-panel";
import { loadAwaitingPreview } from "./load-awaiting-preview";
import { loadEventDevices } from "./load-devices";
import { CheckInProgress } from "./report/door-highlights";
import { doorArgs, readReportFilters } from "./report/filters";
import { LiveRefresh } from "./report/live-refresh";
import { SalesAnalytics } from "./sales-analytics";
import { formatMinorTotal, loadSalesAnalytics } from "./sales-analytics-data";

// The event overview (UI redesign; RPT-01, RPT-08, RPT-09, RPT-10): what an organizer needs at a
// glance. The event's title, status and tabs are the layout's; this page is the content.

// A value that is not a UUID makes Postgres throw when it is compared with a uuid column, so it
// is turned away here, before any query, with the same 404 as an event that does not exist.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// RPT-10's default: a device that has not synced for 30 minutes counts as stale. A constant
// HERE, not a setting (3.5 DECISION 6) — the banner's rule is the product's, not the
// organizer's to tune, and event-devices-sql.test.ts pins this number against drift.
const DEVICE_STALE_MINUTES = 30;

const TEXT_LINK =
  "inline-flex min-h-11 items-center rounded-ui-sm font-body text-sm font-semibold text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

export default async function EventDashboardPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);

  // Row-level security hides organizations the user does not belong to, so a wrong or foreign
  // address is a plain 404 and does not reveal whether the organization exists.
  const result = await loadOrgContext(orgSlug);
  if (result.status === "signed_out") {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see the rest.
    return null;
  }
  if (result.status === "no_org") notFound();
  const { org, role } = result.context;

  // Owner and manager only (view_event_dashboard). The devices read below rides the table's
  // OWN read policy — the same set — so the page gate and RLS can never disagree by more than
  // an accident of deployment.
  const canManageDashboard = can({ role }, "view_event_dashboard");

  if (!UUID_PATTERN.test(eventId)) notFound();

  // Read with the signed-in client, never the service role, and filtered by the organization
  // of the address: an event of another organization is a 404 here even if the person can
  // read it. No event-status gate — the door's freshness is the organizer's business whatever
  // the event's lifecycle says today (the orders page's own decision).
  const supabase = await createClient();
  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, title, status, timezone")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) notFound();
  if (!canManageDashboard) {
    const { data: allowed } = await supabase.rpc("can_read_event_analytics", { p_event: event.id });
    if (allowed !== true) notFound();
  }

  const canViewOrders = can({ role }, "view_orders");

  const [t, tOverview, tSales, tAnalytics, tOrders, format] = await Promise.all([
    getTranslations("EventDashboard"),
    getTranslations("EventOverview"),
    getTranslations("SalesAnalytics"),
    getTranslations("EventAnalytics"),
    getTranslations("Orders"),
    getFormatter(),
  ]);

  const { filters } = readReportFilters({}, event.timezone);
  const [sales, loaded, progressRead, alertRead, preview] = await Promise.all([
    loadSalesAnalytics(supabase, event.id),
    loadEventDevices(supabase, event.id, org.id),
    supabase.rpc("get_event_door_analytics", doorArgs(event.id, filters)),
    // RPT-09's red banner (3.6 DECISION 2): the live-alert count and the total excess, read
    // under the ALERTS TABLE'S OWN RLS the devices-panel way — NO new door for a count a policy
    // already vouches for.
    supabase.from("over_admission_alerts").select("status, excess").eq("event_id", event.id),
    // The payments preview, only for the people who may see orders.
    canViewOrders ? loadAwaitingPreview(supabase, event.id) : Promise.resolve(null),
  ]);
  const progress = progressRead.error === null ? readDoorProgress(progressRead.data) : null;
  const devices = loaded === null ? null : loaded.devices;
  // A read that fails or will not vouch draws no banner (the orders page's delivery-log rule: a
  // block that will not vouch draws no line): the alert's durable surfaces are the report page
  // and the e-mail, and a banner that guessed would cry wolf in the one color the door owns.
  const alertBanner = readAlertBanner(alertRead.data);

  // The page's language for clocks and money: the event's own timezone, the same rule every
  // organizer page follows. Spanish uses the Paraguayan format (D16), English its own.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const timezone = typeof event.timezone === "string" ? event.timezone : "";

  // THE BANNER'S ARITHMETIC (RPT-10): the stale devices are the ones with scans pending or a
  // last sync older than the page's own constant; the banner counts exactly them and shows
  // only while there is something to say. The clock came with the data (the loader's own read,
  // the org-events precedent), so every device is judged against one now.
  const now = loaded === null ? 0 : loaded.nowMs;
  const staleCount = devices === null ? 0 : staleDeviceCount(devices, now, DEVICE_STALE_MINUTES);

  const deviceRows: DeviceRowView[] = (devices ?? []).map((device) => ({
    key: device.deviceId,
    shortId: shortDeviceId(device.deviceId),
    operator: device.operatorEmail ?? t("unknownOperator"),
    gate: device.gate ?? t("noGate"),
    // A sync time that cannot be shown draws no line rather than a wrong one (the panel's own
    // rule); a device that never synced says so, in words.
    lastSync:
      device.lastSyncAt === null
        ? t("neverSynced")
        : formatSaleInstant(device.lastSyncAt, timezone, formatLocale),
    pending: String(device.pendingScans),
    stale: isStaleDevice(device, now, DEVICE_STALE_MINUTES),
  }));

  const eventBase = `/dashboard/${org.slug}/events/${event.id}`;
  const ordersHref = `${eventBase}/orders`;
  const capacity = sales === null ? 0 : sales.by_type.reduce((sum, type) => sum + type.capacity, 0);

  return (
    <main className="flex flex-col gap-6">
      <h2 className="sr-only">{t("title")}</h2>

      {/* RPT-09's banner: the live alerts and their excess, one link to where the presses live.
          Nothing while nothing is live — a quiet banner is no banner, and a lying zero would
          cry wolf. */}
      {alertBanner !== null && alertBanner.count > 0 && (
        <AlertBanner
          sentence={t("alertBanner", { count: alertBanner.count, excess: alertBanner.excess })}
          href={getPathname({ href: `${eventBase}/report`, locale }) + "#alerts"}
        />
      )}

      <LiveRefresh pause={tAnalytics("pause")} resume={tAnalytics("resume")} active={tAnalytics("live")} />

      {sales === null && (
        <Banner tone="warning" role="alert">
          {tSales("loadFailed")}
        </Banner>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {sales !== null && (
          <>
            <StatCard
              label={tSales("revenue")}
              value={formatMinorTotal(sales.totals.revenue_minor, sales.currency, formatLocale)}
              hint={tOverview("approvedOrders", { count: sales.orders_by_status.approved })}
              icon="coins"
              tone="success"
            />
            <StatCard
              label={tSales("entriesSold")}
              value={format.number(sales.totals.entries_sold)}
              hint={tOverview("ofCapacity", { capacity: format.number(capacity) })}
              icon="ticket"
            />
            <StatCard
              label={tOverview("awaitingTitle")}
              value={format.number(sales.orders_by_status.proof_submitted)}
              hint={tOverview("awaitingHint", {
                pending: format.number(sales.orders_by_status.pending_payment),
                rejected: format.number(sales.orders_by_status.rejected),
              })}
              icon="receipt"
              tone="warning"
              action={
                canViewOrders ? (
                  <Link href={ordersHref} className={TEXT_LINK}>
                    {tOverview("review")}
                  </Link>
                ) : undefined
              }
            />
          </>
        )}
        {progress !== null && (
          <StatCard
            label={tOverview("admittedTitle")}
            value={format.number(progress.admitted)}
            hint={tAnalytics("unused", { count: progress.unused })}
            icon="check"
            tone="info"
          />
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {sales !== null && (
          <Surface as="section" aria-labelledby="sales-chart-heading" className="flex flex-col gap-4 lg:col-span-2">
            <div>
              <h2 id="sales-chart-heading" className="font-display text-lg font-semibold">
                {tSales("overTime")}
              </h2>
              <p className="font-body text-sm text-fg-muted">{tSales("dayTimezone", { timezone: sales.timezone })}</p>
            </div>
            <SalesChart
              summary={tOverview("chartSummary", {
                entries: sales.totals.entries_sold,
                days: sales.by_day.length,
              })}
              points={sales.by_day.map((day) => ({
                label: format.dateTime(new Date(`${day.day}T00:00:00.000Z`), {
                  dateStyle: "medium",
                  timeZone: "UTC",
                }),
                value: day.entries_sold,
              }))}
              emptyText={tSales("noSales")}
            />
          </Surface>
        )}
        {progress === null ? (
          <Banner tone="warning" role="alert" className="self-start">
            {tAnalytics("progressFailed")}
          </Banner>
        ) : (
          <CheckInProgress progress={progress} />
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {canViewOrders && (
          <Surface
            as="section"
            aria-labelledby="next-payments-heading"
            padded={false}
            className="flex flex-col overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-4 px-4 pt-3 sm:px-6">
              <h2 id="next-payments-heading" className="font-display text-lg font-semibold">
                {tOverview("nextPayments")}
              </h2>
              <Link href={ordersHref} className={TEXT_LINK}>
                {tOverview("viewAll")}
              </Link>
            </div>
            {preview === null ? (
              <div className="p-4 sm:px-6">
                <Banner tone="warning" role="alert">
                  {tOverview("paymentsFailed")}
                </Banner>
              </div>
            ) : preview.length === 0 ? (
              <p className="p-4 font-body text-sm text-fg-muted sm:px-6">{tOverview("noPayments")}</p>
            ) : (
              <DataTable
                caption={tOverview("nextPayments")}
                columns={[
                  { key: "reference", header: tOverview("reference") },
                  { key: "buyer", header: tOrders("buyer") },
                  { key: "placed", header: tOverview("placed") },
                  { key: "total", header: tOrders("total"), align: "end" },
                ]}
                rows={preview.map((order) => ({
                  key: order.id,
                  cells: {
                    reference: <span className="font-mono">{order.reference}</span>,
                    buyer: order.buyerName,
                    placed: formatSaleInstant(order.placedAt, timezone, formatLocale),
                    total:
                      formatPriceMinor(order.totalMinor, order.currency, formatLocale) ??
                      tOrders("priceUnavailable"),
                  },
                }))}
              />
            )}
          </Surface>
        )}

        {devices === null ? (
          <Banner tone="warning" role="alert" className="self-start">
            {t("loadFailed")}
          </Banner>
        ) : (
          <DevicesPanel
            texts={{
              title: t("devicesTitle"),
              // RPT-10's own words, with the stale count in them; null while nothing is stale.
              banner: staleCount > 0 ? t("banner", { count: staleCount }) : null,
              emptyTitle: t("devicesEmptyTitle"),
              emptyBody: t("devicesEmptyBody"),
              deviceLabel: t("deviceLabel"),
              operatorLabel: t("operatorLabel"),
              gateLabel: t("gateLabel"),
              lastSyncLabel: t("lastSyncLabel"),
              pendingLabel: t("pendingLabel"),
            }}
            devices={deviceRows}
          />
        )}
      </div>

      {/* RPT-01: tickets sold per type and sales by promoter. */}
      <SalesAnalytics supabase={supabase} eventId={event.id} overview />
    </main>
  );
}
