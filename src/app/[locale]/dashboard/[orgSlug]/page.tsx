import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { buttonClasses } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { Surface } from "@/components/ui/surface";
import { Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { eventTimeZone, isEventStatus } from "@/lib/event-list";
import { eventStatusTone } from "@/lib/event-status-tone";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { formatPriceMinor } from "@/lib/ticket-types";
import { formatMinorTotal } from "./events/[eventId]/sales-analytics-data";
import { loadOrgAnalytics, splitOrgEvents } from "./org-analytics";
import { loadOrgContext } from "./org-context";
import { orgRootRedirect } from "./org-home";
import { loadOrgOrders } from "./org-orders";

// The organization's Overview (UI redesign, organization-wide pages; RPT-11): what an owner or a
// manager needs at a glance across every event. Four figures, the events still ahead, and the
// newest payments waiting for a review.
//
// WHO: the people who may see analytics (owner, manager). The organization's root address is
// also where every member lands, so a member without that permission is sent to the first page
// they can use (org-home.ts): a payment reviewer to Orders, a promoter or door staff member to
// Events. A person who is not an active member gets the same 404 as a wrong address.
//
// The figures come from get_org_analytics, the same read the Tickets and Analytics pages use,
// so the three cannot disagree. A read that fails shows a notice, never zeros.

/** How many upcoming events the Overview shows before it points at the full list. */
const UPCOMING_LIMIT = 6;
/** How many payments awaiting review the Overview shows. */
const PAYMENTS_LIMIT = 5;

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";
const TEXT_LINK = `inline-flex min-h-11 items-center rounded-ui-sm font-body text-sm font-semibold text-accent-text underline-offset-4 hover:underline ${FOCUS}`;

export default async function OrganizationOverviewPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string }>;
}) {
  const { locale, orgSlug } = await params;
  setRequestLocale(locale);

  const result = await loadOrgContext(orgSlug);
  if (result.status === "signed_out") {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see the rest.
    return null;
  }
  if (result.status === "no_org") notFound();
  const { org } = result.context;
  const role = result.context.role;
  if (role === null) notFound();

  const elsewhere = orgRootRedirect(role);
  if (elsewhere !== null) {
    redirect({ href: `/dashboard/${org.slug}/${elsewhere}`, locale });
    return null;
  }

  const [t, tShell, tEvents, tOrders, format] = await Promise.all([
    getTranslations("OrgOverview"),
    getTranslations("Shell"),
    getTranslations("Events"),
    getTranslations("Orders"),
    getFormatter(),
  ]);

  const base = `/dashboard/${org.slug}`;
  const ordersHref = `${base}/orders`;
  const canCreateEvent = can({ role }, "manage_events");
  const newEventLink = () => (
    <Link href={`${base}/events/new`} className={buttonClasses("primary")}>
      <Icon name="plus" />
      {tEvents("newEvent")}
    </Link>
  );

  const supabase = await createClient();
  const loaded = await loadOrgAnalytics(supabase, org.id);

  if (loaded === null) {
    return (
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
        <PageHeader title={tShell("overview")} subtitle={org.name} />
        <Banner tone="warning" role="alert">
          {t("loadFailed")}
        </Banner>
      </main>
    );
  }
  const { analytics, nowMs } = loaded;

  if (analytics.events.length === 0) {
    return (
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
        <PageHeader title={tShell("overview")} subtitle={org.name} />
        <EmptyState
          title={t("emptyTitle")}
          body={t("emptyBody")}
          action={canCreateEvent ? newEventLink() : undefined}
        />
      </main>
    );
  }

  // The payments preview: the newest orders with a proof awaiting review, across every event.
  // The same read the Orders page makes, cut to a handful.
  const payments = await loadOrgOrders(
    supabase,
    analytics.events.map((event) => event.id),
    { status: "awaiting", eventId: null, cursor: null },
    PAYMENTS_LIMIT,
  );

  // The page's language for clocks and money: Spanish uses the Paraguayan format (D16), English
  // its own. Every instant is shown in its EVENT'S timezone.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const eventsById = new Map(analytics.events.map((event) => [event.id, event]));

  // Entries are people, so they add up across events whatever the currency. Money never does:
  // revenue is one figure per currency.
  const entriesSold = analytics.totalsByCurrency.reduce((sum, total) => sum + total.entriesSold, 0);
  const capacity = analytics.events.reduce((sum, event) => sum + event.capacity, 0);
  const admittedHint =
    entriesSold > 0
      ? t("admittedHint", {
          rate: format.number(Math.min(1, analytics.entriesAdmitted / entriesSold), {
            style: "percent",
            maximumFractionDigits: 0,
          }),
        })
      : undefined;

  const upcoming = splitOrgEvents(analytics.events, nowMs).current;
  const shownUpcoming = upcoming.slice(0, UPCOMING_LIMIT);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title={tShell("overview")}
        subtitle={org.name}
        actions={canCreateEvent ? newEventLink() : undefined}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t("revenue")}
          value={
            <span className="flex flex-col">
              {analytics.totalsByCurrency.map((total) => (
                <span key={total.currency}>{formatMinorTotal(total.revenueMinor, total.currency, formatLocale)}</span>
              ))}
            </span>
          }
          hint={t("acrossEvents", { count: analytics.events.length })}
          icon="coins"
          tone="success"
        />
        <StatCard
          label={t("entriesSold")}
          value={format.number(entriesSold)}
          hint={t("ofCapacity", { capacity: format.number(capacity) })}
          icon="ticket"
        />
        <StatCard
          label={t("awaitingTitle")}
          value={format.number(analytics.awaitingReview)}
          hint={t("acrossEvents", { count: analytics.events.length })}
          icon="receipt"
          tone="warning"
          action={
            <Link href={ordersHref} className={TEXT_LINK}>
              {t("review")}
            </Link>
          }
        />
        <StatCard
          label={t("admittedTitle")}
          value={format.number(analytics.entriesAdmitted)}
          hint={admittedHint}
          icon="check"
          tone="info"
        />
      </div>

      <section aria-labelledby="upcoming-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h2 id="upcoming-heading" className="font-display text-lg font-semibold text-fg">
            {t("upcomingTitle")}
          </h2>
          <Link href={`${base}/events`} className={TEXT_LINK}>
            {t("viewEvents")}
          </Link>
        </div>
        {shownUpcoming.length === 0 ? (
          <Surface>
            <p className="font-body text-sm text-fg-muted">{tEvents("noUpcoming")}</p>
          </Surface>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {shownUpcoming.map((event) => {
              const timeZone = eventTimeZone(event.timezone);
              const when = format.dateTime(new Date(event.startsAt), {
                weekday: "short",
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZone,
                timeZoneName: "short",
              });
              const fraction = event.capacity > 0 ? Math.min(1, event.entriesSold / event.capacity) : 0;
              return (
                <Surface as="li" key={event.id} className="flex min-w-0 flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <Link
                      href={`${base}/events/${event.id}`}
                      className={`min-w-0 rounded-ui-sm font-display text-base font-bold break-words text-fg hover:underline ${FOCUS}`}
                    >
                      {event.title}
                    </Link>
                    <Badge tone={eventStatusTone(event.status)} className="shrink-0">
                      {isEventStatus(event.status) ? tEvents(`status.${event.status}`) : event.status}
                    </Badge>
                  </div>
                  <p className="font-body text-sm text-fg-muted">{when}</p>
                  {event.ticketTypes.length === 0 ? (
                    // Nothing is on sale yet: "0 of 0 sold" would read as a figure, and it is not one.
                    <p className="mt-auto font-body text-sm text-fg-muted">{t("noTicketTypes")}</p>
                  ) : (
                    <div className="mt-auto flex flex-col gap-1.5">
                      <p className="font-body text-sm text-fg tabular-nums">
                        {t("soldOfCapacity", {
                          sold: format.number(event.entriesSold),
                          capacity: format.number(event.capacity),
                        })}
                      </p>
                      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${Math.round(fraction * 100)}%` }}
                        />
                      </div>
                    </div>
                  )}
                </Surface>
              );
            })}
          </ul>
        )}
      </section>

      <Surface as="section" aria-labelledby="payments-heading" padded={false} className="flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-x-4 px-4 pt-3 sm:px-6">
          <h2 id="payments-heading" className="font-display text-lg font-semibold">
            {t("paymentsTitle")}
          </h2>
          <Link href={ordersHref} className={TEXT_LINK}>
            {t("viewOrders")}
          </Link>
        </div>
        {payments === null ? (
          <div className="p-4 sm:px-6">
            <Banner tone="warning" role="alert">
              {t("paymentsFailed")}
            </Banner>
          </div>
        ) : payments.orders.length === 0 ? (
          <p className="p-4 font-body text-sm text-fg-muted sm:px-6">{t("noPayments")}</p>
        ) : (
          <DataTable
            caption={t("paymentsTitle")}
            columns={[
              { key: "reference", header: t("order") },
              { key: "event", header: t("event") },
              { key: "buyer", header: tOrders("buyer") },
              { key: "placed", header: t("placed") },
              { key: "total", header: tOrders("total"), align: "end" },
            ]}
            rows={payments.orders.map((order) => {
              const event = eventsById.get(order.eventId);
              return {
                key: order.id,
                cells: {
                  // The review happens on the event's own orders page; the row leads there.
                  reference: (
                    <Link
                      href={`${base}/events/${order.eventId}/orders`}
                      className={`rounded-ui-sm font-mono font-semibold whitespace-nowrap text-accent-text underline-offset-4 hover:underline ${FOCUS}`}
                    >
                      {order.reference}
                    </Link>
                  ),
                  event: event?.title,
                  buyer: order.buyerName,
                  placed: formatSaleInstant(order.placedAt, event?.timezone, formatLocale),
                  total: (
                    <span className="whitespace-nowrap tabular-nums">
                      {formatPriceMinor(order.totalMinor, order.currency, formatLocale) ?? tOrders("priceUnavailable")}
                    </span>
                  ),
                },
              };
            })}
          />
        )}
      </Surface>
    </main>
  );
}
