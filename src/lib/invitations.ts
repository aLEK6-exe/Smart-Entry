// Pure helpers for the team page (step 1.4) and the accept-invite flow (step 1.5). No database
// or framework imports, so they are easy to unit test. The database functions create_invitation,
// cancel_invitation and accept_invitation stay the real authority: everything here only decides
// what the form OFFERS, where people are sent, and how errors read.

import { ORG_ROLES, type OrgRole } from "./permissions";

export const INVITE_EXPIRY_DAYS = 7;

// Most common choices first (door staff and RRPP are the usual invitees).
const ROLE_ORDER: readonly OrgRole[] = ["door_staff", "rrpp", "payment_reviewer", "manager", "owner"];

/** Roles this member may invite. Only an owner can invite another owner. */
export function invitableRoles(actorRole: OrgRole | null | undefined): OrgRole[] {
  if (actorRole === "owner") return [...ROLE_ORDER];
  if (actorRole === "manager") return ROLE_ORDER.filter((role) => role !== "owner");
  return [];
}

export function isInvitableRole(
  actorRole: OrgRole | null | undefined,
  value: string,
): value is OrgRole {
  return (ORG_ROLES as readonly string[]).includes(value) && invitableRoles(actorRole).includes(value as OrgRole);
}

// Same rule as the invitations.email check in the database.
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Empty means "anyone with the link" (null). Otherwise lower-cased, or invalid. */
export function normalizeInviteEmail(raw: string): { ok: true; email: string | null } | { ok: false } {
  const email = raw.trim().toLowerCase();
  if (email === "") return { ok: true, email: null };
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return { ok: false };
  return { ok: true, email };
}

export type InviteError =
  | "role_invalid"
  | "email_invalid"
  | "already_member"
  | "already_invited"
  | "too_many_pending"
  | "not_allowed"
  | "generic";

export type CancelError = "not_found" | "not_allowed" | "generic";

type DbError = { message?: string | null; code?: string | null };

/** Maps what create_invitation raises (see the header of the migration) to a friendly key. */
export function mapCreateError(error: DbError): InviteError {
  const message = error.message ?? "";
  if (message.includes("already_member")) return "already_member";
  if (message.includes("already_invited")) return "already_invited";
  if (message.includes("too_many_pending")) return "too_many_pending";
  if (message.includes("invalid_email")) return "email_invalid";
  if (error.code === "42501" || message.includes("not allowed")) return "not_allowed";
  return "generic";
}

/** Maps what cancel_invitation raises to a friendly key. */
export function mapCancelError(error: DbError): CancelError {
  const message = error.message ?? "";
  if (error.code === "P0002" || message.includes("invitation_not_found")) return "not_found";
  if (error.code === "42501" || message.includes("not allowed")) return "not_allowed";
  return "generic";
}

/** "https://x.com/" + "/invite/abc" -> "https://x.com/invite/abc". */
export function joinUrl(origin: string, path: string): string {
  return `${origin.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

// ---------------------------------------------------------------------------
// Accepting an invitation (step 1.5)
// ---------------------------------------------------------------------------

export const DEFAULT_NEXT_PATH = "/dashboard";

// Only used to let the URL parser resolve a candidate path. Nothing is ever requested from it.
const NEXT_ORIGIN = "http://next-path.invalid";
const NEXT_MAX_LENGTH = 2048;

// Browsers silently drop tab, CR and LF from a URL, so "/<TAB>/evil.com" would become
// "//evil.com" after we had approved it. Any control character is refused outright.
function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Where to send someone after sign-in (the ?next= value). It comes from the address bar, so it
 * is untrusted: only a path on this same site is accepted, anything else gives the fallback.
 *
 * Refused: full URLs and other schemes ("https://evil.com", "javascript:..."), protocol-relative
 * paths ("//evil.com"), backslashes ("/\evil.com" is read as "//evil.com" by browsers), control
 * characters, and dot segments that collapse into "//" ("/..//evil.com"). A path that passes is
 * returned exactly as given. The fallback is our own constant and is not checked.
 */
export function safeNextPath(raw: unknown, fallback: string = DEFAULT_NEXT_PATH): string {
  if (typeof raw !== "string" || raw.length > NEXT_MAX_LENGTH) return fallback;
  // Exactly one leading slash, and no backslash or control character anywhere.
  if (raw[0] !== "/" || raw[1] === "/" || raw.includes("\\") || hasControlChar(raw)) return fallback;

  let url: URL;
  try {
    url = new URL(raw, NEXT_ORIGIN);
  } catch {
    return fallback;
  }
  // Second line of defence: after the parser has normalised "." and ".." segments the result
  // must still be on our own origin and must not start with "//".
  if (url.origin !== NEXT_ORIGIN || url.pathname.startsWith("//")) return fallback;
  return raw;
}

/**
 * The same-site path of an invitation page, WITHOUT the language prefix (redirect() and
 * getPathname() add it). The token is percent-encoded so that whatever sits in the address bar
 * stays ONE path segment: no "/", "?" or "#" can escape from it. That also keeps the result a
 * valid ?next= value for safeNextPath (sign-in sends people back here).
 */
export function invitePath(token: string): string {
  return `/invite/${encodeURIComponent(token)}`;
}

export type AcceptError =
  | "not_signed_in"
  | "not_found"
  | "expired"
  | "email_mismatch"
  | "org_suspended"
  | "already_member"
  | "generic";

/**
 * Maps what accept_invitation raises (see the header of the migration) to a friendly key.
 * Unknown, cancelled and already-used links all arrive as invitation_not_found on purpose, so
 * "not_found" must read as "this link does not work", never as "this link never existed".
 */
export function mapAcceptError(error: DbError): AcceptError {
  const message = error.message ?? "";
  if (message.includes("invitation_not_found") || error.code === "P0002") return "not_found";
  if (message.includes("invitation_expired")) return "expired";
  if (message.includes("email_mismatch")) return "email_mismatch";
  if (message.includes("organization_suspended")) return "org_suspended";
  if (message.includes("already_member")) return "already_member";
  // accept_invitation is not granted to anon, so a session that has expired reaches the database
  // as "anon" and fails with 42501 (permission denied for function) instead of "not authenticated".
  // Both mean the same thing for the person: sign in again.
  if (message.includes("not authenticated") || error.code === "28000" || error.code === "42501") {
    return "not_signed_in";
  }
  return "generic";
}
