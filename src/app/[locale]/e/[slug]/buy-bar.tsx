import { buttonClasses } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

// BuyBar: the way into checkout from an event page (2.2, ORD-01), full width because on a phone
// it is the thumb's button.
//
// ON A PHONE IT STAYS IN REACH. The tickets and this button sit below the first screen, so on a
// narrow screen the bar sticks to the bottom edge while the page is read and settles into its
// own place, under the tickets, once the buyer scrolls that far. It is ONE button, not a copy:
// `position: sticky` does the whole thing, with no script and nothing to hide or show. For that
// it has to be a direct child of the page's column (a sticky element cannot leave its parent),
// which is why the pages render it after the tickets section and not inside it.
//
// The soft fade above the button is the page's own color, so the text scrolling under the bar
// fades out instead of being cut; in the bar's own place it lies on the page and shows nothing.
// From `sm` up it is a plain button in the flow: a wide screen has the room.
//
// A server component: a link and nothing else.

export type BuyBarProps = {
  href: string;
  /** The action's word ("Buy"). */
  label: string;
  /** What it costs, already worded by the page ("From PYG 80,000"); joined to the label. */
  detail?: string | null;
};

export function BuyBar({ href, label, detail }: BuyBarProps) {
  return (
    <div className="-mt-5 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mt-8 max-sm:bg-linear-to-t max-sm:from-page max-sm:from-75% max-sm:to-transparent max-sm:px-4 max-sm:pt-5 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <Link href={href} className={buttonClasses("primary", "w-full")}>
        {detail ? `${label} · ${detail}` : label}
      </Link>
    </div>
  );
}
