import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";
import { getPathname } from "@/i18n/navigation";
import { isUuid } from "@/lib/encoding";
import { eventTimeZone, isEventStatus } from "@/lib/event-list";
import { eventStatusTone } from "@/lib/event-status-tone";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { loadOrgContext } from "../../org-context";
import { eventTabs } from "./event-tabs";
import { countAwaitingReview } from "./orders/load-review-orders";

// The top of every page of one event (UI redesign): the event's title, status and date, a link
// to its public page, and the tabs this person may open.
//
// PRESENTATION ONLY, like the organization's layout above it: every page below keeps its own
// sign-in check and its own 404. When this layout cannot place the visitor (signed out, a wrong
// address, an event of another organization, nobody with a tab to show) it draws nothing and
// lets the page speak.
//
// It reads with the signed-in client, so row-level security decides what it sees, and filters
// the event by the organization of the address.

export default async function EventLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);
  if (!isUuid(eventId)) return children;

  const result = await loadOrgContext(orgSlug);
  if (result.status !== "ok") return children;
  const { org, role } = result.context;

  const supabase = await createClient();
  const { data: event } = await supabase
    .from("events")
    .select("id, title, slug, status, starts_at, timezone")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) return children;

  // Owner and manager by role; a platform admin who is not on the team only if the database
  // vouches for it, with the same function the overview and the analytics pages ask.
  let canReadAnalytics = can({ role }, "view_event_dashboard");
  if (!canReadAnalytics && role === null) {
    const { data: allowed } = await supabase.rpc("can_read_event_analytics", { p_event: event.id });
    canReadAnalytics = allowed === true;
  }

  // ORD-14's count beside the Orders tab. null (the read failed) shows the tab without a number.
  const awaiting = can({ role }, "view_orders") ? await countAwaitingReview(supabase, event.id) : null;

  const [t, tEvents, format] = await Promise.all([
    getTranslations("Shell"),
    getTranslations("Events"),
    getFormatter(),
  ]);

  const tabs = eventTabs({
    base: `/dashboard/${org.slug}/events/${event.id}`,
    role,
    status: String(event.status),
    canReadAnalytics,
    awaiting,
    labels: {
      overview: t("eventTabs.overview"),
      orders: t("eventTabs.orders"),
      tickets: t("eventTabs.tickets"),
      mySales: t("eventTabs.mySales"),
      analytics: t("eventTabs.analytics"),
      commissions: t("eventTabs.commissions"),
      audit: t("eventTabs.audit"),
      settings: t("eventTabs.settings"),
    },
  });
  if (tabs.length === 0) return children;

  const timeZone = eventTimeZone(event.timezone);
  const when = format.dateTime(new Date(event.starts_at), {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  });

  // A draft has no public page yet. A plain anchor in a new tab: the public page is another
  // part of the product, and the organizer comes back to this one. getPathname adds the locale
  // prefix only where the routing needs one (Spanish lives at "/", English under "/en").
  const publicLink =
    event.status === "draft" || typeof event.slug !== "string" ? undefined : (
      <a
        href={getPathname({ href: `/e/${event.slug}`, locale })}
        target="_blank"
        rel="noreferrer"
        className={buttonClasses("secondary")}
      >
        <Icon name="external" />
        {t("viewPublicPage")}
      </a>
    );

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title={String(event.title)}
        subtitle={when}
        badge={
          <Badge tone={eventStatusTone(event.status)}>
            {isEventStatus(event.status) ? tEvents(`status.${event.status}`) : String(event.status)}
          </Badge>
        }
        actions={publicLink}
      />
      <Tabs label={t("eventTabs.label")} items={tabs} />
      {children}
    </div>
  );
}
