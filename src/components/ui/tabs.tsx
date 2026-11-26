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
    <nav aria-label={label} className={cx("overflow-x-auto border-b border-line", className)}>
      <ul className="flex min-w-max gap-1">
        {items.map((item) => (
          <li key={item.href}>
            <NavLink {...item} variant="tab" />
          </li>
        ))}
      </ul>
    </nav>
  );
}
