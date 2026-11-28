import { can, type OrgRole } from "@/lib/permissions";

// Where the organization's root address sends a member (UI redesign, organization-wide pages).
// The root is the Overview, which is for the people who may see analytics (owner, manager).
// Everyone else is sent to the first page they can use: a payment reviewer to Orders, a
// promoter or a door staff member to Events. null means "stay: this person sees the Overview".
//
// It grants nothing. The page each answer points at keeps its own check.

export type OrgRootDestination = "orders" | "events";

export function orgRootRedirect(role: OrgRole): OrgRootDestination | null {
  if (can({ role }, "view_analytics")) return null;
  return can({ role }, "view_orders") ? "orders" : "events";
}
