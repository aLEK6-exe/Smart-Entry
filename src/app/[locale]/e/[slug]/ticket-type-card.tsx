import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Surface } from "@/components/ui/surface";
import { publicPriceText, type PublicTicketTypeView } from "@/lib/public-event";
import { formatSaleInstant } from "@/lib/ticket-type-options";

// One ticket type as a buyer sees it (step 1.14, Part 3): the name, the perk label, the description,
// the price, the per-order bounds and the state of its sale (TKT-05). Part 4 reuses it for the
// link-only route, so it takes the type and the event's currency and timezone and nothing else.
//
// The state is never a colour alone: the badge always carries words, and a type that cannot be bought
// also shows its price in the muted colour, so "agotado" reads even without the badge. The tone stays
// neutral for all three states on purpose: the danger tone belongs to errors, and a sold-out type is
// information, not a failure.
//
// THE STEPPER (ORD-01) comes in as a slot, `control`: the card stays a server component, and the
// page passes the − 0 + of a type that can be bought now (ticket-picks.tsx). It sits where the
// state badge of a type that cannot be bought sits, so the two never meet.
//
// The bounds are the ones a buyer can really choose NOW (min_per_order to `maxSelectable`, which is
// already the least of the type's maximum, the remaining stock and the event's cap), so the number on
// the card is one step 2.1 will not refuse. "De 1 a 1 por compra" is never shown: it says nothing.

export type TicketTypeCardProps = {
  type: PublicTicketTypeView;
  /** The event's currency, which is the currency of every price of the event. */
  currency: string;
  /** The event's timezone, for the "on sale from" date. */
  timeZone: string;
  /** The page's language. */
  locale: string;
  /** The quantity stepper of a type on sale. Left out for a type that cannot be bought now. */
  control?: React.ReactNode;
};

export async function TicketTypeCard({ type, currency, timeZone, locale, control }: TicketTypeCardProps) {
  const t = await getTranslations("PublicEvent");

  const onSale = type.state === "on_sale";
  const price = publicPriceText(type.priceMinor, currency, t("free"), locale);

  const min = type.minPerOrder;
  const max = type.maxSelectable;
  // No bounds for a sold-out type: the number would describe a purchase that cannot happen. Every
  // other state keeps them, because "up to 4 per order" is useful before the window opens.
  const bounds =
    type.soldOut || (min === 1 && max === 1)
      ? null
      : min === 1
        ? t("perOrderMax", { max })
        : max === min
          ? t("perOrderExact", { count: min })
          : t("perOrderRange", { min, max });

  const stateLabel =
    type.state === "sold_out"
      ? t("stateSoldOut")
      : type.state === "ended"
        ? t("stateEnded")
        : type.state === "not_started"
          ? (() => {
              const date = formatSaleInstant(type.saleStartsAt, timeZone, locale);
              return date === null ? t("stateNotStartedNoDate") : t("stateNotStarted", { date });
            })()
          : null;

  return (
    <Surface as="li" className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="font-display text-lg font-semibold break-words">{type.name}</p>
          {/* A chip of its own, not a Badge: a Badge never wraps, and a perk label can be a
              short sentence (40 characters). The organizer's Tickets tab draws the same chip. */}
          {type.perkLabel !== null && (
            <span className="max-w-full min-w-0 self-start rounded-ui-sm bg-accent-soft px-2.5 py-0.5 font-body text-xs font-semibold break-words text-accent-text">
              {type.perkLabel}
            </span>
          )}
          {type.description !== null && (
            <p className="font-body text-sm break-words text-fg-muted">{type.description}</p>
          )}
        </div>
        <p
          className={cx(
            "shrink-0 font-display text-lg font-bold tabular-nums",
            !onSale && "text-fg-muted",
          )}
        >
          {price}
        </p>
      </div>

      {(bounds !== null || stateLabel !== null || control != null) && (
        // justify-end plus mr-auto on the bounds keeps the state badge (or the stepper) in the same
        // place on every card: a sold-out type has no bounds, and without this its badge would
        // jump to the left.
        <div className="flex flex-wrap items-center justify-end gap-2">
          {bounds !== null && <span className="mr-auto font-body text-sm text-fg-muted">{bounds}</span>}
          {stateLabel !== null && <Badge tone="neutral">{stateLabel}</Badge>}
          {control}
        </div>
      )}
    </Surface>
  );
}
