import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Surface } from "@/components/ui/surface";
import { getPathname, Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { isUuid } from "@/lib/encoding";
import { eventTimeZone } from "@/lib/event-list";
import { getCommissionAccess } from "./access";
import { commissionTotals, formatCommission, loadCommissionPage } from "./statement";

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
  const [page, t, format] = await Promise.all([
    loadCommissionPage(supabase, event.id, cursor),
    getTranslations("RrppCommissions"),
    getFormatter(),
  ]);
  const eventHref = `/dashboard/${orgSlug}/events/${event.id}`;
  const statementHref = `${eventHref}/commissions`;
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const timeZone = eventTimeZone(event.timezone);

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-6">
      <header className="flex flex-col gap-2">
        <Link
          href={ownSales ? `${eventHref}/sales` : eventHref}
          className="inline-flex min-h-11 items-center self-start text-sm text-fg-muted underline"
        >
          {t(ownSales ? "backSales" : "backEvent")}
        </Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="break-words text-fg-muted">{event.title}</p>
        <p className="text-sm text-fg-muted">{t(ownSales ? "ownScope" : "eventScope")}</p>
        <p className="text-sm text-fg-muted">{t("snapshotHelp")}</p>
        {page !== null && (
          <a
            href={getPathname({ href: `${statementHref}/export`, locale })}
            className="inline-flex min-h-11 items-center self-start text-sm font-semibold underline"
          >
            {t("download")}
          </a>
        )}
      </header>

      {page === null ? (
        <p role="alert" className="text-sm">{t("loadFailed")}</p>
      ) : page.rows.length === 0 ? (
        <p className="text-sm text-fg-muted">{t("empty")}</p>
      ) : (
        <>
          <section aria-labelledby="commission-totals" className="flex flex-col gap-2">
            <h2 id="commission-totals" className="font-semibold">
              {t(cursor === null && page.next === null ? "totals" : "pageTotals")}
            </h2>
            <dl className="grid gap-2 sm:grid-cols-2">
              {[...commissionTotals(page.rows)].map(([currency, minor]) => (
                <Surface key={currency} className="flex flex-col gap-1">
                  <dt className="text-sm text-fg-muted">{currency}</dt>
                  <dd className="break-words font-semibold tabular-nums">
                    {formatCommission(minor, currency, formatLocale)}
                  </dd>
                </Surface>
              ))}
            </dl>
          </section>

          <ul aria-label={t("orders")} className="flex flex-col gap-2">
            {page.rows.map((row) => (
              <Surface as="li" key={row.orderId} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="break-all font-mono font-semibold">{row.orderReference}</p>
                  <p className="font-semibold tabular-nums">
                    {formatCommission(row.commissionMinor, row.currency, formatLocale)}
                  </p>
                </div>
                <dl className="grid gap-2 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-fg-muted">{t("approvedAt")}</dt>
                    <dd>
                      <time dateTime={row.approvedAt}>
                        {format.dateTime(new Date(row.approvedAt), { dateStyle: "medium", timeStyle: "short", timeZone })}
                      </time>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-fg-muted">{t("entries")}</dt>
                    <dd>{format.number(row.entries)}</dd>
                  </div>
                  {!ownSales && (
                    <div>
                      <dt className="text-fg-muted">{t("promoterCode")}</dt>
                      <dd className="break-all font-mono">{row.promoterCode}</dd>
                    </div>
                  )}
                </dl>
              </Surface>
            ))}
          </ul>
        </>
      )}

      {(cursor !== null || page?.next) && (
        <nav aria-label={t("pagination")} className="flex flex-wrap gap-4">
          {cursor !== null && (
            <Link href={statementHref} className="inline-flex min-h-11 items-center text-sm underline">
              {t("firstPage")}
            </Link>
          )}
          {page?.next && (
            <Link
              href={{ pathname: statementHref, query: { after: page.next } }}
              prefetch={false}
              className="inline-flex min-h-11 items-center text-sm underline"
            >
              {t("nextPage")}
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}
