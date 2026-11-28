// AppShell (UI redesign, UX-09): the frame of a dashboard. On desktop a sidebar on the left; on
// phone a slim header on top and a tab bar at the bottom. Server component: the active item is
// NavLink's job.
//
// The chrome (sidebar, phone header, bottom bar) opts in to the Daylight scope with .theme-app.
// The content area does NOT by itself: the caller decides whether its pages are Daylight already
// (the organization's dashboard is; an area that is still being migrated may not be) and says
// so through contentClassName. When the last page of the product is migrated the scope moves to
// :root and these classes go away.
//
// The footer (account, language, theme, sign out) is rendered twice: at the bottom of the
// sidebar, and inside the phone header's menu, which is a plain <details> and needs no script.
//
// The phone tab bar holds four places. When there are more sections than that, it shows the
// first three and a "More" item that opens the rest (MoreMenu). The sidebar always shows all.

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";
import { MoreMenu } from "./more-menu";
import { NavLink } from "./nav-link";

export type ShellNavItem = {
  href: string;
  label: string;
  icon: IconName;
  count?: number | null;
  exact?: boolean;
  also?: readonly string[];
};

export type AppShellProps = {
  /** Names the main navigation for assistive tech. */
  navLabel: string;
  /** Names the phone menu's button. */
  menuLabel: string;
  /** The phone tab bar's last item, shown when the sections do not all fit. */
  moreLabel: string;
  /** The top of the sidebar: who this dashboard belongs to. */
  brand: React.ReactNode;
  items: readonly ShellNavItem[];
  footer: React.ReactNode;
  /**
   * Classes for the content area: the scope and the page background of an area whose pages are
   * Daylight already. They cover the room the shell leaves above the phone's tab bar as well.
   */
  contentClassName?: string;
  children: React.ReactNode;
};

const CHROME = "theme-app bg-surface-1 font-body text-fg";

/** How many places the phone tab bar has. */
const BOTTOM_PLACES = 4;

export function AppShell({
  navLabel,
  menuLabel,
  moreLabel,
  brand,
  items,
  footer,
  contentClassName,
  children,
}: AppShellProps) {
  const overflows = items.length > BOTTOM_PLACES;
  const bottomItems = overflows ? items.slice(0, BOTTOM_PLACES - 1) : items;
  const moreItems = overflows ? items.slice(BOTTOM_PLACES - 1) : [];
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <aside
        className={cx(
          CHROME,
          "hidden w-64 shrink-0 flex-col gap-6 border-r border-line p-4 lg:sticky lg:top-0 lg:flex lg:h-dvh",
        )}
      >
        {brand}
        <nav aria-label={navLabel} className="flex flex-1 flex-col gap-1 overflow-y-auto">
          {items.map((item) => (
            <NavLink key={item.href} {...item} variant="side" />
          ))}
        </nav>
        <div className="flex flex-col gap-1 border-t border-line pt-4">{footer}</div>
      </aside>

      <header className={cx(CHROME, "flex items-center justify-between gap-3 border-b border-line px-4 py-2 lg:hidden")}>
        <div className="min-w-0 flex-1">{brand}</div>
        <details className="relative">
          <summary
            aria-label={menuLabel}
            className="flex size-11 cursor-pointer list-none items-center justify-center rounded-ui-sm text-fg-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text [&::-webkit-details-marker]:hidden"
          >
            <Icon name="more" />
          </summary>
          <div className="absolute right-0 z-20 mt-2 flex w-60 flex-col gap-1 rounded-ui-md border border-line bg-surface-3 p-2 elevation-raised">
            {footer}
          </div>
        </details>
      </header>

      {/* The room under the content on phone: the tab bar (56 px and the phone's own inset) and
          the fade above it, so the last line of a page ends clear of both. The caller's classes
          go on this same element, so that room wears the page's background too. */}
      <div
        className={cx(
          "flex min-w-0 flex-1 flex-col pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-0",
          contentClassName,
        )}
      >
        {children}
      </div>

      <nav
        aria-label={navLabel}
        className={cx(
          CHROME,
          "fixed inset-x-0 bottom-0 z-10 flex border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden",
        )}
      >
        {/* A cue that the page goes on under the bar: what scrolls behind it fades out instead
            of being cut. It is the page's color, so at the end of a page it lies on the empty
            room above and shows nothing. Decoration only: nothing to read, nothing to press.
            mb-px lifts it off the bar's own top line, which it would otherwise paint over. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-full mb-px h-6 bg-linear-to-t from-page to-transparent"
        />
        {bottomItems.map((item) => (
          <NavLink key={item.href} {...item} variant="bottom" />
        ))}
        {moreItems.length > 0 ? <MoreMenu label={moreLabel} items={moreItems} /> : null}
      </nav>
    </div>
  );
}
