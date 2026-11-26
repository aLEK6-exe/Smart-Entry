// Which navigation item is the current one (UI redesign). Pure, so the rule is tested without a
// browser. Addresses are the ones next-intl's usePathname returns: without the locale prefix.

export type NavMatch = {
  href: string;
  /** Only the address itself counts, not what is under it. */
  exact?: boolean;
  /** Other sections that also count as this item (the events list owns /events/...). */
  also?: readonly string[];
};

function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

export function isActivePath(pathname: string, item: NavMatch): boolean {
  const path = trimSlash(pathname);
  const under = (base: string) => path === base || path.startsWith(`${base}/`);
  if (item.exact === true ? path === item.href : under(item.href)) return true;
  return (item.also ?? []).some(under);
}
