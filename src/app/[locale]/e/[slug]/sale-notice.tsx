import { cx } from "@/components/ui/cx";

// What an event page says instead of its tickets when the event cannot be sold (cancelled, over,
// sales closed), or when the link a buyer followed leads to a type that is gone. The event page,
// the one-type page and the checkout show the same notice, so it is one component.
//
// A cancelled event is the one in the danger color: it is the only one of these the buyer may
// have to act on. The others are information and wear a plain card.
//
// A plain element, not Surface: the tinted fill replaces the card's own, and one element must
// not carry two background colors.

export type SaleNoticeProps = {
  title: string;
  body?: string | null;
  danger?: boolean;
  /** A way out under the text (a link back to the event). */
  children?: React.ReactNode;
};

export function SaleNotice({ title, body, danger = false, children }: SaleNoticeProps) {
  return (
    <div
      className={cx(
        "flex flex-col items-start gap-1 rounded-ui-md border p-4 sm:p-6",
        danger ? "border-danger bg-danger-soft" : "border-line bg-surface-1 elevation-card",
      )}
    >
      <p className="font-display text-lg font-semibold text-balance text-fg">{title}</p>
      {body ? <p className="font-body text-sm text-fg-muted">{body}</p> : null}
      {children ? <div className="mt-2">{children}</div> : null}
    </div>
  );
}
