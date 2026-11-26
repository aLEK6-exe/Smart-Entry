import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getPathname, Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { isEventEditable } from "@/lib/event-edit";
import { isEventStatus } from "@/lib/event-lifecycle";
import { isStaleDevice, shortDeviceId, staleDeviceCount } from "@/lib/event-devices";
import { can, type OrgRole } from "@/lib/permissions";
import { readAlertBanner, readDoorProgress } from "@/lib/scan-report";
import { createClient } from "@/lib/supabase/server";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { AlertBanner } from "./alert-banner";
import { DevicesPanel, type DeviceRowView } from "./devices-panel";
import { loadEventDevices } from "./load-devices";
import { CheckInProgress } from "./report/door-highlights";
import { doorArgs, readReportFilters } from "./report/filters";
import { LiveRefresh } from "./report/live-refresh";
import { SalesAnalytics } from "./sales-analytics";

// A value that is not a UUID makes Postgres throw when it is compared with a uuid column, so it
// is turned away here, before any query, with the same 404 as an event that does not exist.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// RPT-10's default: a device that has not synced for 30 minutes counts as stale. A constant
// HERE, not a setting (3.5 DECISION 6) — the banner's rule is the product's, not the
// organizer's to tune, and event-devices-sql.test.ts pins this number against drift.
const DEVICE_STALE_MINUTES = 30;

export default async function EventDashboardPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("EventDashboard");
  const tEvents = await getTranslations("Events");
  const tTickets = await getTranslations("Tickets");
  const tOrders = await getTranslations("Orders");
  const tCommissions = await getTranslations("RrppCommissions");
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

  // Owner and manager only (view_event_dashboard). The devices read below rides the table's
  // OWN read policy — the same set — so the page gate and RLS can never disagree by more than
  // an accident of deployment.
  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  const canManageDashboard = can({ role }, "view_event_dashboard");

  if (!UUID_PATTERN.test(eventId)) notFound();

  // Read with the signed-in client, never the service role, and filtered by the organization
  // of the address: an event of another organization is a 404 here even if the person can
  // read it. No event-status gate — the door's freshness is the organizer's business whatever
  // the event's lifecycle says today (the orders page's own decision).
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

  // The links the organization home's event row already shows, on the page they belong to.
  const canCreateEvent = can({ role }, "manage_events");
  const canEdit = canCreateEvent && isEventEditable(event.status);
  const canViewOrders = can({ role }, "view_orders");
  const canViewAudit = can({ role }, "view_audit_log");

  const { filters } = readReportFilters({}, event.timezone);
  const [loaded, progressRead] = await Promise.all([
    loadEventDevices(supabase, event.id, org.id),
    supabase.rpc("get_event_door_analytics", doorArgs(event.id, filters)),
  ]);
  const progress = progressRead.error === null ? readDoorProgress(progressRead.data) : null;
  const devices = loaded === null ? null : loaded.devices;

  // RPT-09's red banner (3.6 DECISION 2): the live-alert count and the total excess, read under
  // the ALERTS TABLE'S OWN RLS the devices-panel way — NO new door for a count a policy already
  // vouches for. A read that fails or will not vouch draws no banner (the orders page's
  // delivery-log rule: a block that will not vouch draws no line): the alert's durable surfaces
  // are the report page and the e-mail, and a banner that guessed would cry wolf in the one
  // color the door owns.
  const { data: alertRows } = await supabase
    .from("over_admission_alerts")
    .select("status, excess")
    .eq("event_id", event.id);
  const alertBanner = readAlertBanner(alertRows);

  // The page's language for the clock: the event's own timezone, the same rule every organizer
  // page follows. Spanish uses the Paraguayan format (D16), English its own.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const timezone = typeof event.timezone === "string" ? event.timezone : "";

  // THE BANNER'S ARITHMETIC (RPT-10): the stale devices are the ones with scans pending or a
  // last sync older than the page's own constant; the banner counts exactly them and shows
  // only while there is something to say. The clock came with the data (the loader's own read,
  // the org-events precedent), so every device is judged against one now.
  const now = loaded === null ? 0 : loaded.nowMs;
  const staleCount = devices === null ? 0 : staleDeviceCount(devices, now, DEVICE_STALE_MINUTES);

  const rows: DeviceRowView[] = (devices ?? []).map((device) => ({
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

  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <Link href={`/dashboard/${org.slug}`} className="text-sm opacity-70 underline">
          {tEvents("newBack", { name: org.name })}
        </Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="break-words text-sm opacity-70">{event.title}</p>
        <p className="text-sm">
          <span className="opacity-70">{tTickets("statusLabel")} </span>
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold">
            {isEventStatus(event.status) ? tEvents(`status.${event.status}`) : String(event.status)}
          </span>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {canEdit && (
            <Link
              href={`/dashboard/${org.slug}/events/${event.id}/edit`}
              className="text-sm underline"
            >
              {tEvents("editEvent")}
            </Link>
          )}
          {canEdit && (
            <Link
              href={`/dashboard/${org.slug}/events/${event.id}/tickets`}
              className="text-sm underline"
            >
              {tTickets("link")}
            </Link>
          )}
          {canViewOrders && (
            <Link
              href={`/dashboard/${org.slug}/events/${event.id}/orders`}
              className="text-sm underline"
            >
              {tOrders("link")}
            </Link>
          )}
          {canViewAudit && (
            <Link
              href={`/dashboard/${org.slug}/events/${event.id}/audit`}
              className="text-sm underline"
            >
              {tOrders("auditLink")}
            </Link>
          )}
          {/* 3.6: the reconciliation report's own door, for every holder the page already
              admitted (view_event_dashboard is the report page's gate too — one capability,
              one word). */}
          <Link
            href={`/dashboard/${org.slug}/events/${event.id}/report`}
            className="text-sm underline"
          >
            {tAnalytics("title")}
          </Link>
          {canManageDashboard && (
            <Link
              href={`/dashboard/${org.slug}/events/${event.id}/commissions`}
              prefetch={false}
              className="text-sm underline"
            >
              {tCommissions("title")}
            </Link>
          )}
        </div>
      </header>

      {/* RPT-09's red banner: the live alerts and their excess, one link to where the presses
          live. Null while nothing is live — a quiet banner is no banner, and a lying zero would
          cry wolf. */}
      {alertBanner !== null && alertBanner.count > 0 && (
        <AlertBanner
          sentence={t("alertBanner", { count: alertBanner.count, excess: alertBanner.excess })}
          href={getPathname({ href: `/dashboard/${org.slug}/events/${event.id}/report`, locale }) + "#alerts"}
        />
      )}

      <LiveRefresh pause={tAnalytics("pause")} resume={tAnalytics("resume")} active={tAnalytics("live")} />
      <SalesAnalytics supabase={supabase} eventId={event.id} overview />
      {progress === null
        ? <p role="alert" className="text-sm text-amber-300">{tAnalytics("progressFailed")}</p>
        : <CheckInProgress progress={progress} />}

      {devices === null ? (
        <p role="alert" className="text-sm text-amber-300">
          {t("loadFailed")}
        </p>
      ) : (
        <DevicesPanel
          texts={{
            title: t("devicesTitle"),
            // RPT-10's own words, with the stale count in them; null while nothing is stale.
            banner: staleCount > 0 ? t("banner", { count: staleCount }) : null,
            emptyTitle: t("devicesEmptyTitle"),
            emptyBody: t("devicesEmptyBody"),
            operatorLabel: t("operatorLabel"),
            gateLabel: t("gateLabel"),
            lastSyncLabel: t("lastSyncLabel"),
            pendingLabel: t("pendingLabel"),
          }}
          devices={rows}
        />
      )}
    </main>
  );
}
