import type { ShellNavItem } from "@/components/ui/app-shell";
import { can, type OrgRole } from "@/lib/permissions";

// The organization-level navigation (UI redesign): which sections the sidebar and the phone tab
// bar show to a role. It mirrors the checks the pages themselves make (Overview and Analytics:
// view_analytics, Orders: view_orders, Tickets: manage_events, Team: manage_team, Settings:
// manage_organization; Events is for every active member). A hidden item is a courtesy, the
// page's own 404 is the rule.
//
// The order matters on a phone: the tab bar shows the first three and puts the rest under
// "More".

export type OrgNavLabels = Record<
  "overview" | "events" | "orders" | "tickets" | "analytics" | "team" | "settings",
  string
>;

export function orgNavItems(orgSlug: string, role: OrgRole, labels: OrgNavLabels): ShellNavItem[] {
  const base = `/dashboard/${orgSlug}`;
  const actor = { role };
  const items: ShellNavItem[] = [];
  if (can(actor, "view_analytics")) {
    // The Overview is the organization's root address: only the address itself counts.
    items.push({ href: base, label: labels.overview, icon: "home", exact: true });
  }
  // The events list owns every event page under it.
  items.push({ href: `${base}/events`, label: labels.events, icon: "calendar" });
  if (can(actor, "view_orders")) {
    items.push({ href: `${base}/orders`, label: labels.orders, icon: "receipt" });
  }
  if (can(actor, "manage_events")) {
    items.push({ href: `${base}/tickets`, label: labels.tickets, icon: "ticket" });
  }
  if (can(actor, "view_analytics")) {
    items.push({ href: `${base}/analytics`, label: labels.analytics, icon: "chart" });
  }
  if (can(actor, "manage_team")) {
    items.push({ href: `${base}/team`, label: labels.team, icon: "users" });
  }
  if (can(actor, "manage_organization")) {
    items.push({ href: `${base}/settings`, label: labels.settings, icon: "settings" });
  }
  return items;
}
