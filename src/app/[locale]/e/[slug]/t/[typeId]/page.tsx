import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { SiteShell } from "@/components/site-shell";
import { buttonClasses } from "@/components/ui/button";
import { APP_NAME } from "@/lib/constants";
import { Link } from "@/i18n/navigation";
import { eventSaleState, publicPriceText } from "@/lib/public-event";
import { eventSummaryLine } from "@/lib/event-when";
import { BuyBar } from "../../buy-bar";
import { EventHero } from "../../event-hero";
import { loadPublicEvent } from "../../load-event";
import { pageUrl } from "@/lib/page-url";
import { readRrppCode, withRrppCode } from "@/lib/rrpp";
import { cardUrl, previewMetadata } from "../../preview";
import { SaleNotice } from "../../sale-notice";
import { ShareButton } from "../../share-button";
import { TicketPicksProvider, TicketStepper } from "../../ticket-picks";
import { TicketTypeCard } from "../../ticket-type-card";

// The direct ticket type page: `/e/{slug}/t/{typeId}`.
//
// This is the address an organizer pastes into a private channel to sell a `link_only` type. The
// buyer was SENT here, so the page is the event (they must recognize it to trust it) and exactly one
// type — not a list with one item in it. Everything else is Part 3's, reused as it is: the hero, the
// card, the banners, and the rule that an event which cannot be sold shows a banner and no prices.
//
// WHY THE EMPTY STATE IS THE POINT. With `p_ticket_type`, `get_public_event` still finds the EVENT
// when the type itself is unavailable, including RRPP-only types without a valid referral.
// That is not "no tickets on sale" — that answer would confuse somebody holding a link somebody
// sent them. The page says the link is no longer available, tells them what to do about it, and
// offers the event page as the way out (the skill's empty-state formula: what happened, what to do,
// one action). A 404 would be wrong too: the event is real and its other tickets may be on sale.
//
// The hero shows NO price here: with one type, "desde" ("from") implies a range that does not exist,
// and the card carries the price already.

type PageProps = {
  params: Promise<{ locale: string; slug: string; typeId: string }>;
  searchParams: Promise<{ r?: string | string[] }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, slug, typeId } = await params;
  const result = await loadPublicEvent(slug, typeId, null);
  if (result.status !== "ok") return {};
  const { event, ticketTypes } = result.page;
  const type = ticketTypes.types[0];
  // Explicit locale: `generateMetadata` runs before the page sets the request locale.
  const t = await getTranslations({ locale, namespace: "PublicEvent" });

  // The tab and the browser history should name the ticket, not just the event.
  const title = type === undefined ? event.title : `${type.name} · ${event.title}`;
  // The type's own line: what it costs, then when and where. A price is the one thing this page
  // adds to the event's preview, and it is the reason somebody opened the link.
  const priceText =
    type === undefined ? null : publicPriceText(type.priceMinor, event.currency, t("free"), locale);
  const summary = await eventSummaryLine(event, locale);
  const description = [priceText, summary].filter((part): part is string => part !== null).join(" · ");
  const publicPath = `/e/${event.slug}`;

  return previewMetadata({
    title,
    description: description === "" ? null : description,
    url: await pageUrl(type === undefined ? publicPath : `${publicPath}/t/${typeId}`, locale),
    imageUrl: await cardUrl(event.slug, locale),
    locale,
  });
}

export default async function PublicTicketTypePage({ params, searchParams }: PageProps) {
  const { locale, slug, typeId } = await params;
  const rrppCode = readRrppCode((await searchParams).r);
  setRequestLocale(locale);
  const t = await getTranslations("PublicEvent");

  const result = await loadPublicEvent(slug, typeId, rrppCode);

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
  // At most one row comes back for `p_ticket_type`; a second can never appear.
  const type = ticketTypes.types[0];
  const saleState = eventSaleState(event.status, event.endsAt, result.now);
  const selling = saleState === "on_sale";

  // A null here cannot happen (Part 1 refuses an event whose status it cannot read), but it must not
  // fall through as "on sale": the closed banner is the safe answer. Same as Part 3.
  let banner: { title: string; body: string; danger: boolean } | null = null;
  if (saleState === "cancelled") {
    banner = { title: t("bannerCancelledTitle"), body: t("bannerCancelledBody"), danger: true };
  } else if (saleState === "ended") {
    banner = { title: t("bannerEndedTitle"), body: t("bannerEndedBody"), danger: false };
  } else if (saleState === "sales_closed" || saleState === null) {
    banner = { title: t("bannerClosedTitle"), body: t("bannerClosedBody"), danger: false };
  }

  // The one type of this page, when it can be bought now: it gets the same − and + as on the
  // event page, and the Buy bar takes the choice into checkout.
  const pickable = selling && type !== undefined && type.state === "on_sale" ? [type] : [];

  return (
    // flush: the cover runs to the edges of a phone, right under the bar.
    <SiteShell gap={8} flush>
      <TicketPicksProvider
        types={pickable.map((item) => ({
          id: item.id,
          priceMinor: item.priceMinor,
          minPerOrder: item.minPerOrder,
          maxSelectable: item.maxSelectable,
        }))}
        allowSeparate={event.allowSeparate}
        startPicked
      >
      <EventHero event={event} locale={locale} priceFromMinor={null} />

      {banner !== null && <SaleNotice title={banner.title} body={banner.body} danger={banner.danger} />}

      {/* Same place as on the event page: under the hero, after the banner. But ONLY when there is
          a type: this button shares the type's address, and the one thing this page must never do
          is help somebody forward a dead link. `type === undefined` is exactly the case the empty
          state exists for, so the page offers the event instead of a share. */}
      {type !== undefined && (
        <ShareButton event={event} locale={locale} ticketTypeId={typeId} rrppCode={rrppCode} />
      )}

      {selling && type !== undefined && (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-xl font-bold">{t("tickets")}</h2>
          <ul className="flex flex-col gap-3">
            <TicketTypeCard
              type={type}
              currency={event.currency}
              timeZone={event.timezone}
              locale={locale}
              control={type.state === "on_sale" ? <TicketStepper typeId={type.id} name={type.name} /> : null}
            />
          </ul>
          {ticketTypes.unreadable > 0 && (
            <p role="alert" className="font-body text-sm font-medium text-danger">
              {t("someUnreadable")}
            </p>
          )}
        </section>
      )}

      {/* Carry the selected type and referral into checkout while the type is on sale. Outside
          the section, like on the event page: the bar sticks to the bottom of a phone's screen. */}
      {selling && type !== undefined && type.state === "on_sale" && (
        <BuyBar
          href={withRrppCode(`/e/${event.slug}/checkout?t=${type.id}`, rrppCode)}
          currency={event.currency}
          locale={locale}
          freeLabel={t("free")}
        />
      )}

      {selling && type === undefined && (
        <SaleNotice title={t("linkUnavailableTitle")} body={t("linkUnavailableBody")}>
          {/* A link that looks like a button: the one way out of a dead link. */}
          <Link href={withRrppCode(`/e/${event.slug}`, rrppCode)} className={buttonClasses("secondary")}>
            {t("viewEvent")}
          </Link>
        </SaleNotice>
      )}

      <footer className="border-t border-line pt-4 font-body text-sm text-fg-muted">
        {t("poweredBy", { app: APP_NAME })}
      </footer>
      </TicketPicksProvider>
    </SiteShell>
  );
}
