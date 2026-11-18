import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import { coverPublicUrl } from "@/lib/event-cover";
import { publicPriceText, type PublicEventView } from "@/lib/public-event";
import { supabaseEnv } from "@/lib/supabase/env";
import { eventWhenText } from "@/lib/event-when";

// The top of the public event page (step 1.14, Part 3): the cover, the title, the organizer, the
// cheapest price and when and where it happens. Part 4 reuses it as it is, so it takes the event and
// nothing else; it reads its own messages and needs no `t` passed in.
//
// The cover is a plain <img> for the reason of step 1.9c: the Supabase host differs between local and
// hosted, and Phase 1 has no image optimizer to send it through. Its `alt` is empty ON PURPOSE: the
// title sits right below it, so a screen reader would read the same thing twice. With no cover the
// hero keeps its shape through the accent gradient, so the page does not jump between events.

export type EventHeroProps = {
  event: PublicEventView;
  /** The page's language, for the dates and the price. */
  locale: string;
  /** The cheapest listed price, or null when nothing is listed. */
  priceFromMinor: number | null;
};

export async function EventHero({ event, locale, priceFromMinor }: EventHeroProps) {
  const t = await getTranslations("PublicEvent");

  const coverUrl = coverPublicUrl(supabaseEnv().url, event.coverImagePath);
  // The same sentence the Open Graph description uses (1.15, Part 2), so a preview never words the
  // date differently from the page it advertises.
  const whenText = await eventWhenText(event, locale);
  // "Desde Gratis" is not Spanish and not English: a free cheapest type says just "Gratis"/"Free",
  // and only a real amount gets the "desde"/"from".
  const priceText =
    priceFromMinor === null ? null : publicPriceText(priceFromMinor, event.currency, t("free"), locale);
  const priceFrom =
    priceText === null ? null : priceFromMinor === 0 ? priceText : t("priceFrom", { price: priceText });
  const hasPlace = event.venueName !== null || event.address !== null || event.mapUrl !== null;

  return (
    <header className="flex flex-col gap-5">
      {coverUrl === null ? (
        <div className="gradient-accent aspect-16/9 w-full rounded-ui-lg border border-line" aria-hidden="true" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- the Supabase host differs between local and hosted, and Phase 1 has no image optimizer
        <img
          src={coverUrl}
          alt=""
          className="aspect-16/9 w-full rounded-ui-lg border border-line object-cover"
        />
      )}

      <div className="flex flex-col gap-3">
        {(event.category !== null || priceFrom !== null) && (
          <div className="flex flex-wrap items-center gap-2">
            {event.category !== null && <Badge tone="neutral">{event.category}</Badge>}
            {priceFrom !== null && <Badge tone="accent">{priceFrom}</Badge>}
          </div>
        )}
        <h1 className="font-display text-3xl leading-tight font-extrabold tracking-tight text-balance sm:text-4xl">
          {event.title}
        </h1>
        {event.organization !== null && (
          <p className="text-sm text-fg-muted">{t("by", { name: event.organization.name })}</p>
        )}
      </div>

      <Surface level={2} radius="md">
        <dl className="flex flex-col gap-4 sm:flex-row sm:gap-8">
          {whenText !== null && (
            <div className="flex flex-col gap-1">
              <dt className="text-xs font-semibold tracking-wide text-fg-muted uppercase">{t("when")}</dt>
              <dd className="font-display text-base font-semibold">{whenText}</dd>
            </div>
          )}
          {hasPlace && (
            <div className="flex min-w-0 flex-col gap-1">
              <dt className="text-xs font-semibold tracking-wide text-fg-muted uppercase">{t("where")}</dt>
              <dd className="flex min-w-0 flex-col gap-0.5">
                {event.venueName !== null && (
                  <span className="font-display text-base font-semibold break-words">{event.venueName}</span>
                )}
                {event.address !== null && <span className="text-sm break-words text-fg-muted">{event.address}</span>}
                {event.mapUrl !== null && (
                  <a
                    href={event.mapUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="self-start text-sm underline underline-offset-2"
                  >
                    {t("openMap")}
                  </a>
                )}
              </dd>
            </div>
          )}
        </dl>
      </Surface>
    </header>
  );
}
