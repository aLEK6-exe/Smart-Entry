import type { ReactNode } from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";

/**
 * The facts of step 1.12 as texts, already built by the page (it owns the timezone, the locale and
 * the translations). `windowText` and `windowStateText` are set only when the type has a sale
 * window, `perOrderText` only when min or max per order are not the defaults, `perkLabel` only when
 * set, `hiddenText` only when the type is hidden (is_active false). The two tones are only the
 * colors of the badges that show `visibilityText` and `windowStateText`.
 */
export type TicketTypeFacts = {
  visibilityLabel: string;
  visibilityText: string;
  visibilityTone: BadgeTone;
  hiddenText: string | null;
  perkLabel: string | null;
  windowText: string | null;
  windowStateText: string | null;
  windowStateTone: BadgeTone;
  perOrderText: string | null;
};

// The perk label has the look of a soft Badge but is not one: a Badge never wraps, and this is the
// organizer's own text (up to PERK_LABEL_MAX characters), which has to wrap on a phone.
const perkChip =
  "max-w-full min-w-0 rounded-ui-sm bg-accent-soft px-2.5 py-0.5 font-body text-xs font-semibold break-words text-accent-text";

/**
 * One readable ticket type in the list, as a card: the name, the description, the price and the
 * quantity of 1.11, then the facts of 1.12. It is the only place that draws them (Part 3): the page
 * uses it as it is for a locked event, and the client row uses it with its buttons and forms as
 * `children`, which sit under a divider at the bottom of the card.
 * No "use client" on purpose, so a locked event ships no script for it. The page keeps the money,
 * timezone and locale rules and passes the texts already built.
 */
export function TicketTypeItem({
  name,
  description,
  priceText,
  quantityText,
  facts,
  children,
}: {
  name: string;
  description: string | null;
  priceText: string;
  quantityText: string;
  facts: TicketTypeFacts;
  children?: ReactNode;
}) {
  return (
    <Surface as="li" className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 font-display text-base font-semibold break-words text-fg">{name}</h3>
          <p className="shrink-0 font-body text-base font-semibold whitespace-nowrap text-fg tabular-nums">
            {priceText}
          </p>
        </div>
        {description && <p className="font-body text-sm break-words text-fg-muted">{description}</p>}
        <p className="font-body text-sm text-fg">{quantityText}</p>
        {facts.perOrderText && <p className="font-body text-sm text-fg-muted">{facts.perOrderText}</p>}
        {/* The badge follows the last word of the sentence, and goes to the next line whole. */}
        {facts.windowText && (
          <p className="font-body text-sm break-words text-fg-muted">
            {facts.windowText}
            {facts.windowStateText && (
              <>
                {" "}
                <Badge tone={facts.windowStateTone} className="ml-1 align-middle">
                  {facts.windowStateText}
                </Badge>
              </>
            )}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 font-body text-sm">
          <span className="text-fg-muted">{facts.visibilityLabel}</span>
          <Badge tone={facts.visibilityTone}>{facts.visibilityText}</Badge>
          {facts.hiddenText && <Badge tone="warning">{facts.hiddenText}</Badge>}
          {facts.perkLabel && <span className={perkChip}>{facts.perkLabel}</span>}
        </div>
      </div>
      {children !== undefined && (
        <div className="flex min-w-0 flex-col gap-4 border-t border-line pt-4">{children}</div>
      )}
    </Surface>
  );
}
