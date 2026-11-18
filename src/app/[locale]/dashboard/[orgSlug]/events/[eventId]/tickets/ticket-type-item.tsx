import type { ReactNode } from "react";

/**
 * The facts of step 1.12 as texts, already built by the page (it owns the timezone, the locale and
 * the translations). `windowText` and `windowStateText` are set only when the type has a sale
 * window, `perOrderText` only when min or max per order are not the defaults, `perkLabel` only when
 * set, `hiddenText` only when the type is hidden (is_active false).
 */
export type TicketTypeFacts = {
  visibilityLabel: string;
  visibilityText: string;
  hiddenText: string | null;
  perkLabel: string | null;
  windowText: string | null;
  windowStateText: string | null;
  perOrderText: string | null;
};

const pill = "rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold";

/**
 * One readable ticket type in the list: the name, the description, the price and the quantity of
 * 1.11, then the facts of 1.12. It is the only place that draws them (Part 3): the page uses it as
 * it is for a locked event, and the client row uses it with its buttons and forms as `children`.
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
    <li className="flex flex-col gap-2 rounded-xl border border-white/15 p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 break-words font-medium">{name}</p>
        <p className="shrink-0 text-sm font-semibold">{priceText}</p>
      </div>
      {description && <p className="break-words text-sm opacity-80">{description}</p>}
      <p className="text-sm opacity-70">{quantityText}</p>
      {facts.perOrderText && <p className="text-sm opacity-70">{facts.perOrderText}</p>}
      {facts.windowText && (
        <p className="flex flex-wrap items-center gap-2 text-sm opacity-70">
          <span className="break-words">{facts.windowText}</span>
          {facts.windowStateText && <span className={pill}>{facts.windowStateText}</span>}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="opacity-70">{facts.visibilityLabel}</span>
        <span className={pill}>{facts.visibilityText}</span>
        {facts.hiddenText && (
          <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-xs font-semibold text-amber-200">
            {facts.hiddenText}
          </span>
        )}
        {facts.perkLabel && (
          <span className="break-words rounded-full border border-white/20 px-2 py-0.5 text-xs font-semibold">
            {facts.perkLabel}
          </span>
        )}
      </div>
      {children}
    </li>
  );
}
