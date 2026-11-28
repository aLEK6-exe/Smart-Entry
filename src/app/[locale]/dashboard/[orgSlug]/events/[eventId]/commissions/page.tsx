import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Banner } from "@/components/ui/banner";
import { buttonClasses } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { StatCard } from "@/components/ui/stat-card";
import { Surface } from "@/components/ui/surface";
import { getPathname, Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { isUuid } from "@/lib/encoding";
import { eventTimeZone } from "@/lib/event-list";
import { getCommissionAccess } from "./access";
import { commissionTotals, formatCommission, loadCommissionPage } from "./statement";

// The commission statement, one of the event's tabs (UI redesign): the event's title and the
// tabs are the layout's; this page is the content.
export default async function CommissionStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
  searchParams: Promise<{ after?: string | string[] }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);
  const access = await getCommissionAccess(orgSlug, eventId);
  if (access.status === "signed_out") {
    redirect({ href: "/login", locale });
    return null;
  }
  if (access.status !== "allowed") notFound();

  const { supabase, event, ownSales } = access;
  const { after } = await searchParams;
  const cursor = typeof after === "string" && isUuid(after) ? after.toLowerCase() : null;
  const [page, t, tOrders, format] = await Promise.all([
    loadCommissionPage(supabase, event.id, cursor),
    getTranslations("RrppCommissions"),
    getTranslations("OrgOrders"),
    getFormatter(),
  ]);
  const statementHref = `/dashboard/${orgSlug}/events/${event.id}/commissions`;
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const timeZone = eventTimeZone(event.timezone);

  // The promoter's own statement has no promoter column: every row is theirs.
  const columns: DataTableColumn[] = [
    { key: "order", header: tOrders("order") },
    { key: "approvedAt", header: t("approvedAt") },
    ...(ownSales ? [] : [{ key: "promoter", header: t("promoterCode") }]),
    { key: "entries", header: t("entries"), align: "end" },
    { key: "commission", header: t("commission"), align: "end" },
  ];

  return (
    <main className="flex flex-col gap-6">
      <h2 className="sr-only">{t("title")}</h2>

      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="max-w-2xl min-w-0">
          <p className="font-body text-sm text-fg">{t(ownSales ? "ownScope" : "eventScope")}</p>
          <p className="mt-1 font-body text-sm text-fg-muted">{t("snapshotHelp")}</p>
        </div>
        {page !== null && (
          <a
            href={getPathname({ href: `${statementHref}/export`, locale })}
            className={buttonClasses("secondary", "ml-auto")}
          >
            {t("download")}
          </a>
        )}
      </div>

      {page === null ? (
        <Banner tone="warning" role="alert">
          {t("loadFailed")}
        </Banner>
      ) : page.rows.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <>
          {/* One card per currency: amounts in different currencies are never added together. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[...commissionTotals(page.rows)].map(([currency, minor]) => (
              <StatCard
                key={currency}
                label={t(cursor === null && page.next === null ? "totals" : "pageTotals")}
                value={formatCommission(minor, currency, formatLocale)}
                icon="coins"
                tone="success"
              />
            ))}
          </div>

          <Surface as="section" padded={false} className="overflow-hidden">
            <DataTable
              caption={t("orders")}
              columns={columns}
              rows={page.rows.map((row) => ({
                key: row.orderId,
                cells: {
                  order: <span className="font-mono font-semibold whitespace-nowrap">{row.orderReference}</span>,
                  approvedAt: (
                    <time dateTime={row.approvedAt}>
                      {format.dateTime(new Date(row.approvedAt), { dateStyle: "medium", timeStyle: "short", timeZone })}
                    </time>
                  ),
                  promoter: ownSales ? null : <span className="font-mono">{row.promoterCode}</span>,
                  entries: <span className="whitespace-nowrap tabular-nums">{format.number(row.entries)}</span>,
                  commission: (
                    <span className="font-semibold whitespace-nowrap tabular-nums">
                      {formatCommission(row.commissionMinor, row.currency, formatLocale)}
                    </span>
                  ),
                },
              }))}
            />
          </Surface>
        </>
      )}

      {(cursor !== null || page?.next) && (
        <nav aria-label={t("pagination")} className="flex flex-wrap items-center gap-3">
          {cursor !== null && (
            <Link href={statementHref} className={buttonClasses("secondary")}>
              {t("firstPage")}
            </Link>
          )}
          {page?.next && (
            <Link
              href={{ pathname: statementHref, query: { after: page.next } }}
              prefetch={false}
              className={buttonClasses("secondary", "ml-auto")}
            >
              {t("nextPage")}
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}
