// The permission matrix (requirements §3.1) as code.
//
// Row-level security decides what a signed-in user can READ and the plain edits the browser
// may make. Server code that writes with the secret key (approve, void, issue tickets, scan
// sync) bypasses RLS, so it must call can() itself before it writes. Keep this file and
// permissions.test.ts in step with the matrix: the test holds an independent copy of the table.

export const ORG_ROLES = ["owner", "manager", "payment_reviewer", "door_staff", "rrpp"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export type Capability =
  | "manage_organization" // organization settings and bank details
  | "manage_team" // invite, change role, remove members
  | "manage_events" // create/edit events and ticket types
  | "view_orders" // all orders and payment proofs
  | "view_audit_log" // an organization's append-only audit trail (FRD-07)
  | "review_payments" // approve / reject
  | "create_comp_orders"
  | "void_tickets"
  | "view_event_dashboard"
  | "view_analytics"
  | "resolve_alerts" // acknowledge / resolve over-admission alerts
  | "view_own_sales" // RRPP: own attributed orders
  | "reassign_order_attribution"
  | "scan_tickets"
  | "manual_admit" // manual admission
  | "undo_admission" // SCN-14: supervisor-only admission reversal
  | "export_data"
  | "unlist_event"; // remove an event from the public agenda

const ROLES_BY_CAPABILITY: Record<Capability, readonly OrgRole[]> = {
  manage_organization: ["owner"],
  // The matrix shows members as Owner-only, but §3 says a Manager "manages the team (except
  // ownership)". The database follows §3 (see rls-strategy.md), so this does too.
  manage_team: ["owner", "manager"],
  manage_events: ["owner", "manager"],
  view_orders: ["owner", "manager", "payment_reviewer"],
  // The audit read policy's own set (schema v0): owner, manager and admin — org level, so the
  // reviewer who may judge money does not hold the trail of every judgment.
  view_audit_log: ["owner", "manager"],
  review_payments: ["owner", "manager", "payment_reviewer"],
  create_comp_orders: ["owner", "manager"],
  void_tickets: ["owner", "manager"],
  view_event_dashboard: ["owner", "manager"],
  view_analytics: ["owner", "manager"],
  resolve_alerts: ["owner", "manager"],
  view_own_sales: ["rrpp"],
  reassign_order_attribution: ["owner", "manager"],
  scan_tickets: ["owner", "manager", "door_staff"],
  manual_admit: ["owner", "manager"], // door staff only when the event enables it, see can()
  undo_admission: ["owner", "manager"], // SCN-14: supervisors only
  export_data: ["owner", "manager"],
  unlist_event: [],
};

// What the platform admin (the founder's back-office role) may do. Admins read and moderate;
// they do not approve payments, scan, or create orders.
const PLATFORM_ADMIN_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  "manage_organization",
  "manage_team",
  "manage_events",
  "view_orders",
  "view_audit_log",
  "view_event_dashboard",
  "view_analytics",
  "unlist_event",
]);

export type Actor = {
  /** The user's role in the organization that owns the thing being touched. */
  role?: OrgRole | null;
  platformAdmin?: boolean;
};

export type CapabilityContext = {
  /** events.door_manual_admit: lets Door Staff use manual admit. */
  doorManualAdmit?: boolean;
};

export function can(
  actor: Actor,
  capability: Capability,
  context: CapabilityContext = {},
): boolean {
  if (actor.platformAdmin === true && PLATFORM_ADMIN_CAPABILITIES.has(capability)) {
    return true;
  }
  const role = actor.role;
  if (role === null || role === undefined) {
    return false;
  }
  if (capability === "manual_admit" && role === "door_staff") {
    return context.doorManualAdmit === true;
  }
  return ROLES_BY_CAPABILITY[capability].includes(role);
}
