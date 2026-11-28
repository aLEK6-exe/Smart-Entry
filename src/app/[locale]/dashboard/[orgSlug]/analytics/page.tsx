import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { DataTable, type DataTableRow } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { eventTimeZone, isEventStatus } from "@/lib/event-list";
import { eventStatusTone } from "@/lib/event-status-tone";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatMinorTotal } from "../events/[eventId]/sales-analytics-data";
import { loadOrgAnalytics } from "../org-analytics";
import { loadOrgContext } from "../org-context";

// The organization's analytics, one row per event (UI redesign, organization-wide pages;
// RPT-14): status, date, entries sold, capacity, approved revenue, entries admitted and the
// check-in rate, with a totals row per currency. Each row leads to that event's Analytics tab.
//
// WHO: the people who may see analytics (owner, manager). Everyone else, a removed member
// included, gets the same 404 as a wrong address.
//
// The figures come from get_org_analytics, the same read the Overview and Tickets pages use,
// and each event's figures are the ones its own Analytics tab reports. Currencies are never
// added together. A read that fails shows a notice, never zeros.

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

export default async function OrganizationAnalyticsPage({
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
  if (!can({ role }, "view_analytics")) notFound();

  const [t, tShell, tEvents, format] = await Promise.all([
    getTranslations("OrgAnalytics"),
    getTranslations("Shell"),
    getTranslations("Events"),
    getFormatter(),
  ]);

  const supabase = await createClient();
  const loaded = await loadOrgAnalytics(supabase, org.id);

  const shell = (content: React.ReactNode) => (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader title={tShell("analytics")} subtitle={org.name} />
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
  const { analytics } = loaded;
  if (analytics.events.length === 0) {
    return shell(<EmptyState title={t("emptyTitle")} body={t("emptyBody")} />);
  }

  // Spanish uses the Paraguayan format for money (D16), English its own.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const base = `/dashboard/${org.slug}`;
  const count = (value: number) => <span className="tabular-nums">{format.number(value)}</span>;
  const money = (minor: string, currency: string) => (
    <span className="whitespace-nowrap tabular-nums">{formatMinorTotal(minor, currency, formatLocale)}</span>
  );
  // Entries admitted over entries sold. With nothing sold there is no rate to show.
  const rate = (admitted: number, sold: number) =>
    sold > 0 ? (
      <span className="tabular-nums">
        {format.number(Math.min(1, admitted / sold), { style: "percent", maximumFractionDigits: 0 })}
      </span>
    ) : (
      t("noRate")
    );

  const eventRows: DataTableRow[] = analytics.events.map((event) => ({
    key: event.id,
    cells: {
      event: (
        <Link
          href={`${base}/events/${event.id}/report`}
          className={`rounded-ui-sm font-semibold text-accent-text underline-offset-4 hover:underline ${FOCUS}`}
        >
          {event.title}
        </Link>
      ),
      status: (
        <Badge tone={eventStatusTone(event.status)}>
          {isEventStatus(event.status) ? tEvents(`status.${event.status}`) : event.status}
        </Badge>
      ),
      date: (
        <span className="whitespace-nowrap">
          {format.dateTime(new Date(event.startsAt), {
            year: "numeric",
            month: "short",
            day: "numeric",
            timeZone: eventTimeZone(event.timezone),
          })}
        </span>
      ),
      sold: count(event.entriesSold),
      capacity: count(event.capacity),
      revenue: money(event.revenueMinor, event.currency),
      admitted: count(event.entriesAdmitted),
      rate: rate(event.entriesAdmitted, event.entriesSold),
    },
  }));

  // One totals row per currency. Entries sold and revenue are the database's own totals;
  // capacity and entries admitted are counts of people, summed here over the same events.
  const totalRows: DataTableRow[] = analytics.totalsByCurrency.map((total) => {
    const events = analytics.events.filter((event) => event.currency === total.currency);
    const admitted = events.reduce((sum, event) => sum + event.entriesAdmitted, 0);
    return {
      key: `total-${total.currency}`,
      tone: "total",
      cells: {
        event: (
          <>
            <span className="block">{t("total", { currency: total.currency })}</span>
            <span className="block font-normal text-fg-muted">{t("totalEvents", { count: total.events })}</span>
          </>
        ),
        sold: count(total.entriesSold),
        capacity: count(events.reduce((sum, event) => sum + event.capacity, 0)),
        revenue: money(total.revenueMinor, total.currency),
        admitted: count(admitted),
        rate: rate(admitted, total.entriesSold),
      },
    };
  });

  return shell(
    <Surface as="section" padded={false} className="overflow-hidden">
      <DataTable
        caption={t("caption")}
        columns={[
          { key: "event", header: t("event") },
          { key: "status", header: t("status") },
          { key: "date", header: t("date") },
          { key: "sold", header: t("entriesSold"), align: "end" },
          { key: "capacity", header: t("capacity"), align: "end" },
          { key: "revenue", header: t("revenue"), align: "end" },
          { key: "admitted", header: t("admitted"), align: "end" },
          { key: "rate", header: t("checkInRate"), align: "end" },
        ]}
        rows={[...eventRows, ...totalRows]}
      />
    </Surface>,
  );
}
