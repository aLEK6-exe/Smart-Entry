import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { StatCard } from "@/components/ui/stat-card";
import { Surface } from "@/components/ui/surface";
import { redirect } from "@/i18n/navigation";
import { isUuid } from "@/lib/encoding";
import { ORDER_STATUSES } from "@/lib/order-status";
import { orderStatusTone } from "@/lib/order-status-tone";
import { can, type OrgRole } from "@/lib/permissions";
import { readRrppCode } from "@/lib/rrpp";
import { createClient } from "@/lib/supabase/server";
import { RrppEventLink } from "../../../rrpp-event-link";
import { loadRrppSales } from "./load-rrpp-sales";

export default async function RrppSalesPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    redirect({ href: "/login", locale });
    return null;
  }
  if (!isUuid(eventId)) notFound();

  const { data: org } = await supabase
    .from("organizations").select("id, name").eq("slug", orgSlug).maybeSingle();
  if (!org) notFound();

  const { data: membership } = await supabase
    .from("memberships").select("role, rrpp_code")
    .eq("org_id", org.id).eq("user_id", user.id).eq("active", true).maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "view_own_sales")) notFound();

  const { data: event } = await supabase.from("events")
    .select("id, slug, title, starts_at, ends_at, timezone, status")
    .eq("org_id", org.id).eq("id", eventId).neq("status", "draft").maybeSingle();
  if (!event) notFound();

  const [sales, t, tOrders, tOrgOrders, statusLabel, format] = await Promise.all([
    loadRrppSales(supabase, event.id),
    getTranslations("RrppSales"),
    getTranslations("Orders"),
    getTranslations("OrgOrders"),
    getTranslations("Order.statuses"),
    getFormatter(),
  ]);

  // The event's title and the tabs (My sales, Commissions) are the layout's; this page is the
  // content.
  return (
    <main className="flex flex-col gap-6">
      <h2 className="sr-only">{t("title")}</h2>

      {/* The promoter's own link. RrppEventLink draws nothing when there is no code or the event
          is not on sale, and an empty card is not drawn either. */}
      <Surface className="empty:hidden">
        <RrppEventLink
          code={readRrppCode(membership?.rrpp_code)}
          event={{ ...event, startsAt: event.starts_at, endsAt: event.ends_at }}
          locale={locale}
        />
      </Surface>

      {sales === null ? (
        <Banner tone="warning" role="alert">
          {t("loadFailed")}
        </Banner>
      ) : sales.orders.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <>
          <section aria-labelledby="rrpp-totals-heading" className="flex flex-col gap-3">
            <h2 id="rrpp-totals-heading" className="font-display text-lg font-semibold text-fg">
              {t("entriesByStatus")}
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              {ORDER_STATUSES.map((status) => (
                <StatCard
                  key={status}
                  label={statusLabel(status)}
                  value={format.number(sales.entriesByStatus[status])}
                />
              ))}
            </div>
          </section>

          <section aria-labelledby="rrpp-orders-heading" className="flex flex-col gap-3">
            <h2 id="rrpp-orders-heading" className="font-display text-lg font-semibold text-fg">
              {t("orders")}
            </h2>
            <Surface padded={false} className="overflow-hidden">
              <DataTable
                caption={t("orders")}
                columns={[
                  { key: "reference", header: tOrgOrders("order") },
                  { key: "buyer", header: tOrders("buyer") },
                  { key: "tickets", header: tOrgOrders("tickets") },
                  { key: "status", header: tOrders("filterStatus") },
                ]}
                rows={sales.orders.map((order) => ({
                  key: order.id,
                  cells: {
                    reference: <span className="font-mono font-semibold whitespace-nowrap">{order.reference}</span>,
                    buyer: order.buyerName,
                    tickets: order.items.map((item) => (
                      <span key={item.id} className="block">
                        {t("lineQuantity", { count: format.number(item.quantity), name: item.ticketType })}
                      </span>
                    )),
                    status: <Badge tone={orderStatusTone(order.status)}>{statusLabel(order.status)}</Badge>,
                  },
                }))}
              />
            </Surface>
          </section>
        </>
      )}
    </main>
  );
}
