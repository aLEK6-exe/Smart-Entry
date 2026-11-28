"use client";

// OrgSwitcher is a client component for one reason, the same as MoreMenu: it reads the current
// pathname so the menu closes behind a navigation. Opening and closing it needs no script (it is
// a plain <details>).
//
// The top of the organization's shell: which organization this dashboard belongs to, and as what.
// Almost everyone belongs to one organization, and for them it is only a name. For someone who
// belongs to more, the name opens the list of the others: this is where an organization is
// changed, since "/dashboard" goes straight to one instead of asking.

import { useEffect, useRef } from "react";
import { Icon } from "@/components/ui/icon";
import { Link, usePathname } from "@/i18n/navigation";

export type SwitcherOrg = { slug: string; name: string; role: string };

export type OrgSwitcherProps = {
  /** Names the menu ("Switch organization"). */
  label: string;
  current: Omit<SwitcherOrg, "slug">;
  /** The person's other organizations. Empty for almost everyone. */
  others: readonly SwitcherOrg[];
};

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

function Identity({ name, role }: Omit<SwitcherOrg, "slug">) {
  return (
    <>
      <span
        aria-hidden="true"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-ui-sm bg-accent font-display text-base font-bold text-white"
      >
        {name.trim().charAt(0).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display text-base font-bold text-fg">{name}</span>
        <span className="block truncate font-body text-xs text-fg-muted">{role}</span>
      </span>
    </>
  );
}

export function OrgSwitcher({ label, current, others }: OrgSwitcherProps) {
  const pathname = usePathname();
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    details.current?.removeAttribute("open");
  }, [pathname]);

  if (others.length === 0) {
    return (
      <div className="flex min-h-11 min-w-0 items-center gap-3">
        <Identity {...current} />
      </div>
    );
  }

  return (
    <details ref={details} className="relative min-w-0">
      <summary
        aria-label={`${current.name}. ${label}`}
        className={`-m-1 flex min-h-11 min-w-0 cursor-pointer list-none items-center gap-3 rounded-ui-sm p-1 hover:bg-surface-2 ${FOCUS} [&::-webkit-details-marker]:hidden`}
      >
        <Identity {...current} />
        <Icon name="chevron-down" className="text-fg-muted" />
      </summary>
      <div className="absolute inset-x-0 top-full z-20 mt-2 flex min-w-56 flex-col gap-1 rounded-ui-md border border-line bg-surface-3 p-2 elevation-raised">
        <p className="px-2 py-1 font-body text-xs font-semibold text-fg-muted">{label}</p>
        {others.map((org) => (
          <Link
            key={org.slug}
            href={`/dashboard/${org.slug}`}
            className={`flex min-h-11 min-w-0 items-center gap-3 rounded-ui-sm p-2 hover:bg-surface-2 ${FOCUS}`}
          >
            <Identity name={org.name} role={org.role} />
          </Link>
        ))}
      </div>
    </details>
  );
}
