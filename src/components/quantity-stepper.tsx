// QuantityStepper: the − 0 + of a ticket type, on the event page and in checkout (ORD-01).
//
// It holds nothing: the caller owns the number and says, through `onStep`, where one press
// leads (the quantities a type offers are not always consecutive: + from 0 lands on the type's
// minimum). A button with nowhere to go is disabled, not hidden, so the control keeps its shape
// and the other button does not jump under the thumb.
//
// Each button is 44 px, the size a thumb needs. They are type="button": inside the checkout
// form they must never submit it. The number is announced when it changes.
//
// No "use client" of its own: it has no state, and only client components (which pass the
// handler) render it.

import { Icon } from "@/components/ui/icon";

export type QuantityStepperProps = {
  value: number;
  onStep: (by: -1 | 1) => void;
  canDecrease: boolean;
  canIncrease: boolean;
  /** Names the group for assistive tech ("General: quantity"). */
  label: string;
  decreaseLabel: string;
  increaseLabel: string;
};

const BUTTON =
  "inline-flex size-11 items-center justify-center rounded-ui-md border border-line-strong bg-surface-1 text-fg hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text disabled:cursor-not-allowed disabled:border-line disabled:text-fg-muted disabled:hover:bg-surface-1";

export function QuantityStepper({
  value,
  onStep,
  canDecrease,
  canIncrease,
  label,
  decreaseLabel,
  increaseLabel,
}: QuantityStepperProps) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center gap-1">
      <button type="button" className={BUTTON} onClick={() => onStep(-1)} disabled={!canDecrease} aria-label={decreaseLabel}>
        <Icon name="minus" />
      </button>
      <span aria-live="polite" className="w-8 text-center font-display text-lg font-bold tabular-nums text-fg">
        {value}
      </span>
      <button type="button" className={BUTTON} onClick={() => onStep(1)} disabled={!canIncrease} aria-label={increaseLabel}>
        <Icon name="plus" />
      </button>
    </div>
  );
}
