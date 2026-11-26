// AppShell (UI redesign, UX-09): the frame of a dashboard. On desktop a sidebar on the left; on
// phone a slim header on top and a tab bar at the bottom. Server component: the active item is
// NavLink's job.
//
// The chrome (sidebar, phone header, bottom bar) opts in to the Daylight scope with .theme-app.
// The content area does NOT: while pages are being migrated the caller decides, per route,
// whether the content is Daylight or still legacy. When the last page is migrated the scope
// moves to :root and these classes go away.
//
// The footer (account, language, theme, sign out) is rendered twice: at the bottom of the
// sidebar, and inside the phone header's menu, which is a plain <details> and needs no script.

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";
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
  /** The top of the sidebar: who this dashboard belongs to. */
  brand: React.ReactNode;
  items: readonly ShellNavItem[];
  footer: React.ReactNode;
  children: React.ReactNode;
};

const CHROME = "theme-app bg-surface-1 font-body text-fg";

export function AppShell({ navLabel, menuLabel, brand, items, footer, children }: AppShellProps) {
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

      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">{children}</div>

      <nav
        aria-label={navLabel}
        className={cx(
          CHROME,
          "fixed inset-x-0 bottom-0 z-10 flex border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden",
        )}
      >
        {items.map((item) => (
          <NavLink key={item.href} {...item} variant="bottom" />
        ))}
      </nav>
    </div>
  );
}
