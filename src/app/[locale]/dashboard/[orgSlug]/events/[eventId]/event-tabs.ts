import type { TabItem } from "@/components/ui/tabs";
import { can, type OrgRole } from "@/lib/permissions";

// The tabs of one event (UI redesign): which sections this person may open. Each line repeats
// the gate of the page it points at; a hidden tab is a courtesy, the page's own 404 is the
// rule. Pure, so the matrix is tested without a database.

export type EventTabLabels = Record<
  "overview" | "orders" | "tickets" | "mySales" | "analytics" | "commissions" | "audit" | "settings",
  string
>;

export type EventTabsInput = {
  /** /dashboard/{org}/events/{id} */
  base: string;
  /** null for a signed-in person who is not an active member (a platform admin). */
  role: OrgRole | null;
  status: string;
  /** Owner or manager, or a platform admin the database vouched for (can_read_event_analytics). */
  canReadAnalytics: boolean;
  /** Orders awaiting review, beside the Orders tab. null = unknown. */
  awaiting: number | null;
  labels: EventTabLabels;
};

export function eventTabs({ base, role, status, canReadAnalytics, awaiting, labels }: EventTabsInput): TabItem[] {
  const actor = { role };
  // The promoter's two pages refuse a draft (sales/page.tsx and commissions/access.ts).
  const ownSales = can(actor, "view_own_sales") && status !== "draft";
  const tabs: TabItem[] = [];

  if (canReadAnalytics) tabs.push({ href: base, label: labels.overview, exact: true });
  if (can(actor, "view_orders")) tabs.push({ href: `${base}/orders`, label: labels.orders, count: awaiting });
  if (can(actor, "manage_events")) tabs.push({ href: `${base}/tickets`, label: labels.tickets });
  if (ownSales) tabs.push({ href: `${base}/sales`, label: labels.mySales, prefetch: false });
  if (canReadAnalytics) tabs.push({ href: `${base}/report`, label: labels.analytics });
  if (can(actor, "view_event_dashboard")) {
    tabs.push({ href: `${base}/commissions`, label: labels.commissions });
  } else if (ownSales) {
    tabs.push({ href: `${base}/commissions`, label: labels.commissions, prefetch: false });
  }
  if (can(actor, "view_audit_log")) tabs.push({ href: `${base}/audit`, label: labels.audit });
  if (can(actor, "manage_events")) tabs.push({ href: `${base}/edit`, label: labels.settings });

  return tabs;
}
