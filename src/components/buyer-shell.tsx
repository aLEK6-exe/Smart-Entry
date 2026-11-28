import { getTranslations } from "next-intl/server";
import { cx } from "@/components/ui/cx";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { APP_NAME } from "@/lib/constants";

// BuyerShell (UI redesign, rollout step 5): the frame of every page a buyer opens — the event,
// one ticket type, the checkout, the order, "resend my tickets" and the ticket itself.
//
// A slim bar on top (the product's name and the theme toggle, UX-01) and one column under it:
// these pages are opened from a link pasted into WhatsApp, on a phone, so the column is a single
// `max-w-xl` that only gains side padding on a bigger screen.
//
// It opts in to the Daylight scope itself (`.theme-app` and the page background on its outermost
// element), like every migrated area until the scope moves to :root.
//
// The bar's name is plain text, not a link: a buyer is here for one event, and the way back to
// it is the page's own.
//
// A SERVER component. The only client code it brings is the toggle, which is a few lines.

const GAPS = { 6: "gap-6", 8: "gap-8" } as const;

export type BuyerShellProps = {
  /** The space between the page's blocks. Default 6. */
  gap?: keyof typeof GAPS;
  /**
   * No padding above the content on a phone: for a page that opens with a picture that runs to
   * the edges (the event's cover).
   */
  flush?: boolean;
  /** A page that is one short message (a read that failed): centered in what is left of the screen. */
  centered?: boolean;
  children: React.ReactNode;
};

export async function BuyerShell({ gap = 6, flush = false, centered = false, children }: BuyerShellProps) {
  const t = await getTranslations("Shell");
  return (
    <div className="theme-app flex min-h-dvh flex-col bg-page font-body text-fg">
      <header className="border-b border-line bg-surface-1">
        <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-3 px-4 py-1 sm:px-6">
          <p className="font-display text-base font-bold tracking-tight text-fg">{APP_NAME}</p>
          {/* The toggle's own padding would push its text in from the column's edge. */}
          <div className="-mr-3">
            <ThemeToggle
              label={t("theme.label")}
              names={{ system: t("theme.system"), light: t("theme.light"), dark: t("theme.dark") }}
            />
          </div>
        </div>
      </header>
      <main
        className={cx(
          "mx-auto flex w-full max-w-xl flex-1 flex-col px-4 pb-16 sm:px-6",
          flush ? "sm:pt-6" : "pt-6",
          centered ? "items-center justify-center gap-2 text-center" : GAPS[gap],
        )}
      >
        {children}
      </main>
    </div>
  );
}
