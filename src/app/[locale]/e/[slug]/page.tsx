import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { AmbientGlow } from "@/components/ui/ambient-glow";
import { buttonClasses } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import { Link } from "@/i18n/navigation";
import { APP_NAME } from "@/lib/constants";
import { eventSaleState, lowestPriceMinor } from "@/lib/public-event";
import { eventSummaryLine } from "@/lib/event-when";
import { EventHero } from "./event-hero";
import { loadPublicEvent } from "./load-event";
import { pageUrl } from "@/lib/page-url";
import { readRrppCode, withRrppCode } from "@/lib/rrpp";
import { cardUrl, previewMetadata } from "./preview";
import { ShareButton } from "./share-button";
import { TicketTypeCard } from "./ticket-type-card";

// The public event page (step 1.14, Part 3), the first page in the look of 1.13.
//
// It is a SERVER component that reads through `get_public_event` (Part 2) with the anonymous client:
// no session, no table access, one round trip. Mobile first, because the link is pasted into WhatsApp
// and opened on a phone (EVT-04): one column, a single `max-w-xl` that only widens a little on a
// bigger screen, and nothing that needs a hover.
//
// WHAT IT SHOWS, and what it deliberately does not. The hero (cover, title, organizer, cheapest price,
// when and where), the description, and the types with their state (TKT-05). No buy button and no
// quantity picker: checkout is step 2.1, and this step shows the sale, it does not run it. When the
// event cannot be sold at all (cancelled, over, closed) a banner replaces the types entirely, so a
// buyer is never shown a price for something they cannot buy.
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
  // `loadPublicEvent` is wrapped in React's `cache`, so this shares the page's one call: the
  // preview and the page can never describe two different events.
  const result = await loadPublicEvent(slug);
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

  const result = await loadPublicEvent(slug);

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

  return (
    <main className="atmosphere relative min-h-dvh font-body text-fg">
      <AmbientGlow />
      <div className="relative z-10 mx-auto flex w-full max-w-xl flex-col gap-8 px-4 pt-4 pb-16 sm:px-6 sm:pt-6">
        {/* No price when the event cannot be sold: a "from" amount on a cancelled event is an offer
            that does not exist. */}
        <EventHero
          event={event}
          locale={locale}
          priceFromMinor={selling ? lowestPriceMinor(types) : null}
        />

        {banner !== null && (
          <Surface level={2} className={banner.danger ? "border-danger" : undefined}>
            <p className="font-display text-lg font-semibold text-balance">{banner.title}</p>
            <p className="mt-1 text-sm text-fg-muted">{banner.body}</p>
          </Surface>
        )}

        {/* Under the hero, and after the banner: a cancelled event still shares, but its notice
            comes first. */}
        <ShareButton event={event} locale={locale} rrppCode={rrppCode} />

        {event.description !== null && (
          <section className="flex flex-col gap-2">
            <h2 className="font-display text-xl font-bold">{t("about")}</h2>
            <p className="text-pretty whitespace-pre-line text-fg-muted">{event.description}</p>
          </section>
        )}

        {selling && (
          <section className="flex flex-col gap-3">
            <h2 className="font-display text-xl font-bold">{t("tickets")}</h2>
            {types.length === 0 ? (
              <p className="text-sm text-fg-muted">{t("nothingOnSale")}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {types.map((type) => (
                  <TicketTypeCard
                    key={type.id}
                    type={type}
                    currency={event.currency}
                    timeZone={event.timezone}
                    locale={locale}
                  />
                ))}
              </ul>
            )}
            {/* The way into checkout (2.2, ORD-01): only when at least one type can be bought
                now — a page of sold-out types gets no buy button, the same rule the card itself
                follows about pickers. Full width: on a phone it is the thumb's button. */}
            {types.some((type) => type.state === "on_sale") && (
              <Link href={withRrppCode(`/e/${event.slug}/checkout`, rrppCode)} className={buttonClasses("primary", "w-full")}>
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

        <footer className="border-t border-line pt-4 text-xs text-fg-muted">
          {t("poweredBy", { app: APP_NAME })}
        </footer>
      </div>
    </main>
  );
}
