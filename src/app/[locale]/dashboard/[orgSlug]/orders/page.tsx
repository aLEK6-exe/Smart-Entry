import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { Button, buttonClasses } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Select } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { getPathname, Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { ORDER_STATUSES, orderHolding } from "@/lib/order-status";
import { orderStatusTone } from "@/lib/order-status-tone";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { formatPriceMinor } from "@/lib/ticket-types";
import { loadOrgContext } from "../org-context";
import { loadOrgEvents } from "../org-events";
import { loadOrgOrders, loadOrgTicketTypeNames, orgOrdersSearch, readOrgOrdersFilters } from "../org-orders";

// The organization's orders, across every event (UI redesign, organization-wide pages; RPT-12).
// A list to find an order and see where it stands. It opens on the orders awaiting review.
//
// WHO: owner, manager and payment reviewer (view_orders), the same people the per-event orders
// page admits. Everyone else, a removed member included, gets the same 404 as a wrong address.
//
// READ ONLY, on purpose: nothing is approved, rejected or changed here. Each row leads to its
// event's own orders page, where the review happens, so the review rules stay in one place.
//
// The orders are read under row-level security and filtered by the organization's event ids
// (org-orders.ts). The filters and the page's cursor live in the address, so a view can be
// shared, bookmarked and reloaded.

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

export default async function OrganizationOrdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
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
  const { org, role } = result.context;
  if (!can({ role }, "view_orders")) notFound();

  const [t, tShell, tOrders, tOrder] = await Promise.all([
    getTranslations("OrgOrders"),
    getTranslations("Shell"),
    getTranslations("Orders"),
    // The status words are the buyer's page's own: one product, one vocabulary.
    getTranslations("Order"),
  ]);

  const supabase = await createClient();
  const grouped = await loadOrgEvents(supabase, org.id);
  // The filter lists the events in the events list's own order: upcoming first, then past.
  const events = grouped === null ? null : [...grouped.upcoming, ...grouped.past];
  const eventIds = (events ?? []).map((event) => event.id);
  const eventsById = new Map((events ?? []).map((event) => [event.id, event]));

  const filters = readOrgOrdersFilters(query, new Set(eventIds));
  const [page, typeNames] =
    events === null || events.length === 0
      ? ([null, null] as const)
      : await Promise.all([
          loadOrgOrders(supabase, eventIds, filters),
          loadOrgTicketTypeNames(supabase, eventIds),
        ]);

  // The page's language for the amounts and the clock: Spanish uses the Paraguayan format (D16),
  // English its own. Every instant is shown in its EVENT'S timezone.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const base = `/dashboard/${org.slug}`;
  const listHref = `${base}/orders`;

  const header = <PageHeader title={tShell("orders")} subtitle={org.name} />;
  const shell = (content: React.ReactNode) => (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      {header}
      {content}
    </main>
  );

  if (events === null) {
    return shell(
      <Banner tone="warning" role="alert">
        {tOrders("loadFailed")}
      </Banner>,
    );
  }
  if (events.length === 0) {
    return shell(<EmptyState title={t("noEventsTitle")} body={t("noEventsBody")} />);
  }

  // A plain GET form, no script: the address is the whole state of the filter. Submitting it
  // replaces the query string with its own two fields, which also returns to the first page.
  const filterForm = (
    <Surface as="section" aria-label={t("filters")}>
      <form
        method="get"
        action={getPathname({ href: listHref, locale })}
        className="flex flex-col gap-4 sm:flex-row sm:items-end"
      >
        <Field label={tOrders("filterStatus")} className="sm:w-56">
          {(control) => (
            <Select name="status" defaultValue={filters.status} {...control}>
              <option value="awaiting">{tOrders("filterAwaiting")}</option>
              {ORDER_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {tOrder(`statuses.${status}`)}
                </option>
              ))}
              <option value="all">{tOrders("filterAll")}</option>
            </Select>
          )}
        </Field>
        <Field label={t("event")} className="min-w-0 sm:flex-1">
          {(control) => (
            <Select name="event" defaultValue={filters.eventId ?? ""} {...control}>
              <option value="">{t("allEvents")}</option>
              {events.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Button type="submit" variant="secondary">
          {tOrders("filterApply")}
        </Button>
      </form>
    </Surface>
  );

  // All or nothing: a list of money whose rows, or whose lines' names, could not all be read is
  // not shown in part.
  if (page === null || typeNames === null) {
    return shell(
      <>
        {filterForm}
        <Banner tone="warning" role="alert">
          {tOrders("loadFailed")}
        </Banner>
      </>,
    );
  }

  const onFirstPage = filters.cursor === null;

  return shell(
    <>
      {filterForm}

      {page.orders.length === 0 ? (
        <EmptyState title={onFirstPage ? tOrders("emptyFiltered") : t("noMore")} />
      ) : (
        <Surface as="section" padded={false} className="overflow-hidden">
          <DataTable
            caption={t("caption")}
            columns={[
              { key: "reference", header: t("order") },
              { key: "event", header: t("event") },
              { key: "buyer", header: tOrders("buyer") },
              { key: "tickets", header: t("tickets") },
              { key: "status", header: tOrders("filterStatus") },
              { key: "placed", header: tOrders("placed") },
              { key: "total", header: tOrders("total"), align: "end" },
            ]}
            rows={page.orders.map((order) => {
              const event = eventsById.get(order.eventId);
              const timezone = event?.timezone;
              const placed = formatSaleInstant(order.placedAt, timezone, formatLocale);
              // The deadline only shows while the hold runs, as on the event's own orders page.
              const deadline =
                orderHolding(order.status) && order.expiresAt !== null
                  ? formatSaleInstant(order.expiresAt, timezone, formatLocale)
                  : null;
              return {
                key: order.id,
                cells: {
                  // The review happens on the event's own orders page. The link carries the
                  // order's status, so that page opens on the list this order is in.
                  reference: (
                    <Link
                      href={`${base}/events/${order.eventId}/orders?status=${order.status}`}
                      className={`rounded-ui-sm font-mono font-semibold whitespace-nowrap text-accent-text underline-offset-4 hover:underline ${FOCUS}`}
                    >
                      {order.reference}
                    </Link>
                  ),
                  event: event?.title,
                  buyer: (
                    <>
                      <span className="block">{order.buyerName}</span>
                      <span className="block text-fg-muted">{order.buyerEmail}</span>
                    </>
                  ),
                  tickets: order.lines.map((line) => (
                    <span key={line.ticketTypeId} className="block">
                      {tOrders("lineQuantity", {
                        count: line.quantity,
                        name: typeNames.get(line.ticketTypeId) ?? tOrders("typeMissing"),
                      })}
                    </span>
                  )),
                  status: <Badge tone={orderStatusTone(order.status)}>{tOrder(`statuses.${order.status}`)}</Badge>,
                  placed:
                    placed === null ? null : (
                      <>
                        <span className="block">{placed}</span>
                        {deadline !== null && (
                          <span className="block text-fg-muted">{t("heldUntil", { time: deadline })}</span>
                        )}
                      </>
                    ),
                  total: (
                    <span className="whitespace-nowrap tabular-nums">
                      {formatPriceMinor(order.totalMinor, order.currency, formatLocale) ?? tOrders("priceUnavailable")}
                    </span>
                  ),
                },
              };
            })}
          />
        </Surface>
      )}

      {/* The cursor only walks toward older orders, so the way back is the first page: the
          honest price of a cursor that never skips or repeats a row. */}
      {(!onFirstPage || page.next !== null) && (
        <nav aria-label={t("pages")} className="flex flex-wrap items-center gap-3">
          {!onFirstPage && (
            <Link href={`${listHref}${orgOrdersSearch(filters)}`} className={buttonClasses("secondary")}>
              {t("newest")}
            </Link>
          )}
          {page.next !== null && (
            <Link
              href={`${listHref}${orgOrdersSearch(filters, page.next)}`}
              className={buttonClasses("secondary", "ml-auto")}
            >
              {t("older")}
            </Link>
          )}
        </nav>
      )}
    </>,
  );
}
