import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import { Link, redirect } from "@/i18n/navigation";
import { isUuid } from "@/lib/encoding";
import { ORDER_STATUSES, orderBadgeTone } from "@/lib/order-status";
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

  const [sales, t, tEvents, tCommissions, statusLabel, format] = await Promise.all([
    loadRrppSales(supabase, event.id),
    getTranslations("RrppSales"),
    getTranslations("Events"),
    getTranslations("RrppCommissions"),
    getTranslations("Order.statuses"),
    getFormatter(),
  ]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-6">
      <header className="flex flex-col gap-2">
        <Link
          href={`/dashboard/${orgSlug}`}
          className="inline-flex min-h-11 items-center self-start text-sm text-fg-muted underline"
        >
          {tEvents("newBack", { name: org.name })}
        </Link>
        <h1 className="break-words text-2xl font-bold">{event.title}</h1>
      </header>

      <RrppEventLink
        code={readRrppCode(membership?.rrpp_code)}
        event={{ ...event, startsAt: event.starts_at, endsAt: event.ends_at }}
        locale={locale}
      />

      <section aria-labelledby="rrpp-sales-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h2 id="rrpp-sales-heading" className="text-xl font-bold">{t("title")}</h2>
          <Link
            href={`/dashboard/${orgSlug}/events/${event.id}/commissions`}
            prefetch={false}
            className="inline-flex min-h-11 items-center text-sm underline"
          >
            {tCommissions("title")}
          </Link>
        </div>
        {sales === null ? (
          <p role="alert" className="text-sm">{t("loadFailed")}</p>
        ) : sales.orders.length === 0 ? (
          <p className="text-sm text-fg-muted">{t("empty")}</p>
        ) : (
          <>
            <section aria-labelledby="rrpp-totals-heading" className="flex flex-col gap-2">
              <h3 id="rrpp-totals-heading" className="font-semibold">{t("entriesByStatus")}</h3>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {ORDER_STATUSES.map((status) => (
                  <Surface key={status} className="flex flex-col gap-1">
                    <dt className="text-sm text-fg-muted">{statusLabel(status)}</dt>
                    <dd className="text-xl font-semibold tabular-nums">
                      {format.number(sales.entriesByStatus[status])}
                    </dd>
                  </Surface>
                ))}
              </dl>
            </section>

            <ul aria-label={t("orders")} className="flex flex-col gap-2">
              {sales.orders.map((order) => (
                <Surface as="li" key={order.id} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words font-medium">{order.buyerName}</p>
                      <p className="break-all font-mono text-xs text-fg-muted">{order.reference}</p>
                    </div>
                    <Badge tone={orderBadgeTone(order.status)}>{statusLabel(order.status)}</Badge>
                  </div>
                  <ul className="flex flex-col gap-1 text-sm">
                    {order.items.map((item) => (
                      <li key={item.id} className="break-words">
                        {t("lineQuantity", { count: format.number(item.quantity), name: item.ticketType })}
                      </li>
                    ))}
                  </ul>
                </Surface>
              ))}
            </ul>
          </>
        )}
      </section>
    </main>
  );
}
