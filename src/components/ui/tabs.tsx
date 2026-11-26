// Tabs (UI redesign): a row of link tabs, each a real page. It scrolls sideways on a phone
// instead of wrapping. Server component: the active state lives in NavLink.

import { cx } from "./cx";
import { NavLink, type NavLinkProps } from "./nav-link";

export type TabItem = Pick<NavLinkProps, "href" | "label" | "count" | "exact" | "also" | "active" | "prefetch">;

export type TabsProps = {
  /** Names the navigation for assistive tech. */
  label: string;
  items: readonly TabItem[];
  className?: string;
};

export function Tabs({ label, items, className }: TabsProps) {
  return (
    // The row scrolls sideways when it does not fit; its scrollbar is hidden so no track shows
    // under the tabs (a cut-off label is the hint that there is more).
    <nav
      aria-label={label}
      className={cx("overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", className)}
    >
      {/* The row's line is on the list, not on the scrolling nav: the active tab's underline
          overlaps it by one pixel (-mb-px), and on the nav that pixel counted as vertical
          overflow and drew a scrollbar. The list is at least as wide as the nav, so the line
          still spans the row. */}
      <ul className="flex w-max min-w-full gap-1 border-b border-line">
        {items.map((item) => (
          <li key={item.href}>
            <NavLink {...item} variant="tab" />
          </li>
        ))}
      </ul>
    </nav>
  );
}
