// Pure helpers for the member list on the team page (step 1.6). No database or framework imports,
// so they are easy to unit test. The database functions list_team_members, change_member_role and
// remove_member (Part B) and the keep_one_owner trigger stay the real authority: everything here
// only decides what the page OFFERS and how errors read. If a rule here and the database ever
// disagree, the database wins and the person sees a friendly error instead of a broken button.
//
// The rules (requirements §3 and rls-strategy.md):
//   * An owner can change or remove anyone, and can give any role, including owner.
//   * A manager can change or remove anyone except owners, and can give any role except owner.
//   * Nobody else can change or remove anyone.
//   * An organization always keeps at least one active owner, so the last owner gets no buttons.
//   * Removing someone sets memberships.active = false (history stays), so a removed member has
//     nothing left to change or remove.
//   * Yourself is treated like anyone else: the rules are about roles, not identity. The last-owner
//     rule is what stops the only owner from demoting or removing themselves.

import { invitableRoles } from "./invitations";
import { ORG_ROLES, type OrgRole } from "./permissions";

type ActorRole = OrgRole | null | undefined;

/** The part of a team member these rules look at. `active: false` means removed from the team. */
export type MemberLike = {
  role: OrgRole;
  active?: boolean;
};

function isRemoved(member: MemberLike): boolean {
  return member.active === false;
}

/** May this person change the role of, or remove, this member? */
export function canManageMember(actorRole: ActorRole, target: MemberLike): boolean {
  if (isRemoved(target)) return false;
  if (actorRole === "owner") return true;
  if (actorRole === "manager") return target.role !== "owner";
  return false;
}

/**
 * Roles this person may give this member, in the same order as the invite form (door staff
 * first). The list includes the member's current role, so a <select> can show it as selected.
 * Empty when the actor may not manage this member at all. Only an owner can give owner.
 *
 * This does not know about the last-owner rule (it only sees one member); use memberActions for
 * what to put on screen.
 */
export function assignableRoles(actorRole: ActorRole, target: MemberLike): OrgRole[] {
  return canManageMember(actorRole, target) ? invitableRoles(actorRole) : [];
}

/** For server actions: is this form value a real role that this actor may give this member? */
export function isAssignableRole(actorRole: ActorRole, target: MemberLike, value: string): value is OrgRole {
  return (ORG_ROLES as readonly string[]).includes(value) && assignableRoles(actorRole, target).includes(value as OrgRole);
}

/** Active owners in the team list. Removed members never count. */
export function countActiveOwners(members: readonly MemberLike[]): number {
  return members.filter((member) => member.role === "owner" && !isRemoved(member)).length;
}

/**
 * Is this member the only active owner? Demoting or removing them would leave the organization
 * without an owner, which the database refuses. `members` must be the whole team list. If the
 * target is missing from a partial list the answer errs towards true, so no button is offered.
 */
export function isLastOwner(target: MemberLike, members: readonly MemberLike[]): boolean {
  return target.role === "owner" && !isRemoved(target) && countActiveOwners(members) <= 1;
}

export type MemberActions = {
  /** Roles for the change-role control. Empty means: do not render the control. */
  roles: OrgRole[];
  /** Whether to render the remove button. */
  canRemove: boolean;
  /** True when the member is the only active owner (lets the page explain why there are no buttons). */
  lastOwner: boolean;
};

/** Everything the member list needs to decide for one row. */
export function memberActions(
  actorRole: ActorRole,
  target: MemberLike,
  members: readonly MemberLike[],
): MemberActions {
  const lastOwner = isLastOwner(target, members);
  if (lastOwner || !canManageMember(actorRole, target)) {
    return { roles: [], canRemove: false, lastOwner };
  }
  return { roles: assignableRoles(actorRole, target), canRemove: true, lastOwner };
}

/**
 * For server actions: why can this person NOT change or remove this member, if they cannot?
 * `null` means go ahead and call the database. The database still has the last word (it also
 * knows about the last owner); this only lets the action fail fast with the right message and
 * never send a request that is bound to be refused.
 *
 *   * not an owner or manager      -> not_allowed (checked first, so an outsider learns nothing
 *                                     about who is on the team)
 *   * member missing (or not in this organization) -> not_found
 *   * member already removed       -> already_removed
 *   * a manager acting on an owner -> not_allowed
 */
export function memberChangeError(actorRole: ActorRole, target: MemberLike | null | undefined): MemberError | null {
  if (actorRole !== "owner" && actorRole !== "manager") return "not_allowed";
  if (!target) return "not_found";
  if (isRemoved(target)) return "already_removed";
  return canManageMember(actorRole, target) ? null : "not_allowed";
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type MemberError =
  | "last_owner"
  | "not_allowed"
  | "already_removed"
  | "not_found"
  | "role_invalid"
  | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what the member functions raise to a friendly key. Part B writes the functions to raise
 * exactly these messages (SQLSTATE in brackets):
 *   not authenticated [28000] · not allowed [42501] · member_not_found [P0002]
 *   role_invalid [22023] · last_owner, already_removed [P0001]
 *
 * Two extra cases are mapped because they can still happen without those functions:
 *   * the keep_one_owner trigger from schema v0 raises "organization must keep at least one owner";
 *   * an unknown role string cast to the org_role enum fails with 22P02.
 *
 * An expired session reaches the database as "anon" and fails with 42501, so it reads as
 * not_allowed here, the same way the invitation actions treat it.
 */
export function mapMemberError(error: DbError): MemberError {
  const message = error.message ?? "";
  if (message.includes("last_owner") || message.includes("must keep at least one owner")) return "last_owner";
  if (message.includes("already_removed")) return "already_removed";
  if (message.includes("member_not_found") || error.code === "P0002") return "not_found";
  if (message.includes("role_invalid") || error.code === "22023" || error.code === "22P02") return "role_invalid";
  if (
    error.code === "42501" ||
    error.code === "28000" ||
    message.includes("not allowed") ||
    message.includes("not authenticated")
  ) {
    return "not_allowed";
  }
  return "generic";
}
