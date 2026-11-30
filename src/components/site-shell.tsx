import { getTranslations } from "next-intl/server";
import type { CSSProperties } from "react";
import { cx } from "@/components/ui/cx";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Link } from "@/i18n/navigation";
import { APP_NAME } from "@/lib/constants";

// SiteShell (UI redesign, rollout steps 5 and 6): the frame of every page outside a dashboard —
// the pages a buyer opens (the event, one ticket type, the checkout, the order, "recover your
// orders", the ticket) and the public ones (home, agenda, sign in, an invitation).
//
// A slim bar on top (a name and the theme toggle, UX-01), one column under it, and a small foot
// with the two legal texts (the terms and the privacy policy), which every public page of a
// site that takes orders and personal data has to offer. Most of these
// pages are opened from a link pasted into WhatsApp, on a phone, so the default column is a
// single `max-w-xl` that only gains side padding on a bigger screen; a form page is narrower
// and the agenda's grid is wider.
//
// The bar's name is plain text, not a link: a buyer is here for one event, and the way back to
// it is the page's own.
//
// A SERVER component. The only client code it brings is the toggle, which is a few lines.

const GAPS = { 6: "gap-6", 8: "gap-8" } as const;
const WIDTHS = { md: "max-w-md", xl: "max-w-xl", "6xl": "max-w-6xl" } as const;

export type SiteShellProps = {
  /** The column: `md` for one form, `xl` (default) for a buyer's page, `6xl` for a grid. */
  width?: keyof typeof WIDTHS;
  /** The space between the page's blocks. Default 6. */
  gap?: keyof typeof GAPS;
  /**
   * No padding above the content on a phone: for a page that opens with a picture that runs to
   * the edges (the event's cover).
   */
  flush?: boolean;
  /** A page that is one short message (a read that failed): centered in what is left of the screen. */
  centered?: boolean;
  /** The content sits in the middle of the screen's height: a page that is one card (sign in). */
  middle?: boolean;
  /**
   * A buying page. The column ends at its content: no stretch to the screen and no empty
   * padding under the last block. The legal links still follow.
   */
  snug?: boolean;
  /**
   * What the bar shows on its left. Default: the product's name. null leaves it empty, for a
   * page whose own heading is that name.
   */
  brand?: React.ReactNode;
  /** Set on the outermost element: the agenda's brand colors (`--accent`, `--accent-2`). */
  style?: CSSProperties;
  children: React.ReactNode;
};

export async function SiteShell({
  width = "xl",
  gap = 6,
  flush = false,
  centered = false,
  middle = false,
  snug = false,
  brand,
  style,
  children,
}: SiteShellProps) {
  const t = await getTranslations("Shell");
  return (
    <div className={cx("flex flex-col bg-page font-body text-fg", !snug && "min-h-dvh")} style={style}>
      <header className="border-b border-line bg-surface-1">
        <div className={cx("mx-auto flex w-full items-center justify-between gap-3 px-4 py-1 sm:px-6", WIDTHS[width])}>
          <div className="flex min-w-0 items-center gap-3">
            {brand === undefined ? (
              <p className="font-display text-base font-bold tracking-tight text-fg">{APP_NAME}</p>
            ) : (
              brand
            )}
          </div>
          {/* The toggle's own padding would push its text in from the column's edge. */}
          <div className="-mr-3 shrink-0" data-theme-toggle>
            <ThemeToggle
              label={t("theme.label")}
              names={{ system: t("theme.system"), light: t("theme.light"), dark: t("theme.dark") }}
            />
          </div>
        </div>
      </header>
      <main
        className={cx(
          "mx-auto flex w-full flex-col px-4 sm:px-6",
          snug ? "pb-0" : "flex-1 pb-16",
          WIDTHS[width],
          flush ? "sm:pt-6" : "pt-6",
          centered ? "items-center justify-center gap-2 text-center" : GAPS[gap],
          middle && "justify-center",
        )}
      >
        {children}
      </main>
      <footer className="border-t border-line">
        <nav
          aria-label={t("legal.label")}
          className={cx("mx-auto flex w-full flex-wrap items-center gap-x-5 px-4 sm:px-6", WIDTHS[width])}
        >
          {(["terms", "privacy"] as const).map((page) => (
            <Link
              key={page}
              href={`/${page}`}
              className="inline-flex min-h-11 items-center rounded-ui-sm font-body text-sm text-fg-muted hover:text-fg hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
            >
              {t(`legal.${page}`)}
            </Link>
          ))}
        </nav>
      </footer>
    </div>
  );
}
