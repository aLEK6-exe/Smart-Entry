import type { ShellNavItem } from "@/components/ui/app-shell";
import { can, type OrgRole } from "@/lib/permissions";

// The organization-level navigation (UI redesign): which sections the sidebar and the phone tab
// bar show to a role. It mirrors the checks the pages themselves make (Team: manage_team,
// Settings: manage_organization); a hidden item is a courtesy, the page's own 404 is the rule.

export function orgNavItems(
  orgSlug: string,
  role: OrgRole,
  labels: { events: string; team: string; settings: string },
): ShellNavItem[] {
  const base = `/dashboard/${orgSlug}`;
  const items: ShellNavItem[] = [
    // The events list is the organization's root address, and it owns every event page.
    { href: base, label: labels.events, icon: "calendar", exact: true, also: [`${base}/events`] },
  ];
  if (can({ role }, "manage_team")) {
    items.push({ href: `${base}/team`, label: labels.team, icon: "users" });
  }
  if (can({ role }, "manage_organization")) {
    items.push({ href: `${base}/settings`, label: labels.settings, icon: "settings" });
  }
  return items;
}
