"use client";

// NavLink is a client component because it reads the current pathname to mark the active item:
// a layout does not re-render on navigation, so it cannot know which page is showing.
//
// One item of navigation in three looks: "side" (the desktop sidebar), "bottom" (the phone tab
// bar) and "tab" (a row of tabs). The active item gets aria-current="page". A server component
// that already knows which tab is active (one driven by a search param) passes `active`.

import { Link, usePathname } from "@/i18n/navigation";
import { isActivePath } from "@/lib/nav-match";
import { cx } from "./cx";
import { Icon, type IconName } from "./icon";

export type NavLinkVariant = "side" | "bottom" | "tab";

export type NavLinkProps = {
  href: string;
  label: string;
  icon?: IconName;
  /** A number beside the label (orders awaiting review). Shown only above zero. */
  count?: number | null;
  exact?: boolean;
  also?: readonly string[];
  /** Overrides the pathname match. */
  active?: boolean;
  variant?: NavLinkVariant;
  prefetch?: boolean;
};

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

const LOOKS: Record<NavLinkVariant, { base: string; on: string; off: string }> = {
  side: {
    base: "flex min-h-11 items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium",
    on: "bg-accent-soft text-accent-text",
    off: "text-fg-muted hover:bg-surface-2 hover:text-fg",
  },
  bottom: {
    base: "flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 font-body text-xs font-medium",
    on: "text-accent-text",
    off: "text-fg-muted",
  },
  tab: {
    base: "-mb-px inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 font-body text-sm font-medium whitespace-nowrap",
    on: "border-accent text-fg",
    off: "border-transparent text-fg-muted hover:text-fg",
  },
};

export function NavLink({
  href,
  label,
  icon,
  count,
  exact,
  also,
  active,
  variant = "side",
  prefetch,
}: NavLinkProps) {
  const pathname = usePathname();
  const current = active ?? isActivePath(pathname, { href, exact, also });
  const look = LOOKS[variant];
  return (
    <Link
      href={href}
      prefetch={prefetch}
      aria-current={current ? "page" : undefined}
      className={cx(look.base, FOCUS, current ? look.on : look.off)}
    >
      {icon ? <Icon name={icon} /> : null}
      <span className="max-w-full min-w-0 truncate">{label}</span>
      {typeof count === "number" && count > 0 ? (
        <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-xs font-semibold text-white tabular-nums">
          {count}
        </span>
      ) : null}
    </Link>
  );
}
