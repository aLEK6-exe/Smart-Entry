import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { AmbientGlow } from "@/components/ui/ambient-glow";
import { buttonClasses } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import { APP_NAME } from "@/lib/constants";
import { Link } from "@/i18n/navigation";
import { eventSaleState, publicPriceText } from "@/lib/public-event";
import { eventSummaryLine } from "@/lib/event-when";
import { EventHero } from "../../event-hero";
import { loadPublicEvent } from "../../load-event";
import { pageUrl } from "@/lib/page-url";
import { cardUrl, previewMetadata } from "../../preview";
import { ShareButton } from "../../share-button";
import { TicketTypeCard } from "../../ticket-type-card";

// The link-only ticket type page (step 1.14, Part 4): `/e/{slug}/t/{typeId}`.
//
// This is the address an organizer pastes into a private channel to sell a `link_only` type. The
// buyer was SENT here, so the page is the event (they must recognize it to trust it) and exactly one
// type — not a list with one item in it. Everything else is Part 3's, reused as it is: the hero, the
// card, the banners, and the rule that an event which cannot be sold shows a banner and no prices.
//
// WHY THE EMPTY STATE IS THE POINT. With `p_ticket_type`, `get_public_event` still finds the EVENT
// when the type itself is gone: hidden, `rrpp_only`, deleted, another event's id, or a wrong uuid.
// That is not "no tickets on sale" — that answer would confuse somebody holding a link somebody
// sent them. The page says the link is no longer available, tells them what to do about it, and
// offers the event page as the way out (the skill's empty-state formula: what happened, what to do,
// one action). A 404 would be wrong too: the event is real and its other tickets may be on sale.
//
// The hero shows NO price here: with one type, "desde" ("from") implies a range that does not exist,
// and the card carries the price already.

type PageProps = { params: Promise<{ locale: string; slug: string; typeId: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, slug, typeId } = await params;
  // Shares the page's one call: `loadPublicEvent` is wrapped in React's `cache`.
  const result = await loadPublicEvent(slug, typeId);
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

  return previewMetadata({
    title,
    description: description === "" ? null : description,
    url: await pageUrl(`/e/${event.slug}/t/${typeId}`, locale),
    imageUrl: await cardUrl(event.slug, locale),
    locale,
  });
}

export default async function PublicTicketTypePage({ params }: PageProps) {
  const { locale, slug, typeId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("PublicEvent");

  const result = await loadPublicEvent(slug, typeId);

  if (result.status === "error") {
    return (
      <main className="atmosphere relative flex min-h-dvh flex-col items-center justify-center px-6 font-body text-fg">
        <AmbientGlow />
        <div className="relative z-10 flex max-w-sm flex-col items-center gap-2 text-center">
          <h1 className="font-display text-2xl font-bold text-balance">{t("loadFailedTitle")}</h1>
          <p className="text-sm text-fg-muted">{t("loadFailed")}</p>
        </div>
      </main>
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

  return (
    <main className="atmosphere relative min-h-dvh font-body text-fg">
      <AmbientGlow />
      <div className="relative z-10 mx-auto flex w-full max-w-xl flex-col gap-8 px-4 pt-4 pb-16 sm:px-6 sm:pt-6">
        <EventHero event={event} locale={locale} priceFromMinor={null} />

        {banner !== null && (
          <Surface level={2} className={banner.danger ? "border-danger" : undefined}>
            <p className="font-display text-lg font-semibold text-balance">{banner.title}</p>
            <p className="mt-1 text-sm text-fg-muted">{banner.body}</p>
          </Surface>
        )}

        {/* Same place as on the event page: under the hero, after the banner. But ONLY when there is
            a type: this button shares the type's address, and the one thing this page must never do
            is help somebody forward a dead link. `type === undefined` is exactly the case the empty
            state exists for — hidden, rrpp_only, deleted, another event's id, a wrong uuid — so the
            page tells the holder what happened and offers the event instead of a share. */}
        {type !== undefined && (
          <ShareButton event={event} locale={locale} ticketTypeId={typeId} />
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
              />
            </ul>
            {/* The way into checkout (2.2, ORD-01), carrying this type's own id: the checkout
                then sells exactly this link-only type, not the public list. Only while it can be
                bought — a sold-out or closed type gets no buy button. */}
            {type.state === "on_sale" && (
              <Link
                href={`/e/${event.slug}/checkout?t=${type.id}`}
                className={buttonClasses("primary", "w-full")}
              >
                {t("buy")}
              </Link>
            )}
            {ticketTypes.unreadable > 0 && (
              <p role="alert" className="text-sm text-danger">
                {t("someUnreadable")}
              </p>
            )}
          </section>
        )}

        {selling && type === undefined && (
          <Surface level={2} className="flex flex-col items-start gap-3">
            <p className="font-display text-lg font-semibold text-balance">{t("linkUnavailableTitle")}</p>
            <p className="text-sm text-fg-muted">{t("linkUnavailableBody")}</p>
            {/* A link that looks like a button: the one way out of a dead link. */}
            <Link href={`/e/${event.slug}`} className={buttonClasses("secondary")}>
              {t("viewEvent")}
            </Link>
          </Surface>
        )}

        <footer className="border-t border-line pt-4 text-xs text-fg-muted">
          {t("poweredBy", { app: APP_NAME })}
        </footer>
      </div>
    </main>
  );
}
