"use client";

// MoreMenu is a client component because it reads the current pathname, for two things a layout
// cannot know: whether one of the sections inside it is the page being shown, and when a
// navigation has happened, so the menu closes behind it.
//
// The last item of the phone tab bar when the sections do not all fit: a "More" button that
// opens the remaining sections in a panel above the bar. It is a plain <details>, so it opens
// and closes without script; the script only closes it after a navigation.

import { useEffect, useRef } from "react";
import { usePathname } from "@/i18n/navigation";
import { isActivePath } from "@/lib/nav-match";
import { cx } from "./cx";
import { Icon } from "./icon";
import { NavLink, type NavLinkProps } from "./nav-link";

export type MoreMenuItem = Pick<NavLinkProps, "href" | "label" | "icon" | "count" | "exact" | "also">;

export type MoreMenuProps = {
  /** The button's visible name ("More"). */
  label: string;
  items: readonly MoreMenuItem[];
};

export function MoreMenu({ label, items }: MoreMenuProps) {
  const pathname = usePathname();
  const details = useRef<HTMLDetailsElement>(null);
  const current = items.some((item) => isActivePath(pathname, item));

  useEffect(() => {
    details.current?.removeAttribute("open");
  }, [pathname]);

  return (
    <details ref={details} className="relative min-w-0 flex-1">
      <summary
        className={cx(
          "flex min-h-14 w-full cursor-pointer list-none flex-col items-center justify-center gap-0.5 px-1 font-body text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text [&::-webkit-details-marker]:hidden",
          current ? "text-accent-text" : "text-fg-muted",
        )}
      >
        <Icon name="more" />
        <span className="max-w-full min-w-0 truncate">{label}</span>
      </summary>
      <div className="absolute right-2 bottom-full z-20 mb-2 flex w-60 flex-col gap-1 rounded-ui-md border border-line bg-surface-3 p-2 elevation-raised">
        {items.map((item) => (
          <NavLink key={item.href} {...item} variant="side" />
        ))}
      </div>
    </details>
  );
}
