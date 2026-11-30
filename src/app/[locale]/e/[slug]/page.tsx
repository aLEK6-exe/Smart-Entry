import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { SiteShell } from "@/components/site-shell";
import { APP_NAME } from "@/lib/constants";
import { eventSaleState, lowestPriceMinor } from "@/lib/public-event";
import { eventSummaryLine } from "@/lib/event-when";
import { BuyBar } from "./buy-bar";
import { EventHero } from "./event-hero";
import { loadPublicEvent } from "./load-event";
import { pageUrl } from "@/lib/page-url";
import { readRrppCode, withRrppCode } from "@/lib/rrpp";
import { cardUrl, previewMetadata } from "./preview";
import { SaleNotice } from "./sale-notice";
import { ShareButton } from "./share-button";
import { TicketPicksProvider, TicketStepper } from "./ticket-picks";
import { TicketTypeCard } from "./ticket-type-card";

// The public event page (step 1.14, Part 3). Its frame (the bar with the theme toggle, the one
// column, the Daylight scope) is SiteShell's, shared with every page a buyer opens.
//
// It is a SERVER component that reads through `get_public_event` (Part 2) with the anonymous client:
// no session, no table access, one round trip. Mobile first, because the link is pasted into WhatsApp
// and opened on a phone (EVT-04): one column, a single `max-w-xl` that only widens a little on a
// bigger screen, and nothing that needs a hover.
//
// WHAT IT SHOWS. The hero (cover, title, organizer, cheapest price, when and where), the
// description, and the types with their state (TKT-05). A type that can be bought now carries a
// − and a +, and the Buy button under the list takes that choice into checkout (ORD-01): the
// buyer picks here, where the tickets are described, and checkout opens on their details. The page
// still sells nothing itself: the order is placed, and checked, in checkout. When the event cannot
// be sold at all (cancelled, over, closed) a banner replaces the types entirely, so a buyer is
// never shown a price for something they cannot buy.
//
// THE THREE ANSWERS of `loadPublicEvent` are handled differently on purpose: `not_found` is a 404 (a
// wrong slug and a draft must look identical), but `error` is NOT: telling somebody their shared link
// does not exist because the database hiccuped would be a lie, and they would not come back.

type PageProps = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ r?: string | string[] }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, slug } = await params;
  const result = await loadPublicEvent(slug, null, null);
  // A wrong slug, a draft or an unreadable payload writes no tags at all: a 404 is not shareable.
  if (result.status !== "ok") return {};
  const { event } = result.page;
  return previewMetadata({
    title: event.title,
    description: await eventSummaryLine(event, locale),
    url: await pageUrl(`/e/${event.slug}`, locale),
    imageUrl: await cardUrl(event.slug, locale),
    locale,
  });
}

export default async function PublicEventPage({ params, searchParams }: PageProps) {
  const { locale, slug } = await params;
  const rrppCode = readRrppCode((await searchParams).r);
  setRequestLocale(locale);
  const t = await getTranslations("PublicEvent");

  const result = await loadPublicEvent(slug, null, rrppCode);

  if (result.status === "error") {
    return (
      <SiteShell centered>
        <h1 className="font-display text-2xl font-bold text-balance">{t("loadFailedTitle")}</h1>
        <p className="max-w-sm font-body text-sm text-fg-muted">{t("loadFailed")}</p>
      </SiteShell>
    );
  }
  if (result.status === "not_found") notFound();

  const { event, ticketTypes } = result.page;
  const types = ticketTypes.types;
  const saleState = eventSaleState(event.status, event.endsAt, result.now);
  const selling = saleState === "on_sale";

  // A null here cannot happen (Part 1 refuses an event whose status it cannot read), but it must not
  // fall through as "on sale": the closed banner is the safe answer.
  let banner: { title: string; body: string; danger: boolean } | null = null;
  if (saleState === "cancelled") {
    banner = { title: t("bannerCancelledTitle"), body: t("bannerCancelledBody"), danger: true };
  } else if (saleState === "ended") {
    banner = { title: t("bannerEndedTitle"), body: t("bannerEndedBody"), danger: false };
  } else if (saleState === "sales_closed" || saleState === null) {
    banner = { title: t("bannerClosedTitle"), body: t("bannerClosedBody"), danger: false };
  }

  // The types a buyer can pick from now. The provider below holds the choice and draws no element
  // of its own, so the Buy bar stays a direct child of the page's column (see buy-bar.tsx).
  const pickable = selling ? types.filter((type) => type.state === "on_sale") : [];

  return (
    // flush: the cover runs to the edges of a phone, right under the bar.
    <SiteShell gap={8} flush snug>
      <TicketPicksProvider
        types={pickable.map((type) => ({
          id: type.id,
          priceMinor: type.priceMinor,
          minPerOrder: type.minPerOrder,
          maxSelectable: type.maxSelectable,
        }))}
        allowSeparate={event.allowSeparate}
      >
      {/* No price when the event cannot be sold: a "from" amount on a cancelled event is an offer
          that does not exist. */}
      <EventHero
        event={event}
        locale={locale}
        priceFromMinor={selling ? lowestPriceMinor(types) : null}
      />

      {banner !== null && <SaleNotice title={banner.title} body={banner.body} danger={banner.danger} />}

      {/* Under the hero, and after the banner: a cancelled event still shares, but its notice
          comes first. */}
      <ShareButton event={event} locale={locale} rrppCode={rrppCode} />

      {event.description !== null && (
        <section className="flex flex-col gap-2">
          <h2 className="font-display text-xl font-bold">{t("about")}</h2>
          <p className="font-body text-base text-pretty whitespace-pre-line text-fg-muted">{event.description}</p>
        </section>
      )}

      {selling && (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-xl font-bold">{t("tickets")}</h2>
          {types.length === 0 ? (
            <p className="font-body text-sm text-fg-muted">{t("nothingOnSale")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {types.map((type) => (
                <TicketTypeCard
                  key={type.id}
                  type={type}
                  currency={event.currency}
                  timeZone={event.timezone}
                  locale={locale}
                  control={type.state === "on_sale" ? <TicketStepper typeId={type.id} name={type.name} /> : null}
                />
              ))}
            </ul>
          )}
          {ticketTypes.unreadable > 0 && (
            <p role="alert" className="font-body text-sm font-medium text-danger">
              {t("someUnreadable")}
            </p>
          )}
        </section>
      )}

      {/* The way into checkout (2.2, ORD-01): only when at least one type can be bought now — a
          page of sold-out types gets no buy button, the same rule the card itself follows about
          pickers. Outside the tickets section on purpose: on a phone the bar sticks to the bottom
          of the screen, and it can only do that as a child of the page's column (buy-bar.tsx). */}
      {pickable.length > 0 && (
        <BuyBar
          href={withRrppCode(`/e/${event.slug}/checkout`, rrppCode)}
          currency={event.currency}
          locale={locale}
          freeLabel={t("free")}
        />
      )}

      <footer className="border-t border-line pt-4 font-body text-sm text-fg-muted">
        {t("poweredBy", { app: APP_NAME })}
      </footer>
      </TicketPicksProvider>
    </SiteShell>
  );
}
