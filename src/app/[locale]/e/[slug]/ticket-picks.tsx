"use client";

// The buyer's choice on an event page (ORD-01): how many of each type, picked with a − and a +
// on the ticket cards, and carried into checkout by the Buy button. A client piece because the
// choice is state; the cards themselves stay server components and receive their stepper as a
// slot.
//
// The provider draws NO element of its own, on purpose: the Buy bar has to stay a direct child
// of the page's column to stick to the bottom of a phone's screen (see buy-bar.tsx).
//
// Nothing here is the sale: the picks travel in the address (ticket-picks.ts), checkout cleans
// them against what is on sale when it opens, and the order is checked again when it is placed.

import { createContext, useContext, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { QuantityStepper } from "@/components/quantity-stepper";
import { firstQuantity, quantityOptions, stepQuantity, type PickableType, type Picks } from "@/lib/ticket-picks";

/** What the page hands over about each type that can be bought now. */
export type PickType = PickableType & { priceMinor: number };

type PicksContext = {
  picks: Picks;
  types: readonly PickType[];
  allowSeparate: boolean;
  step: (typeId: string, by: -1 | 1) => void;
};

const Context = createContext<PicksContext | null>(null);

export function usePicks(): PicksContext {
  const context = useContext(Context);
  if (context === null) throw new Error("usePicks needs a TicketPicksProvider above it");
  return context;
}

export function TicketPicksProvider({
  types,
  allowSeparate,
  startPicked = false,
  children,
}: {
  /** Only the types on sale now: a type that cannot be bought gets no stepper and no place here. */
  types: readonly PickType[];
  allowSeparate: boolean;
  /**
   * Start with each type at its first quantity instead of at zero. For the page of ONE type: the
   * buyer already chose what to buy by opening that link, so the Buy button is ready as the page
   * opens (the checkout it leads to used to start that way by itself).
   */
  startPicked?: boolean;
  children: React.ReactNode;
}) {
  const [picks, setPicks] = useState<Picks>(() => {
    if (!startPicked) return {};
    const start: Record<string, number> = {};
    for (const type of types) {
      const first = firstQuantity(type, allowSeparate);
      if (first <= type.maxSelectable) start[type.id] = first;
    }
    return start;
  });
  const value = useMemo<PicksContext>(
    () => ({
      picks,
      types,
      allowSeparate,
      step: (typeId, by) => {
        const type = types.find((item) => item.id === typeId);
        if (type === undefined) return;
        setPicks((current) => ({
          ...current,
          [typeId]: stepQuantity(type, allowSeparate, current[typeId] ?? 0, by),
        }));
      },
    }),
    [picks, types, allowSeparate],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** The − 0 + of one type, for a ticket card. Draws nothing for a type that offers no quantity. */
export function TicketStepper({ typeId, name }: { typeId: string; name: string }) {
  const t = useTranslations("PublicEvent");
  const { picks, types, allowSeparate, step } = usePicks();
  const type = types.find((item) => item.id === typeId);
  if (type === undefined) return null;
  const options = quantityOptions(type, allowSeparate);
  if (options.length < 2) return null;
  const value = picks[typeId] ?? 0;
  return (
    <QuantityStepper
      value={value}
      onStep={(by) => step(typeId, by)}
      canDecrease={value > 0}
      canIncrease={value < (options[options.length - 1] ?? 0)}
      label={t("quantityOf", { name })}
      decreaseLabel={t("removeOne", { name })}
      increaseLabel={t("addOne", { name })}
    />
  );
}
