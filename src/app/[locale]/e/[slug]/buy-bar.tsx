"use client";

import { useTranslations } from "next-intl";
import { Button, buttonClasses } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { publicPriceText } from "@/lib/public-event";
import { pickedEntries, withPicks } from "@/lib/ticket-picks";
import { lineTotalMinor } from "@/lib/ticket-types";
import { usePicks } from "./ticket-picks";

// BuyBar: the way into checkout from an event page (2.2, ORD-01), full width because on a phone
// it is the thumb's button.
//
// IT CARRIES THE CHOICE. The tickets are picked on the cards above it (ticket-picks.tsx). With
// something picked the button says how many and how much ("Buy 2 tickets · $50.00") and its
// link takes the picks into checkout. With nothing picked it is a disabled button that says
// what to do first ("Choose your tickets"): the owner's choice (2026-11-28), over a link that
// opened an empty checkout. The − and + need the page's script as much as this button does, so
// nothing is lost before it runs.
//
// ON A PHONE IT STAYS IN REACH. The tickets and this button sit below the first screen, so on a
// narrow screen the bar sticks to the bottom edge while the page is read and settles into its
// own place, under the tickets, once the buyer scrolls that far. It is ONE button, not a copy:
// `position: sticky` does the whole thing, with nothing to hide or show. For that it has to be
// a direct child of the page's column (a sticky element cannot leave its parent), which is why
// the pages render it after the tickets section and not inside it.
//
// The soft fade above the button is the page's own color, so the text scrolling under the bar
// fades out instead of being cut; in the bar's own place it lies on the page and shows nothing.
// From `sm` up it is a plain button in the flow: a wide screen has the room.

export type BuyBarProps = {
  /** The checkout's address, without the picks (they are added here). */
  href: string;
  /** The event's currency, the page's language and its word for a price of zero: for the total. */
  currency: string;
  locale: string;
  freeLabel: string;
};

export function BuyBar({ href, currency, locale, freeLabel }: BuyBarProps) {
  const t = useTranslations("PublicEvent");
  const { picks, types } = usePicks();
  const entries = pickedEntries(picks);
  const totalMinor = types.reduce(
    (sum, type) => sum + (lineTotalMinor(type.priceMinor, picks[type.id] ?? 0) ?? 0),
    0,
  );

  return (
    <div className="-mt-5 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mt-8 max-sm:bg-linear-to-t max-sm:from-page max-sm:from-75% max-sm:to-transparent max-sm:px-4 max-sm:pt-5 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {entries === 0 ? (
        <Button disabled className="w-full">
          {t("chooseTickets")}
        </Button>
      ) : (
        <Link href={withPicks(href, picks)} className={buttonClasses("primary", "w-full")}>
          {t("buyCount", { count: entries })} · {publicPriceText(totalMinor, currency, freeLabel, locale)}
        </Link>
      )}
    </div>
  );
}
