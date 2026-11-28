import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { eventTimeZone, isEventStatus } from "@/lib/event-list";
import { eventStatusTone } from "@/lib/event-status-tone";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatPriceMinor } from "@/lib/ticket-types";
import { loadOrgAnalytics, splitOrgEvents, type OrgEventFigures } from "../org-analytics";
import { loadOrgContext } from "../org-context";

// The organization's ticket types, grouped by event (UI redesign, organization-wide pages;
// RPT-13): each type's price, entries sold, capacity and stock left. Events that are over or
// cancelled are folded away under "Past events".
//
// WHO: the people who may manage events (owner, manager). Everyone else, a removed member
// included, gets the same 404 as a wrong address.
//
// READ ONLY: each group leads to its event's Tickets tab, where editing stays.
//
// The figures come from get_org_analytics, the same read the Overview and Analytics pages use.
// A read that fails shows a notice, never zeros.

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";
const TEXT_LINK = `inline-flex min-h-11 shrink-0 items-center rounded-ui-sm font-body text-sm font-semibold text-accent-text underline-offset-4 hover:underline ${FOCUS}`;

export default async function OrganizationTicketsPage({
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
  const { org, role } = result.context;
  if (!can({ role }, "manage_events")) notFound();

  const [t, tShell, tEvents, tTickets, format] = await Promise.all([
    getTranslations("OrgTickets"),
    getTranslations("Shell"),
    getTranslations("Events"),
    getTranslations("Tickets"),
    getFormatter(),
  ]);

  const supabase = await createClient();
  const loaded = await loadOrgAnalytics(supabase, org.id);

  const shell = (content: React.ReactNode) => (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader title={tShell("tickets")} subtitle={org.name} />
      {content}
    </main>
  );

  if (loaded === null) {
    return shell(
      <Banner tone="warning" role="alert">
        {t("loadFailed")}
      </Banner>,
    );
  }
  const { analytics, nowMs } = loaded;
  if (analytics.events.length === 0) {
    return shell(<EmptyState title={t("emptyTitle")} body={t("emptyBody")} />);
  }

  // Spanish uses the Paraguayan format for money (D16), English its own.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const base = `/dashboard/${org.slug}`;
  const { current, past } = splitOrgEvents(analytics.events, nowMs);

  const eventGroup = (event: OrgEventFigures, Heading: "h2" | "h3") => {
    const headingId = `tickets-${event.id}`;
    const when = format.dateTime(new Date(event.startsAt), {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: eventTimeZone(event.timezone),
      timeZoneName: "short",
    });
    return (
      <Surface
        as="section"
        key={event.id}
        aria-labelledby={headingId}
        padded={false}
        className="flex flex-col overflow-hidden"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 pt-3 pb-3 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Heading id={headingId} className="min-w-0 font-display text-lg font-semibold break-words text-fg">
                {event.title}
              </Heading>
              <Badge tone={eventStatusTone(event.status)}>
                {isEventStatus(event.status) ? tEvents(`status.${event.status}`) : event.status}
              </Badge>
            </div>
            <p className="font-body text-sm text-fg-muted">{when}</p>
          </div>
          <Link href={`${base}/events/${event.id}/tickets`} className={TEXT_LINK}>
            {t("manage")}
          </Link>
        </div>
        {event.ticketTypes.length === 0 ? (
          <p className="border-t border-line p-4 font-body text-sm text-fg-muted sm:px-6">{t("noTypes")}</p>
        ) : (
          <DataTable
            caption={t("caption", { event: event.title })}
            columns={[
              { key: "name", header: t("type") },
              { key: "price", header: t("price"), align: "end" },
              { key: "sold", header: t("entriesSold"), align: "end" },
              { key: "capacity", header: t("capacity"), align: "end" },
              { key: "left", header: t("stockLeft"), align: "end" },
            ]}
            rows={event.ticketTypes.map((type) => ({
              key: type.id,
              cells: {
                name: type.name,
                price: (
                  <span className="tabular-nums">
                    {formatPriceMinor(type.priceMinor, event.currency, formatLocale) ?? tTickets("priceUnavailable")}
                  </span>
                ),
                sold: <span className="tabular-nums">{format.number(type.entriesSold)}</span>,
                capacity: <span className="tabular-nums">{format.number(type.capacity)}</span>,
                left: <span className="tabular-nums">{format.number(type.stockLeft)}</span>,
              },
            }))}
          />
        )}
      </Surface>
    );
  };

  return shell(
    <>
      {current.length === 0 ? (
        <Surface>
          <p className="font-body text-sm text-fg-muted">{tEvents("noUpcoming")}</p>
        </Surface>
      ) : (
        current.map((event) => eventGroup(event, "h2"))
      )}

      {past.length > 0 && (
        <details className="group">
          <summary
            className={`flex min-h-11 w-fit cursor-pointer list-none items-center gap-3 rounded-ui-sm font-display text-lg font-semibold text-fg [&::-webkit-details-marker]:hidden ${FOCUS}`}
          >
            <span
              aria-hidden="true"
              className="size-2.5 -rotate-45 border-r-2 border-b-2 border-fg-muted group-open:rotate-45"
            />
            <h2>{t("pastTitle", { count: past.length })}</h2>
          </summary>
          <div className="mt-3 flex flex-col gap-6">{past.map((event) => eventGroup(event, "h3"))}</div>
        </details>
      )}
    </>,
  );
}
