import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { isEventEditable } from "@/lib/event-edit";
import { eventTimeZone, isEventStatus, type EventStatus } from "@/lib/event-list";
import { can, type OrgRole } from "@/lib/permissions";
import { readRrppCode } from "@/lib/rrpp";
import { createClient } from "@/lib/supabase/server";
import { loadAwaitingCounts, loadOrgEvents, type OrgEvent } from "./org-events";
import { RrppEventLink } from "./rrpp-event-link";

const STATUS_BADGE: Record<EventStatus, string> = {
  draft: "bg-white/10 text-white/80",
  published: "bg-emerald-500/20 text-emerald-200",
  sales_closed: "bg-amber-500/20 text-amber-200",
  ended: "bg-white/10 text-white/60",
  cancelled: "bg-rose-500/20 text-rose-200",
};

type EventRowProps = {
  event: OrgEvent;
  statusLabel: string;
  when: string;
  timeZone: string;
  /** Where the event's own page is (3.5 Part 3: the event dashboard, with the devices panel),
   *  or null when this person may not open it (view_event_dashboard). The title is the link. */
  dashboardHref: string | null;
  /** Where the Edit link goes, or null when this person cannot edit this event. */
  editHref: string | null;
  editLabel: string;
  /** Where the Ticket types link goes: null exactly when editHref is null (same rule). */
  ticketsHref: string | null;
  ticketsLabel: string;
  /** Where the Review payments link goes (2.5, Part 3): null when this person may not see the
   *  orders. Unlike edit/tickets it does NOT follow isEventEditable — reviewing money is not
   *  editing an event, and a closed event still owes its buyers a review. */
  ordersHref: string | null;
  ordersLabel: string;
  /** ORD-14's count beside the queue link: null = unknown or none, the link shows without it. */
  awaitingCount: number | null;
  salesHref: string | null;
  salesLabel: string;
  rrppCode: string | null;
  locale: string;
};

// The event's title is the link to its dashboard (3.5 Part 3); the row's other links stay where
// they were.
function EventRow({
  event,
  statusLabel,
  when,
  timeZone,
  dashboardHref,
  editHref,
  editLabel,
  ticketsHref,
  ticketsLabel,
  ordersHref,
  ordersLabel,
  awaitingCount,
  salesHref,
  salesLabel,
  rrppCode,
  locale,
}: EventRowProps) {
  const badge = isEventStatus(event.status) ? STATUS_BADGE[event.status] : STATUS_BADGE.draft;
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-white/15 p-4">
      <div className="flex items-start justify-between gap-3">
        {dashboardHref !== null ? (
          <Link href={dashboardHref} className="min-w-0 break-words font-medium underline">
            {event.title}
          </Link>
        ) : (
          <p className="min-w-0 break-words font-medium">{event.title}</p>
        )}
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${badge}`}>
          {statusLabel}
        </span>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <div>
          <p className="text-sm opacity-80">{when}</p>
          <p className="font-mono text-xs opacity-60">{timeZone}</p>
        </div>
        {(editHref || ticketsHref || ordersHref || salesHref) && (
          <div className="flex shrink-0 items-center gap-3">
            {editHref && (
              <Link href={editHref} className="text-sm underline">
                {editLabel}
              </Link>
            )}
            {ticketsHref && (
              <Link href={ticketsHref} className="text-sm underline">
                {ticketsLabel}
              </Link>
            )}
            {salesHref && (
              <Link
                href={salesHref}
                prefetch={false}
                className="inline-flex min-h-11 items-center text-sm underline"
              >
                {salesLabel}
                <span className="sr-only"> · {event.title}</span>
              </Link>
            )}
            {ordersHref && (
              <Link href={ordersHref} className="text-sm underline">
                {/* The awaiting count rides in the link itself (ORD-14): it is the organizer's own
                    work list, and a number in brackets reads at a glance beside the label. */}
                {awaitingCount !== null && awaitingCount > 0
                  ? `${ordersLabel} (${awaitingCount})`
                  : ordersLabel}
              </Link>
            )}
          </div>
        )}
      </div>
      {rrppCode !== null && <RrppEventLink code={rrppCode} event={event} locale={locale} />}
    </li>
  );
}

export default async function OrganizationHomePage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string }>;
}) {
  const { locale, orgSlug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Events");
  const tTickets = await getTranslations("Tickets");
  const tOrders = await getTranslations("Orders");
  const tDashboard = await getTranslations("Dashboard");
  const tRoles = await getTranslations("Dashboard.roles");
  const format = await getFormatter();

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

  // Any ACTIVE member may open the home, whatever the role. Everyone else gets the same 404 as a
  // wrong address (a removed member, or a platform admin who is not on the team).
  const { data: membership } = await supabase
    .from("memberships")
    .select("role, rrpp_code")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (role === null) notFound();

  // Same capabilities the Team and Settings pages check; they answer 404 to everyone else.
  const canTeam = can({ role }, "manage_team");
  const canSettings = can({ role }, "manage_organization");
  // Same check as events/new/page.tsx (it answers 404 to everyone else).
  const canCreateEvent = can({ role }, "manage_events");
  // The review queue's own gate (2.5, Part 3): owner, manager and payment_reviewer. This is the
  // one link of the row a PAYMENT REVIEWER can see — the edit and tickets links need
  // manage_events — so without it the reviewer could open the queue but never reach it.
  const canViewOrders = can({ role }, "view_orders");
  // The event dashboard's own gate (3.5 Part 3): owner and manager — the devices read policy's
  // own set. The row's title is the link; for everyone else it stays plain text.
  const canViewEventDashboard = can({ role }, "view_event_dashboard");
  const canViewOwnSales = can({ role }, "view_own_sales");
  const rrppCode = canViewOwnSales ? readRrppCode(membership?.rrpp_code) : null;

  const events = await loadOrgEvents(supabase, org.id);

  // ORD-14's counts for the rows (one query for the whole list), only when the links can show.
  // A failed read (null) leaves the links without numbers, never without themselves.
  const eventIds =
    events === null
      ? []
      : [...events.upcoming, ...events.past].map((event) => event.id);
  const awaitingCounts =
    canViewOrders && eventIds.length > 0
      ? await loadAwaitingCounts(supabase, eventIds)
      : null;

  const emptyBody =
    role === "door_staff" ? t("emptyBodyDoor") : role === "rrpp" ? t("emptyBodyRrpp") : t("emptyBody");

  const renderRow = (event: OrgEvent) => {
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
    return (
      <EventRow
        key={event.id}
        event={event}
        statusLabel={isEventStatus(event.status) ? t(`status.${event.status}`) : event.status}
        when={when}
        timeZone={timeZone}
        dashboardHref={
          canViewEventDashboard ? `/dashboard/${org.slug}/events/${event.id}` : null
        }
        editHref={
          canCreateEvent && isEventEditable(event.status)
            ? `/dashboard/${org.slug}/events/${event.id}/edit`
            : null
        }
        editLabel={t("editEvent")}
        ticketsHref={
          canCreateEvent && isEventEditable(event.status)
            ? `/dashboard/${org.slug}/events/${event.id}/tickets`
            : null
        }
        ticketsLabel={tTickets("link")}
        ordersHref={
          canViewOrders ? `/dashboard/${org.slug}/events/${event.id}/orders` : null
        }
        ordersLabel={tOrders("link")}
        awaitingCount={awaitingCounts?.get(event.id) ?? null}
        salesHref={
          canViewOwnSales && event.status !== "draft"
            ? `/dashboard/${org.slug}/events/${event.id}/sales`
            : null
        }
        salesLabel={t("rrppSales")}
        rrppCode={rrppCode}
        locale={locale}
      />
    );
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <Link href="/dashboard" className="text-sm opacity-70 underline">
          {t("backToDashboard")}
        </Link>
        <h1 className="break-words text-2xl font-bold">{org.name}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs">{tRoles(role)}</span>
          {canTeam && (
            <Link href={`/dashboard/${org.slug}/team`} className="text-sm underline">
              {tDashboard("manageTeam")}
            </Link>
          )}
          {canSettings && (
            <Link href={`/dashboard/${org.slug}/settings`} className="text-sm underline">
              {tDashboard("manageSettings")}
            </Link>
          )}
        </div>
      </header>

      {events === null ? (
        <p role="alert" className="text-sm text-amber-300">
          {t("loadFailed")}
        </p>
      ) : events.upcoming.length === 0 && events.past.length === 0 ? (
        <section className="flex flex-col gap-1 rounded-xl border border-white/15 p-4">
          <h2 className="font-semibold">{t("emptyTitle")}</h2>
          <p className="text-sm opacity-70">{emptyBody}</p>
          {canCreateEvent && (
            <Link href={`/dashboard/${org.slug}/events/new`} className="self-start text-sm underline">
              {t("newEvent")}
            </Link>
          )}
        </section>
      ) : (
        <>
          <section className="flex flex-col gap-3">
            <h2 className="text-xl font-bold">{t("upcomingTitle")}</h2>
            {canCreateEvent && (
              <Link href={`/dashboard/${org.slug}/events/new`} className="self-start text-sm underline">
                {t("newEvent")}
              </Link>
            )}
            {events.upcoming.length === 0 ? (
              <p className="text-sm opacity-70">{t("noUpcoming")}</p>
            ) : (
              <ul className="flex flex-col gap-2">{events.upcoming.map(renderRow)}</ul>
            )}
          </section>

          {events.past.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="text-xl font-bold">{t("pastTitle")}</h2>
              <ul className="flex flex-col gap-2">{events.past.map(renderRow)}</ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}
