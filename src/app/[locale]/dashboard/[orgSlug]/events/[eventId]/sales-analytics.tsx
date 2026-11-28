import type { SupabaseClient } from "@supabase/supabase-js";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Banner } from "@/components/ui/banner";
import { cx } from "@/components/ui/cx";
import { StatCard } from "@/components/ui/stat-card";
import { Surface } from "@/components/ui/surface";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { ORDER_STATUSES } from "@/lib/order-status";
import { formatMinorTotal, loadSalesAnalytics } from "./sales-analytics-data";

const CARD_HEADING = "font-display text-base font-semibold text-fg";

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-ui-sm border border-line bg-surface-2 p-3">
      <dt className="font-body text-sm text-fg-muted">{label}</dt>
      <dd className="mt-1 wrap-anywhere font-display text-xl font-semibold tabular-nums text-fg">{value}</dd>
    </div>
  );
}

export async function SalesAnalytics({
  supabase,
  eventId,
  overview = false,
  actions,
}: {
  supabase: SupabaseClient;
  eventId: string;
  overview?: boolean;
  /** Links that belong to the section (the report's CSV downloads), drawn beside its title. */
  actions?: React.ReactNode;
}) {
  const [sales, t, statusLabel, format, locale] = await Promise.all([
    loadSalesAnalytics(supabase, eventId),
    getTranslations("SalesAnalytics"),
    getTranslations("Order.statuses"),
    getFormatter(),
    getLocale(),
  ]);
  const id = overview ? "sales-overview" : "sales";
  const headingId = `${id}-heading`;
  const title = overview ? t("overviewTitle") : t("title");
  const heading = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h2 id={headingId} className={cx("font-display font-semibold text-fg", overview ? "text-xl" : "text-lg")}>
        {title}
      </h2>
      {actions}
    </div>
  );

  if (!sales) {
    return (
      <section id={id} aria-labelledby={headingId} className="scroll-mt-4 space-y-2">
        {heading}
        {/* The overview page says this once already, in a banner at its top; on the report this
            is the only place that says it. */}
        {overview ? (
          <p role="alert" className="font-body text-sm text-fg-muted">{t("loadFailed")}</p>
        ) : (
          <Banner tone="warning" role="alert">
            {t("loadFailed")}
          </Banner>
        )}
      </section>
    );
  }

  const num = (value: number) => format.number(value);
  const orders = sales.orders_by_status;
  const totals = sales.totals;
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  // A decimal string preserves minor units even when the total exceeds Number.MAX_SAFE_INTEGER.
  const money = (minor: string) => formatMinorTotal(minor, sales.currency, formatLocale);
  const entries = (count: number) => t("entriesCount", { count });
  const orderCount = (count: number) => t("ordersCount", { count });
  const peakDailySales = sales.by_day.reduce((peak, day) => Math.max(peak, day.entries_sold), 1);

  return (
    <section id={id} aria-labelledby={headingId} className="scroll-mt-4 space-y-4">
      {heading}
      {/* The overview page draws the totals itself, as stat cards; here they belong to the report. */}
      {!overview && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label={t("revenue")} value={money(totals.revenue_minor)} icon="coins" tone="success" />
          <StatCard label={t("entriesSold")} value={num(totals.entries_sold)} icon="ticket" />
          <StatCard label={t("qrIssued")} value={num(totals.qr_issued)} icon="receipt" />
          <StatCard label={t("groupPasses")} value={num(totals.group_passes)} icon="users" />
        </div>
      )}

      {!overview && (
        <Surface as="section" aria-labelledby="sales-order-heading" className="space-y-3">
          <h3 id="sales-order-heading" className={CARD_HEADING}>{t("orderStatuses")}</h3>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {ORDER_STATUSES.map((status) => (
              <Metric key={status} label={statusLabel(status)} value={num(orders[status])} />
            ))}
          </dl>
        </Surface>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Surface as="section" aria-labelledby={`${id}-ticket-types`} className="min-w-0 space-y-3">
          <h3 id={`${id}-ticket-types`} className={CARD_HEADING}>{t("ticketTypes")}</h3>
          {sales.by_type.length ? (
            <ul className="divide-y divide-line font-body text-fg">
              {sales.by_type.map((type) => (
                <li key={type.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                  <div className="min-w-0">
                    <p className="wrap-anywhere font-medium">{type.name}</p>
                    <p className="text-sm text-fg-muted">
                      {t("soldCapacity", { sold: num(type.entries_sold), capacity: num(type.capacity) })}
                    </p>
                  </div>
                  {!overview && (
                    <span className="text-sm font-medium tabular-nums">
                      {t("stockLeft", { count: num(type.stock_left) })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="font-body text-sm text-fg-muted">{t("noTicketTypes")}</p>
          )}
        </Surface>

        <Surface as="section" aria-labelledby={`${id}-promoters`} className="min-w-0 space-y-3">
          <h3 id={`${id}-promoters`} className={CARD_HEADING}>{t("byRrpp")}</h3>
          {sales.by_rrpp.length ? (
            <ul className="divide-y divide-line font-body text-fg">
              {sales.by_rrpp.map((rrpp) => (
                <li key={rrpp.id ?? "unattributed"} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                  <div className="min-w-0">
                    <p className="wrap-anywhere font-medium">
                      {rrpp.id === null ? t("unattributed") : rrpp.email ?? rrpp.code ?? t("unknownRrpp")}
                    </p>
                    {rrpp.email && rrpp.code && <p className="text-xs text-fg-muted">{rrpp.code}</p>}
                    <p className="text-sm text-fg-muted">
                      {entries(rrpp.entries_sold)} · {orderCount(rrpp.orders)}
                    </p>
                  </div>
                  <span className="min-w-0 wrap-anywhere text-sm font-medium tabular-nums">
                    {money(rrpp.revenue_minor)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="font-body text-sm text-fg-muted">{t("noSales")}</p>
          )}
        </Surface>
      </div>

      {!overview && (
        <Surface as="section" aria-labelledby="daily-sales-heading" className="space-y-3">
          <div>
            <h3 id="daily-sales-heading" className={CARD_HEADING}>{t("overTime")}</h3>
            <p className="mt-1 font-body text-sm text-fg-muted">{t("dayTimezone", { timezone: sales.timezone })}</p>
          </div>
          {sales.by_day.length ? (
            <ol className="divide-y divide-line font-body text-fg">
              {sales.by_day.map((day) => (
                <li key={day.day} className="grid items-center gap-x-4 gap-y-1 py-2 sm:grid-cols-[9rem_1fr_minmax(0,auto)]">
                  <time dateTime={day.day} className="text-sm font-medium">
                    {format.dateTime(new Date(`${day.day}T00:00:00.000Z`), { dateStyle: "medium", timeZone: "UTC" })}
                  </time>
                  <div className="space-y-2">
                    <p className="text-sm text-fg-muted">
                      {entries(day.entries_sold)} · {orderCount(day.orders)}
                    </p>
                    <div aria-hidden className="h-1.5 rounded-full bg-surface-2">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${(day.entries_sold / peakDailySales) * 100}%` }}
                      />
                    </div>
                  </div>
                  <span className="min-w-0 wrap-anywhere text-sm font-medium tabular-nums">
                    {money(day.revenue_minor)}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="font-body text-sm text-fg-muted">{t("noSales")}</p>
          )}
        </Surface>
      )}
    </section>
  );
}
