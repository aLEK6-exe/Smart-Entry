import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Banner } from "@/components/ui/banner";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";
import { Link, redirect } from "@/i18n/navigation";
import { coverPublicUrl } from "@/lib/event-cover";
import { isEventEditable } from "@/lib/event-edit";
import { eventTimeZone, isEventStatus } from "@/lib/event-list";
import { eventStatusTone } from "@/lib/event-status-tone";
import { can } from "@/lib/permissions";
import { supabaseEnv } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { loadOrgContext } from "../org-context";
import { OrgEventCard, type OrgEventCardAction } from "../org-event-card";
import { loadAwaitingCounts, loadOrgEvents, type OrgEvent } from "../org-events";
import { RrppEventLink } from "../rrpp-event-link";

// The organization's events (UI redesign): a grid of cards, upcoming or past. It lives at
// /dashboard/{org}/events since the organization's root became the Overview. The rules are the
// ones the list always had:
//  - any ACTIVE member may open it, whatever the role; everyone else gets the same 404 as a
//    wrong address (a removed member, or a platform admin who is not on the team);
//  - the events are exactly what row-level security returns for this person;
//  - each link on a card follows the permission matrix, the same checks the pages themselves
//    make. Review payments does NOT follow isEventEditable: a closed event still owes its
//    buyers a review.

export default async function OrganizationEventsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; orgSlug: string }>;
  searchParams: Promise<{ when?: string | string[] }>;
}) {
  const [{ locale, orgSlug }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);

  const result = await loadOrgContext(orgSlug);
  if (result.status === "signed_out") {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see the rest.
    return null;
  }
  if (result.status === "no_org") notFound();
  const { org, rrppCode } = result.context;
  const role = result.context.role;
  if (role === null) notFound();

  const [t, tShell, tTickets, tOrders, format] = await Promise.all([
    getTranslations("Events"),
    getTranslations("Shell"),
    getTranslations("Tickets"),
    getTranslations("Orders"),
    getFormatter(),
  ]);

  const canCreateEvent = can({ role }, "manage_events");
  const canViewOrders = can({ role }, "view_orders");
  const canViewEventDashboard = can({ role }, "view_event_dashboard");
  const canViewOwnSales = can({ role }, "view_own_sales");

  const supabase = await createClient();
  const events = await loadOrgEvents(supabase, org.id);

  const base = `/dashboard/${org.slug}`;
  const listHref = `${base}/events`;
  const showPast = query.when === "past";
  const shown = events === null ? [] : showPast ? events.past : events.upcoming;

  // ORD-14's counts for the cards on screen (one query), only when the link can show. A failed
  // read (null) leaves the cards without numbers, never without their links.
  const awaitingCounts =
    canViewOrders && shown.length > 0
      ? await loadAwaitingCounts(
          supabase,
          shown.map((event) => event.id),
        )
      : null;

  const coverBase = supabaseEnv().url;
  const emptyBody =
    role === "door_staff" ? t("emptyBodyDoor") : role === "rrpp" ? t("emptyBodyRrpp") : t("emptyBody");

  const newEventLink = () => (
    <Link href={`${base}/events/new`} className={buttonClasses("primary")}>
      <Icon name="plus" />
      {t("newEvent")}
    </Link>
  );

  const renderCard = (event: OrgEvent) => {
    const eventBase = `${base}/events/${event.id}`;
    const timeZone = eventTimeZone(event.timezone);
    const when = format.dateTime(new Date(event.startsAt), {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short",
    });
    const awaiting = awaitingCounts?.get(event.id) ?? 0;

    const actions: OrgEventCardAction[] = [];
    if (canViewOrders) actions.push({ href: `${eventBase}/orders`, label: tOrders("link") });
    if (canCreateEvent && isEventEditable(event.status)) {
      actions.push(
        { href: `${eventBase}/edit`, label: t("editEvent") },
        { href: `${eventBase}/tickets`, label: tTickets("link") },
      );
    }
    if (canViewOwnSales && event.status !== "draft") {
      actions.push({ href: `${eventBase}/sales`, label: t("rrppSales"), prefetch: false });
    }

    return (
      <OrgEventCard
        key={event.id}
        title={event.title}
        href={canViewEventDashboard ? eventBase : null}
        coverUrl={coverPublicUrl(coverBase, event.coverPath)}
        status={{
          label: isEventStatus(event.status) ? t(`status.${event.status}`) : event.status,
          tone: eventStatusTone(event.status),
        }}
        when={when}
        timeZone={timeZone}
        awaiting={awaiting > 0 ? tShell("awaitingCount", { count: awaiting }) : null}
        actions={actions}
      >
        {rrppCode !== null && <RrppEventLink code={rrppCode} event={event} locale={locale} />}
      </OrgEventCard>
    );
  };

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title={tShell("events")}
        subtitle={org.name}
        actions={canCreateEvent ? newEventLink() : undefined}
      />

      {events === null ? (
        <Banner tone="warning" role="alert">
          {t("loadFailed")}
        </Banner>
      ) : events.upcoming.length === 0 && events.past.length === 0 ? (
        <EmptyState
          title={t("emptyTitle")}
          body={emptyBody}
          action={canCreateEvent ? newEventLink() : undefined}
        />
      ) : (
        <>
          <Tabs
            label={tShell("events")}
            items={[
              { href: listHref, label: t("upcomingTitle"), active: !showPast },
              { href: `${listHref}?when=past`, label: t("pastTitle"), active: showPast },
            ]}
          />
          {shown.length === 0 ? (
            <EmptyState title={showPast ? t("noPast") : t("noUpcoming")} />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{shown.map(renderCard)}</ul>
          )}
        </>
      )}
    </main>
  );
}
